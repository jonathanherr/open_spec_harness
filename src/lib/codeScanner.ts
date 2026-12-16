import { computeDeterministicHash } from './doorsParser';
import type {
  CandidateFunctionSlice,
  CodebaseBundle,
  DirectionSafeGraphIndex,
  GraphifyEdge,
  GraphifyNode,
  ReqTagMatch,
  SourceFile,
} from '../types/harness';

const REQ_TAG_LINE_REGEX = /@req(?:\s*[:(]\s*|\s+)([A-Z0-9][A-Z0-9_.\-,\s]*)/gi;
const SINGLE_REQ_ID_REGEX = /[A-Z]{2,10}[-_][A-Z0-9]{1,8}(?:[-_][A-Z0-9]{1,8})*(?:\.\d+)?/g;

const SYMBOL_DEF_REGEXES = [
  /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\(/,
  // Java / C++ typed methods (e.g. "public static int decodeRemainingLength(", "bool Foo::bar(")
  /^\s*(?:public|private|protected|static|final|virtual|inline|constexpr|synchronized|override|\s)*(?:[A-Za-z_][A-Za-z0-9_<>:[\]*&\s]+?)\s+([A-Za-z_][A-Za-z0-9_:~]*)\s*\([^;]*\)\s*(?:const\s*)?(?:throws\s+[A-Za-z0-9_,\s]+)?\s*\{?/,
  /^\s*(?:public|private|protected|static|async|\s)*([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^={]+)?\s*\{/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
  /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*[<(]/,
  /^\s*(?:public\s+|final\s+|abstract\s+)?(?:class|struct|interface|enum|impl)\s+([A-Za-z_][A-Za-z0-9_]*)/,
];

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'upon',
  'shall',
  'must',
  'should',
  'will',
  'have',
  'has',
  'been',
  'were',
  'when',
  'where',
  'which',
  'while',
  'only',
  'each',
  'than',
  'then',
  'also',
  'such',
  'more',
  'less',
  'within',
  'after',
  'before',
  'between',
  'under',
  'over',
  'without',
  'does',
  'not',
  'are',
  'its',
  'any',
  'all',
  'both',
  'can',
  'may',
  'use',
  'using',
  'used',
  'value',
  'values',
  'data',
  'state',
  'system',
  'server',
  'client',
  'function',
  'method',
  'class',
  'return',
  'returns',
  'true',
  'false',
  'null',
  'void',
  'const',
  'public',
  'private',
  'static',
  'int',
  'bool',
  'string',
  'double',
  'float',
]);

export function detectLanguageFromPath(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    py: 'python',
    rs: 'rust',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    hpp: 'cpp',
    cc: 'cpp',
    go: 'go',
    java: 'java',
    json: 'json',
  };
  return map[ext] || 'text';
}

/**
 * Splits camelCase, PascalCase, snake_case, and punctuation into lowercase domain tokens.
 */
export function tokenizeIdentifierText(text: string): string[] {
  if (!text) return [];
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const raw = expanded.split(/[^a-z0-9]+/);
  const out: string[] = [];
  for (const tok of raw) {
    if (tok.length < 3) continue;
    if (STOPWORDS.has(tok)) continue;
    if (/^\d+$/.test(tok)) continue;
    out.push(tok);
  }
  return out;
}

export function resolveFilePathInBundle(
  bundle: CodebaseBundle,
  targetPath: string | undefined
): SourceFile | null {
  if (!targetPath) return null;
  const clean = targetPath.replace(/^\.?\//, '');
  if (bundle.files[clean]) return bundle.files[clean];
  const foundKey = Object.keys(bundle.files).find(
    (k) => k === clean || k.endsWith(`/${clean}`) || clean.endsWith(`/${k}`) || k.endsWith(clean)
  );
  return foundKey ? bundle.files[foundKey] : null;
}

function findEnclosingSymbol(
  lines: string[],
  lineIndexZero: number,
  filePath: string,
  graph: DirectionSafeGraphIndex | null
): { symbolName: string | null; symbolId: string | null } {
  const lineNumber = lineIndexZero + 1;

  // 1. Prefer Graphify node range match if available
  if (graph) {
    const normalizedFile = filePath.replace(/^\.?\//, '');
    const matchingNodes = graph.nodes.filter((n) => {
      if (!n.file) return false;
      const nf = n.file.replace(/^\.?\//, '');
      const sameFile =
        nf === normalizedFile || nf.endsWith(normalizedFile) || normalizedFile.endsWith(nf);
      if (!sameFile) return false;
      if (n.lineStart && n.lineEnd) {
        return lineNumber >= Math.max(1, n.lineStart - 6) && lineNumber <= n.lineEnd;
      }
      return false;
    });

    if (matchingNodes.length > 0) {
      matchingNodes.sort(
        (a, b) =>
          ((a.lineEnd ?? 9999) - (a.lineStart ?? 0)) -
          ((b.lineEnd ?? 9999) - (b.lineStart ?? 0))
      );
      return { symbolName: matchingNodes[0].label, symbolId: matchingNodes[0].id };
    }
  }

  // 2. Scan nearby lines downward (docblock before function) then upward
  for (let offset = 0; offset <= 8; offset++) {
    const idx = lineIndexZero + offset;
    if (idx >= lines.length) break;
    for (const rx of SYMBOL_DEF_REGEXES) {
      const m = lines[idx].match(rx);
      if (m && m[1] && !['if', 'for', 'while', 'switch', 'catch'].includes(m[1])) {
        return { symbolName: m[1], symbolId: null };
      }
    }
  }

  for (let idx = lineIndexZero - 1; idx >= Math.max(0, lineIndexZero - 25); idx--) {
    for (const rx of SYMBOL_DEF_REGEXES) {
      const m = lines[idx].match(rx);
      if (m && m[1] && !['if', 'for', 'while', 'switch', 'catch'].includes(m[1])) {
        return { symbolName: m[1], symbolId: null };
      }
    }
  }

  return { symbolName: null, symbolId: null };
}

export function scanFileForReqTags(
  filePath: string,
  content: string,
  graph: DirectionSafeGraphIndex | null
): ReqTagMatch[] {
  const lines = content.split(/\r?\n/);
  const matches: ReqTagMatch[] = [];

  lines.forEach((rawLine, idx) => {
    REQ_TAG_LINE_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REQ_TAG_LINE_REGEX.exec(rawLine)) !== null) {
      const captured = m[1];
      const ids = captured.match(SINGLE_REQ_ID_REGEX);
      const extracted =
        ids && ids.length > 0
          ? ids
          : captured
              .split(/[,\s)]+/)
              .map((t) => t.trim())
              .filter((t) => t.length >= 3);

      const { symbolName, symbolId } = findEnclosingSymbol(lines, idx, filePath, graph);
      for (const reqId of extracted) {
        matches.push({
          reqId: reqId.replace(/[),;]+$/, ''),
          file: filePath,
          line: idx + 1,
          rawLine: rawLine.trim(),
          symbolName,
          symbolId,
        });
      }
    }
  });

  return matches;
}

export function buildCodebaseBundle(
  id: 'A' | 'B',
  label: string,
  rawFiles: Record<string, string>,
  graph: DirectionSafeGraphIndex | null,
  graphFileName: string | null,
  meta?: { sourceMode?: 'full-upload' | 'cli-bundle'; totalRepoFiles?: number }
): CodebaseBundle {
  const files: Record<string, SourceFile> = {};
  const allReqTags: ReqTagMatch[] = [];

  for (const [rawPath, content] of Object.entries(rawFiles)) {
    const cleanPath = rawPath.replace(/^\.?\//, '');
    const reqTags = scanFileForReqTags(cleanPath, content, graph);
    files[cleanPath] = {
      path: cleanPath,
      content,
      language: detectLanguageFromPath(cleanPath),
      lineCount: content.split(/\r?\n/).length,
      reqTags,
    };
    allReqTags.push(...reqTags);
  }

  return {
    id,
    label,
    files,
    graph,
    graphFileName,
    allReqTags,
    sourceMode: meta?.sourceMode ?? 'full-upload',
    totalRepoFiles: meta?.totalRepoFiles ?? Object.keys(files).length,
  };
}

export function formatLineNumberedSource(content: string): string {
  return content
    .split(/\r?\n/)
    .map((line, i) => `${String(i + 1).padStart(4, ' ')} | ${line}`)
    .join('\n');
}

export function extractLineRangeText(
  content: string,
  lineStart: number,
  lineEnd: number,
  padding = 2
): { start: number; end: number; rawSlice: string; numberedSlice: string } {
  const lines = content.split(/\r?\n/);
  const clampedStart = Math.max(1, lineStart - padding);
  const clampedEnd = Math.min(lines.length, Math.max(lineStart, lineEnd) + padding);
  const sliced = lines.slice(clampedStart - 1, clampedEnd);
  return {
    start: clampedStart,
    end: clampedEnd,
    rawSlice: sliced.join('\n'),
    numberedSlice: sliced
      .map((ln, idx) => `${String(clampedStart + idx).padStart(4, ' ')} | ${ln}`)
      .join('\n'),
  };
}

/**
 * Deterministic BM25/IDF function-slice retriever over Graphify nodes + 1–2 hop directed call expansion.
 * Works with or without @req tags so very large repos never need whole-file packing.
 */
export function retrieveFunctionCandidatesForRequirement(
  bundle: CodebaseBundle,
  reqId: string,
  reqText: string,
  sectionPath = '',
  options: {
    seedLimit?: number;
    maxNodes?: number;
    callExpansionHops?: 1 | 2;
    minLexicalScore?: number;
  } = {}
): CandidateFunctionSlice[] {
  const graph = bundle.graph;
  if (!graph || graph.nodes.length === 0) return [];

  const seedLimit = options.seedLimit ?? 5;
  const maxNodes = options.maxNodes ?? 12;
  const hops = options.callExpansionHops ?? 1;
  const minLexicalScore = options.minLexicalScore ?? 3.5;

  const reqTokens = Array.from(new Set(tokenizeIdentifierText(`${sectionPath} ${reqText}`)));
  const upperReqId = reqId.toUpperCase();

  // Pre-index @req tags by symbolId and file+line
  const taggedNodeIds = new Set<string>();
  for (const tag of bundle.allReqTags) {
    if (tag.reqId.toUpperCase() !== upperReqId) continue;
    if (tag.symbolId) taggedNodeIds.add(tag.symbolId);
  }

  // Build document frequency across all graph nodes for IDF weighting
  const nodeDocTokens = new Map<
    string,
    { idTokens: Set<string>; pathTokens: Set<string>; bodyTokens: Set<string>; sliceText: string }
  >();
  const df: Record<string, number> = {};

  for (const node of graph.nodes) {
    const idTokens = new Set(
      tokenizeIdentifierText(`${node.id} ${node.label} ${node.signature || ''}`)
    );
    const pathTokens = new Set(tokenizeIdentifierText(node.file || ''));
    const bodyTokens = new Set<string>();
    let sliceText = '';

    const sf = resolveFilePathInBundle(bundle, node.file);
    if (sf && node.lineStart) {
      const ex = extractLineRangeText(sf.content, node.lineStart, node.lineEnd || node.lineStart + 30, 2);
      sliceText = ex.rawSlice;
      for (const tok of tokenizeIdentifierText(ex.rawSlice)) {
        bodyTokens.add(tok);
      }
    }

    nodeDocTokens.set(node.id, { idTokens, pathTokens, bodyTokens, sliceText });

    const union = new Set([...idTokens, ...pathTokens, ...bodyTokens]);
    for (const tok of union) {
      df[tok] = (df[tok] || 0) + 1;
    }
  }

  const totalDocs = Math.max(1, graph.nodes.length);
  const scored: Array<{
    node: GraphifyNode;
    score: number;
    matchReason: 'REQ_TAG' | 'LEXICAL';
    matchedTerms: string[];
  }> = [];

  for (const node of graph.nodes) {
    const entry = nodeDocTokens.get(node.id)!;
    let score = 0;
    const matchedTerms: string[] = [];
    const isTagged = taggedNodeIds.has(node.id);
    if (isTagged) score += 100;

    for (const tok of reqTokens) {
      const docFreq = df[tok] || 0;
      if (docFreq === 0) continue;
      // Smooth IDF so rare domain terms (qos, wildcard, keepalive, latch) outweigh generic terms
      const idf = Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5)) + 0.6;
      let hit = false;
      if (entry.idTokens.has(tok)) {
        score += 6.0 * idf;
        hit = true;
      }
      if (entry.pathTokens.has(tok)) {
        score += 2.5 * idf;
        hit = true;
      }
      if (entry.bodyTokens.has(tok)) {
        score += 1.8 * idf;
        hit = true;
      }
      if (hit) matchedTerms.push(tok);
    }

    if (isTagged || score >= minLexicalScore) {
      scored.push({
        node,
        score: Number(score.toFixed(2)),
        matchReason: isTagged ? 'REQ_TAG' : 'LEXICAL',
        matchedTerms: matchedTerms.slice(0, 8),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
  const seeds = scored.slice(0, seedLimit);
  if (seeds.length === 0) return [];

  // BFS 1..2 hop directed call-graph expansion (callees + callers, EXTRACTED prioritized)
  const selected = new Map<
    string,
    {
      node: GraphifyNode;
      score: number;
      matchReason: 'REQ_TAG' | 'LEXICAL' | 'CALL_NEIGHBOR';
      hopDepth: number;
      matchedTerms: string[];
    }
  >();

  const queue: Array<{ nodeId: string; depth: number; parentScore: number }> = [];
  for (const s of seeds) {
    selected.set(s.node.id, {
      node: s.node,
      score: s.score,
      matchReason: s.matchReason,
      hopDepth: 0,
      matchedTerms: s.matchedTerms,
    });
    queue.push({ nodeId: s.node.id, depth: 0, parentScore: s.score });
  }

  const confidenceWeight = (c: GraphifyEdge['confidence']) =>
    c === 'EXTRACTED' ? 1.0 : c === 'INFERRED' ? 0.65 : 0.35;

  while (queue.length > 0 && selected.size < maxNodes) {
    const curr = queue.shift()!;
    if (curr.depth >= hops) continue;

    const outgoing = graph.adjOut[curr.nodeId] || [];
    const incoming = graph.adjIn[curr.nodeId] || [];
    const neighbors = [
      ...outgoing.map((e) => ({ id: e.tgt, weight: confidenceWeight(e.confidence) * 1.0 })),
      ...incoming.map((e) => ({ id: e.src, weight: confidenceWeight(e.confidence) * 0.75 })),
    ].sort((a, b) => b.weight - a.weight);

    for (const nb of neighbors) {
      if (selected.size >= maxNodes) break;
      if (selected.has(nb.id)) continue;
      const nbNode = graph.nodesById[nb.id];
      if (!nbNode) continue;

      const decayedScore = Number((curr.parentScore * 0.35 * nb.weight).toFixed(2));
      selected.set(nb.id, {
        node: nbNode,
        score: decayedScore,
        matchReason: 'CALL_NEIGHBOR',
        hopDepth: curr.depth + 1,
        matchedTerms: [],
      });
      queue.push({ nodeId: nb.id, depth: curr.depth + 1, parentScore: decayedScore });
    }
  }

  // Convert selected nodes to CandidateFunctionSlice with deterministic slice hashes
  const results: CandidateFunctionSlice[] = [];
  for (const item of selected.values()) {
    const sf = resolveFilePathInBundle(bundle, item.node.file);
    const file = sf?.path || item.node.file || 'unknown';
    const lineStart = item.node.lineStart || 1;
    const lineEnd = item.node.lineEnd || (sf ? Math.min(sf.lineCount, lineStart + 35) : lineStart);
    const rawSlice = sf ? extractLineRangeText(sf.content, lineStart, lineEnd, 2).rawSlice : '';
    const sliceHash = computeDeterministicHash(
      `${bundle.id}|${item.node.id}|${file}:${lineStart}-${lineEnd}|${rawSlice}`
    );

    results.push({
      codebase: bundle.id,
      nodeId: item.node.id,
      symbol: item.node.label || item.node.id,
      file,
      lineStart,
      lineEnd,
      score: item.score,
      matchReason: item.matchReason,
      hopDepth: item.hopDepth,
      matchedTerms: item.matchedTerms,
      sliceHash,
    });
  }

  results.sort(
    (a, b) =>
      a.hopDepth - b.hopDepth ||
      b.score - a.score ||
      a.nodeId.localeCompare(b.nodeId)
  );
  return results;
}

/**
 * Selects compact, high-relevance function slices (or whole files if configured / no graph)
 * and a requirement-scoped Graphify subgraph so LLMs scale cleanly to very large codebases.
 */
export function buildCodebaseContextForRequirement(
  bundle: CodebaseBundle,
  reqId: string,
  reqText: string,
  maxChars = 18000,
  options: {
    includeGraphContext?: boolean;
    includeReqTags?: boolean;
    sectionPath?: string;
    retrievalMode?: 'function-slices' | 'whole-files';
    callExpansionHops?: 1 | 2;
  } = {}
): {
  label: string;
  reqTagMatches: ReqTagMatch[];
  graphSummary: string;
  filesPayload: Array<{ path: string; numberedContent: string }>;
  candidates: CandidateFunctionSlice[];
  contextHash: string;
} {
  const includeGraphContext = options.includeGraphContext ?? true;
  const includeReqTags = options.includeReqTags ?? true;
  const retrievalMode = options.retrievalMode ?? 'function-slices';
  const callExpansionHops = options.callExpansionHops ?? 1;

  const candidates =
    bundle.graph && bundle.graph.nodes.length > 0
      ? retrieveFunctionCandidatesForRequirement(
          bundle,
          reqId,
          reqText,
          options.sectionPath || '',
          { callExpansionHops }
        )
      : [];

  const filesPayload: Array<{ path: string; numberedContent: string }> = [];
  let usedChars = 0;

  if (retrievalMode === 'function-slices' && candidates.length > 0) {
    // Group candidate line spans by file and merge overlapping ranges so exact line numbers stay intact
    const rangesByFile = new Map<
      string,
      Array<{ start: number; end: number; symbols: string[]; topScore: number }>
    >();

    for (const c of candidates) {
      const sf = resolveFilePathInBundle(bundle, c.file);
      if (!sf) continue;
      const start = Math.max(1, c.lineStart - 3);
      const end = Math.min(sf.lineCount, Math.max(c.lineStart, c.lineEnd) + 3);
      const list = rangesByFile.get(sf.path) || [];
      list.push({ start, end, symbols: [c.symbol], topScore: c.score });
      rangesByFile.set(sf.path, list);
    }

    // Order files by highest candidate score
    const orderedFiles = Array.from(rangesByFile.entries())
      .map(([path, spans]) => {
        const sorted = [...spans].sort((a, b) => a.start - b.start);
        const merged: Array<{ start: number; end: number; symbols: string[] }> = [];
        for (const sp of sorted) {
          const prev = merged[merged.length - 1];
          if (prev && sp.start <= prev.end + 4) {
            prev.end = Math.max(prev.end, sp.end);
            prev.symbols.push(...sp.symbols);
          } else {
            merged.push({ start: sp.start, end: sp.end, symbols: [...sp.symbols] });
          }
        }
        const topScore = Math.max(...spans.map((s) => s.topScore));
        return { path, merged, topScore };
      })
      .sort((a, b) => b.topScore - a.topScore || a.path.localeCompare(b.path));

    for (const entry of orderedFiles) {
      const sf = bundle.files[entry.path];
      if (!sf) continue;
      const lines = sf.content.split(/\r?\n/);

      // If the file is already small (< 140 lines and fits easily), send the whole file cleanly
      let rendered = '';
      if (sf.lineCount <= 140 && usedChars + sf.content.length + 500 <= maxChars) {
        rendered = formatLineNumberedSource(sf.content);
      } else {
        const chunks = entry.merged.map((span) => {
          const body = lines
            .slice(span.start - 1, span.end)
            .map((ln, idx) => `${String(span.start + idx).padStart(4, ' ')} | ${ln}`)
            .join('\n');
          return `// --- Function slice: ${Array.from(new Set(span.symbols)).join(', ')} (lines ${span.start}-${span.end}) ---\n${body}`;
        });
        rendered = chunks.join('\n\n');
      }

      if (usedChars + rendered.length > maxChars && filesPayload.length > 0) break;
      filesPayload.push({ path: entry.path, numberedContent: rendered });
      usedChars += rendered.length;
    }
  } else {
    // Whole-file fallback (or when no graph.json is loaded)
    const tokenSet = new Set(tokenizeIdentifierText(`${options.sectionPath || ''} ${reqText}`));
    const scoredFiles = Object.values(bundle.files).map((f) => {
      let score = 0;
      if (f.reqTags.some((t) => t.reqId.toUpperCase() === reqId.toUpperCase())) {
        score += 50;
      }
      const lowerContent = f.content.toLowerCase();
      for (const tok of tokenSet) {
        if (lowerContent.includes(tok)) score += 3;
      }
      return { file: f, score };
    });

    scoredFiles.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));

    for (const { file } of scoredFiles) {
      const numbered = formatLineNumberedSource(file.content);
      if (usedChars + numbered.length > maxChars && filesPayload.length > 0) break;
      filesPayload.push({ path: file.path, numberedContent: numbered });
      usedChars += numbered.length;
    }
  }

  // Build requirement-scoped Graphify neighborhood summary instead of dumping arbitrary first 40 nodes
  let graphSummary = includeGraphContext
    ? 'No graph.json loaded.'
    : 'Graphify context omitted by LLM configuration.';

  if (includeGraphContext && bundle.graph) {
    const focusNodes =
      candidates.length > 0
        ? candidates
            .map((c) => bundle.graph!.nodesById[c.nodeId])
            .filter((n): n is GraphifyNode => Boolean(n))
        : bundle.graph.nodes.slice(0, 30);

    const nodeLines = focusNodes.map((n) => {
      const out = (bundle.graph!.adjOut[n.id] || [])
        .slice(0, 10)
        .map((e) => `${e.relation}(${e.confidence})->${e.tgt}`)
        .join(', ');
      const inc = (bundle.graph!.adjIn[n.id] || [])
        .slice(0, 6)
        .map((e) => `${e.src}->${e.relation}`)
        .join(', ');
      return `- ${n.id} [${n.kind}] (${n.file || 'unknown'}:${n.lineStart || '?'}-${n.lineEnd || '?'}) OUT: ${out || 'none'} | IN: ${inc || 'none'}`;
    });
    graphSummary = nodeLines.join('\n') || 'No matching Graphify nodes.';
  }

  // Scope @req tags passed to LLM: include exact reqId matches + any tags inside selected files
  const selectedFileSet = new Set(filesPayload.map((f) => f.path));
  const relevantTags = includeReqTags
    ? bundle.allReqTags.filter(
        (t) => t.reqId.toUpperCase() === reqId.toUpperCase() || selectedFileSet.has(t.file)
      )
    : [];

  const contextFingerprintInput = [
    bundle.id,
    retrievalMode,
    String(callExpansionHops),
    filesPayload.map((f) => `${f.path}:${computeDeterministicHash(f.numberedContent)}`).join('|'),
    computeDeterministicHash(graphSummary),
    relevantTags.map((t) => `${t.reqId}@${t.file}:${t.line}`).join('|'),
  ].join('||');

  return {
    label: bundle.label,
    reqTagMatches: relevantTags,
    graphSummary,
    filesPayload,
    candidates,
    contextHash: computeDeterministicHash(contextFingerprintInput),
  };
}
