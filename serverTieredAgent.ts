import type { GoogleGenAI } from '@google/genai';

export interface WorkspaceGraphNode {
  id: string;
  label: string;
  kind: string;
  file?: string;
  lineStart?: number;
  lineEnd?: number;
  signature?: string;
}

export interface WorkspaceGraphEdge {
  src: string;
  tgt: string;
  relation: string;
  confidence: string;
}

export interface WorkspaceCodebaseIndex {
  label: string;
  files: Record<string, string>;
  nodes: WorkspaceGraphNode[];
  edges: WorkspaceGraphEdge[];
}

export interface ToolExecutionOutcome {
  toolName: 'search_symbols' | 'get_graph_neighborhood' | 'read_code_slice' | 'list_codebase_files';
  codebase?: 'A' | 'B';
  summary: string;
  preview: string;
  outputObj: Record<string, unknown>;
  jumpTarget?: {
    codebase: 'A' | 'B';
    file: string;
    lineStart: number;
    lineEnd?: number;
    symbol?: string;
  };
}

export function getScopedAgentToolDeclarations(allowedCodebases: Array<'A' | 'B'>) {
  const cbEnum = allowedCodebases.length > 0 ? allowedCodebases : ['A', 'B'];
  const cbLabel = cbEnum.length === 1 ? `Codebase ${cbEnum[0]}` : 'Codebase A or B';
  return [
    {
      type: 'function' as const,
      name: 'search_symbols',
      description: `Search Graphify symbols and source lines in ${cbLabel} for a function name, constant, error code, or keyword (use when checking for a possible SPEC_GAP or hunting for related helpers).`,
      parameters: {
        type: 'object',
        properties: {
          codebase: {
            type: 'string',
            enum: cbEnum,
            description: `Which codebase to search: ${cbEnum.join(' or ')}.`,
          },
          query: {
            type: 'string',
            description: 'Symbol name, identifier, constant, or short keyword to search for.',
          },
        },
        required: ['codebase', 'query'],
      },
    },
    {
      type: 'function' as const,
      name: 'get_graph_neighborhood',
      description: `Inspect incoming callers (adjIn) and outgoing callees (adjOut) of a Graphify node in ${cbLabel} with edge relation, confidence (EXTRACTED/INFERRED/AMBIGUOUS), and file:line spans.`,
      parameters: {
        type: 'object',
        properties: {
          codebase: {
            type: 'string',
            enum: cbEnum,
            description: `Which codebase graph to query: ${cbEnum.join(' or ')}.`,
          },
          nodeId: {
            type: 'string',
            description: 'Graphify node ID or function name to inspect.',
          },
        },
        required: ['codebase', 'nodeId'],
      },
    },
    {
      type: 'function' as const,
      name: 'read_code_slice',
      description: `Read exact 1-indexed line-numbered source code lines from a file in ${cbLabel} (max 80 lines per call) to verify exact thresholds, operators, NaN/error checks, or bypasses.`,
      parameters: {
        type: 'object',
        properties: {
          codebase: {
            type: 'string',
            enum: cbEnum,
            description: `Which codebase to read from: ${cbEnum.join(' or ')}.`,
          },
          file: {
            type: 'string',
            description: 'File path or filename within the codebase.',
          },
          lineStart: {
            type: 'integer',
            description: '1-indexed start line number.',
          },
          lineEnd: {
            type: 'integer',
            description: '1-indexed end line number (max 80 lines from lineStart).',
          },
        },
        required: ['codebase', 'file', 'lineStart', 'lineEnd'],
      },
    },
    {
      type: 'function' as const,
      name: 'list_codebase_files',
      description: `List all available source files and top Graphify symbols in ${cbLabel} when an implementation appears missing.`,
      parameters: {
        type: 'object',
        properties: {
          codebase: {
            type: 'string',
            enum: cbEnum,
            description: `Which codebase to list: ${cbEnum.join(' or ')}.`,
          },
        },
        required: ['codebase'],
      },
    },
  ];
}

export const AGENT_TOOL_DECLARATIONS = getScopedAgentToolDeclarations(['A', 'B']);

function resolveFileKey(files: Record<string, string>, requested: string): string | null {
  if (!requested) return null;
  const clean = requested.replace(/^\.?\//, '');
  if (files[clean] !== undefined) return clean;
  const lower = clean.toLowerCase();
  const match = Object.keys(files).find(
    (k) =>
      k.toLowerCase() === lower ||
      k.toLowerCase().endsWith(`/${lower}`) ||
      lower.endsWith(`/${k.toLowerCase()}`) ||
      k.toLowerCase().endsWith(lower)
  );
  return match || null;
}

export function executeWorkspaceTool(
  rawToolName: string,
  rawArgs: Record<string, unknown>,
  workspace: { A?: WorkspaceCodebaseIndex | null; B?: WorkspaceCodebaseIndex | null }
): ToolExecutionOutcome {
  const toolName = (
    ['search_symbols', 'get_graph_neighborhood', 'read_code_slice', 'list_codebase_files'].includes(
      rawToolName
    )
      ? rawToolName
      : 'search_symbols'
  ) as ToolExecutionOutcome['toolName'];

  const cbKey = String(rawArgs?.codebase || 'A').toUpperCase() === 'B' ? 'B' : 'A';
  const index = cbKey === 'A' ? workspace.A : workspace.B;

  if (!index) {
    return {
      toolName,
      codebase: cbKey,
      summary: `Codebase ${cbKey} is not loaded`,
      preview: `No files or Graphify index available for Codebase ${cbKey}.`,
      outputObj: { error: `Codebase ${cbKey} not loaded.` },
    };
  }

  if (toolName === 'list_codebase_files') {
    const filePaths = Object.keys(index.files).sort();
    const fileSummaries = filePaths.slice(0, 40).map((fp) => {
      const syms = index.nodes
        .filter((n) => n.file && (n.file === fp || n.file.endsWith(fp) || fp.endsWith(n.file)))
        .map((n) => `${n.label} (${n.lineStart || '?'}-${n.lineEnd || '?'})`);
      return { file: fp, symbols: syms.slice(0, 12) };
    });
    return {
      toolName,
      codebase: cbKey,
      summary: `Listed ${filePaths.length} files & ${index.nodes.length} Graphify nodes in ${cbKey}`,
      preview: fileSummaries
        .slice(0, 4)
        .map((f) => `${f.file}: ${f.symbols.slice(0, 4).join(', ') || 'no graph symbols'}`)
        .join(' | '),
      outputObj: {
        codebase: cbKey,
        totalFiles: filePaths.length,
        totalNodes: index.nodes.length,
        files: fileSummaries,
      },
    };
  }

  if (toolName === 'get_graph_neighborhood') {
    const query = String(rawArgs?.nodeId || '').trim();
    const lowerQ = query.toLowerCase();
    const matched =
      index.nodes.find((n) => n.id === query) ||
      index.nodes.find((n) => n.id.toLowerCase() === lowerQ || n.label.toLowerCase() === lowerQ) ||
      index.nodes.find(
        (n) => n.id.toLowerCase().includes(lowerQ) || n.label.toLowerCase().includes(lowerQ)
      );

    if (!matched) {
      return {
        toolName,
        codebase: cbKey,
        summary: `Node "${query}" not found in Codebase ${cbKey} graph`,
        preview: `Available nodes sample: ${index.nodes.slice(0, 6).map((n) => n.id).join(', ')}`,
        outputObj: {
          found: false,
          query,
          hintNodes: index.nodes.slice(0, 15).map((n) => n.id),
        },
      };
    }

    const outgoing = index.edges
      .filter((e) => e.src === matched.id)
      .map((e) => {
        const tgt = index.nodes.find((n) => n.id === e.tgt);
        return {
          target: e.tgt,
          relation: e.relation,
          confidence: e.confidence,
          location: tgt?.file ? `${tgt.file}:${tgt.lineStart || '?'}-${tgt.lineEnd || '?'}` : undefined,
        };
      });
    const incoming = index.edges
      .filter((e) => e.tgt === matched.id)
      .map((e) => {
        const src = index.nodes.find((n) => n.id === e.src);
        return {
          source: e.src,
          relation: e.relation,
          confidence: e.confidence,
          location: src?.file ? `${src.file}:${src.lineStart || '?'}-${src.lineEnd || '?'}` : undefined,
        };
      });

    return {
      toolName,
      codebase: cbKey,
      summary: `${matched.id}: ${incoming.length} callers, ${outgoing.length} callees`,
      preview: [
        incoming.length ? `IN: ${incoming.slice(0, 3).map((i) => i.source).join(', ')}` : 'IN: none',
        outgoing.length
          ? `OUT: ${outgoing.slice(0, 4).map((o) => `${o.target} (${o.confidence})`).join(', ')}`
          : 'OUT: none',
      ].join(' · '),
      outputObj: {
        found: true,
        node: matched,
        incomingCallers: incoming,
        outgoingCallees: outgoing,
      },
      jumpTarget: matched.file
        ? {
            codebase: cbKey,
            file: matched.file,
            lineStart: matched.lineStart || 1,
            lineEnd: matched.lineEnd,
            symbol: matched.id,
          }
        : undefined,
    };
  }

  if (toolName === 'read_code_slice') {
    const reqFile = String(rawArgs?.file || '');
    const resolvedKey = resolveFileKey(index.files, reqFile);
    if (!resolvedKey) {
      return {
        toolName,
        codebase: cbKey,
        summary: `File "${reqFile}" not found in Codebase ${cbKey}`,
        preview: `Available files: ${Object.keys(index.files).slice(0, 6).join(', ')}`,
        outputObj: {
          found: false,
          requestedFile: reqFile,
          availableFiles: Object.keys(index.files).slice(0, 20),
        },
      };
    }

    const lines = index.files[resolvedKey].split(/\r?\n/);
    const rawStart = Number(rawArgs?.lineStart) || 1;
    const rawEnd = Number(rawArgs?.lineEnd) || rawStart + 40;
    const start = Math.max(1, Math.min(lines.length, Math.floor(rawStart)));
    const end = Math.max(start, Math.min(lines.length, Math.min(start + 79, Math.floor(rawEnd))));
    const numbered = lines
      .slice(start - 1, end)
      .map((ln, i) => `${String(start + i).padStart(4, ' ')} | ${ln}`)
      .join('\n');

    return {
      toolName,
      codebase: cbKey,
      summary: `Read ${resolvedKey}:${start}-${end} (${end - start + 1} lines)`,
      preview: lines
        .slice(start - 1, Math.min(end, start + 2))
        .map((s) => s.trim())
        .filter(Boolean)
        .join('  '),
      outputObj: {
        found: true,
        file: resolvedKey,
        lineStart: start,
        lineEnd: end,
        totalLines: lines.length,
        numberedContent: numbered,
      },
      jumpTarget: {
        codebase: cbKey,
        file: resolvedKey,
        lineStart: start,
        lineEnd: end,
      },
    };
  }

  // Default: search_symbols
  const query = String(rawArgs?.query || '').trim();
  const qLower = query.toLowerCase();
  const tokens = qLower.split(/[^a-z0-9_#]+/).filter((t) => t.length >= 1);

  const nodeHits = index.nodes
    .filter((n) => {
      const hay = `${n.id} ${n.label} ${n.file || ''} ${n.signature || ''}`.toLowerCase();
      return hay.includes(qLower) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
    })
    .slice(0, 8)
    .map((n) => ({
      nodeId: n.id,
      symbol: n.label,
      kind: n.kind,
      file: n.file,
      lineStart: n.lineStart,
      lineEnd: n.lineEnd,
    }));

  const lineHits: Array<{ file: string; line: number; text: string }> = [];
  if (qLower.length >= 2) {
    for (const [fp, content] of Object.entries(index.files)) {
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(qLower)) {
          lineHits.push({ file: fp, line: i + 1, text: lines[i].trim().slice(0, 160) });
          if (lineHits.length >= 12) break;
        }
      }
      if (lineHits.length >= 12) break;
    }
  }

  const firstNode = nodeHits[0];
  const firstLine = lineHits[0];
  const jumpTarget =
    firstNode && firstNode.file
      ? {
          codebase: cbKey as 'A' | 'B',
          file: firstNode.file,
          lineStart: firstNode.lineStart || 1,
          lineEnd: firstNode.lineEnd,
          symbol: firstNode.nodeId,
        }
      : firstLine
        ? {
            codebase: cbKey as 'A' | 'B',
            file: firstLine.file,
            lineStart: firstLine.line,
          }
        : undefined;

  return {
    toolName: 'search_symbols',
    codebase: cbKey,
    summary: `Found ${nodeHits.length} graph nodes & ${lineHits.length} line hits for "${query}"`,
    preview:
      nodeHits.length > 0
        ? nodeHits
            .slice(0, 3)
            .map((h) => `${h.symbol} (${h.file || '?'}:${h.lineStart || '?'})`)
            .join(' · ')
        : lineHits.length > 0
          ? `${lineHits[0].file}:${lineHits[0].line} — ${lineHits[0].text}`
          : 'No matches found.',
    outputObj: {
      query,
      codebase: cbKey,
      graphMatches: nodeHits,
      sourceLineMatches: lineHits,
    },
    jumpTarget,
  };
}

export interface Tier2AgentRunParams {
  ai: GoogleGenAI | null;
  protocol: 'gemini' | 'openai-compatible';
  providerName: string;
  model: string;
  baseUrl?: string | null;
  apiKey?: string | null;
  thinkingLevel?: string;
  temperature?: number;
  systemInstruction: string;
  investigationPrompt: string;
  workspace: { A?: WorkspaceCodebaseIndex | null; B?: WorkspaceCodebaseIndex | null };
  maxRounds: number;
  toolDeclarations?: ReturnType<typeof getScopedAgentToolDeclarations>;
  toolMemo?: Map<string, ToolExecutionOutcome>;
  onToolCall: (ev: {
    stepIndex: number;
    round: number;
    toolName: ToolExecutionOutcome['toolName'];
    codebase?: 'A' | 'B';
    args: Record<string, unknown>;
  }) => void;
  onToolResult: (ev: {
    stepIndex: number;
    round: number;
    toolName: ToolExecutionOutcome['toolName'];
    codebase?: 'A' | 'B';
    summary: string;
    preview: string;
    durationMs: number;
    jumpTarget?: ToolExecutionOutcome['jumpTarget'];
  }) => void;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`);
      (err as any).status = 504;
      reject(err);
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function isTransientError(err: any): boolean {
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
}

/**
 * Runs a bounded multi-turn tool-calling investigation (Gemini Interactions API or OpenAI Chat Tools),
 * streaming every tool invocation & result via callbacks, and returning collected evidence + notes.
 */
export async function runTier2InvestigationLoop(params: Tier2AgentRunParams): Promise<{
  usedModel: string;
  usedProvider: string;
  roundsUsed: number;
  agentNotes: string;
  evidenceLog: string[];
}> {
  const {
    ai,
    protocol,
    providerName,
    model,
    baseUrl,
    apiKey,
    thinkingLevel,
    temperature,
    systemInstruction,
    investigationPrompt,
    workspace,
    maxRounds,
    toolDeclarations,
    toolMemo,
    onToolCall,
    onToolResult,
  } = params;

  const activeToolDecls = toolDeclarations || AGENT_TOOL_DECLARATIONS;
  const runMemoizedTool = (
    name: string,
    rawArgs: Record<string, unknown>
  ): ToolExecutionOutcome => {
    const cbKey = String(rawArgs?.codebase || 'A').toUpperCase() === 'B' ? 'B' : 'A';
    const allowedInWorkspace = (cbKey === 'A' && Boolean(workspace.A)) || (cbKey === 'B' && Boolean(workspace.B));
    const memoKey = allowedInWorkspace ? `${name}:${cbKey}:${JSON.stringify(rawArgs)}` : '';
    if (toolMemo && memoKey && toolMemo.has(memoKey)) {
      return toolMemo.get(memoKey)!;
    }
    const outcome = executeWorkspaceTool(name, rawArgs, workspace);
    if (toolMemo && memoKey) {
      toolMemo.set(memoKey, outcome);
    }
    return outcome;
  };

  const evidenceLog: string[] = [];
  let stepCounter = 0;
  let roundsUsed = 0;
  let agentNotes = '';

  if (protocol === 'gemini' && ai) {
    let activeModel = model;
    let activeProvider = providerName;
    let previousId: string | undefined;
    let nextInput: any = investigationPrompt;

    for (let round = 1; round <= maxRounds; round++) {
      roundsUsed = round;
      const createTurn = async (targetModel: string, prevId: string | undefined, inputVal: any) => {
        const reqObj: Record<string, unknown> = {
          model: targetModel,
          system_instruction: systemInstruction,
          input: inputVal,
          tools: activeToolDecls,
        };
        if (prevId) {
          reqObj.previous_interaction_id = prevId;
        }
        if (thinkingLevel && targetModel.startsWith('gemini-4')) {
          reqObj.generation_config = { thinking_level: thinkingLevel };
        }
        return withTimeout(
          ai.interactions.create(reqObj as any),
          targetModel === 'gemini-3.5-flash-lite' ? 55_000 : 14_000,
          targetModel
        );
      };

      let interaction: any;
      try {
        interaction = await createTurn(activeModel, previousId, nextInput);
      } catch (err: any) {
        if (isTransientError(err)) {
          const fallbackModel =
            activeModel !== 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-neon';
          activeModel = fallbackModel;
          activeProvider = `${providerName} (fallback)`;
          previousId = undefined;
          const fallbackInput =
            evidenceLog.length > 0
              ? `${investigationPrompt}\n\n=== EVIDENCE ALREADY GATHERED ===\n${evidenceLog.join('\n\n')}`
              : investigationPrompt;
          interaction = await createTurn(activeModel, undefined, fallbackInput);
        } else {
          throw err;
        }
      }

      previousId = interaction.id;
      const steps: any[] = Array.isArray(interaction.steps) ? interaction.steps : [];
      const functionCalls = steps.filter((s) => s?.type === 'function_call');

      if (functionCalls.length === 0) {
        agentNotes = (interaction.output_text || '').trim();
        break;
      }

      const resultSteps: Array<{
        type: 'function_result';
        call_id: string;
        name: string;
        result: string;
      }> = [];

      for (const call of functionCalls) {
        stepCounter += 1;
        const stepIndex = stepCounter;
        const rawArgs =
          call.arguments && typeof call.arguments === 'object'
            ? (call.arguments as Record<string, unknown>)
            : {};
        const cb = String(rawArgs.codebase || '').toUpperCase();
        const codebase = cb === 'A' || cb === 'B' ? (cb as 'A' | 'B') : undefined;

        onToolCall({
          stepIndex,
          round,
          toolName: call.name,
          codebase,
          args: rawArgs,
        });

        const t0 = Date.now();
        const outcome = runMemoizedTool(call.name, rawArgs);
        const durationMs = Math.max(1, Date.now() - t0);

        onToolResult({
          stepIndex,
          round,
          toolName: outcome.toolName,
          codebase: outcome.codebase,
          summary: outcome.summary,
          preview: outcome.preview,
          durationMs,
          jumpTarget: outcome.jumpTarget,
        });

        const serialized = JSON.stringify(outcome.outputObj);
        evidenceLog.push(
          `[Tool #${stepIndex} ${outcome.toolName}(${JSON.stringify(rawArgs)})]\n${serialized.slice(0, 4000)}`
        );

        resultSteps.push({
          type: 'function_result',
          call_id: call.id,
          name: call.name,
          result: serialized.slice(0, 5000),
        });
      }

      nextInput = resultSteps;
    }

    return {
      usedModel: activeModel,
      usedProvider: activeProvider,
      roundsUsed,
      agentNotes,
      evidenceLog,
    };
  }

  // OpenAI-compatible function-calling loop
  if (!baseUrl || !apiKey) {
    throw new Error(`Missing endpoint configuration for ${providerName}.`);
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const openAiTools = activeToolDecls.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
  const isReasoningModel = /^(?:o1|o3|o4)|reasoner|deepseek-r1/i.test(model);
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
    { role: 'user', content: investigationPrompt },
  ];

  for (let round = 1; round <= maxRounds; round++) {
    roundsUsed = round;
    const body: Record<string, unknown> = {
      model,
      messages,
      tools: openAiTools,
      tool_choice: 'auto',
    };
    if (!isReasoningModel && typeof temperature === 'number' && Number.isFinite(temperature)) {
      body.temperature = Math.min(1, Math.max(0, temperature));
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });

    const rawText = await resp.text();
    if (!resp.ok || /^\s*(?:<!doctype|<html)/i.test(rawText)) {
      throw new Error(`${providerName} tool turn failed (HTTP ${resp.status}).`);
    }

    const data = JSON.parse(rawText);
    const msg = data.choices?.[0]?.message;
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    if (toolCalls.length === 0) {
      agentNotes = typeof msg?.content === 'string' ? msg.content.trim() : '';
      break;
    }

    messages.push({
      role: 'assistant',
      content: msg.content || null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      stepCounter += 1;
      const stepIndex = stepCounter;
      const fnName = tc.function?.name || 'search_symbols';
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        parsedArgs = {};
      }
      const cb = String(parsedArgs.codebase || '').toUpperCase();
      const codebase = cb === 'A' || cb === 'B' ? (cb as 'A' | 'B') : undefined;

      onToolCall({
        stepIndex,
        round,
        toolName: fnName,
        codebase,
        args: parsedArgs,
      });

      const t0 = Date.now();
      const outcome = runMemoizedTool(fnName, parsedArgs);
      const durationMs = Math.max(1, Date.now() - t0);

      onToolResult({
        stepIndex,
        round,
        toolName: outcome.toolName,
        codebase: outcome.codebase,
        summary: outcome.summary,
        preview: outcome.preview,
        durationMs,
        jumpTarget: outcome.jumpTarget,
      });

      const serialized = JSON.stringify(outcome.outputObj);
      evidenceLog.push(
        `[Tool #${stepIndex} ${outcome.toolName}(${JSON.stringify(parsedArgs)})]\n${serialized.slice(0, 4000)}`
      );

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: outcome.toolName,
        content: serialized.slice(0, 5000),
      });
    }
  }

  return {
    usedModel: model,
    usedProvider: providerName,
    roundsUsed,
    agentNotes,
    evidenceLog,
  };
}
