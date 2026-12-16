# Open Spec Harness

A 3-way requirement-to-codebase semantic traceability and drift detection workbench comparing **DOORS specifications** against **Codebase A**, **Codebase B**, and their **Graphify `graph.json` call graphs**.

---

## Key Capabilities

- **Multi-Format Spec & Code Ingestion**: Load DOORS exports (`.csv`, `.xlsx`, `.json`, or structured text), upload or select Codebase A and Codebase B source folders, and attach optional Graphify `graph.json` call-graph indexes. Also includes built-in demo presets for immediate evaluation.
- **Scale-Ready Context Retrieval**: Indexes source files locally in IndexedDB and builds compact BM25 + `@req` tag + 1–2 hop Graphify call-graph slices for each requirement so large repositories do not overflow context windows.
- **Hybrid Parallel Multi-Agent Drift Verification**:
  - **Tier 1 Fast Triage**: Rapidly evaluates each requirement's slices (`ALIGNED`, `DRIFT`, `GAP`, `PARTIAL`). High/medium-confidence clean `ALIGNED` requirements stop immediately.
  - **Tier 2 Parallel Specialist Fan-Out**: Escalated requirements fan out concurrently to three scoped agents:
    - **Codebase A Agent** (physically blinded to Codebase B) — extracts A's behavioral contract (`thresholdsAndUnits`, `errorAndNanHandling`, `stateTransitions`, line anchors).
    - **Codebase B Agent** (physically blinded to A) — extracts B's behavioral contract independently.
    - **Graph & Tag Scout** — audits `@req` tags and Graphify caller/callee edges for `TRACE_TAG_DRIFT` and `PHANTOM_BEHAVIOR`.
  - **Tier 3 Adjudicator**: Reconciles all specialist findings into a schema-validated 3-way verdict (`specVsA`, `specVsB`, `aVsB`) with live SSE swimlane streaming.
  - Also supports **Strict Parallel** (fan out immediately on every requirement) and **Single-Shot** verification modes.
- **Graph & Code Inspector**: Interactive call-graph explorer and line-numbered source viewer with one-click jumps from any finding or agent tool step.
- **Orphan & Phantom-Behavior Audit**: Identifies unmapped functions across both codebases and flags undocumented overrides, interlock bypasses, or legacy paths.
- **Traceability Matrix & Offline CLI**: Export CSV/JSON/Markdown traceability reports or download a standalone offline verification script for air-gapped CI environments.

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20.19` (Node `22.6+` recommended for native `node server.ts` production startup)
- **npm** (bundled with Node.js)
- At least one LLM provider API key (e.g. `GEMINI_API_KEY` — see [Environment Configuration](#environment-configuration))

### One-Command Startup Scripts

#### macOS / Linux (`start.sh`)

```bash
chmod +x start.sh   # first time only
./start.sh
```

Options:
- `./start.sh` — Installs dependencies if needed, creates `.env` from `.env.example` if missing, and starts the dev server on port `3000`.
- `./start.sh --prod` — Builds the Vite frontend (`npm run build`) and starts the production Express server (`NODE_ENV=production npm start`).
- `./start.sh --port 4000` — Starts on a custom port.

#### Windows PowerShell (`start.ps1`)

```powershell
.\start.ps1
```

Options:
- `.\start.ps1 -Prod` — Builds and starts in production mode.
- `.\start.ps1 -Port 4000` — Starts on a custom port.

#### Windows Command Prompt (`start.bat`)

```bat
start.bat
```
Pass `--prod` for production mode (`start.bat --prod`).

### Manual Startup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env and add GEMINI_API_KEY (or another supported provider key)

# 3. Run in development mode (Express API + Vite HMR/middleware on port 3000)
npm run dev

# Or build and run in production mode
npm run build
NODE_ENV=production npm start
```

Open **http://localhost:3000** in your browser.

---

## Environment Configuration

Copy `.env.example` to `.env` and set the credentials for whichever LLM provider(s) you plan to use. All keys remain server-side (`server.ts`) and are never exposed to the browser.

| Variable | Provider | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini | Required for default Gemini models (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-3.5-flash-lite`) |
| `OPENAI_API_KEY` | OpenAI | Optional (`gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `o4-mini`) |
| `OPENROUTER_API_KEY` | OpenRouter | Optional OpenAI-compatible multi-model gateway |
| `GROQ_API_KEY` | Groq | Optional |
| `TOGETHER_API_KEY` | Together AI | Optional |
| `FIREWORKS_API_KEY` | Fireworks AI | Optional |
| `DEEPSEEK_API_KEY` | DeepSeek | Optional |
| `OPENAI_CUSTOM_API_KEY` | Custom OpenAI-Compatible | Requires `OPENAI_BASE_URL` (and optional `OPENAI_MODEL`) |
| `PORT` | Server Port | Defaults to `3000` |

You can test active server-side provider connections directly inside the **LLM Config** drawer in the UI.

---

## Available npm Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Starts `server.ts` via `tsx` with Vite middleware in development mode |
| `npm run build` | Builds the production React bundle into `dist/` |
| `npm start` | Runs `node server.ts` (serves `dist/` when `NODE_ENV=production`) |
| `npm run lint` | Runs TypeScript type-checking (`tsc --noEmit`) |
| `npm run clean` | Removes `dist/` and `server.js` |

---

## Server API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check (`{ ok: true }`) |
| `GET` | `/api/providers` | Lists supported LLM providers and whether their server env key is configured |
| `POST` | `/api/providers/test` | Runs a lightweight connectivity check against a selected provider/model |
| `POST` | `/api/analyze-requirement` | Single-shot 3-way semantic drift verification for one requirement |
| `POST` | `/api/analyze-requirement-tiered` | Streaming SSE endpoint orchestrating Tier 1 triage, parallel blinded specialists, and Adjudicator |
| `POST` | `/api/analyze-orphans` | Audits unmapped functions for `PHANTOM_BEHAVIOR` |

---

## Project Structure

```text
├── .env.example             # Environment variable template
├── index.html               # App entry HTML
├── metadata.json            # App metadata & capabilities
├── package.json             # Dependencies & npm scripts
├── server.ts                # Express API server, provider registry & parallel orchestrator
├── serverTieredAgent.ts     # Scoped workspace tools & multi-round investigation loop
├── start.sh                 # macOS / Linux startup script
├── start.ps1                # Windows PowerShell startup script
├── start.bat                # Windows Command Prompt startup script
└── src/
    ├── App.tsx              # Application shell, SSE state stream & batch runner
    ├── components/          # UI views (Inputs, Spec Explorer, Graph Inspector, Drift Analyzer, Matrix, CLI)
    ├── lib/                 # Parsers, BM25/Graphify indexer, IndexedDB cache, exporters & CLI generator
    └── types/               # Shared TypeScript domain interfaces
```
