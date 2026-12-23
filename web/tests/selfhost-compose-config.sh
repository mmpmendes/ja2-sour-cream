#!/usr/bin/env bash
# Source and prebuilt installation must agree on persistence and security.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Use the same values for both configs, including a dummy site path ignored by
# the source build. No real data or credentials are required.
cat > "$tmp/test.env" <<ENV
SOURCREAM_PORT=8085
SOURCREAM_USERNAME=volumeqa
SOURCREAM_DATA_DIR=$tmp/data
SOURCREAM_PASSWORD_PATH=$tmp/password
SOURCREAM_SITE_DIR=$tmp/site
SOURCREAM_PUBLIC_ORIGIN=https://private.example.invalid
SC_WEB_JOBS=1
ENV
SC_WEB_JOBS=1 docker compose --env-file "$tmp/test.env" config --format json > "$tmp/source.json"
docker compose -p sourcream --env-file "$tmp/test.env" -f deploy/selfhost/compose.yaml config --format json > "$tmp/prebuilt.json"
python3 - "$tmp" <<'PY'
import json, sys
from pathlib import Path
root = Path(sys.argv[1])
source, old = (json.loads((root / (name + '.json')).read_text()) for name in ['source', 'prebuilt'])
a, b = (x['services']['sourcream'] for x in (source, old))
assert source['name'] == old['name'] == 'sourcream'
assert source['volumes'] == old['volumes']
assert source['volumes']['sourcream-state']['name'] == 'sourcream_sourcream-state'
assert a['volumes'] == [v for v in b['volumes'] if v['target'] != '/site']
for key in ['ports', 'environment', 'image', 'cap_drop', 'security_opt', 'read_only', 'tmpfs', 'restart']:
    assert a[key] == b[key], key
assert a['ports'][0]['host_ip'] == '127.0.0.1'
assert a['build']['args']['SC_WEB_JOBS'] == '1'
assert all(v.get('read_only') for v in a['volumes'] if v['type']=='bind')
print('SELFHOST_COMPOSE_CONFIG_OK')
PY
