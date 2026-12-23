#!/usr/bin/env bash
# Run after a successful source Compose build on a clean CI checkout.
# A launcher-only change must reuse both compiled WASM and published .NET.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
tmp=$(mktemp -d)
css=web/launcher/style.css
cp "$css" "$tmp/original.css"
cleanup() { cp "$tmp/original.css" "$css"; rm -rf "$tmp"; }
trap cleanup EXIT
marker='SC_BUILD_CACHE_LAUNCHER_CHECK'
printf '\n/* %s */\n' "$marker" >> "$css"
# Plain BuildKit progress is stable enough to associate a step with its result.
docker compose --progress plain --env-file deploy/selfhost/.env.source.example build 2>&1 | tee "$tmp/build.log"
python3 - "$tmp/build.log" <<'PY'
import re,sys
from pathlib import Path
lines=Path(sys.argv[1]).read_text().splitlines()
for name,needle in (("engine","RUN SC_WEB_STAGE=engine bash web/build-selfhost-web.sh"),
                    ("api","RUN dotnet publish SourCream.SelfHost.csproj")):
    found=False
    for i,line in enumerate(lines):
        if needle not in line: continue
        match=re.match(r"^(#\d+) ",line)
        if match and any(row.startswith(match[1]+" CACHED") for row in lines):
            found=True;break
        if line.startswith("Step ") and any("Using cache" in row for row in lines[i+1:i+4]):
            found=True;break
    assert found, f"{name} compilation cache hit not observed"
print("SELFHOST_BUILD_CACHE_OK: launcher-only update reused WASM and .NET compilation")
PY
docker run --rm --network none --entrypoint grep sour-cream-selfhost:local -F "$marker" /site/style.css
# Restore the original checkout and image for subsequent runtime tests.
cp "$tmp/original.css" "$css"
docker compose --env-file deploy/selfhost/.env.source.example build
host_hash=$(sha256sum "$css" | cut -d' ' -f1)
image_hash=$(docker run --rm --network none --entrypoint sha256sum sour-cream-selfhost:local /site/style.css | cut -d' ' -f1)
test "$host_hash" = "$image_hash"
