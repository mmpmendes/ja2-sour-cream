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
export SOURCREAM_GAME_PATH="${JA2_ORIGINAL_GAME_DIR:-$qa/data}"
export SOURCREAM_PUBLIC_ORIGIN= SOURCREAM_LEGACY_BASIC=0
dotnet "$dll" > "$qa/server.log" 2>&1 &
pid=$!
for _ in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .2; done
curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null || { cat "$qa/server.log"; exit 1; }
export SOURCREAM_TEST_USERNAME="$SOURCREAM_USERNAME" SOURCREAM_TEST_PASSWORD_FILE="$qa/password"
node "$repo/web/tests/selfhost-accounts-browser.cjs" "$ASPNETCORE_URLS/"
