import React, { useState } from 'react';
import {
  X,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { LlmConfig, ProviderInfo, ThinkingLevelOption } from '../types/harness';

interface LlmConfigDrawerProps {
  open: boolean;
  onClose: () => void;
  providers: ProviderInfo[];
  config: LlmConfig;
  onConfigChange: (next: LlmConfig) => void;
  onResetDefaults: () => void;
  onRefreshProviders: () => Promise<void>;
}

const CONTEXT_BUDGET_OPTIONS = [
  { value: 12000, label: '12k chars (Compact)' },
  { value: 18000, label: '18k chars (Balanced)' },
  { value: 32000, label: '32k chars (Deep)' },
  { value: 48000, label: '48k chars (Full Repo)' },
];

export const LlmConfigDrawer: React.FC<LlmConfigDrawerProps> = ({
  open,
  onClose,
  providers,
  config,
  onConfigChange,
  onResetDefaults,
  onRefreshProviders,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  if (!open) return null;

  const activeProvider =
    providers.find((p) => p.id === config.providerId) || providers[0] || null;

  const handleProviderSelect = (providerId: string) => {
    const matched = providers.find((p) => p.id === providerId);
    setTestResult(null);
    onConfigChange({
      ...config,
      providerId,
      model: matched ? matched.defaultModel : config.model,
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setTestResult(null);
    try {
      await onRefreshProviders();
    } finally {
      setRefreshing(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: config.providerId,
          model: config.model,
          thinkingLevel: config.thinkingLevel,
          temperature: config.temperature,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        setTestResult({
          ok: false,
          message: data?.error || `HTTP ${resp.status}: Connection test failed.`,
        });
      } else {
        setTestResult({
          ok: true,
          message: `Connected to ${data.provider} (${data.model}) in ${data.latencyMs} ms.`,
        });
      }
    } catch (err: any) {
      setTestResult({
        ok: false,
        message: err?.message || 'Unable to reach verification server.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="LLM Configuration"
        className="relative z-10 w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col"
      >
        {/* Header */}
        <div className="h-14 px-6 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-blue-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900 truncate">
              LLM Configuration
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
            aria-label="Close LLM Configuration"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Provider Selection */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Verification Provider
              </h3>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh Status
              </button>
            </div>

            <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
              {providers.map((p) => {
                const selected = p.id === config.providerId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProviderSelect(p.id)}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                      selected ? 'bg-blue-50/75' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className={`text-xs font-semibold truncate ${selected ? 'text-blue-900' : 'text-slate-900'}`}>
                        {p.name}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {p.endpointDisplay}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-mono whitespace-nowrap shrink-0 ${
                        p.configured
                          ? 'text-emerald-700 font-semibold'
                          : 'text-slate-400'
                      }`}
                    >
                      {p.configured ? 'Configured' : p.requiredEnvVar}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeProvider && !activeProvider.configured && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 leading-relaxed">
                Credentials stay on the server. Add{' '}
                <span className="font-mono font-semibold">{activeProvider.requiredEnvVar}</span>
                {activeProvider.optionalUrlEnvVar ? (
                  <>
                    {' '}and{' '}
                    <span className="font-mono font-semibold">
                      {activeProvider.optionalUrlEnvVar}
                    </span>
                  </>
                ) : null}{' '}
                in <strong>Settings &gt; Secrets</strong>, then click Refresh Status.
              </p>
            )}
          </section>

          {/* Model Selection + Connection Test */}
          {activeProvider && (
            <section className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="llm-config-model" className="text-xs font-semibold text-slate-700">
                  Model Identifier
                </label>
                <span className="text-[11px] text-slate-400">
                  {activeProvider.allowCustomModel
                    ? 'Preset or custom OpenAI-compatible ID'
                    : 'Verified Gemini model'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {activeProvider.allowCustomModel ? (
                  <>
                    <input
                      id="llm-config-model"
                      type="text"
                      list={`drawer-models-${activeProvider.id}`}
                      value={config.model}
                      onChange={(e) => {
                        setTestResult(null);
                        onConfigChange({ ...config, model: e.target.value });
                      }}
                      placeholder={activeProvider.defaultModel}
                      className="flex-1 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-blue-600"
                    />
                    <datalist id={`drawer-models-${activeProvider.id}`}>
                      {activeProvider.presetModels.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </>
                ) : (
                  <select
                    id="llm-config-model"
                    value={config.model}
                    onChange={(e) => {
                      setTestResult(null);
                      onConfigChange({ ...config, model: e.target.value });
                    }}
                    className="flex-1 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-blue-600"
                  >
                    {activeProvider.presetModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing || !activeProvider.configured}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {testing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-blue-700" />
                  )}
                  Test
                </button>
              </div>

              {testResult && (
                <div
                  className={`px-3 py-2 rounded-md border text-xs flex items-start gap-2 ${
                    testResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{testResult.message}</span>
                </div>
              )}
            </section>
          )}

          {/* Reasoning & Sampling Controls */}
          <section className="space-y-4 pt-4 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-700">
              Inference &amp; Context Controls
            </h3>

            {activeProvider?.protocol === 'gemini' ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 font-medium">Reasoning Depth (Thinking Level)</span>
                  <span className="font-mono text-slate-500">{config.thinkingLevel}</span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
                  {(['low', 'medium', 'high'] as ThinkingLevelOption[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onConfigChange({ ...config, thinkingLevel: lvl })}
                      className={`py-1.5 text-xs font-medium rounded transition-colors capitalize ${
                        config.thinkingLevel === lvl
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  Higher reasoning depth catches subtle boundary conditions (&gt; vs &gt;=, NaN
                  paths) at slightly higher latency.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="llm-temperature" className="text-slate-600 font-medium">
                    Sampling Temperature
                  </label>
                  <span className="font-mono tabular-nums text-slate-800">
                    {config.temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  id="llm-temperature"
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.05}
                  value={config.temperature}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      temperature: Number.parseFloat(e.target.value),
                    })
                  }
                  className="w-full accent-blue-700"
                />
                <p className="text-[11px] text-slate-500">
                  Keep at 0.00–0.10 for deterministic contract extraction (ignored automatically for
                  reasoning models such as o4-mini or DeepSeek-R1).
                </p>
              </div>
            )}

            {/* Context Budget */}
            <div className="space-y-1.5">
              <label htmlFor="llm-context-budget" className="block text-xs font-medium text-slate-600">
                Source Context Budget (per Codebase)
              </label>
              <select
                id="llm-context-budget"
                value={config.maxContextChars}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    maxContextChars: Number.parseInt(e.target.value, 10),
                  })
                }
                className="w-full text-xs text-slate-900 bg-white border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-blue-600"
              >
                {CONTEXT_BUDGET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Context Toggles */}
            <div className="space-y-2.5 pt-1">
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeGraphContext}
                  onChange={(e) =>
                    onConfigChange({ ...config, includeGraphContext: e.target.checked })
                  }
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>
                  <strong className="font-medium text-slate-900">Include Graphify call graph</strong>
                  <span className="block text-[11px] text-slate-500">
                    Passes directed adjOut call chains and confidence tiers to anchor cross-function behavior.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeReqTags}
                  onChange={(e) =>
                    onConfigChange({ ...config, includeReqTags: e.target.checked })
                  }
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>
                  <strong className="font-medium text-slate-900">Include @req tag scan map</strong>
                  <span className="block text-[11px] text-slate-500">
                    Enables TRACE_TAG_DRIFT verification against misplaced or deprecated annotations.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeDeprecatedInBatch}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      includeDeprecatedInBatch: e.target.checked,
                    })
                  }
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>
                  <strong className="font-medium text-slate-900">
                    Include DEPRECATED rows in Analyze All
                  </strong>
                  <span className="block text-[11px] text-slate-500">
                    Checks whether retired DOORS rows still have live code or stale @req tags.
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* Custom Domain Verification Rules */}
          <section className="space-y-2 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="llm-custom-rules" className="font-semibold text-slate-700">
                Custom Verification Rules (Optional)
              </label>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {config.customInstructions.length}/1500
              </span>
            </div>
            <textarea
              id="llm-custom-rules"
              rows={4}
              maxLength={1500}
              value={config.customInstructions}
              onChange={(e) =>
                onConfigChange({ ...config, customInstructions: e.target.value })
              }
              placeholder="e.g. Treat any unguarded floating-point division or missing NaN check as CRITICAL SPEC_CONTRACT_DRIFT. Flag any undocumented debug/maintenance override as PHANTOM_BEHAVIOR."
              className="w-full text-xs text-slate-900 bg-white border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-blue-600 leading-relaxed"
            />
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setTestResult(null);
              onResetDefaults();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
};
