import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  getScopedAgentToolDeclarations,
  runTier2InvestigationLoop,
  type ToolExecutionOutcome,
  type WorkspaceCodebaseIndex,
} from './serverTieredAgent.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{1,120}$/;

interface ProviderSpec {
  id: string;
  name: string;
  protocol: 'gemini' | 'openai-compatible';
  requiredEnvVar: string;
  optionalUrlEnvVar?: string;
  baseUrl?: string;
  defaultModel: string;
  presetModels: string[];
  allowCustomModel: boolean;
}

const PROVIDER_REGISTRY: ProviderSpec[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    requiredEnvVar: 'GEMINI_API_KEY',
    defaultModel: DEFAULT_GEMINI_MODEL,
    presetModels: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-3.5-flash-lite'],
    allowCustomModel: false,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    requiredEnvVar: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    presetModels: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
    allowCustomModel: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-compatible',
    requiredEnvVar: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1',
    presetModels: [
      'openai/gpt-4.1',
      'anthropic/claude-3.7-sonnet',
      'deepseek/deepseek-r1',
      'meta-llama/llama-3.3-70b-instruct',
    ],
    allowCustomModel: true,
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai-compatible',
    requiredEnvVar: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    presetModels: ['llama-3.3-70b-versatile', 'qwen-qwq-32b', 'llama-3.1-8b-instant'],
    allowCustomModel: true,
  },
  {
    id: 'together',
    name: 'Together AI',
    protocol: 'openai-compatible',
    requiredEnvVar: 'TOGETHER_API_KEY',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    presetModels: [
      'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen2.5-Coder-32B-Instruct',
    ],
    allowCustomModel: true,
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    protocol: 'openai-compatible',
    requiredEnvVar: 'FIREWORKS_API_KEY',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/deepseek-v3',
    presetModels: [
      'accounts/fireworks/models/deepseek-v3',
      'accounts/fireworks/models/llama-v3p3-70b-instruct',
    ],
    allowCustomModel: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-compatible',
    requiredEnvVar: 'DEEPSEEK_API_KEY',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    presetModels: ['deepseek-chat', 'deepseek-reasoner'],
    allowCustomModel: true,
  },
  {
    id: 'custom-openai',
    name: 'Custom OpenAI-Compatible (Server Env)',
    protocol: 'openai-compatible',
    requiredEnvVar: 'OPENAI_CUSTOM_API_KEY',
    optionalUrlEnvVar: 'OPENAI_BASE_URL',
    defaultModel: process.env.OPENAI_MODEL || 'gpt-4o',
    presetModels: process.env.OPENAI_MODEL ? [process.env.OPENAI_MODEL] : ['gpt-4o'],
    allowCustomModel: true,
  },
];

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === '169.254.169.254' ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  return false;
}

function resolveProviderEndpoint(spec: ProviderSpec): {
  configured: boolean;
  apiKey: string | null;
  baseUrl: string | null;
  endpointDisplay: string;
} {
  if (spec.id === 'gemini') {
    const key = process.env.GEMINI_API_KEY?.trim() || '';
    return {
      configured: Boolean(key),
      apiKey: key || null,
      baseUrl: null,
      endpointDisplay: 'Google GenAI Interactions API',
    };
  }

  if (spec.id === 'custom-openai') {
    const rawUrl = process.env.OPENAI_BASE_URL?.trim() || '';
    const key =
      process.env.OPENAI_CUSTOM_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      '';
    if (!rawUrl) {
      return {
        configured: false,
        apiKey: null,
        baseUrl: null,
        endpointDisplay: 'Set OPENAI_BASE_URL in server secrets',
      };
    }
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return {
          configured: false,
          apiKey: null,
          baseUrl: null,
          endpointDisplay: 'Invalid OPENAI_BASE_URL scheme',
        };
      }
      if (isPrivateOrMetadataHost(parsed.hostname)) {
        return {
          configured: false,
          apiKey: null,
          baseUrl: null,
          endpointDisplay: 'Blocked metadata host',
        };
      }
      const cleanBase = rawUrl.replace(/\/+$/, '');
      return {
        configured: Boolean(key),
        apiKey: key || null,
        baseUrl: cleanBase,
        endpointDisplay: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`,
      };
    } catch {
      return {
        configured: false,
        apiKey: null,
        baseUrl: null,
        endpointDisplay: 'Malformed OPENAI_BASE_URL',
      };
    }
  }

  const key = process.env[spec.requiredEnvVar]?.trim() || '';
  return {
    configured: Boolean(key),
    apiKey: key || null,
    baseUrl: spec.baseUrl || null,
    endpointDisplay: spec.baseUrl || '',
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to run semantic drift analysis.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeLooseJson(input: string): string {
  // Escape unescaped control characters inside double-quoted JSON strings and drop trailing commas.
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  let lastErr: any = null;
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch (e) {
      lastErr = e;
      try {
        return JSON.parse(sanitizeLooseJson(candidate));
      } catch (e2) {
        lastErr = e2;
      }
    }
  }

  const err: any = new SyntaxError(
    lastErr?.message || 'Model response did not contain valid JSON.'
  );
  err.isMalformedJson = true;
  err.rawText = trimmed;
  throw err;
}

async function runOpenAiCompatibleJsonCall(params: {
  spec: ProviderSpec;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  schemaName: string;
  schema: Record<string, unknown>;
  temperature?: number;
}): Promise<unknown> {
  const {
    spec,
    baseUrl,
    apiKey,
    model,
    systemInstruction,
    prompt,
    schemaName,
    schema,
    temperature,
  } = params;
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (spec.id === 'openrouter') {
    headers['X-Title'] = 'Open Spec Harness';
    if (process.env.APP_URL) {
      headers['HTTP-Referer'] = process.env.APP_URL;
    }
  }

  const schemaSystemPrompt = `${systemInstruction}\n\nYou MUST respond with a single valid JSON object strictly conforming to this JSON Schema (no prose outside JSON):\n${JSON.stringify(schema)}`;
  const isReasoningModel = /^(?:o1|o3|o4)|reasoner|deepseek-r1/i.test(model);

  const callEndpoint = async (useJsonSchemaFormat: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: schemaSystemPrompt },
        { role: 'user', content: prompt },
      ],
      response_format: useJsonSchemaFormat
        ? {
            type: 'json_schema',
            json_schema: {
              name: schemaName,
              strict: false,
              schema,
            },
          }
        : { type: 'json_object' },
    };

    if (!isReasoningModel && typeof temperature === 'number' && Number.isFinite(temperature)) {
      body.temperature = Math.min(1, Math.max(0, temperature));
    }

    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  };

  let resp = await callEndpoint(true);

  // Some OpenAI-compatible providers only support `json_object` rather than `json_schema`
  if (resp.status === 400 || resp.status === 422) {
    const errPreview = await resp.text();
    if (/response_format|json_schema|schema/i.test(errPreview)) {
      resp = await callEndpoint(false);
    } else {
      throw new Error(`${spec.name} returned HTTP ${resp.status}: ${errPreview.slice(0, 300)}`);
    }
  }

  if (!resp.ok) {
    const errBody = await resp.text();
    const cleanErr = /<html[\s>]|<!doctype/i.test(errBody)
      ? `Upstream gateway returned an HTML error page (HTTP ${resp.status}).`
      : errBody.slice(0, 300);
    const err = new Error(`${spec.name} returned HTTP ${resp.status}: ${cleanErr}`);
    (err as any).status = resp.status;
    throw err;
  }

  const respText = await resp.text();
  if (/<html[\s>]|<!doctype/i.test(respText.trimStart())) {
    const err = new Error(
      `${spec.name} returned an unexpected HTML gateway page instead of JSON. Please retry.`
    );
    (err as any).status = 502;
    throw err;
  }

  let data: {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
  try {
    data = JSON.parse(respText);
  } catch {
    const err = new Error(`${spec.name} returned malformed JSON response.`);
    (err as any).status = 502;
    throw err;
  }

  const content = data.choices?.[0]?.message?.content;
  const rawText =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((c) => c.text || '').join('')
        : '';

  if (!rawText.trim()) {
    throw new Error(`${spec.name} returned an empty response.`);
  }

  return extractJsonObject(rawText);
}

const ALLOWED_THINKING_LEVELS = new Set(['low', 'medium', 'high']);

async function runStructuredVerification(params: {
  providerId?: string;
  model?: string;
  thinkingLevel?: string;
  temperature?: number;
  systemInstruction: string;
  prompt: string;
  schemaName: string;
  schema: Record<string, unknown>;
}): Promise<{ provider: string; model: string; result: any }> {
  const requestedId = (params.providerId || 'gemini').trim();
  const spec = PROVIDER_REGISTRY.find((p) => p.id === requestedId);
  if (!spec) {
    const err = new Error(`Unsupported provider "${requestedId}".`);
    (err as any).status = 400;
    throw err;
  }

  const requestedModel = (params.model || spec.defaultModel).trim();
  if (!MODEL_NAME_REGEX.test(requestedModel)) {
    const err = new Error('Invalid model identifier format.');
    (err as any).status = 400;
    throw err;
  }

  if (!spec.allowCustomModel && !spec.presetModels.includes(requestedModel)) {
    const err = new Error(
      `Model "${requestedModel}" is not enabled for ${spec.name}. Allowed: ${spec.presetModels.join(', ')}.`
    );
    (err as any).status = 400;
    throw err;
  }

  const resolved = resolveProviderEndpoint(spec);
  if (!resolved.configured || !resolved.apiKey) {
    const extra =
      spec.id === 'custom-openai' && !resolved.baseUrl
        ? ` and ${spec.optionalUrlEnvVar}`
        : '';
    const err = new Error(
      `${spec.name} is not configured on the server. Add ${spec.requiredEnvVar}${extra} in Settings > Secrets.`
    );
    (err as any).status = 400;
    throw err;
  }

  if (spec.protocol === 'gemini') {
    const ai = getGeminiClient();
    const safeThinkingLevel =
      typeof params.thinkingLevel === 'string' &&
      ALLOWED_THINKING_LEVELS.has(params.thinkingLevel.toLowerCase())
        ? (params.thinkingLevel.toLowerCase() as 'low' | 'medium' | 'high')
        : undefined;

    const invokeGemini = async (targetModel: string, promptOverride?: string) => {
      const schemaInstruction = `${params.systemInstruction}\n\nYou MUST output a single strictly valid RFC 8259 JSON object (no markdown fences, no commentary) matching this JSON Schema. CRITICAL: Escape every double quote (\\") and backslash (\\\\) inside JSON strings, especially inside code quote snippets (keep quotes to 1-2 short lines).\n${JSON.stringify(params.schema)}`;
      const interactionParams: Record<string, unknown> = {
        model: targetModel,
        system_instruction: schemaInstruction,
        input: promptOverride || params.prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
      };

      if (safeThinkingLevel && targetModel.startsWith('gemini-4')) {
        interactionParams.generation_config = {
          thinking_level: safeThinkingLevel,
        };
      }

      const interaction = await ai.interactions.create(interactionParams as any);
      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Gemini returned an empty response. Please retry the analysis.');
      }
      return extractJsonObject(rawText);
    };

    const repairMalformedJsonWithGemini = async (badJson: string) => {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction:
          'You repair malformed JSON syntax (unescaped quotes inside code snippets, missing commas, raw newlines) without altering field values. Output ONLY the repaired valid JSON object.',
        input: `Repair the JSON syntax errors in this object and output valid JSON only:\n\n${badJson.slice(0, 24000)}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
      } as any);
      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('JSON repair pass returned empty output.');
      }
      return extractJsonObject(rawText);
    };

    const isMalformedJsonError = (err: any): boolean =>
      Boolean(err?.isMalformedJson) || err instanceof SyntaxError;

    const isTransientGeminiError = (err: any): boolean => {
      const status = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || '');
      return (
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        /high demand|overloaded|unavailable|timeout|timed out|Unexpected token '<'|<html/i.test(msg)
      );
    };

    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`);
          (err as any).status = 504;
          reject(err);
        }, ms);
        promise.then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          }
        );
      });

    // Try primary model with generous flash-lite timeout; repair malformed JSON automatically
    // or fall back cleanly from Gemini 4 to gemini-3.5-flash-lite on transient overload/timeouts.
    let lastErr: any = null;
    try {
      const timeoutMs = requestedModel === 'gemini-3.5-flash-lite' ? 65_000 : 22_000;
      const parsed = await withTimeout(invokeGemini(requestedModel), timeoutMs, requestedModel);
      return {
        provider: spec.name,
        model: requestedModel,
        result: parsed,
      };
    } catch (err: any) {
      lastErr = err;
      if (isMalformedJsonError(err) && typeof err?.rawText === 'string' && err.rawText.length > 0) {
        try {
          console.warn(
            `[Gemini JSON repair] ${requestedModel} returned malformed JSON (${err.message}); running 1-shot JSON syntax repair.`
          );
          const repaired = await withTimeout(
            repairMalformedJsonWithGemini(err.rawText),
            45_000,
            'gemini-3.5-flash-lite (json-repair)'
          );
          return {
            provider: spec.name,
            model: requestedModel,
            result: repaired,
          };
        } catch (repairErr: any) {
          lastErr = repairErr;
        }
      } else if (!isTransientGeminiError(err) && !isMalformedJsonError(err)) {
        throw err;
      }
    }

    if (
      requestedModel !== 'gemini-3.5-flash-lite' &&
      (isTransientGeminiError(lastErr) || isMalformedJsonError(lastErr))
    ) {
      try {
        console.warn(
          `[Gemini fallback] ${requestedModel} hit transient overload/timeout (${lastErr?.message}); falling back to gemini-3.5-flash-lite.`
        );
        const parsed = await withTimeout(
          invokeGemini('gemini-3.5-flash-lite'),
          65_000,
          'gemini-3.5-flash-lite'
        );
        return {
          provider: `${spec.name} (fallback)`,
          model: 'gemini-3.5-flash-lite',
          result: parsed,
        };
      } catch (fallbackErr: any) {
        lastErr = fallbackErr;
      }
    } else if (
      requestedModel === 'gemini-3.5-flash-lite' &&
      (isTransientGeminiError(lastErr) || isMalformedJsonError(lastErr))
    ) {
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const parsed = await withTimeout(
          invokeGemini('gemini-3.5-flash-lite'),
          65_000,
          'gemini-3.5-flash-lite'
        );
        return {
          provider: spec.name,
          model: requestedModel,
          result: parsed,
        };
      } catch (retryErr: any) {
        if (
          isMalformedJsonError(retryErr) &&
          typeof retryErr?.rawText === 'string' &&
          retryErr.rawText.length > 0
        ) {
          try {
            const repaired = await withTimeout(
              repairMalformedJsonWithGemini(retryErr.rawText),
              45_000,
              'gemini-3.5-flash-lite (json-repair)'
            );
            return {
              provider: spec.name,
              model: requestedModel,
              result: repaired,
            };
          } catch (repairErr2: any) {
            lastErr = repairErr2;
          }
        } else {
          lastErr = retryErr;
        }
      }

      // Cross-model fallback if gemini-3.5-flash-lite is temporarily returning 503 high demand
      if (isTransientGeminiError(lastErr)) {
        try {
          console.warn(
            `[Gemini cross-fallback] gemini-3.5-flash-lite hit transient error (${lastErr?.message}); trying gemini-4-neon.`
          );
          const parsed = await withTimeout(
            invokeGemini('gemini-4-neon'),
            35_000,
            'gemini-4-neon'
          );
          return {
            provider: `${spec.name} (fallback)`,
            model: 'gemini-4-neon',
            result: parsed,
          };
        } catch (crossErr: any) {
          lastErr = crossErr;
        }
      }
    }

    const rawMsg = String(lastErr?.message || 'Gemini request failed.');
    if (/Unexpected token '<'|<html|<!doctype/i.test(rawMsg)) {
      const cleanErr = new Error(
        `Gemini gateway returned a temporary HTML timeout/error page while calling ${requestedModel}. Try switching to gemini-3.5-flash-lite or lowering Thinking Level in LLM Config.`
      );
      (cleanErr as any).status = 503;
      throw cleanErr;
    }
    throw lastErr;
  }

  if (!resolved.baseUrl) {
    const err = new Error(`Base URL is missing for provider ${spec.name}.`);
    (err as any).status = 400;
    throw err;
  }

  const parsed = await runOpenAiCompatibleJsonCall({
    spec,
    baseUrl: resolved.baseUrl,
    apiKey: resolved.apiKey,
    model: requestedModel,
    systemInstruction: params.systemInstruction,
    prompt: params.prompt,
    schemaName: params.schemaName,
    schema: params.schema,
    temperature: params.temperature,
  });

  return {
    provider: spec.name,
    model: requestedModel,
    result: parsed,
  };
}

const CODE_ANCHOR_SCHEMA = {
  type: 'object',
  properties: {
    codebase: { type: 'string', enum: ['A', 'B'] },
    file: { type: 'string' },
    lineStart: { type: 'integer' },
    lineEnd: { type: 'integer' },
    symbol: { type: 'string' },
    quote: { type: 'string' },
  },
  required: ['codebase', 'file', 'lineStart', 'lineEnd', 'symbol', 'quote'],
};

const BEHAVIORAL_CONTRACT_SCHEMA = {
  type: 'object',
  properties: {
    codebase: { type: 'string', enum: ['A', 'B'] },
    implementationPresent: { type: 'boolean' },
    mappedSymbols: { type: 'array', items: { type: 'string' } },
    thresholdsAndUnits: { type: 'string' },
    errorAndNanHandling: { type: 'string' },
    stateTransitions: { type: 'string' },
    confidence: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'] },
    anchors: { type: 'array', items: CODE_ANCHOR_SCHEMA },
  },
  required: [
    'codebase',
    'implementationPresent',
    'mappedSymbols',
    'thresholdsAndUnits',
    'errorAndNanHandling',
    'stateTransitions',
    'confidence',
    'anchors',
  ],
};

const DRIFT_ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    specSummary: { type: 'string' },
    specVsA: { type: 'string', enum: ['ALIGNED', 'DRIFT', 'GAP', 'PARTIAL'] },
    specVsB: { type: 'string', enum: ['ALIGNED', 'DRIFT', 'GAP', 'PARTIAL'] },
    aVsB: { type: 'string', enum: ['ALIGNED', 'DRIFT', 'GAP', 'PARTIAL'] },
    contractA: BEHAVIORAL_CONTRACT_SCHEMA,
    contractB: BEHAVIORAL_CONTRACT_SCHEMA,
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          category: {
            type: 'string',
            enum: [
              'SPEC_GAP',
              'SPEC_CONTRACT_DRIFT',
              'CROSS_IMPL_SEMANTIC_DRIFT',
              'PHANTOM_BEHAVIOR',
              'TRACE_TAG_DRIFT',
            ],
          },
          severity: { type: 'string', enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] },
          comparison: {
            type: 'string',
            enum: ['SPEC_VS_A', 'SPEC_VS_B', 'A_VS_B', 'CODEBASE_A', 'CODEBASE_B'],
          },
          title: { type: 'string' },
          explanation: { type: 'string' },
          specClauseText: { type: 'string' },
          anchors: { type: 'array', items: CODE_ANCHOR_SCHEMA },
        },
        required: [
          'id',
          'category',
          'severity',
          'comparison',
          'title',
          'explanation',
          'anchors',
        ],
      },
    },
    traceTagIssues: { type: 'array', items: { type: 'string' } },
    recommendedAction: { type: 'string' },
  },
  required: [
    'specSummary',
    'specVsA',
    'specVsB',
    'aVsB',
    'contractA',
    'contractB',
    'findings',
    'traceTagIssues',
    'recommendedAction',
  ],
};

const ORPHAN_AUDIT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    assessments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          codebase: { type: 'string', enum: ['A', 'B'] },
          nodeId: { type: 'string' },
          isPhantomBehavior: { type: 'boolean' },
          riskLevel: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'] },
          summary: { type: 'string' },
          anchor: CODE_ANCHOR_SCHEMA,
        },
        required: ['codebase', 'nodeId', 'isPhantomBehavior', 'riskLevel', 'summary'],
      },
    },
  },
  required: ['assessments'],
};

const VALID_ALIGNMENTS = new Set(['ALIGNED', 'DRIFT', 'GAP', 'PARTIAL']);
const VALID_CONFIDENCES = new Set(['HIGH', 'MEDIUM', 'LOW']);
const VALID_CATEGORIES = new Set([
  'SPEC_GAP',
  'SPEC_CONTRACT_DRIFT',
  'CROSS_IMPL_SEMANTIC_DRIFT',
  'PHANTOM_BEHAVIOR',
  'TRACE_TAG_DRIFT',
]);
const VALID_SEVERITIES = new Set(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);
const VALID_COMPARISONS = new Set(['SPEC_VS_A', 'SPEC_VS_B', 'A_VS_B', 'CODEBASE_A', 'CODEBASE_B']);

function normalizeAnchor(raw: any, fallbackCb: 'A' | 'B' = 'A') {
  const cb = String(raw?.codebase || fallbackCb).toUpperCase() === 'B' ? 'B' : 'A';
  const lineStart = Math.max(1, Math.floor(Number(raw?.lineStart) || 1));
  const lineEnd = Math.max(lineStart, Math.floor(Number(raw?.lineEnd) || lineStart));
  return {
    codebase: cb,
    file: String(raw?.file || 'unknown'),
    lineStart,
    lineEnd,
    symbol: String(raw?.symbol || 'unknown'),
    quote: String(raw?.quote || '').slice(0, 600),
  };
}

function normalizeContract(raw: any, codebase: 'A' | 'B') {
  const conf = String(raw?.confidence || 'MEDIUM').toUpperCase();
  const anchors = Array.isArray(raw?.anchors)
    ? raw.anchors.filter((a: any) => a && typeof a === 'object').map((a: any) => normalizeAnchor(a, codebase))
    : [];
  const mappedSymbols = Array.isArray(raw?.mappedSymbols)
    ? raw.mappedSymbols.map((s: any) => String(s)).filter(Boolean)
    : [];
  return {
    codebase,
    implementationPresent: Boolean(raw?.implementationPresent ?? mappedSymbols.length > 0),
    mappedSymbols,
    thresholdsAndUnits: String(raw?.thresholdsAndUnits || 'None specified'),
    errorAndNanHandling: String(raw?.errorAndNanHandling || 'None specified'),
    stateTransitions: String(raw?.stateTransitions || 'None specified'),
    confidence: VALID_CONFIDENCES.has(conf) ? conf : 'MEDIUM',
    anchors,
  };
}

function normalizeDriftAnalysisResult(raw: any) {
  const pickAlign = (v: unknown) => {
    const s = String(v || 'PARTIAL').toUpperCase();
    return VALID_ALIGNMENTS.has(s) ? s : 'PARTIAL';
  };
  const findings = Array.isArray(raw?.findings)
    ? raw.findings
        .filter((f: any) => f && typeof f === 'object')
        .map((f: any, idx: number) => {
          const cat = String(f.category || 'SPEC_CONTRACT_DRIFT').toUpperCase();
          const sev = String(f.severity || 'MEDIUM').toUpperCase();
          const cmp = String(f.comparison || 'A_VS_B').toUpperCase();
          return {
            id: String(f.id || `F-${idx + 1}`),
            category: VALID_CATEGORIES.has(cat) ? cat : 'SPEC_CONTRACT_DRIFT',
            severity: VALID_SEVERITIES.has(sev) ? sev : 'MEDIUM',
            comparison: VALID_COMPARISONS.has(cmp) ? cmp : 'A_VS_B',
            title: String(f.title || 'Detected discrepancy'),
            explanation: String(f.explanation || ''),
            ...(f.specClauseText ? { specClauseText: String(f.specClauseText) } : {}),
            anchors: Array.isArray(f.anchors)
              ? f.anchors
                  .filter((a: any) => a && typeof a === 'object')
                  .map((a: any) => normalizeAnchor(a))
              : [],
          };
        })
    : [];

  return {
    specSummary: String(raw?.specSummary || ''),
    specVsA: pickAlign(raw?.specVsA),
    specVsB: pickAlign(raw?.specVsB),
    aVsB: pickAlign(raw?.aVsB),
    contractA: normalizeContract(raw?.contractA, 'A'),
    contractB: normalizeContract(raw?.contractB, 'B'),
    findings,
    traceTagIssues: Array.isArray(raw?.traceTagIssues)
      ? raw.traceTagIssues.map((s: any) => String(s)).filter(Boolean)
      : [],
    recommendedAction: String(raw?.recommendedAction || ''),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, defaultModel: DEFAULT_GEMINI_MODEL });
  });

  app.get('/api/providers', (_req, res) => {
    const providers = PROVIDER_REGISTRY.map((spec) => {
      const resolved = resolveProviderEndpoint(spec);
      return {
        id: spec.id,
        name: spec.name,
        protocol: spec.protocol,
        configured: resolved.configured,
        requiredEnvVar: spec.requiredEnvVar,
        optionalUrlEnvVar: spec.optionalUrlEnvVar,
        defaultModel: spec.defaultModel,
        presetModels: spec.presetModels,
        allowCustomModel: spec.allowCustomModel,
        endpointDisplay: resolved.endpointDisplay,
      };
    });
    res.json({ providers });
  });

  app.post('/api/providers/test', async (req, res) => {
    const started = Date.now();
    try {
      const { providerId, model, thinkingLevel, temperature } = req.body || {};
      const { provider, model: usedModel } = await runStructuredVerification({
        providerId,
        model,
        thinkingLevel: thinkingLevel || 'low',
        temperature,
        systemInstruction: 'Return JSON confirming readiness.',
        prompt: 'Respond with {"status":"ok"}.',
        schemaName: 'provider_health_ping',
        schema: {
          type: 'object',
          properties: {
            status: { type: 'string' },
          },
          required: ['status'],
        },
      });
      return res.json({
        ok: true,
        provider,
        model: usedModel,
        latencyMs: Date.now() - started,
      });
    } catch (err: any) {
      const status = err?.status || err?.statusCode || 500;
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        ok: false,
        error: err?.message || 'Connection test failed.',
      });
    }
  });

  const buildRequirementVerificationPrompt = (
    requirement: any,
    codebaseA: any,
    codebaseB: any
  ): string => {
    const formatCodebasePrompt = (label: string, ctx: any) => {
      if (!ctx) return `${label}: NOT PROVIDED`;
      const tags =
        Array.isArray(ctx.reqTagMatches) && ctx.reqTagMatches.length > 0
          ? ctx.reqTagMatches
              .map(
                (t: any) =>
                  `  - @req ${t.reqId} at ${t.file}:${t.line} (symbol: ${t.symbolName || 'unknown'}) -> ${t.rawLine}`
              )
              .join('\n')
          : '  (none)';

      const files = (ctx.filesPayload || [])
        .map(
          (f: any) =>
            `--- FILE: ${f.path} ---\n${f.numberedContent}\n--- END FILE: ${f.path} ---`
        )
        .join('\n\n');

      return `=== ${label} (${ctx.label || label}) ===
@req tags found across codebase:
${tags}

Graphify directed call-graph summary:
${ctx.graphSummary || 'None'}

Line-numbered source files (line numbers are 1-indexed):
${files || '(no source files provided)'}`;
    };

    const clausesList = (requirement.clauses || [])
      .map((c: any) => `  - [${c.clauseId}] (hash: ${c.rowHash}): ${c.text}`)
      .join('\n');

    return `Perform an independent 3-way semantic traceability and drift verification for the following DOORS requirement against Codebase A and Codebase B.

=== DOORS REQUIREMENT ===
Object ID: ${requirement.objectId}
Kind: ${requirement.kind}
Status: ${requirement.status}
Section Path: ${requirement.sectionPath}
Full Text: ${requirement.text}
Atomic Clauses:
${clausesList || '  (none)'}

${formatCodebasePrompt('CODEBASE A', codebaseA)}

${formatCodebasePrompt('CODEBASE B', codebaseB)}

=== VERIFICATION INSTRUCTIONS ===
1. Map the requirement to implementing functions in Codebase A and Codebase B INDEPENDENTLY. Do not assume Codebase B matches Codebase A.
2. For each codebase, extract its concrete behavioral contract:
   - Exact numerical thresholds, comparison operators (> vs >=), and physical units.
   - NaN / Infinity / invalid input / error handling behavior.
   - State transitions, latching, and reset conditions.
   - Anchor EVERY claim to exact 1-indexed file:lineStart-lineEnd quotes verbatim from the line-numbered source above.
3. Classify every detected discrepancy using ONLY these 5 categories:
   - SPEC_GAP: A normative clause is missing/unimplemented in a codebase.
   - SPEC_CONTRACT_DRIFT: Code implements the feature but violates numeric thresholds, operators, units, NaN/error rules, or latching/state transition rules stated in the DOORS spec.
   - CROSS_IMPL_SEMANTIC_DRIFT: Codebase A and Codebase B diverge in behavior (thresholds, edge cases, state resets, fault handling) even if both attempt the requirement.
   - PHANTOM_BEHAVIOR: Code connected to the mapped functions introduces undocumented/unauthorized behavior (e.g. interlock bypasses, silent overrides) not permitted by the spec.
   - TRACE_TAG_DRIFT: An @req tag is misplaced on the wrong function, missing on a mapped function, or points to a DEPRECATED requirement.
4. Set specVsA, specVsB, and aVsB accurately:
   - ALIGNED: Fully satisfies all clauses / implementations match semantically.
   - PARTIAL: Partially satisfied or minor trace-tag-only discrepancy.
   - DRIFT: Concrete contract or semantic divergence detected.
   - GAP: Requirement is missing / unimplemented.
5. Keep quotes concise (1-4 exact lines copied verbatim from the provided source, without the line number prefix).`;
  };

  app.post('/api/analyze-requirement', async (req, res) => {
    try {
      const {
        requirement,
        codebaseA,
        codebaseB,
        providerId,
        model,
        thinkingLevel,
        temperature,
        customInstructions,
      } = req.body || {};
      if (!requirement || !requirement.objectId) {
        return res.status(400).json({ error: 'Missing requirement payload.' });
      }

      const prompt = buildRequirementVerificationPrompt(requirement, codebaseA, codebaseB);
      const extraRules =
        typeof customInstructions === 'string' && customInstructions.trim().length > 0
          ? `\n\nADDITIONAL DOMAIN VERIFICATION RULES:\n${customInstructions.trim().slice(0, 1500)}`
          : '';

      const { provider, model: usedModel, result } = await runStructuredVerification({
        providerId,
        model,
        thinkingLevel,
        temperature,
        systemInstruction:
          'You are a safety-critical systems verification engineer performing DOORS requirement-to-codebase 3-way semantic traceability and drift detection. Be strictly factual, cite exact file paths and 1-indexed line numbers from the provided sources, and never invent symbols or line numbers.' +
          extraRules,
        prompt,
        schemaName: 'three_way_drift_analysis',
        schema: DRIFT_ANALYSIS_RESPONSE_SCHEMA,
      });

      return res.json({
        reqId: requirement.objectId,
        sectionPath: requirement.sectionPath,
        analyzedAt: new Date().toISOString(),
        provider,
        model: usedModel,
        ...normalizeDriftAnalysisResult(result),
      });
    } catch (err: any) {
      console.error('Error in /api/analyze-requirement:', err);
      const status = err?.status || err?.statusCode || 500;
      const msg =
        err?.message || 'Failed to complete semantic drift analysis.';
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: msg,
      });
    }
  });

  app.post('/api/analyze-requirement-tiered', async (req, res) => {
    const {
      requirement,
      codebaseA,
      codebaseB,
      workspaceA,
      workspaceB,
      providerId,
      model,
      verificationMode = 'tiered-parallel',
      triageModel,
      escalationModel,
      extractorModel,
      scoutModel,
      adjudicatorModel,
      escalateOnDrift = true,
      maxAgentRounds = 4,
      thinkingLevel,
      temperature,
      customInstructions,
    } = req.body || {};

    if (!requirement || !requirement.objectId) {
      return res.status(400).json({ error: 'Missing requirement payload.' });
    }

    const requestedProviderId = (providerId || 'gemini').trim();
    const spec = PROVIDER_REGISTRY.find((p) => p.id === requestedProviderId);
    if (!spec) {
      return res.status(400).json({ error: `Unsupported provider "${requestedProviderId}".` });
    }
    const resolvedEndpoint = resolveProviderEndpoint(spec);
    if (!resolvedEndpoint.configured || !resolvedEndpoint.apiKey) {
      const extra =
        spec.id === 'custom-openai' && !resolvedEndpoint.baseUrl
          ? ` and ${spec.optionalUrlEnvVar}`
          : '';
      return res.status(400).json({
        error: `${spec.name} is not configured on the server. Add ${spec.requiredEnvVar}${extra} in Settings > Secrets.`,
      });
    }

    const pickModel = (requested: string | undefined, fallback: string) => {
      const candidate = (requested || '').trim();
      if (!candidate || !MODEL_NAME_REGEX.test(candidate)) return fallback;
      if (!spec.allowCustomModel && !spec.presetModels.includes(candidate)) return fallback;
      return candidate;
    };

    const mode: 'tiered-parallel' | 'strict-parallel' =
      verificationMode === 'strict-parallel' ? 'strict-parallel' : 'tiered-parallel';

    const resolvedTriageModel =
      spec.protocol === 'gemini'
        ? pickModel(triageModel, 'gemini-3.5-flash-lite')
        : pickModel(triageModel, pickModel(model, spec.defaultModel));

    const resolvedExtractorModel =
      spec.protocol === 'gemini'
        ? pickModel(extractorModel, 'gemini-3.5-flash-lite')
        : pickModel(extractorModel, pickModel(triageModel || model, spec.defaultModel));

    const resolvedScoutModel =
      spec.protocol === 'gemini'
        ? pickModel(scoutModel, 'gemini-3.5-flash-lite')
        : pickModel(scoutModel, pickModel(triageModel || model, spec.defaultModel));

    const resolvedAdjudicatorModel =
      spec.protocol === 'gemini'
        ? pickModel(adjudicatorModel || escalationModel, pickModel(model, 'gemini-4-neon'))
        : pickModel(adjudicatorModel || escalationModel, pickModel(model, spec.defaultModel));

    const safeMaxRounds = Math.max(1, Math.min(6, Math.floor(Number(maxAgentRounds) || 4)));
    const scoutMaxRounds = Math.max(1, Math.min(2, safeMaxRounds));

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 8000);
    req.on('close', () => clearInterval(keepaliveTimer));

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    type AgentId = 'agentA' | 'agentB' | 'scout' | 'adjudicator';
    type RecordedStep = {
      stepIndex: number;
      round: number;
      agentId: AgentId;
      toolName: 'search_symbols' | 'get_graph_neighborhood' | 'read_code_slice' | 'list_codebase_files';
      codebase?: 'A' | 'B';
      args: Record<string, unknown>;
      status: 'running' | 'done' | 'error';
      summary?: string;
      preview?: string;
      durationMs?: number;
      jumpTarget?: {
        codebase: 'A' | 'B';
        file: string;
        lineStart: number;
        lineEnd?: number;
        symbol?: string;
      };
    };

    type LaneRecord = {
      agentId: AgentId;
      label: string;
      scope: string;
      status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
      provider?: string;
      model: string;
      durationMs?: number;
      roundsUsed: number;
      maxRounds: number;
      summary?: string;
      error?: string;
      toolSteps: RecordedStep[];
    };

    const makeLaneMap = (initialStatus: 'pending' | 'skipped'): Record<AgentId, LaneRecord> => ({
      agentA: {
        agentId: 'agentA',
        label: 'Codebase A Agent',
        scope: 'Blinded to B · Tools A',
        status: initialStatus,
        model: resolvedExtractorModel,
        roundsUsed: 0,
        maxRounds: safeMaxRounds,
        toolSteps: [],
      },
      agentB: {
        agentId: 'agentB',
        label: 'Codebase B Agent',
        scope: 'Blinded to A · Tools B',
        status: initialStatus,
        model: resolvedExtractorModel,
        roundsUsed: 0,
        maxRounds: safeMaxRounds,
        toolSteps: [],
      },
      scout: {
        agentId: 'scout',
        label: 'Graph & Tag Scout',
        scope: 'Graphs A/B · @req & Phantom',
        status: initialStatus,
        model: resolvedScoutModel,
        roundsUsed: 0,
        maxRounds: scoutMaxRounds,
        toolSteps: [],
      },
      adjudicator: {
        agentId: 'adjudicator',
        label: 'Adjudicator',
        scope: 'Blinded Contract Diff',
        status: initialStatus,
        model: resolvedAdjudicatorModel,
        roundsUsed: 0,
        maxRounds: 1,
        toolSteps: [],
      },
    });

    try {
      const basePrompt = buildRequirementVerificationPrompt(requirement, codebaseA, codebaseB);
      const extraRules =
        typeof customInstructions === 'string' && customInstructions.trim().length > 0
          ? `\n\nADDITIONAL DOMAIN VERIFICATION RULES:\n${customInstructions.trim().slice(0, 1500)}`
          : '';
      const baseSystemInstruction =
        'You are a safety-critical systems verification engineer performing DOORS requirement-to-codebase 3-way semantic traceability and drift detection. Be strictly factual, cite exact file paths and 1-indexed line numbers from the provided sources, and never invent symbols or line numbers.' +
        extraRules;

      let t1Call: { provider: string; model: string; result: any } | null = null;
      let t1Res: any = null;
      let t1FindingsCount = 0;
      let escalationReasons: string[] = [];
      let tier1Trace: {
        status: 'pending' | 'running' | 'done' | 'skipped';
        provider?: string;
        model: string;
        durationMs?: number;
        specVsA?: string;
        specVsB?: string;
        aVsB?: string;
        confidenceA?: string;
        confidenceB?: string;
        findingsCount?: number;
      } = {
        status: 'skipped',
        model: resolvedTriageModel,
      };

      // === STAGE 1 (Hybrid Mode): Tier 1 Fast Triage ===
      if (mode === 'tiered-parallel') {
        const t1Start = Date.now();
        sendEvent({
          type: 'tier1_start',
          reqId: requirement.objectId,
          mode,
          provider: spec.name,
          model: resolvedTriageModel,
          escalationModel: resolvedAdjudicatorModel,
          extractorModel: resolvedExtractorModel,
          scoutModel: resolvedScoutModel,
          adjudicatorModel: resolvedAdjudicatorModel,
          maxRounds: safeMaxRounds,
        });

        t1Call = await runStructuredVerification({
          providerId: spec.id,
          model: resolvedTriageModel,
          thinkingLevel: 'low',
          temperature,
          systemInstruction: baseSystemInstruction,
          prompt: basePrompt,
          schemaName: 'three_way_drift_analysis_triage',
          schema: DRIFT_ANALYSIS_RESPONSE_SCHEMA,
        });

        const t1DurationMs = Math.max(1, Date.now() - t1Start);
        t1Res = normalizeDriftAnalysisResult(t1Call.result);
        t1FindingsCount = t1Res.findings.length;

        if (t1Res.specVsA === 'GAP') {
          escalationReasons.push('Codebase A reported GAP — blinded Agent A verifying repo');
        }
        if (t1Res.specVsB === 'GAP') {
          escalationReasons.push('Codebase B reported GAP — blinded Agent B verifying repo');
        }
        if (t1Res.contractA?.confidence === 'LOW') {
          escalationReasons.push('Codebase A confidence is LOW');
        }
        if (t1Res.contractB?.confidence === 'LOW') {
          escalationReasons.push('Codebase B confidence is LOW');
        }
        if (escalateOnDrift !== false) {
          const drifted: string[] = [];
          if (t1Res.specVsA === 'DRIFT') drifted.push('Spec↔A');
          if (t1Res.specVsB === 'DRIFT') drifted.push('Spec↔B');
          if (t1Res.aVsB === 'DRIFT') drifted.push('A↔B');
          if (drifted.length > 0) {
            escalationReasons.push(`DRIFT flagged (${drifted.join(', ')}) — parallel blinded check`);
          } else if (
            (t1Res.specVsA === 'PARTIAL' ||
              t1Res.specVsB === 'PARTIAL' ||
              t1Res.aVsB === 'PARTIAL') &&
            t1FindingsCount > 0
          ) {
            escalationReasons.push('PARTIAL alignment with findings — parallel specialist audit');
          }
        }

        const shouldEscalate = escalationReasons.length > 0;

        tier1Trace = {
          status: 'done',
          provider: t1Call.provider,
          model: t1Call.model,
          durationMs: t1DurationMs,
          specVsA: t1Res.specVsA,
          specVsB: t1Res.specVsB,
          aVsB: t1Res.aVsB,
          confidenceA: t1Res.contractA?.confidence,
          confidenceB: t1Res.contractB?.confidence,
          findingsCount: t1FindingsCount,
        };

        sendEvent({
          type: 'tier1_complete',
          reqId: requirement.objectId,
          provider: t1Call.provider,
          model: t1Call.model,
          durationMs: t1DurationMs,
          specVsA: t1Res.specVsA,
          specVsB: t1Res.specVsB,
          aVsB: t1Res.aVsB,
          confidenceA: t1Res.contractA?.confidence,
          confidenceB: t1Res.contractB?.confidence,
          findingsCount: t1FindingsCount,
          escalated: shouldEscalate,
          escalationReasons,
        });

        if (!shouldEscalate) {
          const escalationTrace = {
            enabled: true,
            mode,
            stage: 'complete' as const,
            tier1: tier1Trace,
            escalated: false,
            escalationReasons: [],
            parallelAgents: makeLaneMap('skipped'),
            tier2: {
              status: 'skipped' as const,
              model: resolvedAdjudicatorModel,
              roundsUsed: 0,
              maxRounds: safeMaxRounds,
              toolSteps: [],
            },
          };

          sendEvent({
            type: 'final',
            result: {
              reqId: requirement.objectId,
              sectionPath: requirement.sectionPath,
              analyzedAt: new Date().toISOString(),
              provider: t1Call.provider,
              model: t1Call.model,
              ...t1Res,
              escalationTrace,
            },
          });
          res.end();
          return;
        }
      } else {
        escalationReasons = ['Strict Blinded Parallel Mode — immediate 3-way specialist fan-out'];
      }

      // === STAGE 2: Parallel Multi-Agent Fan-Out (Agent A || Agent B || Graph & Tag Scout) ===
      const parallelStart = Date.now();
      const lanes = makeLaneMap('pending');
      const allFlattenedSteps: RecordedStep[] = [];
      let globalStepCounter = 0;
      const sharedToolMemo = new Map<string, ToolExecutionOutcome>();

      const workspace: {
        A?: WorkspaceCodebaseIndex | null;
        B?: WorkspaceCodebaseIndex | null;
      } = {
        A: workspaceA || null,
        B: workspaceB || null,
      };

      sendEvent({
        type: 'parallel_fanout_start',
        reqId: requirement.objectId,
        mode,
        escalationReasons,
        lanes: {
          agentA: { ...lanes.agentA },
          agentB: { ...lanes.agentB },
          scout: { ...lanes.scout },
          adjudicator: { ...lanes.adjudicator },
        },
      });

      const formatSingleCodebaseSlice = (label: string, ctx: any) => {
        if (!ctx) return `${label}: NOT LOADED`;
        const tags =
          Array.isArray(ctx.reqTagMatches) && ctx.reqTagMatches.length > 0
            ? ctx.reqTagMatches
                .map((t: any) => `  - @req ${t.reqId} at ${t.file}:${t.line} (${t.symbolName || '?'})`)
                .join('\n')
            : '  (none)';
        const files = (ctx.filesPayload || [])
          .map((f: any) => `--- FILE: ${f.path} ---\n${f.numberedContent}\n--- END FILE ---`)
          .join('\n\n');
        return `=== ${label} (${ctx.label || label}) ===\n@req tags:\n${tags}\n\nGraphify call summary:\n${ctx.graphSummary || 'None'}\n\nInitial slices:\n${files || '(none)'}`;
      };

      const clausesText = (requirement.clauses || [])
        .map((c: any) => `  - [${c.clauseId}] ${c.text}`)
        .join('\n');

      const summarizeNotes = (notes: string, fallback: string) => {
        const clean = notes
          .replace(/[#*`]+/g, '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)[0];
        return clean ? clean.slice(0, 140) : fallback;
      };

      const runSpecialistLane = async (params: {
        agentId: 'agentA' | 'agentB' | 'scout';
        modelName: string;
        maxRounds: number;
        allowedCodebases: Array<'A' | 'B'>;
        scopedWorkspace: { A?: WorkspaceCodebaseIndex | null; B?: WorkspaceCodebaseIndex | null };
        systemInstruction: string;
        investigationPrompt: string;
        skipReason?: string;
      }): Promise<{ notes: string; evidenceLog: string[]; usedModel: string }> => {
        const lane = lanes[params.agentId];
        if (params.skipReason) {
          lane.status = 'skipped';
          lane.summary = params.skipReason;
          sendEvent({
            type: 'agent_complete',
            reqId: requirement.objectId,
            agentId: params.agentId,
            status: 'skipped',
            model: lane.model,
            durationMs: 0,
            roundsUsed: 0,
            summary: params.skipReason,
          });
          return { notes: params.skipReason, evidenceLog: [], usedModel: lane.model };
        }

        const startedAt = Date.now();
        lane.status = 'running';
        lane.model = params.modelName;
        sendEvent({
          type: 'agent_start',
          reqId: requirement.objectId,
          agentId: params.agentId,
          provider: spec.name,
          model: params.modelName,
          maxRounds: params.maxRounds,
        });

        try {
          const loop = await runTier2InvestigationLoop({
            ai: spec.protocol === 'gemini' ? getGeminiClient() : null,
            protocol: spec.protocol,
            providerName: spec.name,
            model: params.modelName,
            baseUrl: resolvedEndpoint.baseUrl,
            apiKey: resolvedEndpoint.apiKey,
            thinkingLevel: 'low',
            temperature,
            systemInstruction: params.systemInstruction,
            investigationPrompt: params.investigationPrompt,
            workspace: params.scopedWorkspace,
            maxRounds: params.maxRounds,
            toolDeclarations: getScopedAgentToolDeclarations(params.allowedCodebases),
            toolMemo: sharedToolMemo,
            onToolCall: (ev) => {
              globalStepCounter += 1;
              const stepIdx = globalStepCounter;
              const rec: RecordedStep = {
                stepIndex: stepIdx,
                round: ev.round,
                agentId: params.agentId,
                toolName: ev.toolName,
                codebase: ev.codebase,
                args: ev.args,
                status: 'running',
              };
              lane.roundsUsed = Math.max(lane.roundsUsed, ev.round);
              lane.toolSteps.push(rec);
              allFlattenedSteps.push(rec);
              sendEvent({
                type: 'agent_tool_call',
                reqId: requirement.objectId,
                agentId: params.agentId,
                stepIndex: stepIdx,
                round: ev.round,
                toolName: ev.toolName,
                codebase: ev.codebase,
                args: ev.args,
              });
            },
            onToolResult: (ev) => {
              // Match the latest running step in this lane (each lane executes tool calls sequentially)
              const rec = [...lane.toolSteps]
                .reverse()
                .find((s) => s.status === 'running' && s.toolName === ev.toolName);
              if (rec) {
                rec.status = 'done';
                rec.summary = ev.summary;
                rec.preview = ev.preview;
                rec.durationMs = ev.durationMs;
                rec.jumpTarget = ev.jumpTarget;
                sendEvent({
                  type: 'agent_tool_result',
                  reqId: requirement.objectId,
                  agentId: params.agentId,
                  stepIndex: rec.stepIndex,
                  round: rec.round,
                  toolName: ev.toolName,
                  codebase: ev.codebase,
                  summary: ev.summary,
                  preview: ev.preview,
                  durationMs: ev.durationMs,
                  jumpTarget: ev.jumpTarget,
                });
              }
            },
          });

          const dur = Math.max(1, Date.now() - startedAt);
          lane.status = 'done';
          lane.provider = loop.usedProvider;
          lane.model = loop.usedModel;
          lane.durationMs = dur;
          lane.roundsUsed = loop.roundsUsed;
          lane.summary = summarizeNotes(
            loop.agentNotes,
            `Completed ${lane.toolSteps.length} workspace ${lane.toolSteps.length === 1 ? 'lookup' : 'lookups'} in ${loop.roundsUsed} round(s).`
          );

          sendEvent({
            type: 'agent_complete',
            reqId: requirement.objectId,
            agentId: params.agentId,
            status: 'done',
            provider: loop.usedProvider,
            model: loop.usedModel,
            durationMs: dur,
            roundsUsed: loop.roundsUsed,
            summary: lane.summary,
          });

          return {
            notes: loop.agentNotes,
            evidenceLog: loop.evidenceLog,
            usedModel: loop.usedModel,
          };
        } catch (laneErr: any) {
          const dur = Math.max(1, Date.now() - startedAt);
          const errMsg = String(laneErr?.message || 'Specialist agent failed.').slice(0, 200);
          lane.status = 'error';
          lane.durationMs = dur;
          lane.error = errMsg;
          lane.summary = `Lane error: ${errMsg}`;
          sendEvent({
            type: 'agent_error',
            reqId: requirement.objectId,
            agentId: params.agentId,
            durationMs: dur,
            error: errMsg,
          });
          return {
            notes: `(Agent encountered transient error: ${errMsg})`,
            evidenceLog: [],
            usedModel: params.modelName,
          };
        }
      };

      const promptA = `You are the BLINDED Codebase A Contract Extraction Agent. You have NO access to Codebase B.
Independently extract Codebase A's exact behavioral contract for this DOORS requirement:

=== DOORS REQUIREMENT ===
${requirement.objectId} (${requirement.kind}, ${requirement.sectionPath}): ${requirement.text}
Clauses:
${clausesText || '  (none)'}

${formatSingleCodebaseSlice('CODEBASE A', codebaseA)}

INSTRUCTIONS:
1. Use search_symbols, get_graph_neighborhood, read_code_slice, or list_codebase_files on Codebase A to verify whether the requirement is implemented, drifted, or truly missing (GAP).
2. Extract exact thresholds, operators (> vs >=), units, NaN/error checks, state transitions, and exact 1-indexed file:lineStart-lineEnd anchors.
3. Make 1-3 surgical tool calls (max ${safeMaxRounds} rounds), then return a concise structured bullet summary of Codebase A's verified behavior.`;

      const promptB = `You are the BLINDED Codebase B Contract Extraction Agent. You have NO access to Codebase A.
Independently extract Codebase B's exact behavioral contract for this DOORS requirement:

=== DOORS REQUIREMENT ===
${requirement.objectId} (${requirement.kind}, ${requirement.sectionPath}): ${requirement.text}
Clauses:
${clausesText || '  (none)'}

${formatSingleCodebaseSlice('CODEBASE B', codebaseB)}

INSTRUCTIONS:
1. Use search_symbols, get_graph_neighborhood, read_code_slice, or list_codebase_files on Codebase B to verify whether the requirement is implemented, drifted, or truly missing (GAP).
2. Extract exact thresholds, operators (> vs >=), units, NaN/error checks, state transitions, and exact 1-indexed file:lineStart-lineEnd anchors.
3. Make 1-3 surgical tool calls (max ${safeMaxRounds} rounds), then return a concise structured bullet summary of Codebase B's verified behavior.`;

      const scoutTagsA = (codebaseA?.reqTagMatches || [])
        .map((t: any) => `  - A: @req ${t.reqId} at ${t.file}:${t.line} (${t.symbolName || '?'})`)
        .join('\n');
      const scoutTagsB = (codebaseB?.reqTagMatches || [])
        .map((t: any) => `  - B: @req ${t.reqId} at ${t.file}:${t.line} (${t.symbolName || '?'})`)
        .join('\n');

      const promptScout = `You are the Graph & Tag Scout auditing structural call graphs and @req traceability for this DOORS requirement.

=== DOORS REQUIREMENT ===
${requirement.objectId} (${requirement.kind}, Status: ${requirement.status}, ${requirement.sectionPath})
Text: ${requirement.text}

=== @req TAGS ===
${scoutTagsA || '  - A: (none)'}
${scoutTagsB || '  - B: (none)'}

=== GRAPHIFY CALL SUMMARIES ===
Codebase A: ${codebaseA?.graphSummary || 'None'}
Codebase B: ${codebaseB?.graphSummary || 'None'}

INSTRUCTIONS:
1. Focus ONLY on structural integrity: TRACE_TAG_DRIFT (missing, misplaced, or deprecated @req tags) and PHANTOM_BEHAVIOR (undocumented overrides, bypass callers/callees, or AMBIGUOUS/INFERRED edges attached to candidate symbols).
2. Make 1-2 targeted get_graph_neighborhood or search_symbols calls (max ${scoutMaxRounds} rounds) to verify callers/callees, then report concise findings with file:line citations.`;

      // Launch all 3 specialist agents concurrently!
      const [resA, resB, resScout] = await Promise.all([
        runSpecialistLane({
          agentId: 'agentA',
          modelName: resolvedExtractorModel,
          maxRounds: safeMaxRounds,
          allowedCodebases: ['A'],
          scopedWorkspace: { A: workspace.A, B: null },
          systemInstruction:
            'You are a blinded Codebase A verification specialist. Inspect ONLY Codebase A using your tools and cite exact 1-indexed file:line numbers.' +
            extraRules,
          investigationPrompt: promptA,
          skipReason: !codebaseA && !workspace.A ? 'Codebase A not loaded' : undefined,
        }),
        runSpecialistLane({
          agentId: 'agentB',
          modelName: resolvedExtractorModel,
          maxRounds: safeMaxRounds,
          allowedCodebases: ['B'],
          scopedWorkspace: { A: null, B: workspace.B },
          systemInstruction:
            'You are a blinded Codebase B verification specialist. Inspect ONLY Codebase B using your tools and cite exact 1-indexed file:line numbers.' +
            extraRules,
          investigationPrompt: promptB,
          skipReason: !codebaseB && !workspace.B ? 'Codebase B not loaded' : undefined,
        }),
        runSpecialistLane({
          agentId: 'scout',
          modelName: resolvedScoutModel,
          maxRounds: scoutMaxRounds,
          allowedCodebases: ['A', 'B'],
          scopedWorkspace: workspace,
          systemInstruction:
            'You are a Graphify call-graph and @req traceability scout hunting for TRACE_TAG_DRIFT and PHANTOM_BEHAVIOR across Codebase A and B.' +
            extraRules,
          investigationPrompt: promptScout,
          skipReason: !workspace.A && !workspace.B ? 'No workspace graphs loaded' : undefined,
        }),
      ]);

      // === STAGE 3: Converging Adjudicator Agent ===
      const adjStart = Date.now();
      lanes.adjudicator.status = 'running';
      lanes.adjudicator.roundsUsed = 1;
      sendEvent({
        type: 'agent_start',
        reqId: requirement.objectId,
        agentId: 'adjudicator',
        provider: spec.name,
        model: resolvedAdjudicatorModel,
        maxRounds: 1,
      });

      const adjudicatorPrompt = `${basePrompt}

${
  t1Res
    ? `=== TIER 1 FAST TRIAGE SUMMARY ===
Spec vs A: ${t1Res.specVsA} | Spec vs B: ${t1Res.specVsB} | A vs B: ${t1Res.aVsB}
Escalation Triggers: ${escalationReasons.join('; ')}
`
    : ''
}
=== BLINDED CODEBASE A AGENT REPORT (${lanes.agentA.toolSteps.length} tool calls) ===
${resA.notes || '(no notes)'}
${resA.evidenceLog.length > 0 ? `\nVerified Tool Evidence (A):\n${resA.evidenceLog.join('\n\n')}` : ''}

=== BLINDED CODEBASE B AGENT REPORT (${lanes.agentB.toolSteps.length} tool calls) ===
${resB.notes || '(no notes)'}
${resB.evidenceLog.length > 0 ? `\nVerified Tool Evidence (B):\n${resB.evidenceLog.join('\n\n')}` : ''}

=== GRAPH & TAG SCOUT REPORT (${lanes.scout.toolSteps.length} tool calls) ===
${resScout.notes || '(no notes)'}
${resScout.evidenceLog.length > 0 ? `\nVerified Graph/Tag Evidence:\n${resScout.evidenceLog.join('\n\n')}` : ''}

=== ADJUDICATION INSTRUCTIONS ===
Reconcile the independent blinded Codebase A report, blinded Codebase B report, and Graph & Tag Scout report against the DOORS requirement clauses.
Output the FINAL authoritative 3-way semantic drift JSON strictly following the schema. Correct any Tier 1 false positives or false GAPs where specialist tool evidence proved otherwise.`;

      let adjCall: { provider: string; model: string; result: any };
      let synthesisFellBackToT1 = false;
      try {
        adjCall = await runStructuredVerification({
          providerId: spec.id,
          model: resolvedAdjudicatorModel,
          thinkingLevel: thinkingLevel || 'medium',
          temperature,
          systemInstruction: baseSystemInstruction,
          prompt: adjudicatorPrompt,
          schemaName: 'three_way_drift_analysis_adjudicated',
          schema: DRIFT_ANALYSIS_RESPONSE_SCHEMA,
        });
      } catch (adjErr: any) {
        if (t1Res && t1Call) {
          console.warn(
            `[Adjudicator fallback] Retaining Tier 1 verdict + ${allFlattenedSteps.length} specialist tool traces after upstream error:`,
            adjErr?.message
          );
          synthesisFellBackToT1 = true;
          adjCall = {
            provider: `${t1Call.provider} (T1 fallback)`,
            model: t1Call.model,
            result: {
              ...t1Res,
              recommendedAction: `${t1Res.recommendedAction ? `${t1Res.recommendedAction} ` : ''}(Note: Parallel specialist tool traces completed, but final Adjudicator synthesis encountered temporary upstream load and retained the verified Tier 1 verdict.)`,
            },
          };
        } else {
          throw adjErr;
        }
      }

      const adjDurationMs = Math.max(1, Date.now() - adjStart);
      const totalParallelDurationMs = Math.max(1, Date.now() - parallelStart);
      const finalParsed = synthesisFellBackToT1
        ? adjCall.result
        : normalizeDriftAnalysisResult(adjCall.result);
      const finalFindingsCount = finalParsed.findings.length;
      const verdictChanged = Boolean(
        t1Res &&
          (finalParsed.specVsA !== t1Res.specVsA ||
            finalParsed.specVsB !== t1Res.specVsB ||
            finalParsed.aVsB !== t1Res.aVsB ||
            finalFindingsCount !== t1FindingsCount)
      );

      lanes.adjudicator.status = 'done';
      lanes.adjudicator.provider = adjCall.provider;
      lanes.adjudicator.model = adjCall.model;
      lanes.adjudicator.durationMs = adjDurationMs;
      lanes.adjudicator.summary = `A: ${finalParsed.specVsA} · B: ${finalParsed.specVsB} · A↔B: ${finalParsed.aVsB} (${finalFindingsCount} ${finalFindingsCount === 1 ? 'finding' : 'findings'})`;

      sendEvent({
        type: 'agent_complete',
        reqId: requirement.objectId,
        agentId: 'adjudicator',
        status: 'done',
        provider: adjCall.provider,
        model: adjCall.model,
        durationMs: adjDurationMs,
        roundsUsed: 1,
        verdictChanged,
        summary: lanes.adjudicator.summary,
      });

      const maxLaneRounds = Math.max(
        lanes.agentA.roundsUsed,
        lanes.agentB.roundsUsed,
        lanes.scout.roundsUsed,
        1
      );

      const escalationTrace = {
        enabled: true,
        mode,
        stage: 'complete' as const,
        tier1: tier1Trace,
        escalated: true,
        escalationReasons,
        parallelAgents: lanes,
        tier2: {
          status: 'done' as const,
          provider: adjCall.provider,
          model: adjCall.model,
          durationMs: totalParallelDurationMs,
          roundsUsed: maxLaneRounds,
          maxRounds: safeMaxRounds,
          verdictChanged,
          toolSteps: allFlattenedSteps,
        },
      };

      sendEvent({
        type: 'tier2_complete',
        reqId: requirement.objectId,
        provider: adjCall.provider,
        model: adjCall.model,
        durationMs: totalParallelDurationMs,
        roundsUsed: maxLaneRounds,
        verdictChanged,
      });

      sendEvent({
        type: 'final',
        result: {
          reqId: requirement.objectId,
          sectionPath: requirement.sectionPath,
          analyzedAt: new Date().toISOString(),
          provider: adjCall.provider,
          model: adjCall.model,
          ...finalParsed,
          escalationTrace,
        },
      });
      res.end();
    } catch (err: any) {
      console.error('Error in /api/analyze-requirement-tiered:', err);
      const msg = err?.message || 'Tiered semantic drift verification failed.';
      sendEvent({
        type: 'error',
        reqId: requirement.objectId,
        error: msg,
      });
      res.end();
    } finally {
      clearInterval(keepaliveTimer);
    }
  });

  app.post('/api/analyze-orphans', async (req, res) => {
    try {
      const {
        specSummary,
        orphans,
        providerId,
        model,
        thinkingLevel,
        temperature,
        customInstructions,
      } = req.body || {};
      if (!Array.isArray(orphans) || orphans.length === 0) {
        return res.json({ assessments: [] });
      }

      const orphanBlock = orphans
        .map(
          (o: any) =>
            `--- ORPHAN: Codebase ${o.codebase} | ${o.nodeId} (${o.file}:${o.lineStart || '?'}-${o.lineEnd || '?'}) ---\n${o.snippet || '(source unavailable)'}`
        )
        .join('\n\n');

      const prompt = `Audit the following unmapped (orphan) functions from Codebase A and Codebase B to distinguish benign internal utilities (e.g., CRC helpers, logging) from dangerous PHANTOM_BEHAVIOR (undocumented interlock bypasses, unauthorized state mutations, hidden overrides, or active legacy deprecated paths).

=== ACTIVE DOORS SPEC SUMMARY ===
${specSummary || 'No spec summary provided.'}

=== ORPHAN FUNCTIONS ===
${orphanBlock}

Return an assessment for every orphan function listed above.`;

      const extraRules =
        typeof customInstructions === 'string' && customInstructions.trim().length > 0
          ? `\n\nADDITIONAL DOMAIN VERIFICATION RULES:\n${customInstructions.trim().slice(0, 1500)}`
          : '';

      const { provider, model: usedModel, result } = await runStructuredVerification({
        providerId,
        model,
        thinkingLevel,
        temperature,
        systemInstruction:
          'You are a safety-critical verification auditor reviewing unmapped functions for undocumented PHANTOM_BEHAVIOR. Anchor findings to exact file paths and 1-indexed line numbers.' +
          extraRules,
        prompt,
        schemaName: 'orphan_phantom_audit',
        schema: ORPHAN_AUDIT_RESPONSE_SCHEMA,
      });

      return res.json({
        provider,
        model: usedModel,
        assessments: Array.isArray(result?.assessments) ? result.assessments : [],
      });
    } catch (err: any) {
      console.error('Error in /api/analyze-orphans:', err);
      const status = err?.status || err?.statusCode || 500;
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: err?.message || 'Failed to run orphan phantom-behavior audit.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Open Spec Harness server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
