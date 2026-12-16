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
} from 'lucide-react';
import type {
  AlignmentStatus,
  CodeAnchor,
  CodebaseBundle,
  DriftCategory,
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
  selectedReqId: string;
  onSelectReqId: (reqId: string) => void;
  analyzingReqId: string | null;
  batchProgress: { current: number; total: number } | null;
  analysisError: string | null;
  providers: ProviderInfo[];
  llmConfig: LlmConfig;
  onProviderChange: (providerId: string) => void;
  onModelChange: (model: string) => void;
  onOpenLlmConfig: () => void;
  onAnalyzeSingle: (reqId: string) => void;
  onAnalyzeAll: () => void;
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

export const DriftAnalyzerView: React.FC<DriftAnalyzerViewProps> = ({
  spec,
  codebaseA,
  codebaseB,
  analyses,
  selectedReqId,
  onSelectReqId,
  analyzingReqId,
  batchProgress,
  analysisError,
  providers,
  llmConfig,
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

  const isRunningSelected = activeRow && analyzingReqId === activeRow.objectId;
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
                Stop Batch ({batchProgress.current}/{batchProgress.total})
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!activeRow || Boolean(analyzingReqId) || !providerReady}
                  onClick={() => activeRow && onAnalyzeSingle(activeRow.objectId)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {isRunningSelected ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Analyze Selected
                </button>
                <button
                  type="button"
                  disabled={Boolean(analyzingReqId) || verifiableRows.length === 0 || !providerReady}
                  onClick={onAnalyzeAll}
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
                    {activeProvider.protocol === 'gemini'
                      ? `Thinking: ${llmConfig.thinkingLevel}`
                      : `Temp: ${llmConfig.temperature.toFixed(2)}`}{' '}
                    · {Math.round(llmConfig.maxContextChars / 1000)}k ctx
                    {llmConfig.customInstructions.trim() ? ' · Custom rules' : ''}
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
              const isSelected = activeRow?.objectId === row.objectId;
              const isBusy = analyzingReqId === row.objectId;
              const worstStatus: AlignmentStatus | undefined = res
                ? [res.specVsA, res.specVsB, res.aVsB].includes('GAP')
                  ? 'GAP'
                  : [res.specVsA, res.specVsB, res.aVsB].includes('DRIFT')
                    ? 'DRIFT'
                    : [res.specVsA, res.specVsB, res.aVsB].includes('PARTIAL')
                      ? 'PARTIAL'
                      : 'ALIGNED'
                : undefined;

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
                      <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 font-medium">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Analyzing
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

          {/* Loading Skeleton */}
          {isRunningSelected && !activeResult && (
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
                Click Analyze Selected to send this requirement along with line-numbered source
                files, Graphify call neighborhoods, and @req tag maps from Codebase A and Codebase B
                to {activeProvider?.name || 'the selected provider'} ({selectedModel}).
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
