import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Search,
  Sparkles,
  FileSpreadsheet,
  ExternalLink,
  Code2,
} from 'lucide-react';
import type {
  CodebaseBundle,
  DoorsRow,
  DoorsRowKind,
  ParsedDoorsSpec,
  ReqTagMatch,
  RequirementAnalysisResult,
} from '../types/harness';
import type { CodeJumpTarget } from './GraphCodeInspectorView';
import { retrieveFunctionCandidatesForRequirement } from '../lib/codeScanner';
import { alignmentLabelClass } from './DriftAnalyzerView';

interface SpecExplorerViewProps {
  spec: ParsedDoorsSpec | null;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  analyses: Record<string, RequirementAnalysisResult>;
  onLoadDemo: () => void;
  onInspectRequirementInAnalyzer: (reqId: string) => void;
  onJumpToCode: (target: CodeJumpTarget) => void;
}

interface CodeLinkItem {
  codebase: 'A' | 'B';
  source: 'AI' | 'TAG' | 'LEXICAL';
  symbol: string;
  file: string;
  lineStart: number;
  lineEnd?: number;
  nodeId?: string;
  quote?: string;
}

function shortFileName(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] || filePath;
}

function buildLinksForCodebase(
  codebase: 'A' | 'B',
  bundle: CodebaseBundle | null,
  row: DoorsRow,
  tags: ReqTagMatch[],
  analysis: RequirementAnalysisResult | null
): CodeLinkItem[] {
  const links: CodeLinkItem[] = [];
  const seen = new Set<string>();

  // 1. Prefer AI-verified semantic anchors when available
  const contract = analysis ? (codebase === 'A' ? analysis.contractA : analysis.contractB) : null;
  if (contract && contract.anchors.length > 0) {
    for (const anchor of contract.anchors) {
      const key = `${anchor.file}:${anchor.lineStart}:${anchor.symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Try to resolve matching Graphify nodeId for inspector highlighting
      let nodeId: string | undefined;
      if (bundle?.graph) {
        const matchedNode = bundle.graph.nodes.find(
          (n) =>
            n.id === anchor.symbol ||
            n.label === anchor.symbol ||
            n.id.endsWith(`.${anchor.symbol}`) ||
            n.id.endsWith(`::${anchor.symbol}`)
        );
        if (matchedNode) nodeId = matchedNode.id;
      }

      links.push({
        codebase,
        source: 'AI',
        symbol: anchor.symbol || shortFileName(anchor.file),
        file: anchor.file,
        lineStart: anchor.lineStart || 1,
        lineEnd: anchor.lineEnd || anchor.lineStart || 1,
        nodeId,
        quote: anchor.quote,
      });
    }
  } else if (contract && contract.mappedSymbols.length > 0 && bundle?.graph) {
    // Fallback to Graphify node lookup for AI-mapped symbol names
    for (const sym of contract.mappedSymbols) {
      const node = bundle.graph.nodes.find(
        (n) =>
          n.id === sym ||
          n.label === sym ||
          n.id.endsWith(`.${sym}`) ||
          n.id.endsWith(`::${sym}`)
      );
      if (!node || !node.file) continue;
      const key = `${node.file}:${node.lineStart || 1}:${node.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({
        codebase,
        source: 'AI',
        symbol: node.label || node.id,
        file: node.file,
        lineStart: node.lineStart || 1,
        lineEnd: node.lineEnd,
        nodeId: node.id,
      });
    }
  }

  // 2. Always include deterministic @req tag matches (deduped against AI anchors on same symbol/file)
  for (const tag of tags) {
    const graphNode = tag.symbolId && bundle?.graph ? bundle.graph.nodesById[tag.symbolId] : null;
    const symbolLabel = graphNode?.label || tag.symbolName || shortFileName(tag.file);
    const alreadyCovered = links.some(
      (l) =>
        (l.file === tag.file || l.file.endsWith(tag.file) || tag.file.endsWith(l.file)) &&
        (l.symbol === symbolLabel || Math.abs(l.lineStart - tag.line) <= 6)
    );
    if (alreadyCovered) continue;

    const key = `${tag.file}:${tag.line}:${symbolLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);

    links.push({
      codebase,
      source: 'TAG',
      symbol: symbolLabel,
      file: tag.file,
      lineStart: graphNode?.lineStart || tag.line,
      lineEnd: graphNode?.lineEnd || tag.line,
      nodeId: graphNode?.id || tag.symbolId || undefined,
      quote: tag.rawLine.trim(),
    });
  }

  // 3. When no AI anchors or @req tags exist on an active requirement, surface top deterministic BM25 Graphify candidates
  if (links.length === 0 && !analysis && row.kind === 'REQUIREMENT' && bundle?.graph) {
    const lexicalCandidates = retrieveFunctionCandidatesForRequirement(
      bundle,
      row.objectId,
      row.text,
      row.sectionPath,
      { seedLimit: 2, maxNodes: 2, callExpansionHops: 1, minLexicalScore: 5.0 }
    );
    for (const c of lexicalCandidates) {
      if (c.hopDepth > 0) continue;
      links.push({
        codebase,
        source: 'LEXICAL',
        symbol: c.symbol,
        file: c.file,
        lineStart: c.lineStart,
        lineEnd: c.lineEnd,
        nodeId: c.nodeId,
      });
    }
  }

  return links;
}

export const SpecExplorerView: React.FC<SpecExplorerViewProps> = ({
  spec,
  codebaseA,
  codebaseB,
  analyses,
  onLoadDemo,
  onInspectRequirementInAnalyzer,
  onJumpToCode,
}) => {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | DoorsRowKind>('ALL');
  const [traceFilter, setTraceFilter] = useState<'ALL' | 'LINKED' | 'UNLINKED'>('ALL');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Pre-index @req tags by uppercase requirement ID for instant O(1) lookup
  const tagsByReqA = useMemo(() => {
    const map: Record<string, ReqTagMatch[]> = {};
    for (const tag of codebaseA?.allReqTags || []) {
      const k = tag.reqId.toUpperCase();
      if (!map[k]) map[k] = [];
      map[k].push(tag);
    }
    return map;
  }, [codebaseA]);

  const tagsByReqB = useMemo(() => {
    const map: Record<string, ReqTagMatch[]> = {};
    for (const tag of codebaseB?.allReqTags || []) {
      const k = tag.reqId.toUpperCase();
      if (!map[k]) map[k] = [];
      map[k].push(tag);
    }
    return map;
  }, [codebaseB]);

  // Compute resolved code links for every DOORS row
  const rowCodeLinks = useMemo(() => {
    const result: Record<string, { linksA: CodeLinkItem[]; linksB: CodeLinkItem[] }> = {};
    if (!spec) return result;
    for (const row of spec.rows) {
      const upperId = row.objectId.toUpperCase();
      const analysis = analyses[row.objectId] || null;
      result[row.objectId] = {
        linksA: buildLinksForCodebase('A', codebaseA, row, tagsByReqA[upperId] || [], analysis),
        linksB: buildLinksForCodebase('B', codebaseB, row, tagsByReqB[upperId] || [], analysis),
      };
    }
    return result;
  }, [spec, codebaseA, codebaseB, tagsByReqA, tagsByReqB, analyses]);

  const tracedReqCounts = useMemo(() => {
    if (!spec) return { inA: 0, inB: 0, total: 0 };
    const reqs = spec.rows.filter((r) => r.kind === 'REQUIREMENT');
    let inA = 0;
    let inB = 0;
    for (const r of reqs) {
      const links = rowCodeLinks[r.objectId];
      if (links?.linksA.length) inA += 1;
      if (links?.linksB.length) inB += 1;
    }
    return { inA, inB, total: reqs.length };
  }, [spec, rowCodeLinks]);

  const sections = useMemo(() => {
    if (!spec) return [];
    const map = new Map<
      string,
      { path: string; reqCount: number; clauseCount: number; level: number }
    >();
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

      const links = rowCodeLinks[row.objectId] || { linksA: [], linksB: [] };
      const hasAnyCode = links.linksA.length > 0 || links.linksB.length > 0;
      if (traceFilter === 'LINKED' && !hasAnyCode) return false;
      if (traceFilter === 'UNLINKED' && (hasAnyCode || row.kind !== 'REQUIREMENT')) return false;

      if (!q) return true;
      const linkedText = [...links.linksA, ...links.linksB]
        .map((l) => `${l.symbol} ${l.file}`)
        .join(' ')
        .toLowerCase();
      return (
        row.objectId.toLowerCase().includes(q) ||
        row.heading.toLowerCase().includes(q) ||
        row.text.toLowerCase().includes(q) ||
        row.sectionPath.toLowerCase().includes(q) ||
        row.rowHash.toLowerCase().includes(q) ||
        linkedText.includes(q)
      );
    });
  }, [spec, search, kindFilter, traceFilter, selectedSection, rowCodeLinks]);

  if (!spec) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-4">
        <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">No DOORS Specification Loaded</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Upload a DOORS .xlsx export from the Inputs tab or load the built-in MQTT v3.1.1
            dataset to explore requirements alongside implementing Java and C++ code.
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

  const renderCodebaseLinks = (
    codebase: 'A' | 'B',
    label: string,
    links: CodeLinkItem[],
    analysis: RequirementAnalysisResult | null,
    rowKind: DoorsRowKind,
    reqId: string
  ) => {
    const bundleLoaded = codebase === 'A' ? Boolean(codebaseA) : Boolean(codebaseB);
    const status = analysis ? (codebase === 'A' ? analysis.specVsA : analysis.specVsB) : null;
    const contract = analysis
      ? codebase === 'A'
        ? analysis.contractA
        : analysis.contractB
      : null;

    return (
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-mono font-semibold text-slate-500">{label}</span>
          {status && (
            <span className={`font-mono ${alignmentLabelClass(status)}`}>{status}</span>
          )}
        </div>

        {!bundleLoaded ? (
          <p className="text-[11px] text-slate-400">Codebase {codebase} not loaded</p>
        ) : links.length > 0 ? (
          <div className="space-y-1">
            {links.map((item, idx) => (
              <button
                key={`${item.file}-${item.lineStart}-${idx}`}
                type="button"
                onClick={() =>
                  onJumpToCode({
                    codebase: item.codebase,
                    file: item.file,
                    lineStart: item.lineStart,
                    lineEnd: item.lineEnd,
                    symbol: item.nodeId,
                  })
                }
                title={`Open ${item.file}:${item.lineStart} in Graph & Code Inspector`}
                className="group w-full text-left flex items-start justify-between gap-1.5 text-xs hover:bg-blue-50/70 rounded px-1.5 py-1 -mx-1.5 transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium text-blue-700 group-hover:text-blue-900 truncate">
                    {item.symbol}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
                    {shortFileName(item.file)}:{item.lineStart}
                    {item.lineEnd && item.lineEnd !== item.lineStart ? `-${item.lineEnd}` : ''}
                    <span className="text-slate-400 ml-1.5">
                      · {item.source === 'AI' ? 'AI' : item.source === 'TAG' ? '@req' : 'candidate'}
                    </span>
                  </div>
                </div>
                <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-blue-700 shrink-0 mt-0.5" />
              </button>
            ))}
          </div>
        ) : contract && !contract.implementationPresent ? (
          <p className="text-[11px] font-mono text-red-700 font-medium">
            Unimplemented (SPEC_GAP)
          </p>
        ) : rowKind === 'DEPRECATED' ? (
          <p className="text-[11px] text-slate-400">No stale tags</p>
        ) : (
          <button
            type="button"
            onClick={() => onInspectRequirementInAnalyzer(reqId)}
            className="text-[11px] text-amber-700 hover:text-amber-900 underline decoration-dotted underline-offset-2 text-left"
          >
            No @req tag · Run AI map
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Metric Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs text-slate-500">Source Workbook</p>
          <p
            className="text-sm font-mono font-medium text-slate-900 truncate mt-1"
            title={spec.fileName}
          >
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
          <p className="text-xs text-slate-500">Code Links (A / B)</p>
          <p className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
            {tracedReqCounts.inA}/{tracedReqCounts.total}{' '}
            <span className="text-slate-300 font-normal">·</span>{' '}
            {tracedReqCounts.inB}/{tracedReqCounts.total}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Deprecated Rows</p>
          <p className="text-lg font-mono font-semibold text-amber-700 tabular-nums mt-0.5">
            {spec.counts.deprecated}
          </p>
        </div>
      </div>

      {/* Main Split View: Section Hierarchy Tree + Requirement & Code Trace Table */}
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
          <div className="p-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Req ID, text, hash, file, or symbol..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                    {k === 'ALL' ? 'All' : k.charAt(0) + k.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>

              <select
                value={traceFilter}
                onChange={(e) =>
                  setTraceFilter(e.target.value as 'ALL' | 'LINKED' | 'UNLINKED')
                }
                aria-label="Filter by code implementation link"
                className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700"
              >
                <option value="ALL">All Trace States</option>
                <option value="LINKED">Has Code Link</option>
                <option value="UNLINKED">Missing Code Link</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 w-32">Object ID</th>
                  <th className="py-2.5 px-3">Statement &amp; Atomic Clauses</th>
                  <th className="py-2.5 px-3 w-64">Implementing Code (A &amp; B)</th>
                  <th className="py-2.5 px-4 w-20 text-right">Verify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-500 text-sm">
                      No DOORS rows match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const hasClauses = row.clauses.length > 0;
                    const isExpanded = expandedRows[row.objectId] ?? row.clauses.length > 1;
                    const links = rowCodeLinks[row.objectId] || { linksA: [], linksB: [] };
                    const analysis = analyses[row.objectId] || null;
                    const isTraceable = row.kind === 'REQUIREMENT' || row.kind === 'DEPRECATED';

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
                            <div className="pl-5 mt-1 space-y-0.5">
                              <div className={`text-[11px] font-sans ${kindColor(row.kind)}`}>
                                {row.kind}
                              </div>
                              <div className="text-[11px] text-slate-400 tabular-nums">
                                L{row.objectLevel}
                                {row.outlineNumber ? ` · ${row.outlineNumber}` : ''} ·{' '}
                                <span title={row.rowHash}>{row.rowHash.slice(0, 8)}</span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 space-y-1.5">
                            <div className="text-xs text-slate-500">
                              {row.sectionPath}
                              {row.priority && ` · ${row.priority}`}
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

                          {/* Implementing Code Column (Codebase A & B) */}
                          <td className="py-3 px-3 align-top">
                            {isTraceable ? (
                              <div className="space-y-2.5 min-w-[210px]">
                                {renderCodebaseLinks(
                                  'A',
                                  codebaseA ? `A · ${codebaseA.label.split(' ')[0]}` : 'Codebase A',
                                  links.linksA,
                                  analysis,
                                  row.kind,
                                  row.objectId
                                )}
                                <div className="border-t border-slate-100 pt-2">
                                  {renderCodebaseLinks(
                                    'B',
                                    codebaseB ? `B · ${codebaseB.label.split(' ')[0]}` : 'Codebase B',
                                    links.linksB,
                                    analysis,
                                    row.kind,
                                    row.objectId
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {isTraceable && (
                              <button
                                type="button"
                                onClick={() => onInspectRequirementInAnalyzer(row.objectId)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                {analysis ? 'Review' : 'Verify'}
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

          <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/50 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-mono">@req</span> tags and BM25{' '}
              <span className="font-mono">candidate</span> matches appear immediately offline;{' '}
              <span className="font-mono">AI</span> links populate after running 3-Way Drift Analysis.
            </span>
            <span>Click any function link to jump to its exact line in Graph &amp; Code Inspector.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
