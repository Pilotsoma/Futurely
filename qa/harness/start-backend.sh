#!/usr/bin/env bash
# QA-only: start the backend against the local QA DB with the preload shims.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/backend"
set -a; . "$ROOT/qa/.env.backend.local"; set +a
EXTRA_NO_PROXY="fake-hac.qa.test"
# QA_HAC_DIRECT=1: real HAC goes via qa/harness/hac-connect-forwarder.cjs (see that file)
if [ "${QA_HAC_DIRECT:-0}" = "1" ]; then EXTRA_NO_PROXY="$EXTRA_NO_PROXY,homeaccess.katyisd.org"; fi
export NO_PROXY="${NO_PROXY:-},$EXTRA_NO_PROXY" no_proxy="${no_proxy:-},$EXTRA_NO_PROXY"
exec node -r "$ROOT/qa/harness/preload.cjs" -r ts-node/register/transpile-only src/index.ts
