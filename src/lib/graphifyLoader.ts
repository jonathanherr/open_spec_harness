import type {
  ConfidenceLevel,
  DirectedPathResult,
  DirectionSafeGraphIndex,
  GodNodeSummary,
  GraphifyEdge,
  GraphifyNode,
  ImpactHop,
} from '../types/harness';

interface RawGraphNode {
  id?: string | number;
  label?: string;
  name?: string;
  kind?: string;
  type?: string;
  file?: string;
  source_file?: string;
  path?: string;
  line?: number;
  line_start?: number;
  lineStart?: number;
  line_end?: number;
  lineEnd?: number;
  signature?: string;
  community?: number | string;
  [key: string]: unknown;
}

interface RawGraphLink {
  _src?: string | number;
  _tgt?: string | number;
  source?: string | number;
  target?: string | number;
  relation?: string;
  type?: string;
  label?: string;
  confidence?: string;
  weight?: number;
  evidence?: string;
  source_file?: string;
  source_line?: number;
  [key: string]: unknown;
}

interface RawGraphJson {
  directed?: boolean;
  nodes?: RawGraphNode[];
  links?: RawGraphLink[];
  edges?: RawGraphLink[];
}

function normalizeConfidence(raw?: string): ConfidenceLevel {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'EXTRACTED' || upper === 'DIRECT' || upper === 'AST') return 'EXTRACTED';
  if (upper === 'AMBIGUOUS' || upper === 'UNCERTAIN' || upper === 'LOW') return 'AMBIGUOUS';
  return 'INFERRED';
}

/**
 * Loads a Graphify `graph.json` file into a direction-safe index.
 * Even when top-level `"directed": false`, edge direction is strictly recovered
 * from `_src -> _tgt` (or `source -> target`) into separate `adjOut` and `adjIn` lists.
 */
export function buildDirectionSafeGraphIndex(rawInput: unknown): DirectionSafeGraphIndex {
  const data = (typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput) as RawGraphJson;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid graph.json format: expected a JSON object.');
  }

  const declaredDirectedFlag = Boolean(data.directed);
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rawLinks = Array.isArray(data.links)
    ? data.links
    : Array.isArray(data.edges)
      ? data.edges
      : [];

  const nodesById: Record<string, GraphifyNode> = {};
  const adjOut: Record<string, GraphifyEdge[]> = {};
  const adjIn: Record<string, GraphifyEdge[]> = {};

  for (const rn of rawNodes) {
    if (rn.id === undefined || rn.id === null) continue;
    const id = String(rn.id);
    const node: GraphifyNode = {
      id,
      label: String(rn.label || rn.name || id),
      kind: String(rn.kind || rn.type || 'function'),
      file: rn.file || rn.source_file || rn.path || undefined,
      lineStart: rn.lineStart ?? rn.line_start ?? rn.line ?? undefined,
      lineEnd: rn.lineEnd ?? rn.line_end ?? undefined,
      signature: rn.signature ? String(rn.signature) : undefined,
      community: rn.community,
      metadata: rn,
    };
    nodesById[id] = node;
    adjOut[id] = [];
    adjIn[id] = [];
  }

  const edges: GraphifyEdge[] = [];
  const confidenceCounts: Record<ConfidenceLevel, number> = {
    EXTRACTED: 0,
    INFERRED: 0,
    AMBIGUOUS: 0,
  };
  const relationCounts: Record<string, number> = {};

  rawLinks.forEach((rl, idx) => {
    // Direction-safe extraction: prefer explicit `_src -> _tgt`, then `source -> target`
    const srcRaw = rl._src !== undefined ? rl._src : rl.source;
    const tgtRaw = rl._tgt !== undefined ? rl._tgt : rl.target;
    if (srcRaw === undefined || tgtRaw === undefined) return;

    const src = String(srcRaw);
    const tgt = String(tgtRaw);

    // Ensure stub nodes exist if links reference an unlisted node
    if (!nodesById[src]) {
      nodesById[src] = { id: src, label: src, kind: 'external' };
      adjOut[src] = [];
      adjIn[src] = [];
    }
    if (!nodesById[tgt]) {
      nodesById[tgt] = { id: tgt, label: tgt, kind: 'external' };
      adjOut[tgt] = [];
      adjIn[tgt] = [];
    }

    const relation = String(rl.relation || rl.type || rl.label || 'calls');
    const confidence = normalizeConfidence(rl.confidence);

    const edge: GraphifyEdge = {
      id: `e_${idx}_${src}_${tgt}`,
      src,
      tgt,
      relation,
      confidence,
      weight: typeof rl.weight === 'number' ? rl.weight : 1,
      evidence: rl.evidence ? String(rl.evidence) : undefined,
      sourceFile: rl.source_file ? String(rl.source_file) : undefined,
      sourceLine: typeof rl.source_line === 'number' ? rl.source_line : undefined,
    };

    edges.push(edge);
    adjOut[src].push(edge);
    adjIn[tgt].push(edge);

    confidenceCounts[confidence] = (confidenceCounts[confidence] || 0) + 1;
    relationCounts[relation] = (relationCounts[relation] || 0) + 1;
  });

  const nodes = Object.values(nodesById);

  // God nodes ranked by total degree (fan-in + fan-out)
  const godNodes: GodNodeSummary[] = nodes
    .map((node) => {
      const inDegree = adjIn[node.id]?.length ?? 0;
      const outDegree = adjOut[node.id]?.length ?? 0;
      return {
        node,
        inDegree,
        outDegree,
        totalDegree: inDegree + outDegree,
      };
    })
    .sort((a, b) => b.totalDegree - a.totalDegree || b.inDegree - a.inDegree);

  // Compute weakly connected components
  const visited = new Set<string>();
  let componentCount = 0;
  for (const node of nodes) {
    if (visited.has(node.id)) continue;
    componentCount++;
    const queue = [node.id];
    visited.add(node.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const e of adjOut[cur] || []) {
        if (!visited.has(e.tgt)) {
          visited.add(e.tgt);
          queue.push(e.tgt);
        }
      }
      for (const e of adjIn[cur] || []) {
        if (!visited.has(e.src)) {
          visited.add(e.src);
          queue.push(e.src);
        }
      }
    }
  }

  const isolatedNodeCount = godNodes.filter((g) => g.totalDegree === 0).length;
  const avgOutDegree = nodes.length > 0 ? Number((edges.length / nodes.length).toFixed(2)) : 0;

  return {
    declaredDirectedFlag,
    nodesById,
    nodes,
    edges,
    adjOut,
    adjIn,
    godNodes,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      declaredDirectedFlag,
      confidenceCounts,
      relationCounts,
      avgOutDegree,
      isolatedNodeCount,
      componentCount,
    },
  };
}

/**
 * Finds the shortest directed path from `startId` to `endId` strictly following `adjOut`.
 */
export function findShortestDirectedPath(
  graph: DirectionSafeGraphIndex,
  startId: string,
  endId: string,
  allowedConfidences?: Set<ConfidenceLevel>
): DirectedPathResult {
  if (!graph.nodesById[startId] || !graph.nodesById[endId]) {
    return { found: false, nodes: [], edges: [], hops: 0, reversePathExists: false };
  }
  if (startId === endId) {
    return {
      found: true,
      nodes: [graph.nodesById[startId]],
      edges: [],
      hops: 0,
      reversePathExists: false,
    };
  }

  const bfs = (from: string, to: string): { nodes: GraphifyNode[]; edges: GraphifyEdge[] } | null => {
    const queue: string[] = [from];
    const visited = new Set<string>([from]);
    const parentEdge = new Map<string, GraphifyEdge>();

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const outgoing = graph.adjOut[cur] || [];
      for (const edge of outgoing) {
        if (allowedConfidences && !allowedConfidences.has(edge.confidence)) continue;
        if (visited.has(edge.tgt)) continue;
        visited.add(edge.tgt);
        parentEdge.set(edge.tgt, edge);
        if (edge.tgt === to) {
          const pathEdges: GraphifyEdge[] = [];
          const pathNodes: GraphifyNode[] = [graph.nodesById[to]];
          let cursor = to;
          while (cursor !== from) {
            const pe = parentEdge.get(cursor)!;
            pathEdges.unshift(pe);
            pathNodes.unshift(graph.nodesById[pe.src]);
            cursor = pe.src;
          }
          return { nodes: pathNodes, edges: pathEdges };
        }
        queue.push(edge.tgt);
      }
    }
    return null;
  };

  const forward = bfs(startId, endId);
  if (forward) {
    return {
      found: true,
      nodes: forward.nodes,
      edges: forward.edges,
      hops: forward.edges.length,
      reversePathExists: false,
    };
  }

  const reverse = bfs(endId, startId);
  return {
    found: false,
    nodes: [],
    edges: [],
    hops: 0,
    reversePathExists: Boolean(reverse),
  };
}

/**
 * Upstream impact analysis: traverses `adjIn` to find all transitive callers of `nodeId`.
 */
export function getAffectedCallers(
  graph: DirectionSafeGraphIndex,
  nodeId: string,
  maxDepth = 4
): ImpactHop[] {
  if (!graph.nodesById[nodeId]) return [];
  const results: ImpactHop[] = [];
  const visited = new Set<string>([nodeId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: nodeId, depth: 0 }];

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;
    for (const edge of graph.adjIn[id] || []) {
      if (visited.has(edge.src)) continue;
      visited.add(edge.src);
      results.push({
        node: graph.nodesById[edge.src],
        depth: depth + 1,
        viaEdge: edge,
      });
      queue.push({ id: edge.src, depth: depth + 1 });
    }
  }
  return results;
}

/**
 * Downstream impact analysis: traverses `adjOut` to find all transitive callees of `nodeId`.
 */
export function getAffectedCallees(
  graph: DirectionSafeGraphIndex,
  nodeId: string,
  maxDepth = 4
): ImpactHop[] {
  if (!graph.nodesById[nodeId]) return [];
  const results: ImpactHop[] = [];
  const visited = new Set<string>([nodeId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: nodeId, depth: 0 }];

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;
    for (const edge of graph.adjOut[id] || []) {
      if (visited.has(edge.tgt)) continue;
      visited.add(edge.tgt);
      results.push({
        node: graph.nodesById[edge.tgt],
        depth: depth + 1,
        viaEdge: edge,
      });
      queue.push({ id: edge.tgt, depth: depth + 1 });
    }
  }
  return results;
}

export function explainGraphNode(graph: DirectionSafeGraphIndex, nodeId: string) {
  const node = graph.nodesById[nodeId] || null;
  const incoming = graph.adjIn[nodeId] || [];
  const outgoing = graph.adjOut[nodeId] || [];
  return {
    node,
    incoming,
    outgoing,
    inDegree: incoming.length,
    outDegree: outgoing.length,
  };
}
