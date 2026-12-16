import React, { useMemo, useState } from 'react';
import {
  Download,
  FileJson,
  FileText,
  FileSpreadsheet,
  Search,
  ExternalLink,
  ShieldAlert,
  Loader2,
  Table2,
  Terminal,
} from 'lucide-react';
import {
  exportAnnotatedDoorsXlsx,
  exportDriftReportMarkdown,
  exportTraceabilityMatrixJson,
} from '../lib/exporters';
import { downloadOfflineCliScript } from '../lib/cliGenerator';
import { alignmentLabelClass, driftCategoryClass } from './DriftAnalyzerView';
import type {
  CodebaseBundle,
  DriftCategory,
  OrphanFunctionRecord,
  ParsedDoorsSpec,
  RequirementAnalysisResult,
} from '../types/harness';
import type { CodeJumpTarget } from './GraphCodeInspectorView';

interface TraceabilityMatrixViewProps {
  spec: ParsedDoorsSpec | null;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  analyses: Record<string, RequirementAnalysisResult>;
  orphans: OrphanFunctionRecord[];
  auditingOrphans: boolean;
  orphanError: string | null;
  activeProviderLabel: string;
  onAuditOrphans: () => void;
  onOpenRequirement: (reqId: string) => void;
  onJumpToCode: (target: CodeJumpTarget) => void;
  onLoadDemo: () => void;
}

const ALL_DRIFT_CATEGORIES: DriftCategory[] = [
  'SPEC_GAP',
  'SPEC_CONTRACT_DRIFT',
  'CROSS_IMPL_SEMANTIC_DRIFT',
  'PHANTOM_BEHAVIOR',
  'TRACE_TAG_DRIFT',
];

export const TraceabilityMatrixView: React.FC<TraceabilityMatrixViewProps> = ({
  spec,
  codebaseA,
  codebaseB,
  analyses,
  orphans,
  auditingOrphans,
  orphanError,
  activeProviderLabel,
  onAuditOrphans,
  onOpenRequirement,
  onJumpToCode,
  onLoadDemo,
}) => {
  const [subView, setSubView] = useState<'matrix' | 'orphans'>('matrix');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ISSUES' | 'ALIGNED' | 'PENDING'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DriftCategory>('ALL');

  const matrixRows = useMemo(() => {
    if (!spec) return [];
    const q = search.trim().toLowerCase();

    return spec.rows
      .filter((r) => r.kind === 'REQUIREMENT' || r.kind === 'DEPRECATED')
      .map((row) => {
        const res = analyses[row.objectId] || null;
        const categories = res
          ? Array.from(new Set(res.findings.map((f) => f.category)))
          : [];
        const hasIssue =
          res !== null &&
          (res.findings.length > 0 ||
            [res.specVsA, res.specVsB, res.aVsB].some((s) => s === 'DRIFT' || s === 'GAP'));
        const isAligned =
          res !== null &&
          !hasIssue &&
          res.specVsA === 'ALIGNED' &&
          res.specVsB === 'ALIGNED' &&
          res.aVsB === 'ALIGNED';

        return { row, res, categories, hasIssue, isAligned };
      })
      .filter(({ row, res, categories, hasIssue, isAligned }) => {
        if (statusFilter === 'ISSUES' && !hasIssue) return false;
        if (statusFilter === 'ALIGNED' && !isAligned) return false;
        if (statusFilter === 'PENDING' && res !== null) return false;
        if (categoryFilter !== 'ALL' && !categories.includes(categoryFilter)) return false;

        if (!q) return true;
        return (
          row.objectId.toLowerCase().includes(q) ||
          row.sectionPath.toLowerCase().includes(q) ||
          row.text.toLowerCase().includes(q) ||
          (res?.contractA.mappedSymbols.join(' ').toLowerCase().includes(q) ?? false) ||
          (res?.contractB.mappedSymbols.join(' ').toLowerCase().includes(q) ?? false)
        );
      });
  }, [spec, analyses, search, statusFilter, categoryFilter]);

  const driftCounts = useMemo(() => {
    const counts: Record<DriftCategory, number> = {
      SPEC_GAP: 0,
      SPEC_CONTRACT_DRIFT: 0,
      CROSS_IMPL_SEMANTIC_DRIFT: 0,
      PHANTOM_BEHAVIOR: 0,
      TRACE_TAG_DRIFT: 0,
    };
    for (const res of Object.values(analyses)) {
      for (const f of res.findings) {
        counts[f.category] = (counts[f.category] || 0) + 1;
      }
    }
    return counts;
  }, [analyses]);

  if (!spec) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-4">
        <Table2 className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">
            No Traceability Data Available
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Load a DOORS specification and codebases to inspect the 3-way traceability matrix,
            orphan function audit, and export reports.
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

  return (
    <div className="space-y-5">
      {/* Export & Mode Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          <button
            type="button"
            onClick={() => setSubView('matrix')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subView === 'matrix'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            3-Way Traceability Matrix ({matrixRows.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('orphans')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subView === 'orphans'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Orphan Function Audit ({orphans.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportTraceabilityMatrixJson(spec, codebaseA, codebaseB, analyses, orphans)
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileJson className="w-3.5 h-3.5 text-slate-500" />
            traceability_matrix.json
          </button>
          <button
            type="button"
            onClick={() =>
              exportDriftReportMarkdown(spec, codebaseA, codebaseB, analyses, orphans)
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            drift_report.md
          </button>
          <button
            type="button"
            onClick={downloadOfflineCliScript}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3.5 h-3.5 text-slate-500" />
            Offline CLI (.mjs)
          </button>
          <button
            type="button"
            onClick={() => exportAnnotatedDoorsXlsx(spec, analyses, orphans)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Annotated DOORS .xlsx
          </button>
        </div>
      </div>

      {/* Drift Category Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        {ALL_DRIFT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              setSubView('matrix');
              setCategoryFilter((prev) => (prev === cat ? 'ALL' : cat));
            }}
            className={`p-3.5 text-left transition-colors ${
              categoryFilter === cat ? 'bg-blue-50/70' : 'hover:bg-slate-50'
            }`}
          >
            <p className="text-[11px] font-mono text-slate-500 truncate">{cat}</p>
            <p className={`text-lg font-mono tabular-nums mt-0.5 ${driftCounts[cat] > 0 ? driftCategoryClass(cat) : 'text-slate-900 font-semibold'}`}>
              {driftCounts[cat]}
            </p>
          </button>
        ))}
      </div>

      {/* Sub-view 1: 3-Way Matrix */}
      {subView === 'matrix' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by Req ID, section, text, or mapped symbol..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    ['ALL', 'All'],
                    ['ISSUES', 'Drift / Gaps'],
                    ['ALIGNED', 'Aligned'],
                    ['PENDING', 'Pending'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | DriftCategory)}
                className="text-xs font-mono border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700"
              >
                <option value="ALL">All Drift Categories</option>
                {ALL_DRIFT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Req ID</th>
                  <th className="py-2.5 px-3">Section &amp; Clauses</th>
                  <th className="py-2.5 px-3">Codebase A Symbols</th>
                  <th className="py-2.5 px-3">Codebase B Symbols</th>
                  <th className="py-2.5 px-3">Spec vs A</th>
                  <th className="py-2.5 px-3">Spec vs B</th>
                  <th className="py-2.5 px-3">A vs B</th>
                  <th className="py-2.5 px-3">Drift Categories</th>
                  <th className="py-2.5 px-4 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {matrixRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-500">
                      No requirements match the active filter criteria.
                    </td>
                  </tr>
                ) : (
                  matrixRows.map(({ row, res, categories }) => (
                    <tr key={row.objectId} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.objectId}
                        {row.kind === 'DEPRECATED' && (
                          <div className="text-[11px] text-amber-700 font-normal">DEPRECATED</div>
                        )}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <p className="text-slate-500 truncate">{row.sectionPath}</p>
                        <p className="text-slate-800 line-clamp-2 mt-0.5">{row.text}</p>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                          {row.clauses.length} clauses · {row.rowHash.slice(0, 8)}
                        </p>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700 max-w-[180px]">
                        {res
                          ? res.contractA.mappedSymbols.join(', ') || '—'
                          : 'Pending'}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700 max-w-[180px]">
                        {res
                          ? res.contractB.mappedSymbols.join(', ') || '—'
                          : 'Pending'}
                      </td>
                      <td className={`py-3 px-3 font-mono whitespace-nowrap ${alignmentLabelClass(res?.specVsA)}`}>
                        {res?.specVsA || '—'}
                      </td>
                      <td className={`py-3 px-3 font-mono whitespace-nowrap ${alignmentLabelClass(res?.specVsB)}`}>
                        {res?.specVsB || '—'}
                      </td>
                      <td className={`py-3 px-3 font-mono whitespace-nowrap ${alignmentLabelClass(res?.aVsB)}`}>
                        {res?.aVsB || '—'}
                      </td>
                      <td className="py-3 px-3 font-mono space-y-0.5">
                        {categories.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          categories.map((c) => (
                            <div key={c} className={driftCategoryClass(c)}>
                              {c}
                            </div>
                          ))
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenRequirement(row.objectId)}
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                        >
                          Details
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-view 2: Orphan Function Audit */}
      {subView === 'orphans' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Orphan Function &amp; Phantom Behavior Audit
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Functions present in Graphify call graphs with no active DOORS requirement mapping.
                Run an AI audit via {activeProviderLabel} to distinguish benign helpers from
                unauthorized PHANTOM_BEHAVIOR.
              </p>
            </div>
            <button
              type="button"
              disabled={auditingOrphans || orphans.length === 0}
              onClick={onAuditOrphans}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {auditingOrphans ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              Run Phantom Audit
            </button>
          </div>

          {orphanError && (
            <div className="px-4 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800">
              {orphanError}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Codebase</th>
                  <th className="py-2.5 px-3">Symbol &amp; Location</th>
                  <th className="py-2.5 px-3 text-right">Fan-In / Out</th>
                  <th className="py-2.5 px-3">@req Tag</th>
                  <th className="py-2.5 px-3">Phantom Behavior Assessment</th>
                  <th className="py-2.5 px-4 text-right">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {orphans.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      Every Graphify function node is currently mapped to an active DOORS
                      requirement.
                    </td>
                  </tr>
                ) : (
                  orphans.map((o) => (
                    <tr key={`${o.codebase}-${o.nodeId}`} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        Codebase {o.codebase}
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-mono font-semibold text-slate-900">{o.symbol}</p>
                        <p className="font-mono text-slate-500 text-[11px] tabular-nums">
                          {o.file}:{o.lineStart || '?'}
                          {o.lineEnd ? `-${o.lineEnd}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {o.inDegree} in / {o.outDegree} out
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {o.hasReqTag ? (
                          <span className="text-amber-700 font-semibold">Stale / Deprecated Tag</span>
                        ) : (
                          <span className="text-slate-400">Untagged</span>
                        )}
                      </td>
                      <td className="py-3 px-3 max-w-md">
                        {o.phantomAssessment ? (
                          <div className="space-y-0.5">
                            <span
                              className={`font-mono ${
                                o.phantomAssessment.isPhantomBehavior
                                  ? 'text-rose-800 font-semibold'
                                  : 'text-emerald-700 font-semibold'
                              }`}
                            >
                              {o.phantomAssessment.isPhantomBehavior
                                ? 'PHANTOM_BEHAVIOR'
                                : 'BENIGN UTILITY'}{' '}
                              · {o.phantomAssessment.riskLevel}
                            </span>
                            <p className="text-slate-700 leading-relaxed">
                              {o.phantomAssessment.summary}
                            </p>
                          </div>
                        ) : (
                          <span className="text-slate-400">
                            Pending audit — click Run Gemini Phantom Audit
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToCode({
                              codebase: o.codebase,
                              file: o.file,
                              lineStart: o.lineStart || 1,
                              lineEnd: o.lineEnd,
                              symbol: o.nodeId,
                            })
                          }
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                        >
                          View Code
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subtle Export Note */}
      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
        <span className="inline-flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5" />
          Annotated DOORS .xlsx preserves all original worksheet columns and appends 3-way drift
          verdicts, atomic clause hashes, and orphan audit sheets.
        </span>
      </div>
    </div>
  );
};
