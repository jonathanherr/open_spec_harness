#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

MODE="dev"
PORT_OVERRIDE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prod|--production)
      MODE="prod"
      shift
      ;;
    --dev)
      MODE="dev"
      shift
      ;;
    --port)
      if [[ $# -lt 2 ]]; then
        echo "Error: --port requires a numeric argument." >&2
        exit 1
      fi
      PORT_OVERRIDE="$2"
      shift 2
      ;;
    -h|--help)
      cat <<EOF
Open Spec Harness Startup Script

Usage:
  ./start.sh [options]

Options:
  --dev           Start in development mode with Vite middleware (default)
  --prod          Build frontend bundle and start production server
  --port <port>   Override server port (default: 3000)
  -h, --help      Show this help message
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Run ./start.sh --help for usage." >&2
      exit 1
      ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Please install Node.js 20.19+ (22.6+ recommended)." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is not installed." >&2
  exit 1
fi

if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
  echo "[Open Spec Harness] Installing npm dependencies..."
  npm install
fi

if [[ ! -f "$ROOT_DIR/.env" && -f "$ROOT_DIR/.env.example" ]]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  echo "[Open Spec Harness] Created .env from .env.example."
  echo "[Open Spec Harness] Add your GEMINI_API_KEY (or another provider key) to .env to enable AI drift analysis."
fi

if [[ -n "$PORT_OVERRIDE" ]]; then
  export PORT="$PORT_OVERRIDE"
fi
ACTIVE_PORT="${PORT:-3000}"

if [[ "$MODE" == "prod" ]]; then
  echo "[Open Spec Harness] Building production bundle..."
  npm run build
  export NODE_ENV="production"
  echo "[Open Spec Harness] Starting production server at http://localhost:${ACTIVE_PORT}"
  exec npm start
else
  echo "[Open Spec Harness] Starting development server at http://localhost:${ACTIVE_PORT}"
  exec npm run dev
fi
