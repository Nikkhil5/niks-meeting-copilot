#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Starting NIKS FastAPI backend on http://127.0.0.1:8000 ..."
(cd "$ROOT_DIR/backend" && ../venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000) &
BACKEND_PID=$!

echo "Starting NIKS LiveKit Python Agent ..."
(cd "$ROOT_DIR/backend" && ../venv/bin/python -m agents.entrypoint) &
AGENT_PID=$!

echo "Starting NIKS React frontend on http://localhost:3000 ..."
(cd "$ROOT_DIR/frontend" && npm start) &
FRONTEND_PID=$!

cleanup() {
  echo "Stopping NIKS local services..."
  kill "$BACKEND_PID" "$AGENT_PID" "$FRONTEND_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

wait
