import * as XLSX from 'xlsx';
import type {
  AtomicClause,
  DoorsRow,
  DoorsRowKind,
  ParsedDoorsSpec,
} from '../types/harness';

/**
 * Deterministic 64-bit FNV-1a hash rendered as 16 lowercase hex chars.
 * Guarantees stable row/clause hashes across runs without async SubtleCrypto overhead.
 */
export function computeDeterministicHash(input: string): string {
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
  return `${p1}${p2}`;
}

const ABBREVIATIONS = new Set([
  'e.g.',
  'i.e.',
  'vs.',
  'etc.',
  'fig.',
  'sec.',
  'no.',
  'nos.',
  'approx.',
  'min.',
  'max.',
  'avg.',
  'std.',
  'deg.',
  'ref.',
  'dr.',
  'mr.',
  'ms.',
  'inc.',
  'ltd.',
  'rev.',
]);

const NORMATIVE_REGEX = /\b(shall|shall\s+not|must|must\s+not|should|required\s+to)\b/i;

/**
 * Splits compound requirement text on semicolons and sentence boundaries
 * while preserving decimals (e.g., 0.15, 85.5, 12.004), version numbers (v2.1),
 * and common engineering abbreviations (e.g., i.e., Sec., Fig., min., max.).
 */
export function splitCompoundShallStatements(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const segments: string[] = [];
  let buffer = '';

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const prev = i > 0 ? normalized[i - 1] : '';
    const next = i + 1 < normalized.length ? normalized[i + 1] : '';
    const next2 = i + 2 < normalized.length ? normalized[i + 2] : '';

    // 1. Semicolon boundary (unless inside parentheses with short enum like "(a; b)")
    if (ch === ';') {
      const trimmed = buffer.trim();
      if (trimmed.length >= 6) {
        segments.push(trimmed);
        buffer = '';
        // Skip optional leading conjunction like "and " after semicolon only if clean
        continue;
      }
    }

    buffer += ch;

    // 2. Sentence boundary on '.', '?', '!'
    if (ch === '.' || ch === '?' || ch === '!') {
      // Never split decimals like 0.15 or 3.14 or IP/version numbers like 2.1.3
      const isDecimal = ch === '.' && /\d/.test(prev) && /\d/.test(next);
      if (isDecimal) continue;

      // Never split dot-separated identifiers like sensor.temp_c or v2.0
      const isIdentifierDot = ch === '.' && /[A-Za-z0-9_]/.test(prev) && /[A-Za-z0-9_]/.test(next);
      if (isIdentifierDot) continue;

      // Must be followed by whitespace or end of string
      const atEnd = i === normalized.length - 1;
      const followedBySpace = /\s/.test(next);
      if (!atEnd && !followedBySpace) continue;

      // Check abbreviation ending right before the period
      if (ch === '.') {
        const lastTokenMatch = buffer.match(/([A-Za-z.]+)$/);
        if (lastTokenMatch) {
          const tok = lastTokenMatch[1].toLowerCase();
          if (ABBREVIATIONS.has(tok)) continue;
          // Single-letter initial like "A." or "B."
          if (/^[a-z]\.$/.test(tok)) continue;
        }
        // Check if next non-space token starts a real sentence (uppercase or digit or '[' or '(')
        if (!atEnd && next2 && !/[A-Z0-9[(]/.test(next2)) {
          continue;
        }
      }

      const trimmed = buffer.trim();
      if (trimmed.length > 0) {
        segments.push(trimmed);
        buffer = '';
      }
    }
  }

  const tail = buffer.trim();
  if (tail.length > 0) {
    segments.push(tail);
  }

  // Clean up leading "and " / "or " from semicolon splits when a compound stem exists
  const cleaned = segments
    .map((s) => s.replace(/^(and|or)\s+/i, '').trim())
    .filter((s) => s.length > 0);

  return cleaned.length > 0 ? cleaned : [normalized];
}

function findColumnKey(headers: string[], candidates: string[]): string | null {
  const lowered = headers.map((h) => ({ raw: h, norm: h.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ') }));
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

function inferLevelFromOutline(outline: string): number {
  const cleaned = outline.trim().replace(/\.$/, '');
  if (!cleaned) return 1;
  if (/^\d+(\.\d+)*$/.test(cleaned)) {
    return cleaned.split('.').length;
  }
  return 1;
}

function classifyDoorsRow(
  heading: string,
  text: string,
  status: string,
  objectId: string
): DoorsRowKind {
  const statusNorm = status.trim().toLowerCase();
  const combined = `${heading} ${text}`.trim();

  if (
    /\b(deprecated|obsolete|retired|deleted|superseded|cancelled|canceled)\b/i.test(statusNorm) ||
    /^\[?(deprecated|obsolete|retired)\]?/i.test(text.trim()) ||
    /^\[?(deprecated|obsolete|retired)\]?/i.test(heading.trim())
  ) {
    return 'DEPRECATED';
  }

  if (heading.trim().length > 0 && text.trim().length === 0) {
    return 'HEADING';
  }

  if (NORMATIVE_REGEX.test(text)) {
    return 'REQUIREMENT';
  }

  // If it has an explicit requirement-like ID and non-empty body text without a heading
  if (
    text.trim().length > 0 &&
    heading.trim().length === 0 &&
    /(req|srs|sys|swr|hlr|llr|spec)[-_]?\d+/i.test(objectId)
  ) {
    return 'REQUIREMENT';
  }

  if (heading.trim().length > 0 && combined.length > 0 && !NORMATIVE_REGEX.test(text)) {
    return 'HEADING';
  }

  return 'INFO';
}

export function parseDoorsRecords(
  rawRows: Record<string, unknown>[],
  headers: string[],
  fileName: string,
  sheetName: string
): ParsedDoorsSpec {
  const colId = findColumnKey(headers, ['object identifier', 'req id', 'requirement id', 'id', 'doors id', 'identifier']);
  const colLevel = findColumnKey(headers, ['object level', 'level', 'depth', 'hierarchy level']);
  const colOutline = findColumnKey(headers, ['object number', 'outline', 'outline number', 'section', 'paragraph', 'number']);
  const colHeading = findColumnKey(headers, ['object heading', 'heading', 'section title', 'title']);
  const colText = findColumnKey(headers, ['object text', 'requirement text', 'requirement', 'text', 'description', 'statement']);
  const colStatus = findColumnKey(headers, ['status', 'state', 'lifecycle', 'maturity', 'req status']);
  const colVerification = findColumnKey(headers, ['verification method', 'verification', 'test method']);
  const colPriority = findColumnKey(headers, ['priority', 'criticality', 'sil', 'dal', 'severity']);

  const headingStack: Array<{ level: number; label: string }> = [];
  const parsedRows: DoorsRow[] = [];
  const allClauses: AtomicClause[] = [];

  const getStr = (row: Record<string, unknown>, key: string | null): string => {
    if (!key) return '';
    const v = row[key];
    return v === null || v === undefined ? '' : String(v).trim();
  };

  rawRows.forEach((raw, idx) => {
    const rawRecord: Record<string, string> = {};
    for (const h of headers) {
      const val = raw[h];
      rawRecord[h] = val === null || val === undefined ? '' : String(val);
    }

    const outlineNumber = getStr(raw, colOutline);
    const levelRaw = getStr(raw, colLevel);
    const parsedLevel = Number.parseInt(levelRaw, 10);
    const objectLevel = Number.isFinite(parsedLevel) && parsedLevel > 0
      ? parsedLevel
      : inferLevelFromOutline(outlineNumber);

    const heading = getStr(raw, colHeading);
    const text = getStr(raw, colText);
    const status = getStr(raw, colStatus) || 'Active';
    const verificationMethod = getStr(raw, colVerification);
    const priority = getStr(raw, colPriority);
    const objectId = getStr(raw, colId) || `ROW-${String(idx + 1).padStart(3, '0')}`;

    // Skip completely empty rows
    if (!heading && !text && !getStr(raw, colId)) {
      return;
    }

    const kind = classifyDoorsRow(heading, text, status, objectId);

    // Update section hierarchy stack when a heading appears
    if (heading) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= objectLevel) {
        headingStack.pop();
      }
      const label = outlineNumber ? `${outlineNumber} ${heading}` : heading;
      headingStack.push({ level: objectLevel, label });
    }

    const sectionPath =
      headingStack.length > 0
        ? headingStack.map((h) => h.label).join(' / ')
        : outlineNumber || 'Root';

    const rowHash = computeDeterministicHash(`${objectId}|${sectionPath}|${heading}|${text}`);

    const clauses: AtomicClause[] = [];
    if (kind === 'REQUIREMENT' && text) {
      const parts = splitCompoundShallStatements(text);
      parts.forEach((partText, cIdx) => {
        const clauseId = parts.length > 1 ? `${objectId}.${cIdx + 1}` : objectId;
        const clauseHash = computeDeterministicHash(`${clauseId}|${sectionPath}|${partText}`);
        const clause: AtomicClause = {
          clauseId,
          parentReqId: objectId,
          clauseIndex: cIdx + 1,
          text: partText,
          sectionPath,
          rowHash: clauseHash,
          rawRowIndex: idx,
          hasNormativeVerb: NORMATIVE_REGEX.test(partText),
        };
        clauses.push(clause);
        allClauses.push(clause);
      });
    }

    parsedRows.push({
      rowIndex: idx,
      objectId,
      objectLevel,
      outlineNumber,
      heading,
      text,
      status,
      verificationMethod,
      priority,
      kind,
      sectionPath,
      rowHash,
      clauses,
      rawRecord,
    });
  });

  const counts = {
    totalRows: parsedRows.length,
    requirements: parsedRows.filter((r) => r.kind === 'REQUIREMENT').length,
    headings: parsedRows.filter((r) => r.kind === 'HEADING').length,
    deprecated: parsedRows.filter((r) => r.kind === 'DEPRECATED').length,
    info: parsedRows.filter((r) => r.kind === 'INFO').length,
    atomicClauses: allClauses.length,
  };

  return {
    fileName,
    sheetName,
    parsedAt: new Date().toISOString(),
    headers,
    rows: parsedRows,
    clauses: allClauses,
    counts,
  };
}

export async function parseDoorsWorkbookFile(file: File): Promise<ParsedDoorsSpec> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded workbook contains no worksheets.');
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (matrix.length < 2) {
    throw new Error('The DOORS worksheet must contain a header row and at least one data row.');
  }

  const headerRow = (matrix[0] as unknown[]).map((cell, i) => {
    const text = String(cell ?? '').trim();
    return text || `Column_${i + 1}`;
  });

  const rawRows: Record<string, unknown>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const rowArr = matrix[r] as unknown[];
    if (!rowArr || rowArr.every((v) => String(v ?? '').trim() === '')) continue;
    const obj: Record<string, unknown> = {};
    headerRow.forEach((h, cIdx) => {
      obj[h] = rowArr[cIdx] ?? '';
    });
    rawRows.push(obj);
  }

  return parseDoorsRecords(rawRows, headerRow, file.name, sheetName);
}

export function buildDoorsWorkbookBlob(spec: ParsedDoorsSpec): Blob {
  const aoa: string[][] = [
    spec.headers,
    ...spec.rows.map((r) => spec.headers.map((h) => r.rawRecord[h] ?? '')),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, spec.sheetName || 'DOORS_Export');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
