#!/usr/bin/env bash
# QA-only: start the N5 live-server layout locally (run from anywhere).
#   api   -> backend/src/index.ts on :3001 with LIVE_SERVICE_URL set (route events forwarded over HTTP)
#   live  -> backend/src/live.ts on :3002 (owns browser WebSockets)
#   web   -> next dev on :3000 with NEXT_PUBLIC_WS_URL=ws://127.0.0.1:3002 (ticket flow)
# The live service is addressed as 127.0.0.1, not localhost: the browser's host-only access_token cookie
# for localhost would otherwise reach it and authenticate through the dev cookie path, as in production
# it cannot (the live service is on another host).
# Usage: start-live-stack.sh api|live|web   (each runs in the foreground; start them in the background)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
set -a; . "$ROOT/qa/.env.backend.local"; . "$ROOT/qa/.env.live.local"; set +a
case "${1:-}" in
  api)
    export LIVE_SERVICE_URL=http://127.0.0.1:3002
    exec bash "$ROOT/qa/harness/start-backend.sh" ;;
  live)
    cd "$ROOT/backend"
    unset LIVE_SERVICE_URL
    export PORT=3002
    exec node -r "$ROOT/qa/harness/preload.cjs" -r ts-node/register/transpile-only src/live.ts ;;
  web)
    cd "$ROOT"
    export NEXT_PUBLIC_WS_URL=ws://127.0.0.1:3002 NEXT_TELEMETRY_DISABLED=1
    exec npx next dev -p 3000 ;;
  *) echo "usage: $0 api|live|web" >&2; exit 2 ;;
esac
