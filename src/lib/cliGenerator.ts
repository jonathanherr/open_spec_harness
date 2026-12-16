/**
 * Generates a self-contained, executable Node.js (>=18) ESM CLI tool (`osh-cli.mjs`)
 * that runs all deterministic Open Spec Harness engines offline:
 *   1. DOORS .xlsx parsing, section hierarchy reconstruction, row classification,
 *      decimal-safe compound "shall" splitting, and FNV-1a 64-bit hashing.
 *   2. Direction-safe Graphify graph.json indexing (_src -> _tgt into adjOut / adjIn),
 *      god nodes, shortest directed path, and upstream/downstream impact queries.
 *   3. Recursive source directory scanning for @req tags + symbol attribution +
 *      deterministic TRACE_TAG_DRIFT & orphan function detection.
 *   4. Offline traceability_matrix.json and deterministic_audit.md report generation.
 */
export function generateOfflineCliSource(): string {
  return `#!/usr/bin/env node
/**
 * Open Spec Harness — Offline Deterministic CLI (osh-cli.mjs)
 *
 * Runs all deterministic verification steps completely offline (no LLM/network calls):
 *   - DOORS .xlsx parsing, section hierarchy reconstruction & atomic "shall" splitting
 *   - Direction-safe Graphify graph.json indexing (adjOut / adjIn from _src -> _tgt)
 *   - Source tree @req tag scanning, enclosing symbol attribution & TRACE_TAG_DRIFT detection
 *   - Orphan function identification & offline JSON / Markdown report generation
 *
 * Prerequisites:
 *   Node.js >= 18
 *   npm install xlsx   (only required when reading/writing DOORS .xlsx workbooks)
 *
 * Usage:
 *   node osh-cli.mjs parse-doors <doors.xlsx> [--out spec.json]
 *   node osh-cli.mjs inspect-graph <graph.json> [--node <id>] [--from <id> --to <id>] [--impact <id>]
 *   node osh-cli.mjs scan-tags <srcDir> [--doors <doors.xlsx>] [--graph <graph.json>]
 *   node osh-cli.mjs audit --doors <doors.xlsx> --srcA <dirA> [--graphA <graphA.json>] [--srcB <dirB>] [--graphB <graphB.json>] [--outDir ./osh-out]
 */

import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. Deterministic 64-bit FNV-1a Hash & Compound "shall" Splitter
// ---------------------------------------------------------------------------

function computeDeterministicHash(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return \`\${p1}\${p2}\`;
}

const ABBREVIATIONS = new Set([
  'e.g.', 'i.e.', 'vs.', 'etc.', 'fig.', 'sec.', 'no.', 'nos.',
  'approx.', 'min.', 'max.', 'avg.', 'std.', 'deg.', 'ref.',
  'dr.', 'mr.', 'ms.', 'inc.', 'ltd.', 'rev.',
]);

const NORMATIVE_REGEX = /\\b(shall|shall\\s+not|must|must\\s+not|should|required\\s+to)\\b/i;

function splitCompoundShallStatements(rawText) {
  const normalized = String(rawText || '').replace(/\\r\\n/g, '\\n').replace(/\\s+/g, ' ').trim();
  if (!normalized) return [];

  const segments = [];
  let buffer = '';

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const prev = i > 0 ? normalized[i - 1] : '';
    const next = i + 1 < normalized.length ? normalized[i + 1] : '';
    const next2 = i + 2 < normalized.length ? normalized[i + 2] : '';

    if (ch === ';') {
      const trimmed = buffer.trim();
      if (trimmed.length >= 6) {
        segments.push(trimmed);
        buffer = '';
        continue;
      }
    }

    buffer += ch;

    if (ch === '.' || ch === '?' || ch === '!') {
      const isDecimal = ch === '.' && /\\d/.test(prev) && /\\d/.test(next);
      if (isDecimal) continue;

      const isIdentifierDot = ch === '.' && /[A-Za-z0-9_]/.test(prev) && /[A-Za-z0-9_]/.test(next);
      if (isIdentifierDot) continue;

      const atEnd = i === normalized.length - 1;
      const followedBySpace = /\\s/.test(next);
      if (!atEnd && !followedBySpace) continue;

      if (ch === '.') {
        const lastTokenMatch = buffer.match(/([A-Za-z.]+)$/);
        if (lastTokenMatch) {
          const tok = lastTokenMatch[1].toLowerCase();
          if (ABBREVIATIONS.has(tok) || /^[a-z]\\.$/.test(tok)) continue;
        }
        if (!atEnd && next2 && !/[A-Z0-9[(]/.test(next2)) continue;
      }

      const trimmed = buffer.trim();
      if (trimmed.length > 0) {
        segments.push(trimmed);
        buffer = '';
      }
    }
  }

  const tail = buffer.trim();
  if (tail.length > 0) segments.push(tail);

  const cleaned = segments
    .map((s) => s.replace(/^(and|or)\\s+/i, '').trim())
    .filter((s) => s.length > 0);

  return cleaned.length > 0 ? cleaned : [normalized];
}

// ---------------------------------------------------------------------------
// 2. DOORS .xlsx Parser
// ---------------------------------------------------------------------------

async function loadXlsxModule() {
  try {
    const mod = await import('xlsx');
    return mod.default || mod;
  } catch {
    console.error('Error: The "xlsx" package is required for DOORS .xlsx operations.');
    console.error('Run: npm install xlsx');
    process.exit(2);
  }
}

function findColumnKey(headers, candidates) {
  const lowered = headers.map((h) => ({
    raw: h,
    norm: h.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' '),
  }));
  for (const cand of candidates) {
    const exact = lowered.find((h) => h.norm === cand);
    if (exact) return exact.raw;
  }
  for (const cand of candidates) {
    const partial = lowered.find((h) => h.norm.includes(cand));
    if (partial) return partial.raw;
  }
  return null;
}

function inferLevelFromOutline(outline) {
  const cleaned = outline.trim().replace(/\\.$/, '');
  if (!cleaned) return 1;
  return /^\\d+(\\.\\d+)*$/.test(cleaned) ? cleaned.split('.').length : 1;
}

function classifyDoorsRow(heading, text, status, objectId) {
  const statusNorm = status.trim().toLowerCase();
  const combined = \`\${heading} \${text}\`.trim();

  if (
    /\\b(deprecated|obsolete|retired|deleted|superseded|cancelled|canceled)\\b/i.test(statusNorm) ||
    /^\\[?(deprecated|obsolete|retired)\\]?/i.test(text.trim()) ||
    /^\\[?(deprecated|obsolete|retired)\\]?/i.test(heading.trim())
  ) {
    return 'DEPRECATED';
  }
  if (heading.trim().length > 0 && text.trim().length === 0) return 'HEADING';
  if (NORMATIVE_REGEX.test(text)) return 'REQUIREMENT';
  if (
    text.trim().length > 0 &&
    heading.trim().length === 0 &&
    /(req|srs|sys|swr|hlr|llr|spec|mqtt)[-_]?\\d+/i.test(objectId)
  ) {
    return 'REQUIREMENT';
  }
  if (heading.trim().length > 0 && combined.length > 0 && !NORMATIVE_REGEX.test(text)) {
    return 'HEADING';
  }
  return 'INFO';
}

async function parseDoorsWorkbook(filePath) {
  const XLSX = await loadXlsxModule();
  const buf = fs.readFileSync(filePath);
  const workbook = XLSX.read(buf, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('Workbook contains no worksheets.');

  const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });
  if (matrix.length < 2) throw new Error('Worksheet must have a header row and data rows.');

  const headers = matrix[0].map((c, i) => String(c ?? '').trim() || \`Column_\${i + 1}\`);
  const colId = findColumnKey(headers, ['object identifier', 'req id', 'requirement id', 'id', 'doors id', 'identifier']);
  const colLevel = findColumnKey(headers, ['object level', 'level', 'depth', 'hierarchy level']);
  const colOutline = findColumnKey(headers, ['object number', 'outline', 'outline number', 'section', 'paragraph', 'number']);
  const colHeading = findColumnKey(headers, ['object heading', 'heading', 'section title', 'title']);
  const colText = findColumnKey(headers, ['object text', 'requirement text', 'requirement', 'text', 'description', 'statement']);
  const colStatus = findColumnKey(headers, ['status', 'state', 'lifecycle', 'maturity', 'req status']);

  const headingStack = [];
  const rows = [];
  const allClauses = [];

  for (let r = 1; r < matrix.length; r++) {
    const rowArr = matrix[r];
    if (!rowArr || rowArr.every((v) => String(v ?? '').trim() === '')) continue;

    const raw = {};
    headers.forEach((h, idx) => {
      raw[h] = rowArr[idx] === undefined || rowArr[idx] === null ? '' : String(rowArr[idx]).trim();
    });

    const outlineNumber = colOutline ? raw[colOutline] : '';
    const parsedLevel = Number.parseInt(colLevel ? raw[colLevel] : '', 10);
    const objectLevel = Number.isFinite(parsedLevel) && parsedLevel > 0 ? parsedLevel : inferLevelFromOutline(outlineNumber);
    const heading = colHeading ? raw[colHeading] : '';
    const text = colText ? raw[colText] : '';
    const status = (colStatus ? raw[colStatus] : '') || 'Active';
    const objectId = (colId ? raw[colId] : '') || \`ROW-\${String(r).padStart(3, '0')}\`;

    if (!heading && !text && !(colId && raw[colId])) continue;

    const kind = classifyDoorsRow(heading, text, status, objectId);
    if (heading) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= objectLevel) {
        headingStack.pop();
      }
      headingStack.push({ level: objectLevel, label: outlineNumber ? \`\${outlineNumber} \${heading}\` : heading });
    }

    const sectionPath = headingStack.length > 0 ? headingStack.map((h) => h.label).join(' / ') : outlineNumber || 'Root';
    const rowHash = computeDeterministicHash(\`\${objectId}|\${sectionPath}|\${heading}|\${text}\`);

    const clauses = [];
    if (kind === 'REQUIREMENT' && text) {
      const parts = splitCompoundShallStatements(text);
      parts.forEach((partText, idx) => {
        const clauseId = parts.length > 1 ? \`\${objectId}.\${idx + 1}\` : objectId;
        const clause = {
          clauseId,
          parentReqId: objectId,
          clauseIndex: idx + 1,
          text: partText,
          sectionPath,
          rowHash: computeDeterministicHash(\`\${clauseId}|\${sectionPath}|\${partText}\`),
          hasNormativeVerb: NORMATIVE_REGEX.test(partText),
        };
        clauses.push(clause);
        allClauses.push(clause);
      });
    }

    rows.push({
      rowIndex: r - 1,
      objectId,
      objectLevel,
      outlineNumber,
      heading,
      text,
      status,
      kind,
      sectionPath,
      rowHash,
      clauses,
    });
  }

  return {
    fileName: path.basename(filePath),
    sheetName,
    rows,
    clauses: allClauses,
    counts: {
      totalRows: rows.length,
      requirements: rows.filter((r) => r.kind === 'REQUIREMENT').length,
      headings: rows.filter((r) => r.kind === 'HEADING').length,
      deprecated: rows.filter((r) => r.kind === 'DEPRECATED').length,
      info: rows.filter((r) => r.kind === 'INFO').length,
      atomicClauses: allClauses.length,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Direction-Safe Graphify Loader
// ---------------------------------------------------------------------------

function normalizeConfidence(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'EXTRACTED' || u === 'DIRECT' || u === 'AST') return 'EXTRACTED';
  if (u === 'AMBIGUOUS' || u === 'UNCERTAIN' || u === 'LOW') return 'AMBIGUOUS';
  return 'INFERRED';
}

function buildDirectionSafeGraphIndex(graphPath) {
  const data = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
  const declaredDirectedFlag = Boolean(data.directed);
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rawLinks = Array.isArray(data.links) ? data.links : Array.isArray(data.edges) ? data.edges : [];

  const nodesById = {};
  const adjOut = {};
  const adjIn = {};

  for (const rn of rawNodes) {
    if (rn.id === undefined || rn.id === null) continue;
    const id = String(rn.id);
    nodesById[id] = {
      id,
      label: String(rn.label || rn.name || id),
      kind: String(rn.kind || rn.type || 'function'),
      file: rn.file || rn.source_file || rn.path,
      lineStart: rn.lineStart ?? rn.line_start ?? rn.line,
      lineEnd: rn.lineEnd ?? rn.line_end,
    };
    adjOut[id] = [];
    adjIn[id] = [];
  }

  const edges = [];
  const confidenceCounts = { EXTRACTED: 0, INFERRED: 0, AMBIGUOUS: 0 };

  rawLinks.forEach((rl, idx) => {
    const srcRaw = rl._src !== undefined ? rl._src : rl.source;
    const tgtRaw = rl._tgt !== undefined ? rl._tgt : rl.target;
    if (srcRaw === undefined || tgtRaw === undefined) return;
    const src = String(srcRaw);
    const tgt = String(tgtRaw);

    if (!nodesById[src]) { nodesById[src] = { id: src, label: src, kind: 'external' }; adjOut[src] = []; adjIn[src] = []; }
    if (!nodesById[tgt]) { nodesById[tgt] = { id: tgt, label: tgt, kind: 'external' }; adjOut[tgt] = []; adjIn[tgt] = []; }

    const confidence = normalizeConfidence(rl.confidence);
    const edge = {
      id: \`e_\${idx}_\${src}_\${tgt}\`,
      src,
      tgt,
      relation: String(rl.relation || rl.type || rl.label || 'calls'),
      confidence,
      sourceFile: rl.source_file,
      sourceLine: rl.source_line,
    };
    edges.push(edge);
    adjOut[src].push(edge);
    adjIn[tgt].push(edge);
    confidenceCounts[confidence]++;
  });

  const nodes = Object.values(nodesById);
  const godNodes = nodes
    .map((node) => ({
      node,
      inDegree: adjIn[node.id].length,
      outDegree: adjOut[node.id].length,
      totalDegree: adjIn[node.id].length + adjOut[node.id].length,
    }))
    .sort((a, b) => b.totalDegree - a.totalDegree || b.inDegree - a.inDegree);

  return { declaredDirectedFlag, nodesById, nodes, edges, adjOut, adjIn, godNodes, confidenceCounts };
}

function findShortestDirectedPath(graph, startId, endId) {
  if (!graph.nodesById[startId] || !graph.nodesById[endId]) return null;
  if (startId === endId) return [startId];
  const queue = [startId];
  const visited = new Set([startId]);
  const parent = new Map();

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const edge of graph.adjOut[cur] || []) {
      if (visited.has(edge.tgt)) continue;
      visited.add(edge.tgt);
      parent.set(edge.tgt, edge);
      if (edge.tgt === endId) {
        const pathEdges = [];
        let cursor = endId;
        while (cursor !== startId) {
          const pe = parent.get(cursor);
          pathEdges.unshift(pe);
          cursor = pe.src;
        }
        return pathEdges;
      }
      queue.push(edge.tgt);
    }
  }
  return null;
}

function traverseDirected(graph, startId, direction, maxDepth = 4) {
  const results = [];
  const visited = new Set([startId]);
  const queue = [{ id: startId, depth: 0 }];
  while (queue.length > 0) {
    const { id, depth } = queue.shift();
    if (depth >= maxDepth) continue;
    const edges = direction === 'in' ? (graph.adjIn[id] || []) : (graph.adjOut[id] || []);
    for (const e of edges) {
      const nextId = direction === 'in' ? e.src : e.tgt;
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      results.push({ nodeId: nextId, depth: depth + 1, relation: e.relation, confidence: e.confidence });
      queue.push({ id: nextId, depth: depth + 1 });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// 4. Source Scanner & @req Trace Tag Auditor
// ---------------------------------------------------------------------------

const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.py', '.java', '.cpp', '.cc', '.c', '.h', '.hpp', '.rs', '.go']);
const REQ_TAG_RX = /@req(?:\\s*[:(]\\s*|\\s+)([A-Z0-9][A-Z0-9_.\\-,\\s]*)/gi;
const SINGLE_REQ_RX = /[A-Z]{2,10}[-_][A-Z0-9]{1,8}(?:[-_][A-Z0-9]{1,8})*(?:\\.\\d+)?/g;
const SYMBOL_RXS = [
  /^\\s*(?:export\\s+)?(?:async\\s+)?function\\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^\\s*(?:public|private|protected|static|final|virtual|inline|constexpr|synchronized|override|\\s)*(?:[A-Za-z_][A-Za-z0-9_<>:[\\]*&\\s]+?)\\s+([A-Za-z_][A-Za-z0-9_:~]*)\\s*\\([^;]*\\)/,
  /^\\s*(?:async\\s+)?def\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\(/,
  /^\\s*(?:pub\\s+)?(?:async\\s+)?fn\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*[<(]/,
];

function walkSourceFiles(rootDir) {
  const out = [];
  const skip = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'graphify-out']);
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SOURCE_EXTS.has(path.extname(entry.name).toLowerCase())) out.push(full);
    }
  }
  walk(rootDir);
  return out;
}

function scanDirectoryTags(rootDir, graph) {
  const files = walkSourceFiles(rootDir);
  const tags = [];
  for (const fullPath of files) {
    const relPath = path.relative(rootDir, fullPath).replace(/\\\\/g, '/');
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\\r?\\n/);
    lines.forEach((rawLine, idx) => {
      REQ_TAG_RX.lastIndex = 0;
      let m;
      while ((m = REQ_TAG_RX.exec(rawLine)) !== null) {
        const ids = m[1].match(SINGLE_REQ_RX) || m[1].split(/[,\\s)]+/).filter((s) => s.length >= 3);
        const lineNum = idx + 1;
        let symbolName = null;
        let symbolId = null;

        if (graph) {
          const hit = graph.nodes.find((n) => {
            if (!n.file || !n.lineStart || !n.lineEnd) return false;
            const nf = n.file.replace(/^\\.?\\//, '');
            return (nf === relPath || nf.endsWith(relPath) || relPath.endsWith(nf)) &&
              lineNum >= Math.max(1, n.lineStart - 6) && lineNum <= n.lineEnd;
          });
          if (hit) { symbolName = hit.label; symbolId = hit.id; }
        }

        if (!symbolName) {
          for (let off = 0; off <= 8 && idx + off < lines.length; off++) {
            for (const rx of SYMBOL_RXS) {
              const sm = lines[idx + off].match(rx);
              if (sm?.[1] && !['if', 'for', 'while', 'switch', 'catch'].includes(sm[1])) {
                symbolName = sm[1];
                break;
              }
            }
            if (symbolName) break;
          }
        }

        for (const reqId of ids) {
          tags.push({ reqId: reqId.replace(/[),;]+$/, ''), file: relPath, line: lineNum, symbolName, symbolId, rawLine: rawLine.trim() });
        }
      }
    });
  }
  return { fileCount: files.length, tags };
}

function auditCodebaseDeterministic(spec, srcDir, graphPath, label) {
  const graph = graphPath ? buildDirectionSafeGraphIndex(graphPath) : null;
  const scanned = scanDirectoryTags(srcDir, graph);
  const specMap = new Map(spec.rows.map((r) => [r.objectId.toUpperCase(), r]));

  const tagFindings = [];
  for (const tag of scanned.tags) {
    const row = specMap.get(tag.reqId.toUpperCase());
    if (!row) {
      tagFindings.push({ type: 'TRACE_TAG_DRIFT', reason: 'Unknown DOORS ID', ...tag });
    } else if (row.kind === 'DEPRECATED') {
      tagFindings.push({ type: 'TRACE_TAG_DRIFT', reason: 'References DEPRECATED requirement', ...tag });
    }
  }

  const orphans = [];
  if (graph) {
    for (const node of graph.nodes) {
      if (node.kind === 'state' || node.kind === 'external' || node.kind === 'module') continue;
      const matchingTags = scanned.tags.filter(
        (t) => t.symbolId === node.id || (t.symbolName && t.symbolName.toLowerCase() === node.label.toLowerCase())
      );
      const validTags = matchingTags.filter((t) => {
        const row = specMap.get(t.reqId.toUpperCase());
        return row && row.kind === 'REQUIREMENT';
      });
      if (validTags.length === 0) {
        orphans.push({
          nodeId: node.id,
          symbol: node.label,
          file: node.file || 'unknown',
          lineStart: node.lineStart,
          inDegree: graph.adjIn[node.id].length,
          outDegree: graph.adjOut[node.id].length,
          hasStaleTag: matchingTags.length > 0,
        });
      }
    }
  }

  const unreferencedReqs = spec.rows
    .filter((r) => r.kind === 'REQUIREMENT')
    .filter((r) => !scanned.tags.some((t) => t.reqId.toUpperCase() === r.objectId.toUpperCase()))
    .map((r) => r.objectId);

  return {
    label,
    fileCount: scanned.fileCount,
    graphStats: graph ? { nodes: graph.nodes.length, edges: graph.edges.length, confidenceCounts: graph.confidenceCounts } : null,
    tagCount: scanned.tags.length,
    tags: scanned.tags,
    tagFindings,
    orphans,
    unreferencedReqs,
  };
}

// ---------------------------------------------------------------------------
// 5. CLI Entrypoint
// ---------------------------------------------------------------------------

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { flags[k] = next; i++; }
      else flags[k] = true;
    } else {
      positionals.push(a);
    }
  }
  return { flags, positionals };
}

function printUsage() {
  console.log(\`Open Spec Harness — Offline Deterministic CLI

Commands:
  parse-doors <doors.xlsx> [--out spec.json]
      Parse DOORS workbook, reconstruct hierarchy, split compound shall clauses, compute row hashes.

  inspect-graph <graph.json> [--node <id>] [--from <id> --to <id>] [--impact <id>]
      Build direction-safe adjOut/adjIn index, rank god nodes, trace shortest directed paths & impact.

  scan-tags <srcDir> [--doors <doors.xlsx>] [--graph <graph.json>]
      Scan source files for @req tags, resolve enclosing symbols, and flag TRACE_TAG_DRIFT.

  audit --doors <doors.xlsx> --srcA <dirA> [--graphA <graphA.json>] [--srcB <dirB>] [--graphB <graphB.json>] [--outDir ./osh-out]
      Run full offline deterministic traceability & orphan audit and emit JSON + Markdown reports.
\`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    return;
  }

  const { flags, positionals } = parseFlags(rest);

  if (cmd === 'parse-doors') {
    const file = positionals[0] || flags.doors;
    if (!file) { console.error('Missing <doors.xlsx> path.'); process.exit(1); }
    const spec = await parseDoorsWorkbook(file);
    if (flags.out) {
      fs.writeFileSync(flags.out, JSON.stringify(spec, null, 2));
      console.log(\`Wrote parsed DOORS spec (\${spec.counts.requirements} reqs, \${spec.counts.atomicClauses} clauses) to \${flags.out}\`);
    } else {
      console.log(JSON.stringify(spec, null, 2));
    }
    return;
  }

  if (cmd === 'inspect-graph') {
    const file = positionals[0] || flags.graph;
    if (!file) { console.error('Missing <graph.json> path.'); process.exit(1); }
    const graph = buildDirectionSafeGraphIndex(file);
    if (flags.from && flags.to) {
      const pathEdges = findShortestDirectedPath(graph, flags.from, flags.to);
      console.log(JSON.stringify({ from: flags.from, to: flags.to, found: Boolean(pathEdges), path: pathEdges }, null, 2));
      return;
    }
    if (flags.impact) {
      console.log(JSON.stringify({
        node: flags.impact,
        upstreamCallers: traverseDirected(graph, flags.impact, 'in'),
        downstreamCallees: traverseDirected(graph, flags.impact, 'out'),
      }, null, 2));
      return;
    }
    if (flags.node) {
      console.log(JSON.stringify({
        node: graph.nodesById[flags.node] || null,
        incoming: graph.adjIn[flags.node] || [],
        outgoing: graph.adjOut[flags.node] || [],
      }, null, 2));
      return;
    }
    console.log(JSON.stringify({
      declaredDirectedFlag: graph.declaredDirectedFlag,
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      confidenceCounts: graph.confidenceCounts,
      topGodNodes: graph.godNodes.slice(0, 10).map((g) => ({
        id: g.node.id,
        file: g.node.file,
        inDegree: g.inDegree,
        outDegree: g.outDegree,
        totalDegree: g.totalDegree,
      })),
    }, null, 2));
    return;
  }

  if (cmd === 'scan-tags') {
    const srcDir = positionals[0];
    if (!srcDir) { console.error('Missing <srcDir> path.'); process.exit(1); }
    const graph = flags.graph ? buildDirectionSafeGraphIndex(flags.graph) : null;
    const scanned = scanDirectoryTags(srcDir, graph);
    if (flags.doors) {
      const spec = await parseDoorsWorkbook(flags.doors);
      const result = auditCodebaseDeterministic(spec, srcDir, flags.graph || null, srcDir);
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(JSON.stringify(scanned, null, 2));
    }
    return;
  }

  if (cmd === 'audit') {
    if (!flags.doors || !flags.srcA) {
      console.error('Usage: node osh-cli.mjs audit --doors <doors.xlsx> --srcA <dirA> [--graphA <gA.json>] [--srcB <dirB>] [--graphB <gB.json>] [--outDir ./osh-out]');
      process.exit(1);
    }
    const spec = await parseDoorsWorkbook(flags.doors);
    const auditA = auditCodebaseDeterministic(spec, flags.srcA, flags.graphA || null, 'Codebase A');
    const auditB = flags.srcB ? auditCodebaseDeterministic(spec, flags.srcB, flags.graphB || null, 'Codebase B') : null;

    const report = {
      generatedAt: new Date().toISOString(),
      mode: 'OFFLINE_DETERMINISTIC',
      spec: { fileName: spec.fileName, counts: spec.counts },
      codebaseA: auditA,
      codebaseB: auditB,
    };

    const outDir = flags.outDir || './osh-out';
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, 'deterministic_traceability.json');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

    const mdLines = [
      '# Open Spec Harness — Offline Deterministic Audit Report',
      '',
      \`- **DOORS Spec**: \\\`\${spec.fileName}\\\` (\${spec.counts.requirements} requirements, \${spec.counts.atomicClauses} atomic clauses, \${spec.counts.deprecated} deprecated)\`,
      \`- **Codebase A**: \${auditA.fileCount} files, \${auditA.tagCount} @req tags, \${auditA.tagFindings.length} tag drift issues, \${auditA.orphans.length} orphans\`,
      auditB ? \`- **Codebase B**: \${auditB.fileCount} files, \${auditB.tagCount} @req tags, \${auditB.tagFindings.length} tag drift issues, \${auditB.orphans.length} orphans\` : '',
      '',
      '## Unreferenced Requirements (No @req Tag Found)',
      \`- Codebase A: \${auditA.unreferencedReqs.join(', ') || 'None'}\`,
      auditB ? \`- Codebase B: \${auditB.unreferencedReqs.join(', ') || 'None'}\` : '',
    ].filter(Boolean);

    const mdPath = path.join(outDir, 'deterministic_report.md');
    fs.writeFileSync(mdPath, mdLines.join('\\n'));
    console.log(\`Offline audit complete.\\n  JSON: \${jsonPath}\\n  Report: \${mdPath}\`);
    return;
  }

  console.error(\`Unknown command: \${cmd}\`);
  printUsage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
`;
}

export function downloadOfflineCliScript() {
  const source = generateOfflineCliSource();
  const blob = new Blob([source], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'osh-cli.mjs';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
