#!/usr/bin/env bash
# Synthetic data by default; optional real-data test is local and read-only.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
dll=$(realpath "${1:?Pass built server DLL}")
site=$(realpath "${2:?Pass staged web site}")
qa=$(mktemp -d)
pid=
trap 'if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$qa"' EXIT
mkdir "$qa/state" "$qa/data"
printf 'Synthetic archive for account testing' > "$qa/data/Binarydata.slf"
(umask 077; python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$qa/password")
port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
export ASPNETCORE_URLS="http://127.0.0.1:$port"
export SOURCREAM_USERNAME=browserqa SOURCREAM_PASSWORD_FILE="$qa/password"
export SOURCREAM_WEB_ROOT="$site" SOURCREAM_STATE_PATH="$qa/state"
if [[ "${SOURCREAM_REAL_GAME:-0}" == 1 ]]; then
  export SOURCREAM_GAME_PATH="${JA2_ORIGINAL_GAME_DIR:?Pass the original Data folder for real-game QA}"
else
  export SOURCREAM_GAME_PATH="$qa/data"
fi
export SOURCREAM_PUBLIC_ORIGIN= SOURCREAM_LEGACY_BASIC=0
dotnet "$dll" > "$qa/server.log" 2>&1 &
pid=$!
for _ in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .2; done
curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null || { cat "$qa/server.log"; exit 1; }
export SOURCREAM_TEST_USERNAME="$SOURCREAM_USERNAME" SOURCREAM_TEST_PASSWORD_FILE="$qa/password"
test_name="${3:-selfhost-accounts-browser.cjs}"
case "$test_name" in selfhost-accounts-browser.cjs|pt-pt-launcher-smoke.cjs) ;;
    fullscreen-real-smoke.cjs) test "${SOURCREAM_REAL_GAME:-0}" = 1 || { echo "Requires explicit real-data QA opt-in" >&2; exit 2; } ;; *) echo "Invalid browser test" >&2; exit 2;; esac
node "$repo/web/tests/$test_name" "$ASPNETCORE_URLS/"
