import { computeDeterministicHash } from './doorsParser';
import { buildDirectionSafeGraphIndex } from './graphifyLoader';
import { buildCodebaseBundle } from './codeScanner';
import type {
  CliCandidateBundle,
  CodebaseBundle,
  DoorsRow,
  LlmConfig,
  ParsedDoorsSpec,
  RequirementAnalysisResult,
} from '../types/harness';

const CACHE_STORAGE_KEY = 'open-spec-harness:analysis-cache:v1';
const MAX_CACHE_ENTRIES = 400;

interface CacheStore {
  entries: Record<string, RequirementAnalysisResult>;
  order: string[];
}

export function computeRequirementSpecHash(row: DoorsRow): string {
  const clauseHashes = row.clauses.map((c) => c.rowHash).join('|');
  return computeDeterministicHash(`${row.objectId}|${row.kind}|${row.rowHash}|${clauseHashes}`);
}

export function computeVerificationCacheKey(params: {
  specHash: string;
  codeAHash: string;
  codeBHash: string;
  config: Pick<
    LlmConfig,
    | 'providerId'
    | 'model'
    | 'thinkingLevel'
    | 'temperature'
    | 'customInstructions'
    | 'tieredEscalationEnabled'
    | 'verificationMode'
    | 'triageModel'
    | 'escalationModel'
    | 'extractorModel'
    | 'scoutModel'
    | 'adjudicatorModel'
    | 'escalateOnDrift'
    | 'maxAgentRounds'
  >;
}): string {
  const mode = params.config.verificationMode || (params.config.tieredEscalationEnabled ? 'tiered-parallel' : 'single-shot');
  const configSig = [
    params.config.providerId,
    params.config.model,
    params.config.thinkingLevel,
    String(params.config.temperature),
    mode,
    mode !== 'single-shot' ? params.config.triageModel : '',
    mode !== 'single-shot' ? params.config.extractorModel : '',
    mode !== 'single-shot' ? params.config.scoutModel : '',
    mode !== 'single-shot' ? params.config.adjudicatorModel : '',
    mode === 'tiered-parallel' ? String(params.config.escalateOnDrift) : '',
    mode !== 'single-shot' ? String(params.config.maxAgentRounds) : '',
    computeDeterministicHash(params.config.customInstructions.trim()),
  ].join('|');
  return computeDeterministicHash(
    `${params.specHash}||${params.codeAHash}||${params.codeBHash}||${configSig}`
  );
}

function readCacheStore(): CacheStore {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return { entries: {}, order: [] };
    const parsed = JSON.parse(raw) as Partial<CacheStore>;
    return {
      entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
      order: Array.isArray(parsed.order) ? parsed.order : [],
    };
  } catch {
    return { entries: {}, order: [] };
  }
}

function writeCacheStore(store: CacheStore): void {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // If localStorage is near quota, trim oldest half and retry once
    try {
      const keep = store.order.slice(Math.floor(store.order.length / 2));
      const trimmedEntries: Record<string, RequirementAnalysisResult> = {};
      for (const k of keep) {
        if (store.entries[k]) trimmedEntries[k] = store.entries[k];
      }
      localStorage.setItem(
        CACHE_STORAGE_KEY,
        JSON.stringify({ entries: trimmedEntries, order: keep })
      );
    } catch {
      // Ignore persistent quota failures
    }
  }
}

export function getCachedAnalysis(cacheKey: string): RequirementAnalysisResult | null {
  const store = readCacheStore();
  const hit = store.entries[cacheKey];
  return hit ? { ...hit, cachedHit: true } : null;
}

export function putCachedAnalysis(cacheKey: string, result: RequirementAnalysisResult): void {
  const store = readCacheStore();
  store.entries[cacheKey] = { ...result, cacheKey };
  store.order = [...store.order.filter((k) => k !== cacheKey), cacheKey];
  while (store.order.length > MAX_CACHE_ENTRIES) {
    const oldest = store.order.shift();
    if (oldest) delete store.entries[oldest];
  }
  writeCacheStore(store);
}

export function clearAnalysisCache(): void {
  try {
    localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function getAnalysisCacheCount(): number {
  return Object.keys(readCacheStore().entries).length;
}

/**
 * Hydrates a compact candidate bundle exported by `osh_cli.py build-bundle` (or `osh_cli.py verify`)
 * directly into the browser workspace without loading the full source repository into RAM.
 */
export function parseCliCandidateBundleJson(rawJsonText: string): {
  spec: ParsedDoorsSpec;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  analyses: Record<string, RequirementAnalysisResult>;
  meta: {
    generatedAt: string;
    totalRepoFilesA: number;
    retainedFilesA: number;
    totalRepoFilesB: number;
    retainedFilesB: number;
    preverifiedCount: number;
  };
} {
  const parsed = JSON.parse(rawJsonText) as Partial<CliCandidateBundle>;
  if (parsed?.schemaVersion !== 'osh-bundle-v1' || !parsed.spec || !Array.isArray(parsed.spec.rows)) {
    throw new Error(
      'Invalid bundle format. Expected an osh-bundle-v1 JSON file generated by `python3 osh_cli.py build-bundle`.'
    );
  }

  let codebaseA: CodebaseBundle | null = null;
  if (parsed.codebaseA && parsed.codebaseA.files) {
    const graphA = parsed.codebaseA.graph
      ? buildDirectionSafeGraphIndex(parsed.codebaseA.graph)
      : null;
    codebaseA = buildCodebaseBundle(
      'A',
      parsed.codebaseA.label || 'Codebase A (CLI Bundle)',
      parsed.codebaseA.files,
      graphA,
      parsed.codebaseA.graphFileName || 'bundle-subgraph-a.json',
      {
        sourceMode: 'cli-bundle',
        totalRepoFiles:
          parsed.codebaseA.totalRepoFiles ?? Object.keys(parsed.codebaseA.files).length,
      }
    );
  }

  let codebaseB: CodebaseBundle | null = null;
  if (parsed.codebaseB && parsed.codebaseB.files) {
    const graphB = parsed.codebaseB.graph
      ? buildDirectionSafeGraphIndex(parsed.codebaseB.graph)
      : null;
    codebaseB = buildCodebaseBundle(
      'B',
      parsed.codebaseB.label || 'Codebase B (CLI Bundle)',
      parsed.codebaseB.files,
      graphB,
      parsed.codebaseB.graphFileName || 'bundle-subgraph-b.json',
      {
        sourceMode: 'cli-bundle',
        totalRepoFiles:
          parsed.codebaseB.totalRepoFiles ?? Object.keys(parsed.codebaseB.files).length,
      }
    );
  }

  const analyses: Record<string, RequirementAnalysisResult> = {};
  if (parsed.analyses && typeof parsed.analyses === 'object') {
    for (const [reqId, res] of Object.entries(parsed.analyses)) {
      if (res && typeof res === 'object' && res.reqId) {
        analyses[reqId] = res;
        if (res.cacheKey) {
          putCachedAnalysis(res.cacheKey, res);
        }
      }
    }
  }

  return {
    spec: parsed.spec,
    codebaseA,
    codebaseB,
    analyses,
    meta: {
      generatedAt: parsed.generatedAt || new Date().toISOString(),
      totalRepoFilesA:
        parsed.codebaseA?.totalRepoFiles ?? Object.keys(parsed.codebaseA?.files || {}).length,
      retainedFilesA:
        parsed.codebaseA?.retainedFiles ?? Object.keys(parsed.codebaseA?.files || {}).length,
      totalRepoFilesB:
        parsed.codebaseB?.totalRepoFiles ?? Object.keys(parsed.codebaseB?.files || {}).length,
      retainedFilesB:
        parsed.codebaseB?.retainedFiles ?? Object.keys(parsed.codebaseB?.files || {}).length,
      preverifiedCount: Object.keys(analyses).length,
    },
  };
}
