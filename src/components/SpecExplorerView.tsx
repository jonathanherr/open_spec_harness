import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Search,
  Sparkles,
  FileSpreadsheet,
} from 'lucide-react';
import type { DoorsRowKind, ParsedDoorsSpec } from '../types/harness';

interface SpecExplorerViewProps {
  spec: ParsedDoorsSpec | null;
  onLoadDemo: () => void;
  onInspectRequirementInAnalyzer: (reqId: string) => void;
}

export const SpecExplorerView: React.FC<SpecExplorerViewProps> = ({
  spec,
  onLoadDemo,
  onInspectRequirementInAnalyzer,
}) => {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | DoorsRowKind>('ALL');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  const sections = useMemo(() => {
    if (!spec) return [];
    const map = new Map<string, { path: string; reqCount: number; clauseCount: number; level: number }>();
    for (const row of spec.rows) {
      const existing = map.get(row.sectionPath);
      const depth = row.sectionPath.split(' / ').length;
      if (!existing) {
        map.set(row.sectionPath, {
          path: row.sectionPath,
          reqCount: row.kind === 'REQUIREMENT' ? 1 : 0,
          clauseCount: row.clauses.length,
          level: depth,
        });
      } else {
        if (row.kind === 'REQUIREMENT') existing.reqCount += 1;
        existing.clauseCount += row.clauses.length;
      }
    }
    return Array.from(map.values());
  }, [spec]);

  const filteredRows = useMemo(() => {
    if (!spec) return [];
    const q = search.trim().toLowerCase();
    return spec.rows.filter((row) => {
      if (kindFilter !== 'ALL' && row.kind !== kindFilter) return false;
      if (selectedSection !== 'ALL' && !row.sectionPath.startsWith(selectedSection)) return false;
      if (!q) return true;
      return (
        row.objectId.toLowerCase().includes(q) ||
        row.heading.toLowerCase().includes(q) ||
        row.text.toLowerCase().includes(q) ||
        row.sectionPath.toLowerCase().includes(q) ||
        row.rowHash.toLowerCase().includes(q)
      );
    });
  }, [spec, search, kindFilter, selectedSection]);

  if (!spec) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-4">
        <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">No DOORS Specification Loaded</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Upload a DOORS .xlsx export from the Inputs tab or load the built-in aerospace safety
            controller dataset to explore hierarchical section paths and atomic shall clauses.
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

  const kindColor = (kind: DoorsRowKind) => {
    switch (kind) {
      case 'REQUIREMENT':
        return 'text-blue-700 font-semibold';
      case 'HEADING':
        return 'text-slate-700 font-semibold';
      case 'DEPRECATED':
        return 'text-amber-700 font-semibold';
      default:
        return 'text-slate-500 font-medium';
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Metric Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs text-slate-500">Source Workbook</p>
          <p className="text-sm font-mono font-medium text-slate-900 truncate mt-1" title={spec.fileName}>
            {spec.fileName}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Normative Requirements</p>
          <p className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
            {spec.counts.requirements}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Atomic Shall Clauses</p>
          <p className="text-lg font-mono font-semibold text-blue-700 tabular-nums mt-0.5">
            {spec.counts.atomicClauses}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Section Headings</p>
          <p className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
            {spec.counts.headings}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Deprecated Rows</p>
          <p className="text-lg font-mono font-semibold text-amber-700 tabular-nums mt-0.5">
            {spec.counts.deprecated}
          </p>
        </div>
      </div>

      {/* Main Split View: Section Hierarchy Tree + Requirement & Clause Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Tree */}
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Section Hierarchy</h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">{sections.length}</span>
          </div>
          <div className="p-2 max-h-[640px] overflow-y-auto space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedSection('ALL')}
              className={`w-full text-left px-3 py-2 rounded-md text-xs flex items-center justify-between transition-colors ${
                selectedSection === 'ALL'
                  ? 'bg-blue-50 text-blue-800 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="truncate">All Sections</span>
              <span className="font-mono tabular-nums text-slate-500">
                {spec.counts.requirements}
              </span>
            </button>

            {sections.map((sec) => {
              const parts = sec.path.split(' / ');
              const leaf = parts[parts.length - 1];
              const isSelected = selectedSection === sec.path;
              return (
                <button
                  key={sec.path}
                  type="button"
                  onClick={() => setSelectedSection(sec.path)}
                  style={{ paddingLeft: `${Math.min(parts.length - 1, 3) * 12 + 12}px` }}
                  className={`w-full text-left pr-3 py-2 rounded-md text-xs flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                  title={sec.path}
                >
                  <span className="truncate">{leaf}</span>
                  <span className="font-mono tabular-nums text-slate-400 shrink-0">
                    {sec.reqCount > 0 ? `${sec.reqCount}r` : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Table */}
        <div className="lg:col-span-9 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, section path, clause text, or hash..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
              {(['ALL', 'REQUIREMENT', 'HEADING', 'DEPRECATED', 'INFO'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    kindFilter === k
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {k === 'ALL'
                    ? 'All'
                    : k.charAt(0) + k.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 w-32">Object ID</th>
                  <th className="py-2.5 px-3 w-28">Class</th>
                  <th className="py-2.5 px-3">Statement &amp; Atomic Clauses</th>
                  <th className="py-2.5 px-3 w-28 text-right">Hash</th>
                  <th className="py-2.5 px-4 w-24 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500 text-sm">
                      No DOORS rows match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const hasClauses = row.clauses.length > 0;
                    const isExpanded = expandedRows[row.objectId] ?? row.clauses.length > 1;
                    return (
                      <React.Fragment key={`${row.objectId}-${row.rowIndex}`}>
                        <tr className="hover:bg-slate-50/70 align-top">
                          <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {hasClauses ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRows((prev) => ({
                                      ...prev,
                                      [row.objectId]: !isExpanded,
                                    }))
                                  }
                                  className="text-slate-400 hover:text-slate-700"
                                  aria-label="Toggle atomic clauses"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-3.5 inline-block" />
                              )}
                              <span>{row.objectId}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 pl-5 mt-0.5 tabular-nums">
                              L{row.objectLevel} {row.outlineNumber ? `· ${row.outlineNumber}` : ''}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-xs whitespace-nowrap">
                            <span className={kindColor(row.kind)}>{row.kind}</span>
                            {row.priority && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {row.priority}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 space-y-1.5">
                            <div className="text-xs text-slate-500">
                              {row.sectionPath}
                              {row.verificationMethod && ` · ${row.verificationMethod}`}
                              {row.status && row.status !== 'Active' && ` · ${row.status}`}
                            </div>
                            {row.heading && (
                              <p className="font-semibold text-slate-900">{row.heading}</p>
                            )}
                            {row.text && (
                              <p
                                className={`text-sm leading-relaxed ${
                                  row.kind === 'DEPRECATED'
                                    ? 'text-slate-400 line-through'
                                    : 'text-slate-800'
                                }`}
                              >
                                {row.text}
                              </p>
                            )}

                            {/* Expanded Atomic Clauses */}
                            {hasClauses && isExpanded && (
                              <div className="pt-2 space-y-1.5">
                                <p className="text-[11px] font-medium text-slate-500">
                                  Atomic Clauses ({row.clauses.length})
                                </p>
                                <div className="divide-y divide-slate-100 border border-slate-200 rounded-md bg-slate-50/50">
                                  {row.clauses.map((clause) => (
                                    <div
                                      key={clause.clauseId}
                                      className="px-3 py-2 flex items-start justify-between gap-3 text-xs"
                                    >
                                      <div className="space-y-0.5">
                                        <span className="font-mono font-semibold text-blue-700 mr-2">
                                          {clause.clauseId}
                                        </span>
                                        <span className="text-slate-700 leading-relaxed">
                                          {clause.text}
                                        </span>
                                      </div>
                                      <span
                                        className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums"
                                        title={`Deterministic clause hash: ${clause.rowHash}`}
                                      >
                                        {clause.rowHash.slice(0, 8)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </td>

                          <td
                            className="py-3 px-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap"
                            title={row.rowHash}
                          >
                            {row.rowHash.slice(0, 8)}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {(row.kind === 'REQUIREMENT' || row.kind === 'DEPRECATED') && (
                              <button
                                type="button"
                                onClick={() => onInspectRequirementInAnalyzer(row.objectId)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                Verify
                              </button>
                            )}
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
