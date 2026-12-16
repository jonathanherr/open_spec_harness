import type {
  CodebaseBundle,
  DirectionSafeGraphIndex,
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
    go: 'go',
    java: 'java',
    json: 'json',
  };
  return map[ext] || 'text';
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
      const sameFile = nf === normalizedFile || nf.endsWith(normalizedFile) || normalizedFile.endsWith(nf);
      if (!sameFile) return false;
      if (n.lineStart && n.lineEnd) {
        // Also match docblock comments up to 6 lines above function start
        return lineNumber >= Math.max(1, n.lineStart - 6) && lineNumber <= n.lineEnd;
      }
      return false;
    });

    if (matchingNodes.length > 0) {
      // Pick tightest span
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
      const extracted = ids && ids.length > 0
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
  graphFileName: string | null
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
  };
}

export function formatLineNumberedSource(content: string): string {
  return content
    .split(/\r?\n/)
    .map((line, i) => `${String(i + 1).padStart(4, ' ')} | ${line}`)
    .join('\n');
}

/**
 * Selects compact, high-relevance source files and graph neighborhood context
 * for a given requirement so Gemini receives exact line-numbered source quotes.
 */
export function buildCodebaseContextForRequirement(
  bundle: CodebaseBundle,
  reqId: string,
  reqText: string,
  maxChars = 18000,
  options: { includeGraphContext?: boolean; includeReqTags?: boolean } = {}
): {
  label: string;
  reqTagMatches: ReqTagMatch[];
  graphSummary: string;
  filesPayload: Array<{ path: string; numberedContent: string }>;
} {
  const includeGraphContext = options.includeGraphContext ?? true;
  const includeReqTags = options.includeReqTags ?? true;

  const tokens = reqText
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 4);
  const tokenSet = new Set(tokens);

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

  const filesPayload: Array<{ path: string; numberedContent: string }> = [];
  let usedChars = 0;
  for (const { file } of scoredFiles) {
    const numbered = formatLineNumberedSource(file.content);
    if (usedChars + numbered.length > maxChars && filesPayload.length > 0) break;
    filesPayload.push({ path: file.path, numberedContent: numbered });
    usedChars += numbered.length;
  }

  let graphSummary = includeGraphContext
    ? 'No graph.json loaded.'
    : 'Graphify context omitted by LLM configuration.';
  if (includeGraphContext && bundle.graph) {
    const nodeLines = bundle.graph.nodes
      .slice(0, 40)
      .map((n) => {
        const out = (bundle.graph!.adjOut[n.id] || [])
          .map((e) => `${e.relation}(${e.confidence})->${e.tgt}`)
          .join(', ');
        return `- ${n.id} [${n.kind}] (${n.file || 'unknown'}:${n.lineStart || '?'}-${n.lineEnd || '?'}) OUT: ${out || 'none'}`;
      })
      .join('\n');
    graphSummary = nodeLines;
  }

  return {
    label: bundle.label,
    reqTagMatches: includeReqTags ? bundle.allReqTags : [],
    graphSummary,
    filesPayload,
  };
}
