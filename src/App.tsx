import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  GitFork,
  Sparkles,
  Table2,
  Database,
  Play,
  Menu,
  X,
  BookOpen,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import { InputsPanel } from './components/InputsPanel';
import { SpecExplorerView } from './components/SpecExplorerView';
import {
  GraphCodeInspectorView,
  type CodeJumpTarget,
} from './components/GraphCodeInspectorView';
import { DriftAnalyzerView } from './components/DriftAnalyzerView';
import { TraceabilityMatrixView } from './components/TraceabilityMatrixView';
import { HelpAndCliView } from './components/HelpAndCliView';
import { LlmConfigDrawer } from './components/LlmConfigDrawer';
import { createDemoWorkspace, type DemoPresetId } from './lib/demoData';
import { buildCodebaseContextForRequirement } from './lib/codeScanner';
import { computeOrphanFunctions } from './lib/exporters';
import { downloadOfflineCliScript } from './lib/cliGenerator';
import type {
  CodebaseBundle,
  LlmConfig,
  OrphanFunctionRecord,
  ParsedDoorsSpec,
  ProviderInfo,
  RequirementAnalysisResult,
  WorkspaceTab,
} from './types/harness';

const LLM_CONFIG_STORAGE_KEY = 'open-spec-harness:llm-config:v1';

const DEFAULT_LLM_CONFIG: LlmConfig = {
  providerId: 'gemini',
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'high',
  temperature: 0.0,
  maxContextChars: 18000,
  includeGraphContext: true,
  includeReqTags: true,
  includeDeprecatedInBatch: true,
  customInstructions: '',
};

function loadInitialLlmConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(LLM_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_LLM_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LlmConfig>;
    return {
      ...DEFAULT_LLM_CONFIG,
      ...parsed,
    };
  } catch {
    return DEFAULT_LLM_CONFIG;
  }
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  breadcrumb: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'inputs', label: 'Inputs & Ingestion', breadcrumb: 'Inputs', icon: Upload },
  { id: 'spec', label: 'Spec Explorer', breadcrumb: 'Spec Explorer', icon: FileSpreadsheet },
  { id: 'inspector', label: 'Graph & Code', breadcrumb: 'Graph & Code Inspector', icon: GitFork },
  { id: 'analyzer', label: '3-Way Drift Analyzer', breadcrumb: 'AI 3-Way Drift Analyzer', icon: Sparkles },
  { id: 'matrix', label: 'Traceability & Exports', breadcrumb: 'Traceability Matrix', icon: Table2 },
  { id: 'help', label: 'Docs & Offline CLI', breadcrumb: 'Architecture & Offline CLI', icon: BookOpen },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('inputs');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [llmDrawerOpen, setLlmDrawerOpen] = useState(false);

  const [spec, setSpec] = useState<ParsedDoorsSpec | null>(null);
  const [codebaseA, setCodebaseA] = useState<CodebaseBundle | null>(null);
  const [codebaseB, setCodebaseB] = useState<CodebaseBundle | null>(null);

  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [llmConfig, setLlmConfig] = useState<LlmConfig>(loadInitialLlmConfig);

  const [analyses, setAnalyses] = useState<Record<string, RequirementAnalysisResult>>({});
  const [orphanAssessments, setOrphanAssessments] = useState<
    Record<string, OrphanFunctionRecord['phantomAssessment']>
  >({});

  const [selectedReqId, setSelectedReqId] = useState<string>('');
  const [jumpTarget, setJumpTarget] = useState<CodeJumpTarget | null>(null);

  const [analyzingReqId, setAnalyzingReqId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [auditingOrphans, setAuditingOrphans] = useState(false);
  const [orphanError, setOrphanError] = useState<string | null>(null);

  const cancelBatchRef = useRef(false);

  // Persist LLM config in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(LLM_CONFIG_STORAGE_KEY, JSON.stringify(llmConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [llmConfig]);

  const fetchProviders = useCallback(async () => {
    try {
      const r = await fetch('/api/providers');
      const data = await r.json();
      if (!Array.isArray(data?.providers)) return;
      const list = data.providers as ProviderInfo[];
      setProviders(list);
      setLlmConfig((prev) => {
        const existing = list.find((p) => p.id === prev.providerId);
        if (existing) return prev;
        const preferred = list.find((p) => p.configured) || list[0];
        if (!preferred) return prev;
        return {
          ...prev,
          providerId: preferred.id,
          model: preferred.defaultModel,
        };
      });
    } catch {
      // Fallback defaults retained if server is still restarting
    }
  }, []);

  useEffect(() => {
    fetchProviders();
  }, [fetchProviders]);

  const handleProviderChange = (providerId: string) => {
    const matched = providers.find((p) => p.id === providerId);
    setLlmConfig((prev) => ({
      ...prev,
      providerId,
      model: matched ? matched.defaultModel : prev.model,
    }));
    setAnalysisError(null);
  };

  const handleModelChange = (model: string) => {
    setLlmConfig((prev) => ({ ...prev, model }));
  };

  const handleResetLlmDefaults = () => {
    const preferred = providers.find((p) => p.configured) || providers[0];
    setLlmConfig({
      ...DEFAULT_LLM_CONFIG,
      providerId: preferred?.id || DEFAULT_LLM_CONFIG.providerId,
      model: preferred?.defaultModel || DEFAULT_LLM_CONFIG.model,
    });
  };

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === llmConfig.providerId) || null,
    [providers, llmConfig.providerId]
  );

  const orphans = useMemo(
    () => computeOrphanFunctions(spec, codebaseA, codebaseB, analyses, orphanAssessments),
    [spec, codebaseA, codebaseB, analyses, orphanAssessments]
  );

  const handleLoadDemo = (preset: DemoPresetId = 'mqtt') => {
    const demo = createDemoWorkspace(preset);
    setSpec(demo.spec);
    setCodebaseA(demo.codebaseA);
    setCodebaseB(demo.codebaseB);
    setAnalyses({});
    setOrphanAssessments({});
    setAnalysisError(null);
    setOrphanError(null);
    const firstReq = demo.spec.rows.find((r) => r.kind === 'REQUIREMENT');
    if (firstReq) setSelectedReqId(firstReq.objectId);
  };

  const handleSpecLoaded = (newSpec: ParsedDoorsSpec) => {
    setSpec(newSpec);
    setAnalyses({});
    const firstReq = newSpec.rows.find((r) => r.kind === 'REQUIREMENT');
    if (firstReq) setSelectedReqId(firstReq.objectId);
  };

  const handleCodebaseUpdated = (id: 'A' | 'B', bundle: CodebaseBundle) => {
    if (id === 'A') setCodebaseA(bundle);
    else setCodebaseB(bundle);
  };

  const runRequirementAnalysis = async (reqId: string): Promise<boolean> => {
    if (!spec) return false;
    const row = spec.rows.find((r) => r.objectId === reqId);
    if (!row) return false;

    setAnalyzingReqId(reqId);
    setAnalysisError(null);

    try {
      const ctxOptions = {
        includeGraphContext: llmConfig.includeGraphContext,
        includeReqTags: llmConfig.includeReqTags,
      };
      const ctxA = codebaseA
        ? buildCodebaseContextForRequirement(
            codebaseA,
            row.objectId,
            row.text,
            llmConfig.maxContextChars,
            ctxOptions
          )
        : null;
      const ctxB = codebaseB
        ? buildCodebaseContextForRequirement(
            codebaseB,
            row.objectId,
            row.text,
            llmConfig.maxContextChars,
            ctxOptions
          )
        : null;

      const response = await fetch('/api/analyze-requirement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: llmConfig.providerId,
          model: llmConfig.model,
          thinkingLevel: llmConfig.thinkingLevel,
          temperature: llmConfig.temperature,
          customInstructions: llmConfig.customInstructions,
          requirement: {
            objectId: row.objectId,
            kind: row.kind,
            status: row.status,
            sectionPath: row.sectionPath,
            text: row.text,
            clauses: row.clauses,
          },
          codebaseA: ctxA,
          codebaseB: ctxB,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || `Server returned HTTP ${response.status}`);
      }

      setAnalyses((prev) => ({
        ...prev,
        [row.objectId]: payload as RequirementAnalysisResult,
      }));
      return true;
    } catch (err: any) {
      setAnalysisError(err?.message || 'Failed to execute semantic drift verification.');
      return false;
    } finally {
      setAnalyzingReqId(null);
    }
  };

  const handleAnalyzeAll = async () => {
    if (!spec) return;
    const targets = spec.rows.filter(
      (r) =>
        r.kind === 'REQUIREMENT' ||
        (llmConfig.includeDeprecatedInBatch && r.kind === 'DEPRECATED')
    );
    if (targets.length === 0) return;

    cancelBatchRef.current = false;
    setAnalysisError(null);

    for (let i = 0; i < targets.length; i++) {
      if (cancelBatchRef.current) break;
      const row = targets[i];
      setSelectedReqId(row.objectId);
      setBatchProgress({ current: i + 1, total: targets.length });
      const ok = await runRequirementAnalysis(row.objectId);
      if (!ok) break;
    }

    setBatchProgress(null);
  };

  const handleAuditOrphans = async () => {
    if (orphans.length === 0) return;
    setAuditingOrphans(true);
    setOrphanError(null);

    try {
      const orphanPayload = orphans.map((o) => {
        const bundle = o.codebase === 'A' ? codebaseA : codebaseB;
        let snippet = '';
        if (bundle) {
          const matchedFile = Object.keys(bundle.files).find(
            (f) => f === o.file || f.endsWith(o.file) || o.file.endsWith(f)
          );
          if (matchedFile) {
            const lines = bundle.files[matchedFile].content.split(/\r?\n/);
            const start = Math.max(0, (o.lineStart || 1) - 3);
            const end = Math.min(lines.length, (o.lineEnd || start + 25) + 2);
            snippet = lines
              .slice(start, end)
              .map((ln, idx) => `${String(start + idx + 1).padStart(4, ' ')} | ${ln}`)
              .join('\n');
          }
        }
        return {
          codebase: o.codebase,
          nodeId: o.nodeId,
          symbol: o.symbol,
          file: o.file,
          lineStart: o.lineStart,
          lineEnd: o.lineEnd,
          snippet,
        };
      });

      const specSummary = (spec?.rows || [])
        .filter((r) => r.kind === 'REQUIREMENT')
        .map((r) => `- ${r.objectId}: ${r.text}`)
        .join('\n');

      const response = await fetch('/api/analyze-orphans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: llmConfig.providerId,
          model: llmConfig.model,
          thinkingLevel: llmConfig.thinkingLevel,
          temperature: llmConfig.temperature,
          customInstructions: llmConfig.customInstructions,
          specSummary,
          orphans: orphanPayload,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || `Server returned HTTP ${response.status}`);
      }

      const nextMap: Record<string, OrphanFunctionRecord['phantomAssessment']> = {
        ...orphanAssessments,
      };
      for (const item of data.assessments || []) {
        const key = `${item.codebase}:${item.nodeId}`;
        nextMap[key] = {
          isPhantomBehavior: Boolean(item.isPhantomBehavior),
          riskLevel: item.riskLevel || 'LOW',
          summary: item.summary || '',
          anchor: item.anchor,
        };
      }
      setOrphanAssessments(nextMap);
    } catch (err: any) {
      setOrphanError(err?.message || 'Failed to audit orphan functions.');
    } finally {
      setAuditingOrphans(false);
    }
  };

  const handleJumpToCode = (target: CodeJumpTarget) => {
    setJumpTarget({ ...target });
    setActiveTab('inspector');
  };

  const handleInspectReq = (reqId: string) => {
    setSelectedReqId(reqId);
    setActiveTab('analyzer');
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const totalDriftFindings = Object.values(analyses).reduce(
    (sum, a) => sum + a.findings.length,
    0
  );
  const activeProviderLabel = activeProvider
    ? `${activeProvider.name} (${llmConfig.model})`
    : llmConfig.model;

  return (
    <div className="min-h-screen flex bg-[#f8fafc] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('inputs')}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Open Spec Harness
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Workspace sections">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quick Tools: LLM Config & Offline CLI Download */}
        <div className="px-3 py-3 border-t border-slate-200 space-y-1.5">
          <button
            type="button"
            onClick={() => setLlmDrawerOpen(true)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 hover:border-slate-300 hover:bg-slate-100 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span className="truncate">LLM Config</span>
            </span>
            <span
              className="font-mono text-[11px] text-slate-500 truncate max-w-[92px]"
              title={activeProviderLabel}
            >
              {activeProvider?.name || 'Gemini'}
            </span>
          </button>

          <button
            type="button"
            onClick={downloadOfflineCliScript}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">Download CLI</span>
            </span>
            <span className="font-mono text-[11px] text-slate-400 shrink-0">osh-cli.mjs</span>
          </button>
        </div>

        {/* Quiet Dataset Summary */}
        <div className="p-4 border-t border-slate-200 space-y-2 text-xs">
          <p className="font-medium text-slate-500">Loaded Workspace</p>
          <div className="space-y-1.5 text-slate-600">
            <div className="flex items-center justify-between">
              <span>DOORS Clauses</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {spec?.counts.atomicClauses ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Codebase A Nodes</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {codebaseA?.graph?.stats.nodeCount ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Codebase B Nodes</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {codebaseB?.graph?.stats.nodeCount ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Verified / Findings</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {Object.keys(analyses).length} / {totalDriftFindings}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 bg-white h-full border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span
                className="text-base font-bold tracking-tight text-slate-900"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Open Spec Harness
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium whitespace-nowrap ${
                      active
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setLlmDrawerOpen(true);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span>LLM Config ({activeProvider?.name || 'Gemini'})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  downloadOfflineCliScript();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200"
              >
                <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Download CLI (osh-cli.mjs)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb Left + Single Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                Open Spec Harness
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">
                {currentNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!spec ? (
              <button
                type="button"
                onClick={() => handleLoadDemo('mqtt')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                Load MQTT Demo
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(analyzingReqId)}
                onClick={() => {
                  setActiveTab('analyzer');
                  if (
                    !batchProgress &&
                    Object.keys(analyses).length === 0 &&
                    (activeProvider ? activeProvider.configured : true)
                  ) {
                    handleAnalyzeAll();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                {Object.keys(analyses).length === 0
                  ? 'Run 3-Way Drift Analysis'
                  : 'Open Drift Analyzer'}
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'inputs' && (
            <InputsPanel
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              onSpecLoaded={handleSpecLoaded}
              onCodebaseUpdated={handleCodebaseUpdated}
              onLoadDemo={handleLoadDemo}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'spec' && (
            <SpecExplorerView
              spec={spec}
              onLoadDemo={() => handleLoadDemo('mqtt')}
              onInspectRequirementInAnalyzer={handleInspectReq}
            />
          )}

          {activeTab === 'inspector' && (
            <GraphCodeInspectorView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              jumpTarget={jumpTarget}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'analyzer' && (
            <DriftAnalyzerView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              analyses={analyses}
              selectedReqId={selectedReqId}
              onSelectReqId={setSelectedReqId}
              analyzingReqId={analyzingReqId}
              batchProgress={batchProgress}
              analysisError={analysisError}
              providers={providers}
              llmConfig={llmConfig}
              onProviderChange={handleProviderChange}
              onModelChange={handleModelChange}
              onOpenLlmConfig={() => setLlmDrawerOpen(true)}
              onAnalyzeSingle={runRequirementAnalysis}
              onAnalyzeAll={handleAnalyzeAll}
              onCancelBatch={() => {
                cancelBatchRef.current = true;
              }}
              onJumpToCode={handleJumpToCode}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'matrix' && (
            <TraceabilityMatrixView
              spec={spec}
              codebaseA={codebaseA}
              codebaseB={codebaseB}
              analyses={analyses}
              orphans={orphans}
              auditingOrphans={auditingOrphans}
              orphanError={orphanError}
              activeProviderLabel={activeProviderLabel}
              onAuditOrphans={handleAuditOrphans}
              onOpenRequirement={handleInspectReq}
              onJumpToCode={handleJumpToCode}
              onLoadDemo={() => handleLoadDemo('mqtt')}
            />
          )}

          {activeTab === 'help' && <HelpAndCliView />}
        </main>
      </div>

      {/* Global Slide-Over LLM Configuration Drawer */}
      <LlmConfigDrawer
        open={llmDrawerOpen}
        onClose={() => setLlmDrawerOpen(false)}
        providers={providers}
        config={llmConfig}
        onConfigChange={setLlmConfig}
        onResetDefaults={handleResetLlmDefaults}
        onRefreshProviders={fetchProviders}
      />
    </div>
  );
}
