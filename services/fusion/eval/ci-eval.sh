#!/usr/bin/env bash
# Fusion service eval harness (POSIX).
#
# Starts the fusion service in the background, waits for /healthz, runs run_eval.py, and
# propagates its exit code. Always stops the background process before exiting.
#
# Needs an OpenAI-compatible inference server with a real model at fusion.inference_url
# (default http://127.0.0.1:8005); there is no mock-model mode yet.
#
# Usage (from anywhere; the workspace venv must exist, see `uv sync --all-packages`):
#   bash services/fusion/eval/ci-eval.sh
#   bash services/fusion/eval/ci-eval.sh --filter-category multi-source
#
# Environment:
#   POLDER_FUSION_HOST   bind address (default 127.0.0.1; must be loopback)
#   POLDER_FUSION_PORT   port (default 8001)
#   VENV                 virtual environment to use (default <repo>/.venv)
#   STARTUP_TIMEOUT_S    seconds to wait for /healthz (default 30)

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"
HOST="${POLDER_FUSION_HOST:-127.0.0.1}"
PORT="${POLDER_FUSION_PORT:-8001}"
VENV="${VENV:-$REPO_ROOT/.venv}"
STARTUP_TIMEOUT_S="${STARTUP_TIMEOUT_S:-30}"
PYTHON_BIN="$VENV/bin/python"
FUSION_BIN="$VENV/bin/polder-fusion"
LOG_FILE="$(mktemp "${TMPDIR:-/tmp}/polder-fusion-eval.XXXXXX")"

for bin in "$PYTHON_BIN" "$FUSION_BIN"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: $bin not found. Run 'uv sync --all-packages' first." >&2
    exit 1
  fi
done

case "$HOST" in
  *:*) URL_HOST="[$HOST]" ;;
  *) URL_HOST="$HOST" ;;
esac
BASE_URL="http://$URL_HOST:$PORT"

cleanup() {
  if [ -n "${SERVICE_PID:-}" ] && kill -0 "$SERVICE_PID" 2>/dev/null; then
    kill "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

cd "$REPO_ROOT"
POLDER_FUSION_HOST="$HOST" POLDER_FUSION_PORT="$PORT" "$FUSION_BIN" > "$LOG_FILE" 2>&1 &
SERVICE_PID=$!

ready=0
for _ in $(seq 1 "$STARTUP_TIMEOUT_S"); do
  if curl -sf "$BASE_URL/healthz" > /dev/null; then
    ready=1
    break
  fi
  if ! kill -0 "$SERVICE_PID" 2>/dev/null; then
    break
  fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "ERROR: the fusion service did not answer on $BASE_URL/healthz within ${STARTUP_TIMEOUT_S}s." >&2
  echo "Service log: $LOG_FILE" >&2
  exit 1
fi

echo "Service log: $LOG_FILE"
"$PYTHON_BIN" "$HERE/run_eval.py" --endpoint "$BASE_URL/synthesize" "$@"
