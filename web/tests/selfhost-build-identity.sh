#!/usr/bin/env bash
# A build ID changes with the deployed application, not with private data.
set -euo pipefail
dll=$(realpath "${1:?Pass built server DLL}")
site=$(realpath "${2:?Pass staged web site}")
qa=$(mktemp -d)
pid=
stop() { if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; pid=; fi; }
trap 'stop; rm -rf "$qa"' EXIT
cp -a "$site" "$qa/site"
mkdir "$qa/data" "$qa/state"
printf 'Synthetic original archive, never a real game file' > "$qa/data/Binarydata.slf"
(umask 077; python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$qa/password")
export SOURCREAM_USERNAME=buildqa SOURCREAM_PASSWORD_FILE="$qa/password"
export SOURCREAM_WEB_ROOT="$qa/site" SOURCREAM_GAME_PATH="$qa/data" SOURCREAM_STATE_PATH="$qa/state"
export SOURCREAM_PUBLIC_ORIGIN= SOURCREAM_LEGACY_BASIC=0
check() {
  local port
  port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
  export ASPNETCORE_URLS="http://127.0.0.1:$port"
  dotnet "$dll" > "$qa/server.log" 2>&1 &
  pid=$!
  for _ in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .2; done
  curl -fsS "$ASPNETCORE_URLS/" > "$qa/login.html" || { cat "$qa/server.log"; exit 1; }
  python3 - "$qa/login.html" "$1" <<'PYCODE'
import re,sys
from pathlib import Path
html=Path(sys.argv[1]).read_text()
match=re.search(r'<code id="build-id">([a-fA-F0-9]{12})</code>',html)
assert match, 'Missing or invalid login build identity'
Path(sys.argv[2]).write_text(match.group(1))
PYCODE
  stop
}
check "$qa/first"
check "$qa/restart"
cmp "$qa/first" "$qa/restart"
printf 'Changed synthetic game data' >> "$qa/data/Binarydata.slf"
check "$qa/data-only"
cmp "$qa/first" "$qa/data-only"
printf '\n/* changed launcher build */\n' >> "$qa/site/style.css"
check "$qa/launcher"
if cmp -s "$qa/first" "$qa/launcher"; then echo 'Launcher change must change build identity' >&2; exit 1; fi
printf 'SELFHOST_BUILD_ID_OK: %s -> %s; restart and data-only changes do not affect ID\n' "$(cat "$qa/first")" "$(cat "$qa/launcher")"
