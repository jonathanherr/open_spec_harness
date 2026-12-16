import React, { useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FolderCode,
  GitFork,
  Upload,
  Database,
  Download,
  ArrowRight,
  AlertCircle,
  Check,
  Terminal,
  Package,
} from 'lucide-react';
import { buildDoorsWorkbookBlob, parseDoorsWorkbookFile } from '../lib/doorsParser';
import { buildDirectionSafeGraphIndex } from '../lib/graphifyLoader';
import { buildCodebaseBundle } from '../lib/codeScanner';
import { parseCliCandidateBundleJson } from '../lib/bundleCache';
import { downloadOfflineCliScript } from '../lib/cliGenerator';
import type { DemoPresetId } from '../lib/demoData';
import type {
  CodebaseBundle,
  ParsedDoorsSpec,
  RequirementAnalysisResult,
  WorkspaceTab,
} from '../types/harness';

interface InputsPanelProps {
  spec: ParsedDoorsSpec | null;
  codebaseA: CodebaseBundle | null;
  codebaseB: CodebaseBundle | null;
  onSpecLoaded: (spec: ParsedDoorsSpec) => void;
  onCodebaseUpdated: (id: 'A' | 'B', bundle: CodebaseBundle) => void;
  onImportCliBundle: (imported: {
    spec: ParsedDoorsSpec;
    codebaseA: CodebaseBundle | null;
    codebaseB: CodebaseBundle | null;
    analyses: Record<string, RequirementAnalysisResult>;
  }) => void;
  onLoadDemo: (preset?: DemoPresetId) => void;
  onNavigate: (tab: WorkspaceTab) => void;
}

const SOURCE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'rs',
  'c',
  'h',
  'cpp',
  'hpp',
  'cc',
  'go',
  'java',
  'cs',
  'kt',
  'swift',
  'm',
]);

function isLikelySourceFile(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return SOURCE_EXTENSIONS.has(ext);
}

export const InputsPanel: React.FC<InputsPanelProps> = ({
  spec,
  codebaseA,
  codebaseB,
  onSpecLoaded,
  onCodebaseUpdated,
  onImportCliBundle,
  onLoadDemo,
  onNavigate,
}) => {
  const [error, setError] = useState<string | null>(null);
  const [bundleNotice, setBundleNotice] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<string | null>(null);

  const doorsInputRef = useRef<HTMLInputElement>(null);
  const codeAInputRef = useRef<HTMLInputElement>(null);
  const graphAInputRef = useRef<HTMLInputElement>(null);
  const codeBInputRef = useRef<HTMLInputElement>(null);
  const graphBInputRef = useRef<HTMLInputElement>(null);
  const cliBundleInputRef = useRef<HTMLInputElement>(null);

  const handleCliBundleFile = async (file: File) => {
    setError(null);
    setBundleNotice(null);
    try {
      const text = await file.text();
      const imported = parseCliCandidateBundleJson(text);
      onImportCliBundle(imported);
      const { meta } = imported;
      const parts = [
        `Loaded ${file.name} (${imported.spec.counts.requirements} reqs)`,
        `Codebase A: ${meta.retainedFilesA}/${meta.totalRepoFilesA} repo files retained`,
      ];
      if (imported.codebaseB) {
        parts.push(`Codebase B: ${meta.retainedFilesB}/${meta.totalRepoFilesB} repo files retained`);
      }
      if (meta.preverifiedCount > 0) {
        parts.push(`${meta.preverifiedCount} pre-verified analyses hydrated`);
      }
      setBundleNotice(parts.join(' · '));
    } catch (err: any) {
      setError(`CLI bundle import error: ${err?.message || 'Unable to parse osh-bundle-v1 JSON.'}`);
    }
  };

  const handleDoorsFile = async (file: File) => {
    setError(null);
    try {
      const parsed = await parseDoorsWorkbookFile(file);
      onSpecLoaded(parsed);
    } catch (err: any) {
      setError(`DOORS parse error: ${err?.message || 'Unable to parse workbook.'}`);
    }
  };

  const handleCodeFiles = async (id: 'A' | 'B', fileList: FileList | File[]) => {
    setError(null);
    const existing = id === 'A' ? codebaseA : codebaseB;
    const rawFiles: Record<string, string> = {};

    // Preserve existing files if adding incrementally
    if (existing) {
      for (const [p, sf] of Object.entries(existing.files)) {
        rawFiles[p] = sf.content;
      }
    }

    let graph = existing?.graph || null;
    let graphFileName = existing?.graphFileName || null;
    let addedCount = 0;

    try {
      const filesArr = Array.from(fileList);
      for (const file of filesArr) {
        const relPath =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;

        if (file.name.toLowerCase() === 'graph.json' || relPath.endsWith('graphify-out/graph.json')) {
          const text = await file.text();
          graph = buildDirectionSafeGraphIndex(text);
          graphFileName = relPath;
          addedCount++;
        } else if (isLikelySourceFile(file.name)) {
          rawFiles[relPath] = await file.text();
          addedCount++;
        }
      }

      if (addedCount === 0) {
        setError('No supported source code files or graph.json detected in the selection.');
        return;
      }

      const label = existing?.label || `Codebase ${id}`;
      const bundle = buildCodebaseBundle(id, label, rawFiles, graph, graphFileName);
      onCodebaseUpdated(id, bundle);
    } catch (err: any) {
      setError(`Codebase ${id} ingestion error: ${err?.message || 'Failed to read files.'}`);
    }
  };

  const handleGraphFile = async (id: 'A' | 'B', file: File) => {
    setError(null);
    const existing = id === 'A' ? codebaseA : codebaseB;
    try {
      const text = await file.text();
      const graph = buildDirectionSafeGraphIndex(text);
      const rawFiles: Record<string, string> = {};
      if (existing) {
        for (const [p, sf] of Object.entries(existing.files)) {
          rawFiles[p] = sf.content;
        }
      }
      const label = existing?.label || `Codebase ${id}`;
      const bundle = buildCodebaseBundle(id, label, rawFiles, graph, file.name);
      onCodebaseUpdated(id, bundle);
    } catch (err: any) {
      setError(`Codebase ${id} graph.json error: ${err?.message || 'Invalid JSON structure.'}`);
    }
  };

  const handleDownloadCurrentDoorsXlsx = () => {
    if (!spec) return;
    const blob = buildDoorsWorkbookBlob(spec);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = spec.fileName.endsWith('.xlsx') ? spec.fileName : `${spec.fileName}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderCodebaseColumn = (
    id: 'A' | 'B',
    bundle: CodebaseBundle | null,
    codeRef: React.RefObject<HTMLInputElement | null>,
    graphRef: React.RefObject<HTMLInputElement | null>
  ) => {
    const fileCount = bundle ? Object.keys(bundle.files).length : 0;
    const nodeCount = bundle?.graph?.stats.nodeCount ?? 0;
    const edgeCount = bundle?.graph?.stats.edgeCount ?? 0;

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between gap-5">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">Implementation {id}</p>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                {bundle ? bundle.label : `Codebase ${id} & Graphify Index`}
              </h3>
            </div>
            {fileCount > 0 && bundle?.graph && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
                <Check className="w-3.5 h-3.5" />
                Ready
              </span>
            )}
          </div>

          {/* Source files dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragTarget(`code-${id}`);
            }}
            onDragLeave={() => setDragTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              setDragTarget(null);
              if (e.dataTransfer.files?.length) {
                handleCodeFiles(id, e.dataTransfer.files);
              }
            }}
            onClick={() => codeRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && codeRef.current?.click()}
            className={`border border-dashed rounded-md p-4 cursor-pointer transition-colors ${
              dragTarget === `code-${id}`
                ? 'border-blue-600 bg-blue-50/40'
                : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
            }`}
          >
            <input
              ref={codeRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleCodeFiles(id, e.target.files);
                e.target.value = '';
              }}
            />
            <div className="flex items-center gap-3">
              <FolderCode className="w-5 h-5 text-slate-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">
                  Drop source files (.java, .cpp, .h, .ts, .py, .rs)
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scans exact line numbers &amp; @req traceability tags
                </p>
              </div>
            </div>
          </div>

          {/* Graphify graph.json dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragTarget(`graph-${id}`);
            }}
            onDragLeave={() => setDragTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              setDragTarget(null);
              if (e.dataTransfer.files?.[0]) {
                handleGraphFile(id, e.dataTransfer.files[0]);
              }
            }}
            onClick={() => graphRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && graphRef.current?.click()}
            className={`border border-dashed rounded-md p-4 cursor-pointer transition-colors ${
              dragTarget === `graph-${id}`
                ? 'border-blue-600 bg-blue-50/40'
                : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
            }`}
          >
            <input
              ref={graphRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.[0]) handleGraphFile(id, e.target.files[0]);
                e.target.value = '';
              }}
            />
            <div className="flex items-center gap-3">
              <GitFork className="w-5 h-5 text-slate-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">
                  Drop graphify-out/graph.json
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Direction-safe loader (_src -&gt; _tgt into adjOut / adjIn)
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Summary footer */}
        <div className="pt-4 border-t border-slate-100 grid grid-cols-3 gap-2 text-xs">
          <div>
            <p className="text-slate-500">Files</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
              {fileCount}
              {bundle?.sourceMode === 'cli-bundle' &&
                bundle.totalRepoFiles &&
                bundle.totalRepoFiles > fileCount && (
                  <span className="text-slate-400 font-normal">/{bundle.totalRepoFiles}</span>
                )}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Graph Nodes</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
              {nodeCount} <span className="text-slate-400 font-normal">/ {edgeCount}e</span>
            </p>
          </div>
          <div>
            <p className="text-slate-500">@req Tags</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
              {bundle?.allReqTags.length ?? 0}
            </p>
          </div>
        </div>
      </div>
    );
  };

  const readyToAnalyze = Boolean(spec && (codebaseA || codebaseB));

  return (
    <div className="space-y-6">
      {/* Intro & Demo Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            3-Way Requirement &amp; Codebase Ingestion
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Load a DOORS Excel export (.xlsx) alongside two independent implementations (e.g., Java
            vs C++) and their Graphify call graphs to extract behavioral contracts, audit @req tags,
            and detect semantic drift using Gemini or OpenAI-compatible providers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {spec && (
            <button
              type="button"
              onClick={handleDownloadCurrentDoorsXlsx}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download DOORS .xlsx
            </button>
          )}
          <button
            type="button"
            onClick={() => onLoadDemo('aerospace')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Database className="w-3.5 h-3.5" />
            Safety Demo (TS / Py)
          </button>
          <button
            type="button"
            onClick={() => onLoadDemo('mqtt')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Database className="w-3.5 h-3.5" />
            Load MQTT Demo (Java / C++)
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-start gap-3 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* 3-Column Ingestion Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Column 1: DOORS .xlsx */}
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500">Normative Source</p>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  DOORS Excel Export (.xlsx)
                </h3>
              </div>
              {spec && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
                  <Check className="w-3.5 h-3.5" />
                  Parsed
                </span>
              )}
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragTarget('doors');
              }}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragTarget(null);
                if (e.dataTransfer.files?.[0]) {
                  handleDoorsFile(e.dataTransfer.files[0]);
                }
              }}
              onClick={() => doorsInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && doorsInputRef.current?.click()}
              className={`border border-dashed rounded-md p-6 cursor-pointer transition-colors text-center ${
                dragTarget === 'doors'
                  ? 'border-blue-600 bg-blue-50/40'
                  : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
              }`}
            >
              <input
                ref={doorsInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) handleDoorsFile(e.target.files[0]);
                  e.target.value = '';
                }}
              />
              <FileSpreadsheet className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-sm font-medium text-slate-800 mt-3">
                Drop DOORS .xlsx file or click to browse
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Reconstructs section hierarchy, classifies rows, and splits compound shall clauses
                without breaking decimals (e.g. 0.15)
              </p>
            </div>

            {spec && (
              <div className="text-xs text-slate-600 space-y-1">
                <p className="font-mono text-slate-800 truncate">{spec.fileName}</p>
                <p>
                  Sheet: {spec.sheetName} · {spec.counts.headings} headings ·{' '}
                  {spec.counts.deprecated} deprecated
                </p>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-slate-500">Rows</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {spec?.counts.totalRows ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Requirements</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {spec?.counts.requirements ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Atomic Clauses</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {spec?.counts.atomicClauses ?? 0}
              </p>
            </div>
          </div>
        </div>

        {/* Column 2: Codebase A */}
        {renderCodebaseColumn('A', codebaseA, codeAInputRef, graphAInputRef)}

        {/* Column 3: Codebase B */}
        {renderCodebaseColumn('B', codebaseB, codeBInputRef, graphBInputRef)}
      </div>

      {/* Large-Repository CLI Candidate Bundle Import */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragTarget('cli-bundle');
        }}
        onDragLeave={() => setDragTarget(null)}
        onDrop={(e) => {
          e.preventDefault();
          setDragTarget(null);
          if (e.dataTransfer.files?.[0]) {
            handleCliBundleFile(e.dataTransfer.files[0]);
          }
        }}
        className={`bg-white border rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
          dragTarget === 'cli-bundle' ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'
        }`}
      >
        <input
          ref={cliBundleInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) handleCliBundleFile(e.target.files[0]);
            e.target.value = '';
          }}
        />
        <div className="flex items-start gap-3 min-w-0">
          <Package className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900">
              Large Codebase? Import a Compact CLI Bundle (<span className="font-mono">osh-bundle-v1</span>)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Run <span className="font-mono">python3 osh_cli.py build-bundle</span> (or{' '}
              <span className="font-mono">verify</span>) locally on disk to index thousands of files
              via BM25 function-slice retrieval + 1-hop Graphify expansion, then drop the resulting{' '}
              <span className="font-mono">osh_candidate_bundle.json</span> or{' '}
              <span className="font-mono">verified_bundle.json</span> here without loading full repos
              into browser memory.
            </p>
            {bundleNotice && (
              <p className="text-xs font-medium text-emerald-700 pt-0.5">{bundleNotice}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => cliBundleInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CLI Bundle (.json)
          </button>
        </div>
      </div>

      {/* Next-Step Workflow Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <Upload className="w-4 h-4 text-slate-400 shrink-0" />
          <span>
            {readyToAnalyze
              ? 'Artifacts loaded. Inspect parsed DOORS clauses, explore direction-safe call graphs, or launch Gemini 3-way semantic verification.'
              : 'Upload your DOORS .xlsx and codebase artifacts above, or click Load Demo Data to inspect a pre-configured dual-channel safety controller.'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={downloadOfflineCliScript}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3.5 h-3.5 text-slate-500" />
            Download Offline CLI
          </button>
          <button
            type="button"
            disabled={!spec}
            onClick={() => onNavigate('spec')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            Spec Explorer
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!codebaseA && !codebaseB}
            onClick={() => onNavigate('inspector')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            Graph Inspector
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!readyToAnalyze}
            onClick={() => onNavigate('analyzer')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            Open 3-Way Analyzer
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
