import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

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
    presetModels: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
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

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences if an OpenAI-compatible model wrapped JSON in ```json ... ```
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Model response did not contain valid JSON.');
  }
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
    throw new Error(`${spec.name} returned HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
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

    const interactionParams: Record<string, unknown> = {
      model: requestedModel,
      system_instruction: params.systemInstruction,
      input: params.prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
    };

    if (safeThinkingLevel && requestedModel.startsWith('gemini-4')) {
      interactionParams.generation_config = {
        thinking_level: safeThinkingLevel,
      };
    }

    const interaction = await ai.interactions.create(interactionParams as any);

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty response. Please retry the analysis.');
    }
    return {
      provider: spec.name,
      model: requestedModel,
      result: JSON.parse(rawText),
    };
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

      const prompt = `Perform an independent 3-way semantic traceability and drift verification for the following DOORS requirement against Codebase A and Codebase B.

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
        ...result,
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
