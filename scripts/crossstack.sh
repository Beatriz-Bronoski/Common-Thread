#!/usr/bin/env bash
# Runs the web app's real service against the real engine (fake outside services): the check that the two sides agree.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/backend"
LOG="$(mktemp)"
python3 -m tests.engine.serve_fakes 150 > "$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
for _ in $(seq 1 100); do grep -q ENGINE_URL "$LOG" && break; sleep 0.2; done
URL="$(grep ENGINE_URL "$LOG" | cut -d= -f2)"
cd "$ROOT/web"
CT_ENGINE_URL="$URL" npx vitest run tests/crossstack.test.ts
