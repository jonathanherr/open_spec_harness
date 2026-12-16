import React, { useState } from 'react';
import {
  Download,
  Terminal,
  Copy,
  Check,
  ShieldCheck,
  Sparkles,
  FileText,
} from 'lucide-react';
import { downloadOfflineCliScript, generateOfflineCliSource } from '../lib/cliGenerator';

const ARCHITECTURE_DOC_MD = `# Open Spec Harness — Architecture & Determinism Guide

## 1. End-to-End 3-Way Verification Pipeline
Open Spec Harness reconciles three independent engineering artifacts:
1. **DOORS Excel Export (.xlsx)** — the normative specification.
2. **Codebase A + \`graphify-out/graph.json\`** — e.g. Java client/engine.
3. **Codebase B + \`graphify-out/graph.json\`** — e.g. C++ broker/implementation.

The system deliberately splits processing into a **100% deterministic local layer** (reproducible, zero LLM calls, safe for CI/CD and air-gapped environments) and a **probabilistic AI semantic verification layer** (Gemini or OpenAI-compatible models) that reasons over exact line-numbered evidence produced by the deterministic layer.

## 2. What Is 100% Deterministic
Every item below executes identically across runs without network or model calls:
- **DOORS Workbook Parsing (SheetJS)**:
  - Reconstructs hierarchical section paths from \`Object Level\` / \`Object Number\` + \`Object Heading\`.
  - Classifies each row as \`REQUIREMENT\`, \`HEADING\`, \`DEPRECATED\`, or \`INFO\`.
  - Splits compound normative statements (\`shall\`, \`must\`, \`should\`, \`required to\`) on semicolons and sentence boundaries while preserving decimals (\`0.15\`, \`85.5\`), dotted identifiers, and abbreviations (\`e.g.\`, \`i.e.\`, \`min.\`, \`max.\`).
  - Computes stable 64-bit FNV-1a hashes (\`rowHash\`) per row and atomic clause.
- **Direction-Safe Graphify Loader**:
  - Even when \`graph.json\` declares \`"directed": false\`, arc direction is recovered strictly from \`_src -> _tgt\` (or \`source -> target\`) into separate \`adjOut\` and \`adjIn\` adjacency maps.
  - Preserves edge \`relation\` and \`confidence\` (\`EXTRACTED\`, \`INFERRED\`, \`AMBIGUOUS\`).
  - Computes God Nodes (ranked by directed degree), weakly connected components, BFS shortest directed paths, upstream callers (\`adjIn\`), and downstream callees (\`adjOut\`).
- **Source Indexing & \`@req\` Trace Tag Scanning**:
  - Numbers every source line (1-indexed) and extracts \`@req <ID>\` tags.
  - Attributes each tag to its enclosing function/method (Graphify span match first, language-aware signature regex second).
  - Deterministically detects stale or deprecated \`@req\` tags (\`TRACE_TAG_DRIFT\`) and unmapped orphan functions.

## 3. What Uses AI (Gemini / OpenAI-Compatible Providers)
- **Independent Symbol Mapping**: Maps DOORS requirements to implementing functions in Codebase A and Codebase B independently, even when \`@req\` tags are missing or misplaced.
- **Behavioral Contract Extraction**: Extracts numeric thresholds, comparison operators (\`>\` vs \`>=\`), units, NaN/error handling, and state transitions anchored to verbatim \`file:lineStart-lineEnd\` quotes.
- **5-Category Drift Classification**:
  - \`SPEC_GAP\`: Normative clause unimplemented in Codebase A or B.
  - \`SPEC_CONTRACT_DRIFT\`: Threshold, operator, unit, NaN, or latch rule violates the DOORS spec.
  - \`CROSS_IMPL_SEMANTIC_DRIFT\`: Codebase A and Codebase B diverge semantically.
  - \`PHANTOM_BEHAVIOR\`: Undocumented bypasses, backdoors, or unauthorized state mutations.
  - \`TRACE_TAG_DRIFT\`: Misplaced, missing, or deprecated \`@req\` annotations.
`;

const CLI_EXAMPLES = [
  {
    id: 'install',
    title: '1. Install optional .xlsx parser dependency (Python >= 3.9)',
    cmd: 'pip install openpyxl',
  },
  {
    id: 'doors',
    title: '2. Parse DOORS .xlsx/.csv into hierarchical atomic clauses + FNV-1a hashes',
    cmd: 'python3 osh_cli.py parse-doors doors_oasis_mqtt_v311_srs.xlsx --out parsed_spec.json',
  },
  {
    id: 'graph',
    title: '3. Inspect Graphify directed call graph, god nodes, and shortest directed path',
    cmd: 'python3 osh_cli.py inspect-graph graphify-out/graph.json --from BrokerSession::handle_packet --to ConnectHandler::allow_maintenance_backdoor',
  },
  {
    id: 'audit',
    title: '4. Run offline deterministic audit (DOORS + Codebase A + Codebase B)',
    cmd: 'python3 osh_cli.py audit --doors doors_oasis_mqtt_v311_srs.xlsx --srcA ./codebase-a --graphA ./codebase-a/graphify-out/graph.json --srcB ./codebase-b --graphB ./codebase-b/graphify-out/graph.json --outDir ./osh-out',
  },
  {
    id: 'bundle',
    title: '5. Large repos: Build compact BM25 function-slice bundle on disk (osh-bundle-v1)',
    cmd: 'python3 osh_cli.py build-bundle --doors doors_spec.xlsx --srcA ./large-repo-a --graphA ./large-repo-a/graphify-out/graph.json --srcB ./large-repo-b --graphB ./large-repo-b/graphify-out/graph.json --hops 1 --out osh_candidate_bundle.json',
  },
  {
    id: 'verify',
    title: '6. Large repos: Headless bounded batch verify with resumable checkpoints & hash cache',
    cmd: 'python3 osh_cli.py verify --bundle osh_candidate_bundle.json --endpoint http://localhost:3000/api/analyze-requirement --provider gemini --model gemini-4-hydrogen --concurrency 3 --checkpoint ./osh-out/checkpoint.jsonl --outDir ./osh-out',
  },
];

export const HelpAndCliView: React.FC = () => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showCliPreview, setShowCliPreview] = useState(false);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard API fallback ignored if blocked
    }
  };

  const handleDownloadGuideMd = () => {
    const blob = new Blob([ARCHITECTURE_DOC_MD], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'OPEN_SPEC_HARNESS_GUIDE.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner + Offline CLI Download */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            How Open Spec Harness Works &amp; Offline CLI
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Open Spec Harness separates reproducible, deterministic static parsing and graph
            indexing from LLM-powered semantic verification. Download the standalone Python 3 CLI
            to run every deterministic check in air-gapped environments or CI pipelines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleDownloadGuideMd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            Download Guide (.md)
          </button>
          <button
            type="button"
            onClick={downloadOfflineCliScript}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download Offline CLI (osh_cli.py)
          </button>
        </div>
      </div>

      {/* Deterministic vs AI Comparison Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Deterministic Layer */}
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <p className="text-xs font-medium text-emerald-700">Reproducible · Zero LLM</p>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                Deterministic Core (Browser &amp; Offline CLI)
              </h3>
            </div>
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
          </div>

          <dl className="space-y-4 text-sm">
            <div>
              <dt className="font-semibold text-slate-900">
                1. DOORS .xlsx Parsing &amp; Atomic Clause Splitting
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Parses DOORS workbooks client-side (SheetJS) or offline in Python (<span className="font-mono">openpyxl</span> for <span className="font-mono">.xlsx</span>, stdlib for <span className="font-mono">.csv</span>). Reconstructs section paths from
                Object Level / Number + Heading, classifies rows (REQUIREMENT, HEADING,
                DEPRECATED, INFO), and splits compound &ldquo;shall&rdquo; statements on semicolons
                and sentence boundaries without breaking decimals (such as 0.15 or 85.5) or
                abbreviations. Assigns a deterministic 64-bit FNV-1a hash to every row and clause.
              </dd>
            </div>

            <div>
              <dt className="font-semibold text-slate-900">
                2. Direction-Safe Graphify Call-Graph Indexing
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Ignores misleading top-level <span className="font-mono">directed: false</span>{' '}
                flags in <span className="font-mono">graph.json</span> and strictly indexes arcs via{' '}
                <span className="font-mono">_src -&gt; _tgt</span> into separate{' '}
                <span className="font-mono">adjOut</span> and{' '}
                <span className="font-mono">adjIn</span> maps. Ranks God Nodes by fan-in/fan-out,
                preserves edge confidence (<span className="font-mono">EXTRACTED</span> /{' '}
                <span className="font-mono">INFERRED</span> /{' '}
                <span className="font-mono">AMBIGUOUS</span>), and computes BFS shortest directed
                paths and upstream/downstream impact hops.
              </dd>
            </div>

            <div>
              <dt className="font-semibold text-slate-900">
                3. Source Line Indexing, @req Scanning &amp; Orphan Discovery
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Numbers all source lines (1-indexed), extracts <span className="font-mono">@req</span>{' '}
                annotations across Java, C++, TypeScript, Python, Rust, and Go, resolves enclosing
                functions via Graphify spans, flags deprecated or unknown{' '}
                <span className="font-mono">@req</span> IDs (<span className="font-mono">TRACE_TAG_DRIFT</span>),
                and lists unmapped Graphify functions as orphan candidates.
              </dd>
            </div>
          </dl>
        </div>

        {/* AI Semantic Verification Layer */}
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <p className="text-xs font-medium text-blue-700">Probabilistic · Server-Side LLM</p>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                AI 3-Way Semantic Verification Layer
              </h3>
            </div>
            <Sparkles className="w-5 h-5 text-blue-700 shrink-0" />
          </div>

          <dl className="space-y-4 text-sm">
            <div>
              <dt className="font-semibold text-slate-900">
                1. Independent Cross-Language Requirement Mapping
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Sends each DOORS requirement alongside line-numbered source code, Graphify call
                neighborhoods, and <span className="font-mono">@req</span> maps to Gemini or an
                OpenAI-compatible provider. Codebase A (e.g. Java) and Codebase B (e.g. C++) are
                mapped independently so missing or mislabeled tags do not mask real implementations.
              </dd>
            </div>

            <div>
              <dt className="font-semibold text-slate-900">
                2. Behavioral Contract Extraction with Verbatim Anchors
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Extracts concrete numeric thresholds, comparison operators (&gt; vs &gt;=), physical
                units, NaN/error handling, and state/latch transitions—requiring verbatim{' '}
                <span className="font-mono">file:lineStart-lineEnd</span> quotes for every claim.
              </dd>
            </div>

            <div>
              <dt className="font-semibold text-slate-900">
                3. 5-Category Drift Classification &amp; Phantom Behavior Audit
              </dt>
              <dd className="text-xs text-slate-600 leading-relaxed mt-1">
                Classifies discrepancies across Spec vs A, Spec vs B, and A vs B into{' '}
                <span className="font-mono">SPEC_GAP</span>,{' '}
                <span className="font-mono">SPEC_CONTRACT_DRIFT</span>,{' '}
                <span className="font-mono">CROSS_IMPL_SEMANTIC_DRIFT</span>,{' '}
                <span className="font-mono">PHANTOM_BEHAVIOR</span> (such as undocumented bypass
                backdoors), and <span className="font-mono">TRACE_TAG_DRIFT</span>.
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Offline CLI Usage & Reference */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Terminal className="w-4 h-4 text-slate-600 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Offline Deterministic &amp; Large-Repo CLI (<span className="font-mono">osh_cli.py</span>)
              </h3>
              <p className="text-xs text-slate-500">
                Single-file Python 3 (&gt;= 3.9) script. Runs Graphify indexing, BM25 function-slice
                bundle building (<span className="font-mono">build-bundle</span>), and resumable
                bounded-concurrency batch verification (<span className="font-mono">verify</span>)
                using only stdlib; add <span className="font-mono">openpyxl</span> for{' '}
                <span className="font-mono">.xlsx</span> DOORS files.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowCliPreview((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              {showCliPreview ? 'Hide Script Source' : 'Inspect Script Source'}
            </button>
            <button
              type="button"
              onClick={downloadOfflineCliScript}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download osh_cli.py
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {CLI_EXAMPLES.map((ex) => (
              <div
                key={ex.id}
                className="border border-slate-200 rounded-md bg-slate-50/60 overflow-hidden flex flex-col justify-between"
              >
                <div className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">{ex.title}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(ex.id, ex.cmd)}
                    className="inline-flex items-center gap-1 text-xs text-blue-700 hover:text-blue-900 font-medium shrink-0"
                  >
                    {copiedId === ex.id ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="px-3.5 py-2.5 text-xs font-mono text-slate-900 overflow-x-auto whitespace-pre-wrap break-all">
                  {ex.cmd}
                </pre>
              </div>
            ))}
          </div>

          {showCliPreview && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-mono font-medium text-slate-800">osh_cli.py</span>
                <button
                  type="button"
                  onClick={() => handleCopy('cli-src', generateOfflineCliSource())}
                  className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                >
                  {copiedId === 'cli-src' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied source
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy full script
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 bg-[#0f172a] text-slate-100 font-mono text-xs overflow-auto max-h-96 leading-relaxed">
                {generateOfflineCliSource()}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Drift Taxonomy Reference Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            5-Category Drift Classification Reference
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-2.5 px-6 font-medium">Category</th>
                <th className="py-2.5 px-4 font-medium">Detection Mode</th>
                <th className="py-2.5 px-4 font-medium">Definition</th>
                <th className="py-2.5 px-6 font-medium">Example from MQTT / Safety Demos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-3 px-6 font-mono font-semibold text-red-700 whitespace-nowrap">
                  SPEC_GAP
                </td>
                <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                  AI + Deterministic tag hint
                </td>
                <td className="py-3 px-4 text-slate-700">
                  A normative DOORS clause is missing or unimplemented in Codebase A or B.
                </td>
                <td className="py-3 px-6 text-slate-600">
                  C++ <span className="font-mono">validate_topic_filter</span> omits <span className="font-mono">#</span> wildcard checks (MQTT-REQ-302).
                </td>
              </tr>
              <tr>
                <td className="py-3 px-6 font-mono font-semibold text-red-700 whitespace-nowrap">
                  SPEC_CONTRACT_DRIFT
                </td>
                <td className="py-3 px-4 text-slate-700 whitespace-nowrap">AI Semantic</td>
                <td className="py-3 px-4 text-slate-700">
                  Implementation exists but violates thresholds, operators, units, NaN, or latching rules.
                </td>
                <td className="py-3 px-6 text-slate-600">
                  C++ KeepAlive uses 2.0x instead of 1.5x and fails to disable on 0 (MQTT-REQ-201).
                </td>
              </tr>
              <tr>
                <td className="py-3 px-6 font-mono font-semibold text-amber-700 whitespace-nowrap">
                  CROSS_IMPL_SEMANTIC_DRIFT
                </td>
                <td className="py-3 px-4 text-slate-700 whitespace-nowrap">AI Semantic</td>
                <td className="py-3 px-4 text-slate-700">
                  Codebase A and Codebase B behave differently for the same requirement.
                </td>
                <td className="py-3 px-6 text-slate-600">
                  Java closes connection on QoS 3; C++ silently downgrades QoS 3 to QoS 2 (MQTT-REQ-301).
                </td>
              </tr>
              <tr>
                <td className="py-3 px-6 font-mono font-semibold text-rose-800 whitespace-nowrap">
                  PHANTOM_BEHAVIOR
                </td>
                <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                  AI + Graphify Orphan Audit
                </td>
                <td className="py-3 px-4 text-slate-700">
                  Code introduces undocumented bypasses, backdoors, or side effects outside the spec.
                </td>
                <td className="py-3 px-6 text-slate-600">
                  C++ <span className="font-mono">allow_maintenance_backdoor</span> accepts <span className="font-mono">__maint_*</span> clients (MQTT-REQ-203).
                </td>
              </tr>
              <tr>
                <td className="py-3 px-6 font-mono font-semibold text-blue-700 whitespace-nowrap">
                  TRACE_TAG_DRIFT
                </td>
                <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                  Deterministic + AI
                </td>
                <td className="py-3 px-4 text-slate-700">
                  An <span className="font-mono">@req</span> tag is misplaced, missing, or points to a DEPRECATED row.
                </td>
                <td className="py-3 px-6 text-slate-600">
                  C++ <span className="font-mono">validate_topic_filter</span> is tagged <span className="font-mono">@req MQTT-REQ-202</span>; Java tags deprecated MQTT-REQ-401.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
