import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  GitFork,
  Sparkles,
  Table2,
  Database,
  Play,
  Menu,
  X,
  BookOpen,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import { InputsPanel } from './components/InputsPanel';
import { SpecExplorerView } from './components/SpecExplorerView';
import {
  GraphCodeInspectorView,
  type CodeJumpTarget,
} from './components/GraphCodeInspectorView';
import { DriftAnalyzerView } from './components/DriftAnalyzerView';
import { TraceabilityMatrixView } from './components/TraceabilityMatrixView';
import { HelpAndCliView } from './components/HelpAndCliView';
import { LlmConfigDrawer } from './components/LlmConfigDrawer';
import { createDemoWorkspace, type DemoPresetId } from './lib/demoData';
import { buildCodebaseContextForRequirement } from './lib/codeScanner';
import { computeOrphanFunctions } from './lib/exporters';
import { downloadOfflineCliScript } from './lib/cliGenerator';
import {
  clearAnalysisCache,
  computeRequirementSpecHash,
  computeVerificationCacheKey,
  getAnalysisCacheCount,
  getCachedAnalysis,
  putCachedAnalysis,
} from './lib/bundleCache';
import type {
  CodebaseBundle,
  EscalationTrace,
  LlmConfig,
  OrphanFunctionRecord,
  ParsedDoorsSpec,
  ProviderInfo,
  RequirementAnalysisResult,
  WorkspaceTab,
} from './types/harness';

const LLM_CONFIG_STORAGE_KEY = 'open-spec-harness:llm-config:v1';

const DEFAULT_LLM_CONFIG: LlmConfig = {
  providerId: 'gemini',
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'medium',
  temperature: 0.0,
  maxContextChars: 18000,
  includeGraphContext: true,
  includeReqTags: true,
  includeDeprecatedInBatch: true,
  customInstructions: '',
  retrievalMode: 'function-slices',
  callExpansionHops: 1,
  batchConcurrency: 2,
  skipCachedUnchanged: true,
  tieredEscalationEnabled: true,
  verificationMode: 'tiered-parallel',
  triageModel: 'gemini-3.5-flash-lite',
  escalationModel: 'gemini-4-neon',
  extractorModel: 'gemini-3.5-flash-lite',
  scoutModel: 'gemini-3.5-flash-lite',
  adjudicatorModel: 'gemini-4-neon',
  escalateOnDrift: true,
  maxAgentRounds: 4,
};

function loadInitialLlmConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(LLM_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_LLM_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LlmConfig>;
    const merged: LlmConfig = {
      ...DEFAULT_LLM_CONFIG,
      ...parsed,
    };
    if (!parsed.verificationMode) {
      merged.verificationMode =
        parsed.tieredEscalationEnabled === false ? 'single-shot' : 'tiered-parallel';
    }
    return merged;
  } catch {
    return DEFAULT_LLM_CONFIG;
  }
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  breadcrumb: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'inputs', label: 'Inputs & Ingestion', breadcrumb: 'Inputs', icon: Upload },
  { id: 'spec', label: 'Spec Explorer', breadcrumb: 'Spec Explorer', icon: FileSpreadsheet },
  { id: 'inspector', label: 'Graph & Code', breadcrumb: 'Graph & Code Inspector', icon: GitFork },
  { id: 'analyzer', label: '3-Way Drift Analyzer', breadcrumb: 'AI 3-Way Drift Analyzer', icon: Sparkles },
  { id: 'matrix', label: 'Traceability & Exports', breadcrumb: 'Traceability Matrix', icon: Table2 },
  { id: 'help', label: 'Docs & Offline CLI', breadcrumb: 'Architecture & Offline CLI', icon: BookOpen },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('inputs');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [llmDrawerOpen, setLlmDrawerOpen] = useState(false);

  const [spec, setSpec] = useState<ParsedDoorsSpec | null>(null);
  const [codebaseA, setCodebaseA] = useState<CodebaseBundle | null>(null);
  const [codebaseB, setCodebaseB] = useState<CodebaseBundle | null>(null);

  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [llmConfig, setLlmConfig] = useState<LlmConfig>(loadInitialLlmConfig);

  const [analyses, setAnalyses] = useState<Record<string, RequirementAnalysisResult>>({});
  const [liveTraces, setLiveTraces] = useState<Record<string, EscalationTrace>>({});
  const [orphanAssessments, setOrphanAssessments] = useState<
    Record<string, OrphanFunctionRecord['phantomAssessment']>
  >({});

  const [selectedReqId, setSelectedReqId] = useState<string>('');
  const [jumpTarget, setJumpTarget] = useState<CodeJumpTarget | null>(null);

  const [analyzingReqId, setAnalyzingReqId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    cachedSkipped: number;
  } | null>(null);
  const [cacheCount, setCacheCount] = useState<number>(() => getAnalysisCacheCount());
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [auditingOrphans, setAuditingOrphans] = useState(false);
  const [orphanError, setOrphanError] = useState<string | null>(null);

  const cancelBatchRef = useRef(false);

  // Persist LLM config in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(LLM_CONFIG_STORAGE_KEY, JSON.stringify(llmConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [llmConfig]);

  const fetchProviders = useCallback(async () => {
    try {
      const r = await fetch('/api/providers');
      const data = await r.json();
      if (!Array.isArray(data?.providers)) return;
      const list = data.providers as ProviderInfo[];
      setProviders(list);
      setLlmConfig((prev) => {
        const existing = list.find((p) => p.id === prev.providerId);
        if (existing) return prev;
        const preferred = list.find((p) => p.configured) || list[0];
        if (!preferred) return prev;
        return {
          ...prev,
          providerId: preferred.id,
          model: preferred.defaultModel,
        };
      });
    } catch {
      // Fallback defaults retained if server is still restarting
    }
  }, []);

  useEffect(() => {
    fetchProviders();
  }, [fetchProviders]);

  const handleProviderChange = (providerId: string) => {
    const matched = providers.find((p) => p.id === providerId);
    const fastModel =
      providerId === 'gemini'
        ? 'gemini-3.5-flash-lite'
        : matched
          ? matched.presetModels[1] || matched.defaultModel
          : llmConfig.triageModel;
    const strongModel =
      providerId === 'gemini'
        ? 'gemini-4-neon'
        : matched
          ? matched.defaultModel
          : llmConfig.adjudicatorModel;
    setLlmConfig((prev) => ({
      ...prev,
      providerId,
      model: matched ? matched.defaultModel : prev.model,
      triageModel: fastModel,
      extractorModel: fastModel,
      scoutModel: fastModel,
      escalationModel: strongModel,
      adjudicatorModel: strongModel,
    }));
    setAnalysisError(null);
  };

  const handleModelChange = (model: string) => {
    setLlmConfig((prev) => ({ ...prev, model }));
  };

  const handleResetLlmDefaults = () => {
    const preferred = providers.find((p) => p.configured) || providers[0];
    const fastModel =
      preferred?.id === 'gemini'
        ? 'gemini-3.5-flash-lite'
        : preferred?.presetModels[1] || preferred?.defaultModel || DEFAULT_LLM_CONFIG.triageModel;
    const strongModel =
      preferred?.id === 'gemini'
        ? 'gemini-4-neon'
        : preferred?.defaultModel || DEFAULT_LLM_CONFIG.adjudicatorModel;
    setLlmConfig({
      ...DEFAULT_LLM_CONFIG,
      providerId: preferred?.id || DEFAULT_LLM_CONFIG.providerId,
      model: preferred?.defaultModel || DEFAULT_LLM_CONFIG.model,
      triageModel: fastModel,
      extractorModel: fastModel,
      scoutModel: fastModel,
      escalationModel: strongModel,
      adjudicatorModel: strongModel,
    });
  };

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === llmConfig.providerId) || null,
    [providers, llmConfig.providerId]
  );

  const orphans = useMemo(
    () => computeOrphanFunctions(spec, codebaseA, codebaseB, analyses, orphanAssessments),
    [spec, codebaseA, codebaseB, analyses, orphanAssessments]
  );

  const handleLoadDemo = (preset: DemoPresetId = 'mqtt') => {
    const demo = createDemoWorkspace(preset);
    setSpec(demo.spec);
    setCodebaseA(demo.codebaseA);
    setCodebaseB(demo.codebaseB);
    setAnalyses({});
    setLiveTraces({});
    setOrphanAssessments({});
    setAnalysisError(null);
    setOrphanError(null);
    const firstReq = demo.spec.rows.find((r) => r.kind === 'REQUIREMENT');
    if (firstReq) setSelectedReqId(firstReq.objectId);
  };

  const handleSpecLoaded = (newSpec: ParsedDoorsSpec) => {
    setSpec(newSpec);
    setAnalyses({});
    setLiveTraces({});
    const firstReq = newSpec.rows.find((r) => r.kind === 'REQUIREMENT');
    if (firstReq) setSelectedReqId(firstReq.objectId);
  };

  const handleCodebaseUpdated = (id: 'A' | 'B', bundle: CodebaseBundle) => {
    if (id === 'A') setCodebaseA(bundle);
    else setCodebaseB(bundle);
  };

  const handleImportCliBundle = (imported: {
    spec: ParsedDoorsSpec;
    codebaseA: CodebaseBundle | null;
    codebaseB: CodebaseBundle | null;
    analyses: Record<string, RequirementAnalysisResult>;
  }) => {
    setSpec(imported.spec);
    setCodebaseA(imported.codebaseA);
    setCodebaseB(imported.codebaseB);
    setAnalyses(imported.analyses);
    setLiveTraces({});
    setOrphanAssessments({});
    setAnalysisError(null);
    setOrphanError(null);
    setCacheCount(getAnalysisCacheCount());
    const firstReq = imported.spec.rows.find((r) => r.kind === 'REQUIREMENT');
    if (firstReq) setSelectedReqId(firstReq.objectId);
  };

  const handleClearCache = () => {
    clearAnalysisCache();
    setCacheCount(0);
  };

  const postAnalyzeWithBackoff = async (body: Record<string, unknown>, maxRetries = 2) => {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const response = await fetch('/api/analyze-requirement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const rawText = await response.text();
      const isHtml = /^\s*(?:<!doctype|<html)/i.test(rawText);

      let payload: any = null;
      if (!isHtml && rawText.trim()) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }

      if (response.ok && payload && typeof payload === 'object' && !isHtml) {
        return payload as RequirementAnalysisResult;
      }

      const retryable = response.status === 429 || response.status >= 500 || isHtml;
      if (!retryable || attempt >= maxRetries) {
        if (isHtml) {
          throw new Error(
            `Gateway timeout or temporary upstream error (HTTP ${response.status}). Try switching to gemini-3.5-flash-lite or lowering Thinking Level in LLM Config.`
          );
        }
        throw new Error(payload?.error || `Server returned HTTP ${response.status}`);
      }

      const retryAfter = Number.parseInt(response.headers.get('Retry-After') || '', 10);
      const delayMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 12000)
          : Math.min(1200 * 2 ** attempt + Math.round(Math.random() * 450), 8000);
      await new Promise((r) => setTimeout(r, delayMs));
    }
    throw new Error('Exhausted retry attempts.');
  };

  const serializeWorkspaceForAgent = (bundle: CodebaseBundle | null) => {
    if (!bundle) return null;
    const MAX_WORKSPACE_CHARS = 1_800_000;
    const graphFiles = new Set(
      (bundle.graph?.nodes || []).map((n) => n.file).filter((f): f is string => Boolean(f))
    );
    const orderedPaths = Object.keys(bundle.files).sort((a, b) => {
      const aPri = (graphFiles.has(a) ? 2 : 0) + (bundle.files[a].reqTags.length > 0 ? 1 : 0);
      const bPri = (graphFiles.has(b) ? 2 : 0) + (bundle.files[b].reqTags.length > 0 ? 1 : 0);
      return bPri - aPri || a.localeCompare(b);
    });

    const files: Record<string, string> = {};
    let totalChars = 0;
    for (const fp of orderedPaths) {
      const content = bundle.files[fp].content;
      if (totalChars + content.length > MAX_WORKSPACE_CHARS && Object.keys(files).length > 0) {
        break;
      }
      files[fp] = content;
      totalChars += content.length;
    }

    return {
      label: bundle.label,
      files,
      nodes: (bundle.graph?.nodes || []).slice(0, 1500).map((n) => ({
        id: n.id,
        label: n.label,
        kind: n.kind,
        file: n.file,
        lineStart: n.lineStart,
        lineEnd: n.lineEnd,
        signature: n.signature,
      })),
      edges: (bundle.graph?.edges || []).slice(0, 3500).map((e) => ({
        src: e.src,
        tgt: e.tgt,
        relation: e.relation,
        confidence: e.confidence,
      })),
    };
  };

  const streamTieredAnalysis = async (
    reqId: string,
    body: Record<string, unknown>
  ): Promise<RequirementAnalysisResult> => {
    const mode = llmConfig.verificationMode === 'strict-parallel' ? 'strict-parallel' : 'tiered-parallel';
    const maxRounds = llmConfig.maxAgentRounds || 4;
    const defaultLanes: EscalationTrace['parallelAgents'] = {
      agentA: {
        agentId: 'agentA',
        label: 'Codebase A Agent',
        scope: 'Blinded to B · Tools A',
        status: 'pending',
        model: llmConfig.extractorModel || llmConfig.triageModel,
        roundsUsed: 0,
        maxRounds,
        toolSteps: [],
      },
      agentB: {
        agentId: 'agentB',
        label: 'Codebase B Agent',
        scope: 'Blinded to A · Tools B',
        status: 'pending',
        model: llmConfig.extractorModel || llmConfig.triageModel,
        roundsUsed: 0,
        maxRounds,
        toolSteps: [],
      },
      scout: {
        agentId: 'scout',
        label: 'Graph & Tag Scout',
        scope: 'Graphs A/B · @req & Phantom',
        status: 'pending',
        model: llmConfig.scoutModel || llmConfig.triageModel,
        roundsUsed: 0,
        maxRounds: Math.min(2, maxRounds),
        toolSteps: [],
      },
      adjudicator: {
        agentId: 'adjudicator',
        label: 'Adjudicator',
        scope: 'Blinded Contract Diff',
        status: 'pending',
        model: llmConfig.adjudicatorModel || llmConfig.escalationModel,
        roundsUsed: 0,
        maxRounds: 1,
        toolSteps: [],
      },
    };

    const initialTrace: EscalationTrace = {
      enabled: true,
      mode,
      stage: mode === 'strict-parallel' ? 'parallel_fanout' : 'tier1',
      tier1: {
        status: mode === 'strict-parallel' ? 'skipped' : 'running',
        model: llmConfig.triageModel || llmConfig.model,
      },
      escalated: mode === 'strict-parallel',
      escalationReasons:
        mode === 'strict-parallel'
          ? ['Strict Blinded Parallel Mode — immediate 3-way specialist fan-out']
          : [],
      parallelAgents: defaultLanes,
      tier2: {
        status: 'pending',
        model: llmConfig.adjudicatorModel || llmConfig.escalationModel || llmConfig.model,
        roundsUsed: 0,
        maxRounds,
        toolSteps: [],
      },
    };
    setLiveTraces((prev) => ({ ...prev, [reqId]: initialTrace }));

    const response = await fetch('/api/analyze-requirement-tiered', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('text/event-stream')) {
      const rawText = await response.text();
      const isHtml = /^\s*(?:<!doctype|<html)/i.test(rawText);
      if (isHtml) {
        throw new Error(
          `Gateway timeout or temporary upstream error (HTTP ${response.status}). Retry or use gemini-3.5-flash-lite in LLM Config.`
        );
      }
      try {
        const parsed = JSON.parse(rawText);
        throw new Error(parsed?.error || `Server returned HTTP ${response.status}`);
      } catch (e: any) {
        if (e?.message && !e.message.includes('JSON')) throw e;
        throw new Error(`Server returned HTTP ${response.status}`);
      }
    }

    if (!response.body) {
      throw new Error('Streaming response body unavailable in this browser.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult: RequirementAnalysisResult | null = null;

    const applySseEvent = (ev: any) => {
      if (!ev || typeof ev !== 'object') return;
      if (ev.type === 'error') {
        throw new Error(ev.error || 'Tiered semantic drift verification failed.');
      }
      if (ev.type === 'final' && ev.result) {
        finalResult = ev.result as RequirementAnalysisResult;
        return;
      }

      setLiveTraces((prev) => {
        const cur = prev[reqId] || initialTrace;
        const curLanes = cur.parallelAgents || defaultLanes;

        if (ev.type === 'tier1_start') {
          return {
            ...prev,
            [reqId]: {
              ...cur,
              mode: ev.mode || cur.mode,
              stage: 'tier1',
              tier1: {
                ...cur.tier1,
                status: 'running',
                provider: ev.provider,
                model: ev.model || cur.tier1.model,
              },
            },
          };
        }

        if (ev.type === 'tier1_complete') {
          const skippedLanes = !ev.escalated
            ? {
                agentA: { ...curLanes.agentA, status: 'skipped' as const },
                agentB: { ...curLanes.agentB, status: 'skipped' as const },
                scout: { ...curLanes.scout, status: 'skipped' as const },
                adjudicator: { ...curLanes.adjudicator, status: 'skipped' as const },
              }
            : curLanes;
          return {
            ...prev,
            [reqId]: {
              ...cur,
              stage: ev.escalated ? 'parallel_fanout' : 'complete',
              tier1: {
                status: 'done',
                provider: ev.provider,
                model: ev.model || cur.tier1.model,
                durationMs: ev.durationMs,
                specVsA: ev.specVsA,
                specVsB: ev.specVsB,
                aVsB: ev.aVsB,
                confidenceA: ev.confidenceA,
                confidenceB: ev.confidenceB,
                findingsCount: ev.findingsCount,
              },
              escalated: Boolean(ev.escalated),
              escalationReasons: Array.isArray(ev.escalationReasons) ? ev.escalationReasons : [],
              parallelAgents: skippedLanes,
              tier2: cur.tier2
                ? {
                    ...cur.tier2,
                    status: ev.escalated ? 'running' : 'skipped',
                  }
                : undefined,
            },
          };
        }

        if (ev.type === 'parallel_fanout_start') {
          return {
            ...prev,
            [reqId]: {
              ...cur,
              mode: ev.mode || cur.mode,
              stage: 'parallel_fanout',
              escalated: true,
              escalationReasons: Array.isArray(ev.escalationReasons)
                ? ev.escalationReasons
                : cur.escalationReasons,
              parallelAgents: ev.lanes ? ev.lanes : curLanes,
              tier2: cur.tier2 ? { ...cur.tier2, status: 'running' } : undefined,
            },
          };
        }

        if (ev.type === 'agent_start' && ev.agentId) {
          const id = ev.agentId as 'agentA' | 'agentB' | 'scout' | 'adjudicator';
          const lane = curLanes[id];
          if (!lane) return prev;
          return {
            ...prev,
            [reqId]: {
              ...cur,
              stage: id === 'adjudicator' ? 'adjudicating' : 'parallel_fanout',
              parallelAgents: {
                ...curLanes,
                [id]: {
                  ...lane,
                  status: 'running',
                  provider: ev.provider || lane.provider,
                  model: ev.model || lane.model,
                  maxRounds: ev.maxRounds ?? lane.maxRounds,
                },
              },
            },
          };
        }

        if (ev.type === 'agent_tool_call' && ev.agentId) {
          const id = ev.agentId as 'agentA' | 'agentB' | 'scout' | 'adjudicator';
          const lane = curLanes[id];
          if (!lane) return prev;
          const nextStep = {
            stepIndex: ev.stepIndex,
            round: ev.round,
            agentId: id,
            toolName: ev.toolName,
            codebase: ev.codebase,
            args: ev.args || {},
            status: 'running' as const,
          };
          return {
            ...prev,
            [reqId]: {
              ...cur,
              parallelAgents: {
                ...curLanes,
                [id]: {
                  ...lane,
                  roundsUsed: Math.max(lane.roundsUsed, ev.round || 1),
                  toolSteps: [...lane.toolSteps, nextStep],
                },
              },
              tier2: cur.tier2
                ? {
                    ...cur.tier2,
                    toolSteps: [...cur.tier2.toolSteps, nextStep],
                  }
                : undefined,
            },
          };
        }

        if (ev.type === 'agent_tool_result' && ev.agentId) {
          const id = ev.agentId as 'agentA' | 'agentB' | 'scout' | 'adjudicator';
          const lane = curLanes[id];
          if (!lane) return prev;
          const patchStep = (s: any) =>
            s.stepIndex === ev.stepIndex
              ? {
                  ...s,
                  status: 'done' as const,
                  summary: ev.summary,
                  preview: ev.preview,
                  durationMs: ev.durationMs,
                  jumpTarget: ev.jumpTarget,
                }
              : s;
          return {
            ...prev,
            [reqId]: {
              ...cur,
              parallelAgents: {
                ...curLanes,
                [id]: {
                  ...lane,
                  toolSteps: lane.toolSteps.map(patchStep),
                },
              },
              tier2: cur.tier2
                ? {
                    ...cur.tier2,
                    toolSteps: cur.tier2.toolSteps.map(patchStep),
                  }
                : undefined,
            },
          };
        }

        if (ev.type === 'agent_complete' && ev.agentId) {
          const id = ev.agentId as 'agentA' | 'agentB' | 'scout' | 'adjudicator';
          const lane = curLanes[id];
          if (!lane) return prev;
          return {
            ...prev,
            [reqId]: {
              ...cur,
              stage: id === 'adjudicator' ? 'complete' : cur.stage,
              parallelAgents: {
                ...curLanes,
                [id]: {
                  ...lane,
                  status: ev.status || 'done',
                  provider: ev.provider || lane.provider,
                  model: ev.model || lane.model,
                  durationMs: ev.durationMs,
                  roundsUsed: ev.roundsUsed ?? lane.roundsUsed,
                  summary: ev.summary || lane.summary,
                },
              },
            },
          };
        }

        if (ev.type === 'agent_error' && ev.agentId) {
          const id = ev.agentId as 'agentA' | 'agentB' | 'scout' | 'adjudicator';
          const lane = curLanes[id];
          if (!lane) return prev;
          return {
            ...prev,
            [reqId]: {
              ...cur,
              parallelAgents: {
                ...curLanes,
                [id]: {
                  ...lane,
                  status: 'error',
                  durationMs: ev.durationMs,
                  error: ev.error,
                  summary: ev.error,
                },
              },
            },
          };
        }

        if (ev.type === 'tier2_complete' && cur.tier2) {
          return {
            ...prev,
            [reqId]: {
              ...cur,
              stage: 'complete',
              tier2: {
                ...cur.tier2,
                status: 'done',
                provider: ev.provider,
                model: ev.model || cur.tier2.model,
                durationMs: ev.durationMs,
                roundsUsed: ev.roundsUsed ?? cur.tier2.roundsUsed,
                verdictChanged: Boolean(ev.verdictChanged),
              },
            },
          };
        }

        return prev;
      });
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const dataLines = frame
            .split(/\r?\n/)
            .filter((ln) => ln.startsWith('data:'))
            .map((ln) => ln.slice(5).trim());
          if (dataLines.length === 0) continue;
          const jsonStr = dataLines.join('\n');
          let parsed: any;
          try {
            parsed = JSON.parse(jsonStr);
          } catch {
            continue;
          }
          applySseEvent(parsed);
        }
      }
      if (done) break;
    }

    if (buffer.trim()) {
      const dataLines = buffer
        .split(/\r?\n/)
        .filter((ln) => ln.startsWith('data:'))
        .map((ln) => ln.slice(5).trim());
      if (dataLines.length > 0) {
        try {
          applySseEvent(JSON.parse(dataLines.join('\n')));
        } catch {
          // ignore trailing partial frame
        }
      }
    }

    if (!finalResult) {
      throw new Error('Tiered analysis stream ended before returning a final verdict.');
    }
    return finalResult;
  };

  const runRequirementAnalysis = async (
    reqId: string,
    options: { force?: boolean; manageSingleIndicator?: boolean } = {}
  ): Promise<{ ok: boolean; cached: boolean }> => {
    if (!spec) return { ok: false, cached: false };
    const row = spec.rows.find((r) => r.objectId === reqId);
    if (!row) return { ok: false, cached: false };

    const manageIndicator = options.manageSingleIndicator ?? true;
    if (manageIndicator) {
      setAnalyzingReqId(reqId);
      setAnalysisError(null);
    }

    try {
      const ctxOptions = {
        includeGraphContext: llmConfig.includeGraphContext,
        includeReqTags: llmConfig.includeReqTags,
        sectionPath: row.sectionPath,
        retrievalMode: llmConfig.retrievalMode,
        callExpansionHops: llmConfig.callExpansionHops,
      };
      const ctxA = codebaseA
        ? buildCodebaseContextForRequirement(
            codebaseA,
            row.objectId,
            row.text,
            llmConfig.maxContextChars,
            ctxOptions
          )
        : null;
      const ctxB = codebaseB
        ? buildCodebaseContextForRequirement(
            codebaseB,
            row.objectId,
            row.text,
            llmConfig.maxContextChars,
            ctxOptions
          )
        : null;

      const specHash = computeRequirementSpecHash(row);
      const codeAHash = ctxA?.contextHash || 'none';
      const codeBHash = ctxB?.contextHash || 'none';
      const cacheKey = computeVerificationCacheKey({
        specHash,
        codeAHash,
        codeBHash,
        config: llmConfig,
      });

      // Instant incremental hash cache hit when requirement & sliced code are unchanged
      if (!options.force && llmConfig.skipCachedUnchanged) {
        const cached = getCachedAnalysis(cacheKey);
        if (cached) {
          setAnalyses((prev) => ({
            ...prev,
            [row.objectId]: { ...cached, cachedHit: true },
          }));
          return { ok: true, cached: true };
        }
      }

      const basePayload = {
        providerId: llmConfig.providerId,
        model: llmConfig.model,
        thinkingLevel: llmConfig.thinkingLevel,
        temperature: llmConfig.temperature,
        customInstructions: llmConfig.customInstructions,
        requirement: {
          objectId: row.objectId,
          kind: row.kind,
          status: row.status,
          sectionPath: row.sectionPath,
          text: row.text,
          clauses: row.clauses,
        },
        codebaseA: ctxA
          ? {
              label: ctxA.label,
              reqTagMatches: ctxA.reqTagMatches,
              graphSummary: ctxA.graphSummary,
              filesPayload: ctxA.filesPayload,
            }
          : null,
        codebaseB: ctxB
          ? {
              label: ctxB.label,
              reqTagMatches: ctxB.reqTagMatches,
              graphSummary: ctxB.graphSummary,
              filesPayload: ctxB.filesPayload,
            }
          : null,
      };

      const effectiveMode =
        llmConfig.verificationMode ||
        (llmConfig.tieredEscalationEnabled ? 'tiered-parallel' : 'single-shot');

      const payload =
        effectiveMode !== 'single-shot'
          ? await streamTieredAnalysis(row.objectId, {
              ...basePayload,
              verificationMode: effectiveMode,
              triageModel: llmConfig.triageModel,
              extractorModel: llmConfig.extractorModel,
              scoutModel: llmConfig.scoutModel,
              adjudicatorModel: llmConfig.adjudicatorModel,
              escalationModel: llmConfig.adjudicatorModel || llmConfig.escalationModel,
              escalateOnDrift: llmConfig.escalateOnDrift,
              maxAgentRounds: llmConfig.maxAgentRounds,
              workspaceA: serializeWorkspaceForAgent(codebaseA),
              workspaceB: serializeWorkspaceForAgent(codebaseB),
            })
          : await postAnalyzeWithBackoff(basePayload);

      const enriched: RequirementAnalysisResult = {
        ...payload,
        cacheKey,
        specHash,
        codeAHash,
        codeBHash,
        cachedHit: false,
      };
      putCachedAnalysis(cacheKey, enriched);
      setCacheCount(getAnalysisCacheCount());
      setAnalyses((prev) => ({
        ...prev,
        [row.objectId]: enriched,
      }));
      return { ok: true, cached: false };
    } catch (err: any) {
      setAnalysisError(err?.message || 'Failed to execute semantic drift verification.');
      return { ok: false, cached: false };
    } finally {
      setLiveTraces((prev) => {
        if (!prev[reqId]) return prev;
        const next = { ...prev };
        delete next[reqId];
        return next;
      });
      if (manageIndicator) setAnalyzingReqId(null);
    }
  };

  const handleAnalyzeAll = async (force = false) => {
    if (!spec) return;
    const targets = spec.rows.filter(
      (r) =>
        r.kind === 'REQUIREMENT' ||
        (llmConfig.includeDeprecatedInBatch && r.kind === 'DEPRECATED')
    );
    if (targets.length === 0) return;

    cancelBatchRef.current = false;
    setAnalysisError(null);
    setBatchProgress({ current: 0, total: targets.length, cachedSkipped: 0 });

    const concurrency = Math.max(1, Math.min(4, llmConfig.batchConcurrency || 2));
    let nextIdx = 0;
    let completed = 0;
    let cachedSkipped = 0;

    const worker = async () => {
      while (!cancelBatchRef.current) {
        const idx = nextIdx++;
        if (idx >= targets.length) break;
        const row = targets[idx];
        setAnalyzingReqId(row.objectId);
        const res = await runRequirementAnalysis(row.objectId, {
          force,
          manageSingleIndicator: false,
        });
        completed += 1;
        if (res.cached) cachedSkipped += 1;
        setBatchProgress({ current: completed, total: targets.length, cachedSkipped });
        if (!res.ok) {
          cancelBatchRef.current = true;
          break;
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () => worker());
    await Promise.all(workers);

    setAnalyzingReqId(null);
    setBatchProgress(null);
  };

  const handleAuditOrphans = async () => {
    if (orphans.length === 0) return;
    setAuditingOrphans(true);
    setOrphanError(null);

    try {
      const orphanPayload = orphans.map((o) => {
        const bundle = o.codebase === 'A' ? codebaseA : codebaseB;
        let snippet = '';
        if (bundle) {
          const matchedFile = Object.keys(bundle.files).find(
            (f) => f === o.file || f.endsWith(o.file) || o.file.endsWith(f)
          );
          if (matchedFile) {
            const lines = bundle.files[matchedFile].content.split(/\r?\n/);
            const start = Math.max(0, (o.lineStart || 1) - 3);
            const end = Math.min(lines.length, (o.lineEnd || start + 25) + 2);
            snippet = lines
              .slice(start, end)
              .map((ln, idx) => `${String(start + idx + 1).padStart(4, ' ')} | ${ln}`)
              .join('\n');
          }
        }
        return {
          codebase: o.codebase,
          nodeId: o.nodeId,
          symbol: o.symbol,
          file: o.file,
          lineStart: o.lineStart,
          lineEnd: o.lineEnd,
          snippet,
        };
      });

      const specSummary = (spec?.rows || [])
        .filter((r) => r.kind === 'REQUIREMENT')
        .map((r) => `- ${r.objectId}: ${r.text}`)
        .join('\n');

      const response = await fetch('/api/analyze-orphans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: llmConfig.providerId,
          model: llmConfig.model,
          thinkingLevel: llmConfig.thinkingLevel,
          temperature: llmConfig.temperature,
          customInstructions: llmConfig.customInstructions,
          specSummary,
          orphans: orphanPayload,
        }),
      });

      const rawText = await response.text();
      const isHtml = /^\s*(?:<!doctype|<html)/i.test(rawText);
      let data: any = null;
      if (!isHtml && rawText.trim()) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }
      if (!response.ok || isHtml || !data) {
        if (isHtml) {
          throw new Error(
            `Gateway timeout or temporary upstream error (HTTP ${response.status}). Please retry or switch to gemini-3.5-flash-lite in LLM Config.`
          );
        }
        throw new Error(data?.error || `Server returned HTTP ${response.status}`);
      }

      const nextMap: Record<string, OrphanFunctionRecord['phantomAssessment']> = {
        ...orphanAssessments,
      };
      for (const item of data.assessments || []) {
        const key = `${item.codebase}:${item.nodeId}`;
        nextMap[key] = {
          isPhantomBehavior: Boolean(item.isPhantomBehavior),
          riskLevel: item.riskLevel || 'LOW',
          summary: item.summary || '',
          anchor: item.anchor,
        };
      }
      setOrphanAssessments(nextMap);
    } catch (err: any) {
      setOrphanError(err?.message || 'Failed to audit orphan functions.');
    } finally {
      setAuditingOrphans(false);
    }
  };

  const handleJumpToCode = (target: CodeJumpTarget) => {
    setJumpTarget({ ...target });
    setActiveTab('inspector');
  };

  const handleInspectReq = (reqId: string) => {
    setSelectedReqId(reqId);
    setActiveTab('analyzer');
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const totalDriftFindings = Object.values(analyses).reduce(
    (sum, a) => sum + a.findings.length,
    0
  );
  const activeProviderLabel = activeProvider
    ? `${activeProvider.name} (${llmConfig.model})`
    : llmConfig.model;

  return (
    <div className="min-h-screen flex bg-[#f8fafc] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('inputs')}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Open Spec Harness
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Workspace sections">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quick Tools: LLM Config & Offline CLI Download */}
        <div className="px-3 py-3 border-t border-slate-200 space-y-1.5">
          <button
            type="button"
            onClick={() => setLlmDrawerOpen(true)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 hover:border-slate-300 hover:bg-slate-100 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span className="truncate">LLM Config</span>
            </span>
            <span
              className="font-mono text-[11px] text-slate-500 truncate max-w-[92px]"
              title={activeProviderLabel}
            >
              {activeProvider?.name || 'Gemini'}
            </span>
          </button>

          <button
            type="button"
            onClick={downloadOfflineCliScript}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">Download CLI</span>
            </span>
            <span className="font-mono text-[11px] text-slate-400 shrink-0">osh_cli.py</span>
          </button>
        </div>

        {/* Quiet Dataset Summary */}
        <div className="p-4 border-t border-slate-200 space-y-2 text-xs">
          <p className="font-medium text-slate-500">Loaded Workspace</p>
          <div className="space-y-1.5 text-slate-600">
            <div className="flex items-center justify-between">
              <span>DOORS Clauses</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {spec?.counts.atomicClauses ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Codebase A Nodes</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {codebaseA?.graph?.stats.nodeCount ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Codebase B Nodes</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {codebaseB?.graph?.stats.nodeCount ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Verified / Findings</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {Object.keys(analyses).length} / {totalDriftFindings}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 bg-white h-full border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span
                className="text-base font-bold tracking-tight text-slate-900"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Open Spec Harness
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium whitespace-nowrap ${
                      active
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setLlmDrawerOpen(true);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span>LLM Config ({activeProvider?.name || 'Gemini'})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  downloadOfflineCliScript();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200"
              >
                <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Download CLI (osh_cli.py)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb Left + Single Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                Open Spec Harness
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">
                {currentNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!spec ? (
              <button
                type="button"
                onClick={() => handleLoadDemo('mqtt')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                Load MQTT Demo
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(analyzingReqId)}
                onClick={() => {
                  setActiveTab('analyzer');
                  if (
                    !batchProgress &&
                    Object.keys(analyses).length === 0 &&
                    (activeProvider ? activeProvider.configured : true)
                  ) {
                    handleAnalyzeAll();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                {Object.keys(analyses).length === 0
                  ? 'Run 3-Way Drift Analysis'
                  : 'Open Drift Analyzer'}
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'inputs' && (
            <InputsPanel
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              onSpecLoaded={handleSpecLoaded}
              onCodebaseUpdated={handleCodebaseUpdated}
              onImportCliBundle={handleImportCliBundle}
              onLoadDemo={handleLoadDemo}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'spec' && (
            <SpecExplorerView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              analyses={analyses}
              onLoadDemo={() => handleLoadDemo('mqtt')}
              onInspectRequirementInAnalyzer={handleInspectReq}
              onJumpToCode={handleJumpToCode}
            />
          )}

          {activeTab === 'inspector' && (
            <GraphCodeInspectorView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              jumpTarget={jumpTarget}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'analyzer' && (
            <DriftAnalyzerView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              analyses={analyses}
              liveTraces={liveTraces}
              selectedReqId={selectedReqId}
              onSelectReqId={setSelectedReqId}
              analyzingReqId={analyzingReqId}
              batchProgress={batchProgress}
              analysisError={analysisError}
              providers={providers}
              llmConfig={llmConfig}
              cacheCount={cacheCount}
              onProviderChange={handleProviderChange}
              onModelChange={handleModelChange}
              onOpenLlmConfig={() => setLlmDrawerOpen(true)}
              onAnalyzeSingle={(reqId, force) => runRequirementAnalysis(reqId, { force })}
              onAnalyzeAll={(force) => handleAnalyzeAll(force)}
              onCancelBatch={() => {
                cancelBatchRef.current = true;
              }}
              onJumpToCode={handleJumpToCode}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'matrix' && (
            <TraceabilityMatrixView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              analyses={analyses}
              orphans={orphans}
              auditingOrphans={auditingOrphans}
              orphanError={orphanError}
              activeProviderLabel={activeProviderLabel}
              onAuditOrphans={handleAuditOrphans}
              onOpenRequirement={handleInspectReq}
              onJumpToCode={handleJumpToCode}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'help' && <HelpAndCliView />}
        </main>
      </div>

      {/* Global Slide-Over LLM Configuration Drawer */}
      <LlmConfigDrawer
        open={llmDrawerOpen}
        onClose={() => setLlmDrawerOpen(false)}
        providers={providers}
        config={llmConfig}
        cacheCount={cacheCount}
        onClearCache={handleClearCache}
        onConfigChange={setLlmConfig}
        onResetDefaults={handleResetLlmDefaults}
        onRefreshProviders={fetchProviders}
      />
    </div>
  );
}
