import React, { useEffect, useMemo, useState } from 'react';
import {
  GitFork,
  ArrowRight,
  Route,
  AlertTriangle,
  FileCode2,
  Tag,
  Search,
} from 'lucide-react';
import {
  explainGraphNode,
  findShortestDirectedPath,
  getAffectedCallees,
  getAffectedCallers,
} from '../lib/graphifyLoader';
import type {
  CodebaseBundle,
  ConfidenceLevel,
  GraphifyEdge,
  ParsedDoorsSpec,
} from '../types/harness';

export interface CodeJumpTarget {
  codebase: 'A' | 'B';
  file: string;
  lineStart: number;
  lineEnd?: number;
  symbol?: string;
}

interface GraphCodeInspectorViewProps {
  spec: ParsedDoorsSpec | null;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  jumpTarget: CodeJumpTarget | null;
  onLoadDemo: () => void;
}

type GraphSubTab = 'explain' | 'impact' | 'path' | 'tags';

export const GraphCodeInspectorView: React.FC<GraphCodeInspectorViewProps> = ({
  spec,
  codebaseA,
  codebaseB,
  jumpTarget,
  onLoadDemo,
}) => {
  const [activeCodebase, setActiveCodebase] = useState<'A' | 'B'>(
    codebaseA ? 'A' : 'B'
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [highlightRange, setHighlightRange] = useState<{ start: number; end: number } | null>(null);
  const [subTab, setSubTab] = useState<GraphSubTab>('explain');
  const [nodeSearch, setNodeSearch] = useState('');

  // Shortest directed path state
  const [pathStart, setPathStart] = useState('');
  const [pathEnd, setPathEnd] = useState('');
  const [pathConfidences, setPathConfidences] = useState<Record<ConfidenceLevel, boolean>>({
    EXTRACTED: true,
    INFERRED: true,
    AMBIGUOUS: true,
  });

  const bundle = activeCodebase === 'A' ? codebaseA : codebaseB;
  const graph = bundle?.graph || null;

  // Handle external jump target (e.g., clicking a file:line anchor in Drift Analyzer)
  useEffect(() => {
    if (!jumpTarget) return;
    setActiveCodebase(jumpTarget.codebase);
    const targetBundle = jumpTarget.codebase === 'A' ? codebaseA : codebaseB;
    if (!targetBundle) return;

    const matchedFile =
      Object.keys(targetBundle.files).find(
        (f) => f === jumpTarget.file || f.endsWith(jumpTarget.file) || jumpTarget.file.endsWith(f)
      ) || Object.keys(targetBundle.files)[0] || '';

    setSelectedFile(matchedFile);
    setHighlightRange({
      start: jumpTarget.lineStart,
      end: jumpTarget.lineEnd || jumpTarget.lineStart,
    });

    if (jumpTarget.symbol && targetBundle.graph) {
      const matchedNode = targetBundle.graph.nodes.find(
        (n) =>
          n.id.toLowerCase() === jumpTarget.symbol!.toLowerCase() ||
          n.label.toLowerCase() === jumpTarget.symbol!.toLowerCase()
      );
      if (matchedNode) setSelectedNodeId(matchedNode.id);
    }
  }, [jumpTarget, codebaseA, codebaseB]);

  // Keep valid defaults when switching codebases
  useEffect(() => {
    if (!bundle) return;
    const fileKeys = Object.keys(bundle.files);
    if (!selectedFile || !bundle.files[selectedFile]) {
      setSelectedFile(fileKeys[0] || '');
      setHighlightRange(null);
    }
    if (bundle.graph) {
      if (!selectedNodeId || !bundle.graph.nodesById[selectedNodeId]) {
        const topGod = bundle.graph.godNodes[0]?.node.id || bundle.graph.nodes[0]?.id || '';
        setSelectedNodeId(topGod);
      }
      if (!pathStart || !bundle.graph.nodesById[pathStart]) {
        setPathStart(bundle.graph.godNodes[0]?.node.id || bundle.graph.nodes[0]?.id || '');
      }
      if (!pathEnd || !bundle.graph.nodesById[pathEnd]) {
        const last = bundle.graph.nodes[Math.min(6, bundle.graph.nodes.length - 1)]?.id || '';
        setPathEnd(last);
      }
    }
  }, [bundle, activeCodebase]);

  const selectNodeAndOpenSource = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    if (!graph || !bundle) return;
    const node = graph.nodesById[nodeId];
    if (node?.file) {
      const matchedFile = Object.keys(bundle.files).find(
        (f) => f === node.file || f.endsWith(node.file!) || node.file!.endsWith(f)
      );
      if (matchedFile) {
        setSelectedFile(matchedFile);
        if (node.lineStart) {
          setHighlightRange({
            start: node.lineStart,
            end: node.lineEnd || node.lineStart,
          });
        } else {
          setHighlightRange(null);
        }
      }
    }
  };

  const nodeExplanation = useMemo(() => {
    if (!graph || !selectedNodeId) return null;
    return explainGraphNode(graph, selectedNodeId);
  }, [graph, selectedNodeId]);

  const affectedCallers = useMemo(() => {
    if (!graph || !selectedNodeId) return [];
    return getAffectedCallers(graph, selectedNodeId, 4);
  }, [graph, selectedNodeId]);

  const affectedCallees = useMemo(() => {
    if (!graph || !selectedNodeId) return [];
    return getAffectedCallees(graph, selectedNodeId, 4);
  }, [graph, selectedNodeId]);

  const pathResult = useMemo(() => {
    if (!graph || !pathStart || !pathEnd) return null;
    const allowed = new Set<ConfidenceLevel>(
      (Object.entries(pathConfidences) as Array<[ConfidenceLevel, boolean]>)
        .filter(([, on]) => on)
        .map(([k]) => k)
    );
    return findShortestDirectedPath(graph, pathStart, pathEnd, allowed);
  }, [graph, pathStart, pathEnd, pathConfidences]);

  const specRowById = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of spec?.rows || []) {
      m.set(r.objectId.toUpperCase(), r.kind);
    }
    return m;
  }, [spec]);

  const filteredGodNodes = useMemo(() => {
    if (!graph) return [];
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return graph.godNodes;
    return graph.godNodes.filter(
      (g) =>
        g.node.id.toLowerCase().includes(q) ||
        g.node.label.toLowerCase().includes(q) ||
        (g.node.file || '').toLowerCase().includes(q)
    );
  }, [graph, nodeSearch]);

  if (!codebaseA && !codebaseB) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-4">
        <GitFork className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">No Codebases or Graphify Graphs Loaded</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Upload source files and a graphify-out/graph.json for Codebase A or B, or load the demo
            workspace to inspect direction-safe call graphs and line-numbered source code.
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

  const confidenceColor = (c: ConfidenceLevel) => {
    if (c === 'EXTRACTED') return 'text-emerald-700';
    if (c === 'INFERRED') return 'text-blue-700';
    return 'text-amber-700';
  };

  const currentFileObj = bundle && selectedFile ? bundle.files[selectedFile] : null;
  const sourceLines = currentFileObj ? currentFileObj.content.split(/\r?\n/) : [];

  // Interactive Ego-Graph SVG layout for the focused node
  const incomingEdges: GraphifyEdge[] = nodeExplanation?.incoming.slice(0, 6) || [];
  const outgoingEdges: GraphifyEdge[] = nodeExplanation?.outgoing.slice(0, 6) || [];
  const svgHeight = Math.max(180, Math.max(incomingEdges.length, outgoingEdges.length, 1) * 44 + 40);

  return (
    <div className="space-y-5">
      {/* Codebase Switcher & Graph Stats */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          <button
            type="button"
            disabled={!codebaseA}
            onClick={() => setActiveCodebase('A')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              activeCodebase === 'A'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {codebaseA?.label || 'Codebase A'}
          </button>
          <button
            type="button"
            disabled={!codebaseB}
            onClick={() => setActiveCodebase('B')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              activeCodebase === 'B'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {codebaseB?.label || 'Codebase B'}
          </button>
        </div>

        {graph && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
            <span>
              Nodes: <strong className="font-mono text-slate-900 tabular-nums">{graph.stats.nodeCount}</strong>
            </span>
            <span>
              Directed Arcs: <strong className="font-mono text-slate-900 tabular-nums">{graph.stats.edgeCount}</strong>
            </span>
            <span>
              JSON Flag: <strong className="font-mono text-slate-800">directed={String(graph.stats.declaredDirectedFlag)}</strong>
              <span className="text-slate-400"> (indexed via _src -&gt; _tgt)</span>
            </span>
            <span>
              <span className="text-emerald-700 font-mono tabular-nums">{graph.stats.confidenceCounts.EXTRACTED}</span> Extracted ·{' '}
              <span className="text-blue-700 font-mono tabular-nums">{graph.stats.confidenceCounts.INFERRED}</span> Inferred ·{' '}
              <span className="text-amber-700 font-mono tabular-nums">{graph.stats.confidenceCounts.AMBIGUOUS}</span> Ambiguous
            </span>
          </div>
        )}
      </div>

      {/* Main Two-Column Workbench: Graph Explorer (Left) + Source Code Viewer (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Graph Explorer */}
        <div className="xl:col-span-6 space-y-5">
          {/* Interactive Directed Neighborhood Graph (SVG) */}
          {graph && nodeExplanation?.node && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 truncate">
                    Directed Call Neighborhood — {nodeExplanation.node.label}
                  </h3>
                  <p className="text-xs text-slate-500 font-mono truncate">
                    {nodeExplanation.node.id} · In {nodeExplanation.inDegree} / Out {nodeExplanation.outDegree}
                  </p>
                </div>
                <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                  Click any neighbor to traverse
                </span>
              </div>

              <div className="bg-slate-50/40 overflow-x-auto">
                <svg
                  viewBox={`0 0 680 ${svgHeight}`}
                  className="w-full h-auto min-w-[540px]"
                  role="img"
                  aria-label={`Directed neighborhood graph for ${nodeExplanation.node.label}`}
                >
                  <defs>
                    <marker
                      id="arrow-extracted"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#047857" />
                    </marker>
                    <marker
                      id="arrow-inferred"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#1d4ed8" />
                    </marker>
                    <marker
                      id="arrow-ambiguous"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#b45309" />
                    </marker>
                  </defs>

                  {/* Center Node */}
                  <g transform={`translate(250, ${svgHeight / 2 - 22})`}>
                    <rect
                      width="180"
                      height="44"
                      rx="6"
                      fill="#1d4ed8"
                      stroke="#1e40af"
                      strokeWidth="1.5"
                    />
                    <text
                      x="90"
                      y="20"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {nodeExplanation.node.label.slice(0, 22)}
                    </text>
                    <text
                      x="90"
                      y="35"
                      textAnchor="middle"
                      fill="#dbeafe"
                      fontSize="10"
                    >
                      {nodeExplanation.node.kind}
                    </text>
                  </g>

                  {/* Incoming Callers (adjIn -> left column) */}
                  {incomingEdges.map((edge, i) => {
                    const y = ((i + 1) * svgHeight) / (incomingEdges.length + 1);
                    const caller = graph.nodesById[edge.src];
                    const stroke =
                      edge.confidence === 'EXTRACTED'
                        ? '#047857'
                        : edge.confidence === 'INFERRED'
                          ? '#1d4ed8'
                          : '#b45309';
                    const marker =
                      edge.confidence === 'EXTRACTED'
                        ? 'url(#arrow-extracted)'
                        : edge.confidence === 'INFERRED'
                          ? 'url(#arrow-inferred)'
                          : 'url(#arrow-ambiguous)';
                    return (
                      <g key={edge.id}>
                        <path
                          d={`M 176 ${y} C 210 ${y}, 215 ${svgHeight / 2}, 248 ${svgHeight / 2}`}
                          fill="none"
                          stroke={stroke}
                          strokeWidth="1.5"
                          strokeDasharray={edge.confidence === 'AMBIGUOUS' ? '4 3' : undefined}
                          markerEnd={marker}
                        />
                        <text
                          x="212"
                          y={(y + svgHeight / 2) / 2 - 4}
                          textAnchor="middle"
                          fill="#475569"
                          fontSize="9.5"
                        >
                          {edge.relation}
                        </text>
                        <g
                          transform={`translate(16, ${y - 16})`}
                          className="cursor-pointer"
                          onClick={() => selectNodeAndOpenSource(edge.src)}
                        >
                          <rect
                            width="160"
                            height="32"
                            rx="5"
                            fill="#ffffff"
                            stroke="#cbd5e1"
                            strokeWidth="1"
                          />
                          <text
                            x="80"
                            y="20"
                            textAnchor="middle"
                            fill="#0f172a"
                            fontSize="11"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {(caller?.label || edge.src).slice(0, 20)}
                          </text>
                        </g>
                      </g>
                    );
                  })}

                  {/* Outgoing Callees (adjOut -> right column) */}
                  {outgoingEdges.map((edge, i) => {
                    const y = ((i + 1) * svgHeight) / (outgoingEdges.length + 1);
                    const callee = graph.nodesById[edge.tgt];
                    const stroke =
                      edge.confidence === 'EXTRACTED'
                        ? '#047857'
                        : edge.confidence === 'INFERRED'
                          ? '#1d4ed8'
                          : '#b45309';
                    const marker =
                      edge.confidence === 'EXTRACTED'
                        ? 'url(#arrow-extracted)'
                        : edge.confidence === 'INFERRED'
                          ? 'url(#arrow-inferred)'
                          : 'url(#arrow-ambiguous)';
                    return (
                      <g key={edge.id}>
                        <path
                          d={`M 430 ${svgHeight / 2} C 465 ${svgHeight / 2}, 470 ${y}, 502 ${y}`}
                          fill="none"
                          stroke={stroke}
                          strokeWidth="1.5"
                          strokeDasharray={edge.confidence === 'AMBIGUOUS' ? '4 3' : undefined}
                          markerEnd={marker}
                        />
                        <text
                          x="466"
                          y={(y + svgHeight / 2) / 2 - 4}
                          textAnchor="middle"
                          fill="#475569"
                          fontSize="9.5"
                        >
                          {edge.relation}
                        </text>
                        <g
                          transform={`translate(504, ${y - 16})`}
                          className="cursor-pointer"
                          onClick={() => selectNodeAndOpenSource(edge.tgt)}
                        >
                          <rect
                            width="160"
                            height="32"
                            rx="5"
                            fill="#ffffff"
                            stroke="#cbd5e1"
                            strokeWidth="1"
                          />
                          <text
                            x="80"
                            y="20"
                            textAnchor="middle"
                            fill="#0f172a"
                            fontSize="11"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {(callee?.label || edge.tgt).slice(0, 20)}
                          </text>
                        </g>
                      </g>
                    );
                  })}

                  {incomingEdges.length === 0 && (
                    <text x="96" y={svgHeight / 2 + 4} textAnchor="middle" fill="#94a3b8" fontSize="11">
                      No incoming callers
                    </text>
                  )}
                  {outgoingEdges.length === 0 && (
                    <text x="584" y={svgHeight / 2 + 4} textAnchor="middle" fill="#94a3b8" fontSize="11">
                      No outgoing callees
                    </text>
                  )}
                </svg>
              </div>
            </div>
          )}

          {/* Graph Analysis Sub-Tabs */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    ['explain', 'God Nodes & Explain'],
                    ['impact', 'Affected Callers / Callees'],
                    ['path', 'Shortest Directed Path'],
                    ['tags', `@req Scan (${bundle?.allReqTags.length ?? 0})`],
                  ] as Array<[GraphSubTab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSubTab(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      subTab === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4">
              {subTab === 'explain' && graph && (
                <div className="space-y-4">
                  {/* Searchable God Nodes list */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-700">
                        God Nodes (Ranked by Directed Degree)
                      </p>
                      <div className="relative w-48">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={nodeSearch}
                          onChange={(e) => setNodeSearch(e.target.value)}
                          placeholder="Filter symbol..."
                          className="w-full pl-8 pr-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 px-3 font-medium">Symbol</th>
                            <th className="py-2 px-2 font-medium text-right">In</th>
                            <th className="py-2 px-2 font-medium text-right">Out</th>
                            <th className="py-2 px-3 font-medium text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredGodNodes.map((g) => {
                            const active = g.node.id === selectedNodeId;
                            return (
                              <tr
                                key={g.node.id}
                                onClick={() => selectNodeAndOpenSource(g.node.id)}
                                className={`cursor-pointer transition-colors ${
                                  active ? 'bg-blue-50/80 text-blue-900' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2 px-3 font-mono truncate max-w-[230px]">
                                  <span className="font-medium">{g.node.label}</span>
                                  {g.node.file && (
                                    <span className="text-slate-400 ml-1.5">
                                      {g.node.file}:{g.node.lineStart || '?'}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">
                                  {g.inDegree}
                                </td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">
                                  {g.outDegree}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                  {g.totalDegree}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Incoming vs Outgoing Edge Detail */}
                  {nodeExplanation && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Incoming Edges (adjIn · {nodeExplanation.incoming.length})
                        </p>
                        {nodeExplanation.incoming.length === 0 ? (
                          <p className="text-xs text-slate-400">Entry point / no callers.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {nodeExplanation.incoming.map((e) => (
                              <button
                                key={e.id}
                                type="button"
                                onClick={() => selectNodeAndOpenSource(e.src)}
                                className="w-full text-left p-2 rounded border border-slate-200 hover:border-blue-400 text-xs transition-colors"
                              >
                                <div className="font-mono font-medium text-slate-900 truncate">
                                  {graph.nodesById[e.src]?.label || e.src}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {e.relation} ·{' '}
                                  <span className={confidenceColor(e.confidence)}>
                                    {e.confidence}
                                  </span>
                                  {e.sourceLine ? ` · L${e.sourceLine}` : ''}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Outgoing Edges (adjOut · {nodeExplanation.outgoing.length})
                        </p>
                        {nodeExplanation.outgoing.length === 0 ? (
                          <p className="text-xs text-slate-400">Leaf node / no callees.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {nodeExplanation.outgoing.map((e) => (
                              <button
                                key={e.id}
                                type="button"
                                onClick={() => selectNodeAndOpenSource(e.tgt)}
                                className="w-full text-left p-2 rounded border border-slate-200 hover:border-blue-400 text-xs transition-colors"
                              >
                                <div className="font-mono font-medium text-slate-900 truncate">
                                  {graph.nodesById[e.tgt]?.label || e.tgt}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {e.relation} ·{' '}
                                  <span className={confidenceColor(e.confidence)}>
                                    {e.confidence}
                                  </span>
                                  {e.sourceLine ? ` · L${e.sourceLine}` : ''}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {subTab === 'impact' && graph && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700">
                      Upstream Affected Callers ({affectedCallers.length})
                    </p>
                    {affectedCallers.length === 0 ? (
                      <p className="text-xs text-slate-400">No upstream callers depend on this symbol.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {affectedCallers.map((hop) => (
                          <button
                            key={`${hop.node.id}-${hop.depth}`}
                            type="button"
                            onClick={() => selectNodeAndOpenSource(hop.node.id)}
                            className="w-full text-left p-2 rounded border border-slate-200 hover:border-blue-400 text-xs flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-mono font-medium text-slate-900 truncate">
                                {hop.node.label}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                via {hop.viaEdge.relation} ({hop.viaEdge.confidence})
                              </p>
                            </div>
                            <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                              -{hop.depth} hop
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700">
                      Downstream Affected Callees ({affectedCallees.length})
                    </p>
                    {affectedCallees.length === 0 ? (
                      <p className="text-xs text-slate-400">No downstream dependencies called.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {affectedCallees.map((hop) => (
                          <button
                            key={`${hop.node.id}-${hop.depth}`}
                            type="button"
                            onClick={() => selectNodeAndOpenSource(hop.node.id)}
                            className="w-full text-left p-2 rounded border border-slate-200 hover:border-blue-400 text-xs flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-mono font-medium text-slate-900 truncate">
                                {hop.node.label}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                via {hop.viaEdge.relation} ({hop.viaEdge.confidence})
                              </p>
                            </div>
                            <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                              +{hop.depth} hop
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {subTab === 'path' && graph && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Source Symbol (_src)
                      </label>
                      <select
                        value={pathStart}
                        onChange={(e) => setPathStart(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                      >
                        {graph.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Target Symbol (_tgt)
                      </label>
                      <select
                        value={pathEnd}
                        onChange={(e) => setPathEnd(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                      >
                        {graph.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span className="font-medium">Edge Confidence Filter:</span>
                    {(['EXTRACTED', 'INFERRED', 'AMBIGUOUS'] as ConfidenceLevel[]).map((lvl) => (
                      <label key={lvl} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pathConfidences[lvl]}
                          onChange={(e) =>
                            setPathConfidences((prev) => ({
                              ...prev,
                              [lvl]: e.target.checked,
                            }))
                          }
                          className="rounded border-slate-300 text-blue-700"
                        />
                        <span className={confidenceColor(lvl)}>{lvl}</span>
                      </label>
                    ))}
                  </div>

                  {pathResult && (
                    <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
                      {pathResult.found ? (
                        <>
                          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                            <Route className="w-4 h-4" />
                            <span>
                              Directed path found ({pathResult.hops}{' '}
                              {pathResult.hops === 1 ? 'hop' : 'hops'})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {pathResult.nodes.map((n, idx) => (
                              <React.Fragment key={n.id}>
                                <button
                                  type="button"
                                  onClick={() => selectNodeAndOpenSource(n.id)}
                                  className="px-2 py-1 bg-white border border-slate-200 rounded font-mono text-slate-900 hover:border-blue-500"
                                >
                                  {n.label}
                                </button>
                                {idx < pathResult.edges.length && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                    <ArrowRight className="w-3 h-3" />
                                    <span>{pathResult.edges[idx].relation}</span>
                                    <span className={confidenceColor(pathResult.edges[idx].confidence)}>
                                      ({pathResult.edges[idx].confidence})
                                    </span>
                                  </span>
                                )}
                              </React.Fragment>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="text-xs space-y-1">
                          <p className="font-semibold text-slate-800">
                            No directed forward path from source to target under active confidence
                            filters.
                          </p>
                          {pathResult.reversePathExists && (
                            <p className="text-amber-700 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              A reverse directed path exists (target -&gt; source). Direction-safe
                              indexing prevented a false undirected traversal.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {subTab === 'tags' && bundle && (
                <div className="space-y-2">
                  {bundle.allReqTags.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      No @req trace tags detected in {bundle.label}.
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 px-3 font-medium">Tag Req ID</th>
                            <th className="py-2 px-3 font-medium">Location</th>
                            <th className="py-2 px-3 font-medium">Enclosing Symbol</th>
                            <th className="py-2 px-3 font-medium">DOORS Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {bundle.allReqTags.map((tag, i) => {
                            const doorsKind = specRowById.get(tag.reqId.toUpperCase());
                            const statusLabel = !spec
                              ? 'Spec not loaded'
                              : !doorsKind
                                ? 'Unknown ID'
                                : doorsKind === 'DEPRECATED'
                                  ? 'Deprecated (Drift)'
                                  : 'Valid Active Req';
                            const statusColor =
                              doorsKind === 'REQUIREMENT'
                                ? 'text-emerald-700'
                                : !spec
                                  ? 'text-slate-500'
                                  : 'text-amber-700 font-semibold';

                            return (
                              <tr
                                key={`${tag.file}-${tag.line}-${tag.reqId}-${i}`}
                                onClick={() => {
                                  setSelectedFile(tag.file);
                                  setHighlightRange({ start: tag.line, end: tag.line + 4 });
                                  if (tag.symbolId) setSelectedNodeId(tag.symbolId);
                                }}
                                className="hover:bg-slate-50 cursor-pointer"
                              >
                                <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                                  {tag.reqId}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600 tabular-nums">
                                  {tag.file}:{tag.line}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-800">
                                  {tag.symbolName || '—'}
                                </td>
                                <td className={`py-2 px-3 ${statusColor}`}>{statusLabel}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {!graph && subTab !== 'tags' && (
                <p className="text-xs text-slate-500 py-4">
                  No graph.json loaded for {bundle?.label}. Upload graphify-out/graph.json in the
                  Inputs tab to enable call-graph inspection.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Right: Line-Numbered Source Code Viewer */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <FileCode2 className="w-4 h-4 text-slate-500 shrink-0" />
              <select
                value={selectedFile}
                onChange={(e) => {
                  setSelectedFile(e.target.value);
                  setHighlightRange(null);
                }}
                className="text-xs font-mono font-medium text-slate-900 bg-white border border-slate-200 rounded px-2 py-1 max-w-xs truncate"
              >
                {bundle &&
                  Object.keys(bundle.files).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
              </select>
            </div>

            {currentFileObj && (
              <div className="flex items-center gap-3 text-xs text-slate-500">
                <span className="font-mono tabular-nums">{currentFileObj.lineCount} lines</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Tag className="w-3 h-3" />
                  <span className="font-mono tabular-nums">{currentFileObj.reqTags.length}</span> @req
                </span>
              </div>
            )}
          </div>

          <div className="overflow-auto max-h-[680px] bg-[#0f172a] text-slate-100 font-mono text-xs leading-6">
            {sourceLines.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                No source file selected.
              </div>
            ) : (
              <table className="w-full border-collapse">
                <tbody>
                  {sourceLines.map((line, i) => {
                    const lineNum = i + 1;
                    const isHighlighted =
                      highlightRange !== null &&
                      lineNum >= highlightRange.start &&
                      lineNum <= highlightRange.end;
                    const hasReqTag = /@req\b/i.test(line);

                    return (
                      <tr
                        key={lineNum}
                        className={
                          isHighlighted
                            ? 'bg-blue-500/20'
                            : hasReqTag
                              ? 'bg-amber-500/15'
                              : 'hover:bg-slate-800/60'
                        }
                      >
                        <td className="select-none text-right pr-3 pl-3 text-slate-500 w-12 tabular-nums border-r border-slate-800">
                          {lineNum}
                        </td>
                        <td className="pl-4 pr-4 whitespace-pre">
                          {hasReqTag ? (
                            <span className="text-amber-300">{line}</span>
                          ) : (
                            <span>{line || ' '}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
