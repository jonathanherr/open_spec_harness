import React, { useMemo } from 'react';
import {
  Play,
  Square,
  AlertCircle,
  ExternalLink,
  ShieldAlert,
  Loader2,
  CheckCircle2,
  GitCompare,
  SlidersHorizontal,
  Search,
  GitFork,
  FileCode2,
  FolderTree,
  ArrowRight,
} from 'lucide-react';
import type {
  AgentToolStep,
  AlignmentStatus,
  CodeAnchor,
  CodebaseBundle,
  DriftCategory,
  EscalationTrace,
  LlmConfig,
  ParsedDoorsSpec,
  ProviderInfo,
  RequirementAnalysisResult,
} from '../types/harness';
import type { CodeJumpTarget } from './GraphCodeInspectorView';

interface DriftAnalyzerViewProps {
  spec: ParsedDoorsSpec | null;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  analyses: Record<string, RequirementAnalysisResult>;
  liveTraces: Record<string, EscalationTrace>;
  selectedReqId: string;
  onSelectReqId: (reqId: string) => void;
  analyzingReqId: string | null;
  batchProgress: { current: number; total: number; cachedSkipped: number } | null;
  analysisError: string | null;
  providers: ProviderInfo[];
  llmConfig: LlmConfig;
  cacheCount: number;
  onProviderChange: (providerId: string) => void;
  onModelChange: (model: string) => void;
  onOpenLlmConfig: () => void;
  onAnalyzeSingle: (reqId: string, force?: boolean) => void;
  onAnalyzeAll: (force?: boolean) => void;
  onCancelBatch: () => void;
  onJumpToCode: (target: CodeJumpTarget) => void;
  onLoadDemo: () => void;
}

export function alignmentLabelClass(status?: AlignmentStatus): string {
  switch (status) {
    case 'ALIGNED':
      return 'text-emerald-700 font-semibold';
    case 'PARTIAL':
      return 'text-blue-700 font-semibold';
    case 'DRIFT':
      return 'text-amber-700 font-semibold';
    case 'GAP':
      return 'text-red-700 font-semibold';
    default:
      return 'text-slate-400 font-medium';
  }
}

export function driftCategoryClass(category: DriftCategory): string {
  switch (category) {
    case 'SPEC_GAP':
      return 'text-red-700 font-semibold';
    case 'SPEC_CONTRACT_DRIFT':
      return 'text-red-700 font-semibold';
    case 'CROSS_IMPL_SEMANTIC_DRIFT':
      return 'text-amber-700 font-semibold';
    case 'PHANTOM_BEHAVIOR':
      return 'text-rose-800 font-semibold';
    case 'TRACE_TAG_DRIFT':
      return 'text-blue-700 font-semibold';
  }
}

function formatDurationMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatToolCallSignature(step: AgentToolStep): string {
  const cb = step.codebase || String(step.args?.codebase || '?');
  if (step.toolName === 'search_symbols') {
    return `search_symbols(${cb}, "${String(step.args?.query || '')}")`;
  }
  if (step.toolName === 'get_graph_neighborhood') {
    return `get_graph_neighborhood(${cb}, "${String(step.args?.nodeId || '')}")`;
  }
  if (step.toolName === 'read_code_slice') {
    const file = String(step.args?.file || '');
    const s = step.args?.lineStart ?? '?';
    const e = step.args?.lineEnd ?? '?';
    return `read_code_slice(${cb}, "${file}:${s}-${e}")`;
  }
  return `list_codebase_files(${cb})`;
}

function ToolIcon({ toolName }: { toolName: AgentToolStep['toolName'] }) {
  switch (toolName) {
    case 'search_symbols':
      return <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
    case 'get_graph_neighborhood':
      return <GitFork className="w-3.5 h-3.5 text-blue-600 shrink-0" />;
    case 'read_code_slice':
      return <FileCode2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />;
    case 'list_codebase_files':
      return <FolderTree className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
  }
}

export const DriftAnalyzerView: React.FC<DriftAnalyzerViewProps> = ({
  spec,
  codebaseA,
  codebaseB,
  analyses,
  liveTraces,
  selectedReqId,
  onSelectReqId,
  analyzingReqId,
  batchProgress,
  analysisError,
  providers,
  llmConfig,
  cacheCount,
  onProviderChange,
  onModelChange,
  onOpenLlmConfig,
  onAnalyzeSingle,
  onAnalyzeAll,
  onCancelBatch,
  onJumpToCode,
  onLoadDemo,
}) => {
  const selectedProviderId = llmConfig.providerId;
  const selectedModel = llmConfig.model;
  const verifiableRows = useMemo(() => {
    if (!spec) return [];
    return spec.rows.filter((r) => r.kind === 'REQUIREMENT' || r.kind === 'DEPRECATED');
  }, [spec]);

  const activeRow = useMemo(() => {
    return (
      verifiableRows.find((r) => r.objectId === selectedReqId) ||
      verifiableRows[0] ||
      null
    );
  }, [verifiableRows, selectedReqId]);

  const activeResult = activeRow ? analyses[activeRow.objectId] || null : null;
  const activeLiveTrace = activeRow ? liveTraces[activeRow.objectId] || null : null;
  const activeTrace = activeLiveTrace || activeResult?.escalationTrace || null;
  const activeProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) || providers[0] || null,
    [providers, selectedProviderId]
  );

  if (!spec || (!codebaseA && !codebaseB)) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-4">
        <GitCompare className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">
            Load DOORS Spec &amp; Codebases to Run 3-Way Drift Analysis
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Upload a DOORS .xlsx export alongside Codebase A and Codebase B, or load the demo
            workspace to run semantic verification via Gemini or OpenAI-compatible providers.
          </p>
        </div>
        <button
          type="button"
          onClick={onLoadDemo}
          className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
        >
          Load Demo Data
        </button>
      </div>
    );
  }

  const renderAnchorButton = (anchor: CodeAnchor, idx: number) => (
    <div
      key={`${anchor.codebase}-${anchor.file}-${anchor.lineStart}-${idx}`}
      className="border border-slate-200 rounded-md bg-slate-50/60 overflow-hidden"
    >
      <div className="px-3 py-1.5 border-b border-slate-200/80 flex items-center justify-between gap-2 text-xs">
        <span className="font-mono text-slate-700 truncate">
          Codebase {anchor.codebase} · {anchor.file}:{anchor.lineStart}
          {anchor.lineEnd && anchor.lineEnd !== anchor.lineStart ? `-${anchor.lineEnd}` : ''} ·{' '}
          <strong className="text-slate-900">{anchor.symbol}</strong>
        </span>
        <button
          type="button"
          onClick={() =>
            onJumpToCode({
              codebase: anchor.codebase,
              file: anchor.file,
              lineStart: anchor.lineStart,
              lineEnd: anchor.lineEnd,
              symbol: anchor.symbol,
            })
          }
          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium whitespace-nowrap shrink-0"
        >
          Inspect
          <ExternalLink className="w-3 h-3" />
        </button>
      </div>
      <pre className="px-3 py-2 text-xs font-mono text-slate-800 overflow-x-auto whitespace-pre-wrap leading-relaxed">
        {anchor.quote}
      </pre>
    </div>
  );

  const isRunningSelected = Boolean(
    activeRow && (analyzingReqId === activeRow.objectId || liveTraces[activeRow.objectId])
  );
  const providerReady = activeProvider ? activeProvider.configured : true;

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-slate-900">
              3-Way Semantic Drift Verification
            </h2>
            <p className="text-xs text-slate-500">
              Independently maps requirements to Codebase A and Codebase B, extracts behavioral
              contracts anchored to exact file:line quotes, and classifies 5 drift types.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {batchProgress ? (
              <button
                type="button"
                onClick={onCancelBatch}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Batch ({batchProgress.current}/{batchProgress.total}
                {batchProgress.cachedSkipped > 0 ? ` · ${batchProgress.cachedSkipped} cached` : ''})
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!activeRow || Boolean(analyzingReqId) || !providerReady}
                  onClick={() => activeRow && onAnalyzeSingle(activeRow.objectId, Boolean(activeResult))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {isRunningSelected ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {activeResult ? 'Re-run Selected' : 'Analyze Selected'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(analyzingReqId) || verifiableRows.length === 0 || !providerReady}
                  onClick={() => onAnalyzeAll(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  Analyze All ({verifiableRows.length})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Provider & Model Selector Row */}
        {providers.length > 0 && (
          <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-medium whitespace-nowrap">Provider</span>
                <select
                  value={selectedProviderId}
                  onChange={(e) => onProviderChange(e.target.value)}
                  disabled={Boolean(analyzingReqId)}
                  className="text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.configured ? '(Configured)' : `(Set ${p.requiredEnvVar})`}
                    </option>
                  ))}
                </select>
              </label>

              {activeProvider && (
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <span className="font-medium whitespace-nowrap">Model</span>
                  {activeProvider.allowCustomModel ? (
                    <>
                      <input
                        type="text"
                        list={`models-${activeProvider.id}`}
                        value={selectedModel}
                        onChange={(e) => onModelChange(e.target.value)}
                        disabled={Boolean(analyzingReqId)}
                        placeholder={activeProvider.defaultModel}
                        className="w-60 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
                      />
                      <datalist id={`models-${activeProvider.id}`}>
                        {activeProvider.presetModels.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </>
                  ) : (
                    <select
                      value={selectedModel}
                      onChange={(e) => onModelChange(e.target.value)}
                      disabled={Boolean(analyzingReqId)}
                      className="text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
                    >
                      {activeProvider.presetModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              {activeProvider && (
                activeProvider.configured ? (
                  <span className="font-mono text-slate-600">
                    {llmConfig.verificationMode === 'tiered-parallel'
                      ? 'Hybrid T1→3×Parallel'
                      : llmConfig.verificationMode === 'strict-parallel'
                        ? 'Strict 3×Parallel'
                        : 'Single-shot'}{' '}
                    ·{' '}
                    {llmConfig.retrievalMode === 'function-slices'
                      ? `Slices (${llmConfig.callExpansionHops}-hop)`
                      : 'Whole files'}{' '}
                    · {llmConfig.batchConcurrency}x batch
                    {llmConfig.skipCachedUnchanged && cacheCount > 0 ? ` · ${cacheCount} cached` : ''}
                    {activeResult?.cachedHit ? ' · Cache Hit' : ''}
                  </span>
                ) : (
                  <span className="text-amber-700 font-medium">
                    Add <span className="font-mono">{activeProvider.requiredEnvVar}</span>
                    {activeProvider.optionalUrlEnvVar ? (
                      <>
                        {' '}and <span className="font-mono">{activeProvider.optionalUrlEnvVar}</span>
                      </>
                    ) : null}{' '}
                    in Settings &gt; Secrets
                  </span>
                )
              )}

              <button
                type="button"
                onClick={onOpenLlmConfig}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                LLM Config
              </button>
            </div>
          </div>
        )}
      </div>

      {analysisError && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-start gap-3 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Semantic Analysis Error</p>
            <p className="text-xs mt-0.5">{analysisError}</p>
          </div>
        </div>
      )}

      {/* Main Split Pane */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Requirement Queue */}
        <div className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">Requirements Queue</span>
            <span className="font-mono text-slate-500 tabular-nums">
              {Object.keys(analyses).length}/{verifiableRows.length} verified
            </span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
            {verifiableRows.map((row) => {
              const res = analyses[row.objectId];
              const rowLive = liveTraces[row.objectId];
              const rowTrace = rowLive || res?.escalationTrace;
              const isSelected = activeRow?.objectId === row.objectId;
              const isBusy = Boolean(rowLive) || analyzingReqId === row.objectId;
              const worstStatus: AlignmentStatus | undefined = res
                ? [res.specVsA, res.specVsB, res.aVsB].includes('GAP')
                  ? 'GAP'
                  : [res.specVsA, res.specVsB, res.aVsB].includes('DRIFT')
                    ? 'DRIFT'
                    : [res.specVsA, res.specVsB, res.aVsB].includes('PARTIAL')
                      ? 'PARTIAL'
                      : 'ALIGNED'
                : undefined;

              const liveParallelCount = rowLive?.parallelAgents
                ? (['agentA', 'agentB', 'scout'] as const).filter(
                    (id) =>
                      rowLive.parallelAgents?.[id]?.status === 'done' ||
                      rowLive.parallelAgents?.[id]?.status === 'skipped'
                  ).length
                : 0;
              const liveStatusLabel = rowLive
                ? rowLive.stage === 'tier1'
                  ? 'T1 triage'
                  : rowLive.stage === 'adjudicating'
                    ? 'Adjudicating'
                    : rowLive.parallelAgents
                      ? `Parallel ${liveParallelCount}/3`
                      : 'T2 agent'
                : 'Analyzing';

              return (
                <button
                  key={row.objectId}
                  type="button"
                  onClick={() => onSelectReqId(row.objectId)}
                  className={`w-full text-left px-4 py-3 transition-colors space-y-1 ${
                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {row.objectId}
                    </span>
                    {isBusy ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-700 font-medium truncate max-w-[140px]">
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        <span className="truncate">{liveStatusLabel}</span>
                      </span>
                    ) : res ? (
                      <span className={`text-[11px] font-mono ${alignmentLabelClass(worstStatus)}`}>
                        {worstStatus}
                        {res.findings.length > 0 ? ` · ${res.findings.length}` : ''}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {row.kind === 'DEPRECATED' ? 'Deprecated' : 'Pending'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {row.text}
                  </p>
                  {!isBusy && rowTrace && (
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] font-mono text-slate-400 tabular-nums">
                      <span>
                        {rowTrace.escalated
                          ? `${rowTrace.mode === 'strict-parallel' ? '3×Parallel' : 'T1→3×Parallel'} · ${rowTrace.tier2?.toolSteps.length ?? 0} tools${rowTrace.tier2?.verdictChanged ? ' · revised' : ''}`
                          : 'T1 fast path'}
                      </span>
                      <span>
                        {formatDurationMs(
                          (rowTrace.tier1.durationMs || 0) + (rowTrace.tier2?.durationMs || 0)
                        )}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-5">
          {activeRow && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500">
                    {activeRow.sectionPath} · {activeRow.kind} · Hash{' '}
                    <span className="font-mono">{activeRow.rowHash.slice(0, 8)}</span>
                  </p>
                  <h3 className="text-lg font-semibold text-slate-900 font-mono mt-0.5">
                    {activeRow.objectId}
                  </h3>
                </div>
                {activeResult && (
                  <div className="text-xs text-slate-500 font-mono">
                    Verified via {activeResult.provider ? `${activeResult.provider} · ` : ''}
                    {activeResult.model}
                  </div>
                )}
              </div>

              <p className="text-sm text-slate-800 leading-relaxed">{activeRow.text}</p>

              {activeRow.clauses.length > 1 && (
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <p className="text-xs font-medium text-slate-500">
                    Split Atomic Clauses ({activeRow.clauses.length})
                  </p>
                  {activeRow.clauses.map((c) => (
                    <div key={c.clauseId} className="text-xs text-slate-700 flex gap-2">
                      <span className="font-mono font-semibold text-blue-700 shrink-0">
                        {c.clauseId}
                      </span>
                      <span>{c.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Live & Persisted Hybrid Parallel Multi-Agent Escalation Visualization */}
          {activeTrace && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {/* Header */}
              <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  {activeLiveTrace ? (
                    <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        activeTrace.escalated ? 'text-blue-700' : 'text-emerald-600'
                      }`}
                    />
                  )}
                  <span className="font-semibold text-slate-900">
                    {activeTrace.mode === 'strict-parallel'
                      ? 'Strict Parallel Multi-Agent Pipeline'
                      : 'Hybrid Multi-Agent Escalation Pipeline'}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-600">
                    {activeLiveTrace
                      ? activeTrace.stage === 'tier1'
                        ? 'Running Tier 1 Fast Triage...'
                        : activeTrace.stage === 'adjudicating'
                          ? 'Adjudicator reconciling blinded contracts...'
                          : 'Fan-out active — 3 specialist agents running in parallel...'
                      : activeTrace.escalated
                        ? activeTrace.tier2?.verdictChanged
                          ? 'Escalated to 3 Parallel Agents (Verdict Revised)'
                          : 'Escalated to 3 Parallel Agents (Verified)'
                        : 'Resolved at Tier 1 (Fast Path)'}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs font-mono text-slate-500 tabular-nums">
                  {activeTrace.tier2 && activeTrace.escalated && (
                    <span>
                      {activeTrace.tier2.toolSteps.length}{' '}
                      {activeTrace.tier2.toolSteps.length === 1 ? 'tool call' : 'tool calls'}
                    </span>
                  )}
                  {(activeTrace.tier1.durationMs || activeTrace.tier2?.durationMs) && (
                    <span>
                      Wall{' '}
                      {formatDurationMs(
                        (activeTrace.tier1.durationMs || 0) +
                          (activeTrace.tier2?.durationMs || 0)
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* Row 1: Tier 1 Fast Triage -> Escalation Gate */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                <div
                  className={`p-4 space-y-1.5 ${
                    activeTrace.tier1.status === 'running' ? 'bg-blue-50/40' : 'bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      Stage 1 · Tier 1 Fast Triage
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {activeTrace.tier1.status === 'running'
                        ? 'Running'
                        : activeTrace.tier1.status === 'skipped'
                          ? 'Skipped'
                          : formatDurationMs(activeTrace.tier1.durationMs)}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500 truncate">
                    {activeTrace.tier1.model}
                  </p>
                  {activeTrace.tier1.status === 'done' ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] font-mono">
                      <span className="text-slate-500">A:</span>
                      <span className={alignmentLabelClass(activeTrace.tier1.specVsA)}>
                        {activeTrace.tier1.specVsA}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">B:</span>
                      <span className={alignmentLabelClass(activeTrace.tier1.specVsB)}>
                        {activeTrace.tier1.specVsB}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">A↔B:</span>
                      <span className={alignmentLabelClass(activeTrace.tier1.aVsB)}>
                        {activeTrace.tier1.aVsB}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">
                        Conf {activeTrace.tier1.confidenceA || '?'}/{activeTrace.tier1.confidenceB || '?'}
                      </span>
                    </div>
                  ) : activeTrace.tier1.status === 'skipped' ? (
                    <p className="text-xs text-slate-500">
                      Bypassed in Strict Blinded Parallel mode.
                    </p>
                  ) : (
                    <p className="text-xs text-blue-700 flex items-center gap-1.5">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Scanning BM25 function slices &amp; 1-hop graph...
                    </p>
                  )}
                </div>

                <div className="p-4 space-y-1.5 bg-slate-50/40">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">Escalation Gate</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </div>
                  {activeTrace.tier1.status === 'running' ? (
                    <p className="text-xs text-slate-500">
                      Evaluating Tier 1 verdicts &amp; confidence...
                    </p>
                  ) : activeTrace.escalated ? (
                    <div className="space-y-1">
                      <p className="text-xs font-mono font-semibold text-amber-700">
                        FAN-OUT → 3 PARALLEL SPECIALISTS + ADJUDICATOR
                      </p>
                      <ul className="space-y-0.5 text-[11px] text-slate-600 leading-snug">
                        {activeTrace.escalationReasons.map((reason, idx) => (
                          <li key={idx}>• {reason}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-xs font-mono font-semibold text-emerald-700">
                        STOPPED AT TIER 1 (FAST PATH)
                      </p>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        Clean alignment with high/medium confidence — parallel fan-out skipped.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Row 2: 3 Concurrent Parallel Specialist Swimlanes (Agent A || Agent B || Scout) */}
              {activeTrace.escalated && activeTrace.parallelAgents && (
                <>
                  <div className="border-t border-slate-200 px-5 py-2 bg-slate-50/70 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Stage 2 · Concurrent Specialist Swimlanes (Blinded Extraction + Graph Scout)
                    </span>
                    <span className="font-mono text-slate-500">
                      Parallel execution · Shared tool memo
                    </span>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-3 divide-y xl:divide-y-0 xl:divide-x divide-slate-200 border-t border-slate-200">
                    {(['agentA', 'agentB', 'scout'] as const).map((laneId) => {
                      const lane = activeTrace.parallelAgents![laneId];
                      if (!lane) return null;
                      return (
                        <div
                          key={laneId}
                          className={`p-4 flex flex-col gap-2.5 ${
                            lane.status === 'running' ? 'bg-blue-50/35' : 'bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                                {lane.status === 'running' ? (
                                  <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                                ) : lane.status === 'done' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : lane.status === 'error' ? (
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                ) : null}
                                <span className="truncate">{lane.label}</span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">{lane.scope}</p>
                            </div>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                              {lane.status === 'running'
                                ? `R${lane.roundsUsed}/${lane.maxRounds}`
                                : lane.status === 'done'
                                  ? formatDurationMs(lane.durationMs)
                                  : lane.status === 'error'
                                    ? 'Error'
                                    : lane.status === 'skipped'
                                      ? 'Skipped'
                                      : 'Pending'}
                            </span>
                          </div>

                          <p className="font-mono text-[11px] text-slate-400 truncate">
                            {lane.model}
                          </p>

                          {/* Per-lane live tool calls */}
                          {lane.toolSteps.length > 0 ? (
                            <div className="space-y-1.5 pt-1 border-t border-slate-100">
                              {lane.toolSteps.map((step) => (
                                <div
                                  key={step.stepIndex}
                                  className="text-[11px] space-y-0.5 py-1 border-b border-slate-100 last:border-b-0"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="inline-flex items-center gap-1.5 min-w-0">
                                      {step.status === 'running' ? (
                                        <Loader2 className="w-3 h-3 text-blue-700 animate-spin shrink-0" />
                                      ) : (
                                        <ToolIcon toolName={step.toolName} />
                                      )}
                                      <code className="font-mono text-[11px] font-medium text-slate-800 truncate">
                                        {formatToolCallSignature(step)}
                                      </code>
                                    </span>
                                    {step.jumpTarget && (
                                      <button
                                        type="button"
                                        onClick={() => onJumpToCode(step.jumpTarget!)}
                                        className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                                      >
                                        Inspect
                                        <ExternalLink className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </div>
                                  {step.summary && (
                                    <p className="text-[11px] text-slate-600 pl-4 line-clamp-2">
                                      {step.summary}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : lane.status === 'running' ? (
                            <p className="text-[11px] text-blue-700 pt-1 border-t border-slate-100">
                              Inspecting workspace &amp; selecting tool...
                            </p>
                          ) : null}

                          {lane.summary && (
                            <p
                              className={`text-[11px] leading-snug pt-1 border-t border-slate-100 ${
                                lane.status === 'error' ? 'text-amber-700' : 'text-slate-600'
                              }`}
                            >
                              {lane.summary}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Row 3: Converging Adjudicator Stage */}
                  {activeTrace.parallelAgents.adjudicator && (
                    <div
                      className={`border-t border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                        activeTrace.parallelAgents.adjudicator.status === 'running'
                          ? 'bg-blue-50/40'
                          : 'bg-slate-50/40'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-2 min-w-0">
                        {activeTrace.parallelAgents.adjudicator.status === 'running' ? (
                          <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0 mt-0.5 sm:mt-0" />
                        ) : activeTrace.parallelAgents.adjudicator.status === 'done' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
                        ) : (
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5 sm:mt-0" />
                        )}
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900">
                            Stage 3 · Adjudicator
                          </span>
                          <span className="text-slate-300 mx-1.5">·</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {activeTrace.parallelAgents.adjudicator.model}
                          </span>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {activeTrace.parallelAgents.adjudicator.status === 'running'
                              ? 'Reconciling blinded Contract A, Contract B, and Scout reports into final 3-way verdict...'
                              : activeTrace.parallelAgents.adjudicator.status === 'done'
                                ? `${activeTrace.parallelAgents.adjudicator.summary || 'Reconciled final verdict.'}${activeTrace.tier2?.verdictChanged ? ' (Refined Tier 1 verdict)' : ''}`
                                : 'Waiting for all 3 parallel specialist lanes to finish...'}
                          </p>
                        </div>
                      </div>

                      <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                        {activeTrace.parallelAgents.adjudicator.status === 'done'
                          ? formatDurationMs(activeTrace.parallelAgents.adjudicator.durationMs)
                          : activeTrace.parallelAgents.adjudicator.status === 'running'
                            ? 'Synthesizing'
                            : 'Standby'}
                      </span>
                    </div>
                  )}
                </>
              )}

              {/* Legacy single-agent Tier 2 Tool Feed (for previously cached results without parallelAgents) */}
              {activeTrace.escalated && !activeTrace.parallelAgents && activeTrace.tier2 && (
                <div className="border-t border-slate-200 divide-y divide-slate-100">
                  {activeTrace.tier2.toolSteps.map((step) => (
                    <div
                      key={step.stepIndex}
                      className="px-5 py-3 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <ToolIcon toolName={step.toolName} />
                          <code className="font-mono text-xs font-semibold text-slate-900">
                            {formatToolCallSignature(step)}
                          </code>
                        </div>
                        {step.summary && <p className="text-xs text-slate-600 pl-5">{step.summary}</p>}
                      </div>
                      {step.jumpTarget && (
                        <button
                          type="button"
                          onClick={() => onJumpToCode(step.jumpTarget!)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 shrink-0"
                        >
                          Inspect
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Loading Skeleton (Single-shot mode without live trace) */}
          {isRunningSelected && !activeResult && !activeTrace && (
            <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-4">
              <div className="flex items-center gap-3 text-sm font-medium text-blue-800">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  Running independent behavioral contract extraction across Codebase A and Codebase
                  B via {activeProvider?.name || 'AI'} ({selectedModel})...
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="h-36 bg-slate-100 rounded animate-pulse" />
                <div className="h-36 bg-slate-100 rounded animate-pulse" />
              </div>
            </div>
          )}

          {/* Empty / Unanalyzed State */}
          {!isRunningSelected && !activeResult && activeRow && (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800">
                {activeRow.objectId} has not been semantically verified yet.
              </p>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                {llmConfig.verificationMode === 'tiered-parallel'
                  ? `Click Analyze Selected to run Tier 1 Fast Triage (${llmConfig.triageModel}) and automatically fan out GAP, LOW-confidence, or DRIFT findings to 3 parallel specialists (Blinded A, Blinded B, Graph/Tag Scout) → Adjudicator (${llmConfig.adjudicatorModel}).`
                  : llmConfig.verificationMode === 'strict-parallel'
                    ? `Click Analyze Selected to fan out immediately to 3 parallel specialists (Blinded A, Blinded B, Graph/Tag Scout) and reconcile contracts via the Adjudicator (${llmConfig.adjudicatorModel}).`
                    : `Click Analyze Selected to send this requirement along with line-numbered source files, Graphify call neighborhoods, and @req tag maps from Codebase A and Codebase B to ${activeProvider?.name || 'the selected provider'} (${selectedModel}).`}
              </p>
              <button
                type="button"
                disabled={Boolean(analyzingReqId) || !providerReady}
                onClick={() => onAnalyzeSingle(activeRow.objectId)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5" />
                Verify {activeRow.objectId} Now
              </button>
            </div>
          )}

          {/* Populated Analysis Result */}
          {activeResult && (
            <>
              {/* 3-Way Alignment Strip */}
              <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <div className="p-4">
                  <p className="text-xs text-slate-500">Spec vs Codebase A</p>
                  <p className={`text-base font-mono mt-1 ${alignmentLabelClass(activeResult.specVsA)}`}>
                    {activeResult.specVsA}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Spec vs Codebase B</p>
                  <p className={`text-base font-mono mt-1 ${alignmentLabelClass(activeResult.specVsB)}`}>
                    {activeResult.specVsB}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Codebase A vs Codebase B</p>
                  <p className={`text-base font-mono mt-1 ${alignmentLabelClass(activeResult.aVsB)}`}>
                    {activeResult.aVsB}
                  </p>
                </div>
              </div>

              {/* Independent Behavioral Contracts Side-by-Side */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                {[
                  { title: codebaseA?.label || 'Codebase A', contract: activeResult.contractA },
                  { title: codebaseB?.label || 'Codebase B', contract: activeResult.contractB },
                ].map(({ title, contract }) => (
                  <div
                    key={title}
                    className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <p className="text-xs text-slate-500">Extracted Behavioral Contract</p>
                        <h4 className="text-sm font-semibold text-slate-900 mt-0.5">{title}</h4>
                      </div>
                      <span
                        className={`text-xs font-mono ${
                          contract.implementationPresent
                            ? 'text-emerald-700 font-semibold'
                            : 'text-red-700 font-semibold'
                        }`}
                      >
                        {contract.implementationPresent ? 'IMPLEMENTED' : 'MISSING'} ·{' '}
                        {contract.confidence}
                      </span>
                    </div>

                    <dl className="space-y-3 text-xs">
                      <div>
                        <dt className="text-slate-500 font-medium">Mapped Symbols</dt>
                        <dd className="font-mono text-slate-900 mt-0.5">
                          {contract.mappedSymbols.length > 0
                            ? contract.mappedSymbols.join(', ')
                            : 'None mapped'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 font-medium">Thresholds &amp; Units</dt>
                        <dd className="text-slate-800 leading-relaxed mt-0.5">
                          {contract.thresholdsAndUnits}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 font-medium">NaN &amp; Error Handling</dt>
                        <dd className="text-slate-800 leading-relaxed mt-0.5">
                          {contract.errorAndNanHandling}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 font-medium">State Transitions &amp; Latching</dt>
                        <dd className="text-slate-800 leading-relaxed mt-0.5">
                          {contract.stateTransitions}
                        </dd>
                      </div>
                    </dl>

                    {contract.anchors.length > 0 && (
                      <div className="pt-2 space-y-2">
                        <p className="text-xs font-medium text-slate-500">
                          Code Anchors ({contract.anchors.length})
                        </p>
                        {contract.anchors.map((a, idx) => renderAnchorButton(a, idx))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Classified Drift Findings */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Classified Drift Findings ({activeResult.findings.length})
                  </h4>
                  <span className="text-xs text-slate-500">
                    Anchored to exact file:line evidence
                  </span>
                </div>

                {activeResult.findings.length === 0 ? (
                  <div className="p-6 flex items-center gap-3 text-sm text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      No semantic drift, contract violations, or trace tag anomalies detected for{' '}
                      <span className="font-mono font-semibold">{activeResult.reqId}</span>.
                    </span>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {activeResult.findings.map((finding, idx) => (
                      <div key={finding.id || idx} className="p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0" />
                            <span className={`font-mono ${driftCategoryClass(finding.category)}`}>
                              {finding.category}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono text-slate-700 font-medium">
                              {finding.severity}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono text-slate-500">
                              {finding.comparison}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <h5 className="text-sm font-semibold text-slate-900">{finding.title}</h5>
                          <p className="text-sm text-slate-700 leading-relaxed">
                            {finding.explanation}
                          </p>
                          {finding.specClauseText && (
                            <p className="text-xs text-slate-500 pt-1">
                              Normative clause: &ldquo;{finding.specClauseText}&rdquo;
                            </p>
                          )}
                        </div>

                        {finding.anchors.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                            {finding.anchors.map((a, aIdx) => renderAnchorButton(a, aIdx))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recommended Action & Trace Tag Audit */}
              {(activeResult.recommendedAction || activeResult.traceTagIssues.length > 0) && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                  {activeResult.recommendedAction && (
                    <div>
                      <p className="text-xs font-semibold text-slate-500">Recommended Action</p>
                      <p className="text-sm text-slate-800 mt-1 leading-relaxed">
                        {activeResult.recommendedAction}
                      </p>
                    </div>
                  )}
                  {activeResult.traceTagIssues.length > 0 && (
                    <div className="pt-3 border-t border-slate-100">
                      <p className="text-xs font-semibold text-slate-500">
                        @req Trace Tag Audit Notes
                      </p>
                      <ul className="mt-1.5 space-y-1 text-xs text-slate-700 list-disc pl-4">
                        {activeResult.traceTagIssues.map((issue, idx) => (
                          <li key={idx}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
