#!/usr/bin/env bash
# Synthetic data only. Requires curl, Python and a locally built server DLL.
set -euo pipefail
dll="${1:?Pass the absolute path to the server DLL}"
tmp=$(mktemp -d)
pid=
trap 'if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
mkdir "$tmp/data" "$tmp/site"
printf '<!doctype html><head></head><body>test</body>\n' > "$tmp/site/index.html"
touch "$tmp/site/"{style.css,launcher.mjs,backup.mjs,import.mjs,ja2.js,ja2.wasm,ja2.data}
printf 'Synthetic archive example\n' > "$tmp/data/Binarydata.slf"
printf 'only-for-test-123\n' > "$tmp/password"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export ASPNETCORE_URLS="http://127.0.0.1:$port"
export SOURCREAM_GAME_PATH="$tmp/data" SOURCREAM_WEB_ROOT="$tmp/site"
export SOURCREAM_USERNAME=qa SOURCREAM_PASSWORD_FILE="$tmp/password"
if env -u SOURCREAM_PASSWORD_FILE dotnet "$dll"; then echo 'Missing credential did not fail'; exit 1; fi
ln -s "$tmp/password" "$tmp/data/link.slf"
if dotnet "$dll"; then echo 'Symlink did not fail'; exit 1; fi
rm "$tmp/data/link.slf"
cp "$tmp/data/Binarydata.slf" "$tmp/data/binarydata.slf"
if dotnet "$dll"; then echo 'Case collision did not fail'; exit 1; fi
rm "$tmp/data/binarydata.slf"
dotnet "$dll" &
pid=$!
for i in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .1; done
qa=(-u qa:only-for-test-123)
status() { curl -sS -o /dev/null -w '%{http_code}' "$@"; }
[[ $(status "$ASPNETCORE_URLS/healthz") == 204 ]]
for path in / /ja2.wasm /api/game/manifest /api/game/files/unknown; do
  [[ $(status "$ASPNETCORE_URLS$path") == 401 ]]
done
[[ $(status -u qa:incorrect "$ASPNETCORE_URLS/api/game/manifest") == 401 ]]
[[ $(status "${qa[@]}" "$ASPNETCORE_URLS/api/game/files/unknown") == 404 ]]
[[ $(status --path-as-is "${qa[@]}" "$ASPNETCORE_URLS/api/game/files/../../password") == 404 ]]
curl -fsS "${qa[@]}" "$ASPNETCORE_URLS/" | grep -q '<meta name="sourcream-selfhost" content="enabled">'
curl -fsS "${qa[@]}" "$ASPNETCORE_URLS/api/game/manifest" > "$tmp/manifest"
id=$(python3 - "$tmp/manifest" "$tmp/data/Binarydata.slf" <<'PY'
import hashlib,json,pathlib,re,sys
m=json.loads(pathlib.Path(sys.argv[1]).read_bytes()); data=pathlib.Path(sys.argv[2]).read_bytes()
f,=m['files']
assert re.fullmatch('[a-f0-9]{64}',m['version']) and re.fullmatch('[a-f0-9]{64}',f['id'])
assert f['path']=='Binarydata.slf' and f['size']==m['totalBytes']==len(data)
assert f['sha256']==hashlib.sha256(data).hexdigest()
print(f['id'])
PY
)
curl -fsS -D "$tmp/headers" "${qa[@]}" "$ASPNETCORE_URLS/api/game/files/$id" > "$tmp/download"
cmp "$tmp/data/Binarydata.slf" "$tmp/download"
grep -qi '^cache-control: private, no-store' "$tmp/headers"
grep -qi '^content-type: application/octet-stream' "$tmp/headers"
printf 'changed' >> "$tmp/data/Binarydata.slf"
[[ $(status "${qa[@]}" "$ASPNETCORE_URLS/api/game/files/$id") == 503 ]]
[[ $(status "${qa[@]}" "$ASPNETCORE_URLS/api/game/manifest") == 503 ]]
echo "Self-host backend smoke passed"
