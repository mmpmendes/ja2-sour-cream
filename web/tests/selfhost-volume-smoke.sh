#!/usr/bin/env bash
# Synthetic data only. Requires the local sour-cream-selfhost:local image,
# Docker Compose and Python. Creates two isolated temporary Compose projects.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
chmod 700 "$tmp"
project="sc12volumeqa$(date +%s)$$"
restore="${project}restore"
volume="${project}_sourcream-state"
restored="${restore}_sourcream-state"
envfile="$tmp/test.env"
compose_file="$repo/deploy/selfhost/compose.yaml"
source_mode="${SC_SELFHOST_SOURCE_COMPOSE:-0}"
test_image="${SC_SELFHOST_TEST_IMAGE:-sour-cream-selfhost:local}"
printf 'services:
  sourcream:
    image: "%s"
' "$test_image" > "$tmp/image.override.yaml"
compose() { docker compose -f "$compose_file" -f "$tmp/image.override.yaml" --env-file "$envfile" -p "$1" "${@:2}"; }
cleanup() {
  set +e
  if [[ -f $envfile ]]; then
    compose "$project" down -v >/dev/null 2>&1
    compose "$restore" down -v >/dev/null 2>&1
  fi
  docker volume rm "$restored" >/dev/null 2>&1
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/site" "$tmp/data"
# No original assets or saves.
printf '<!doctype html><head></head><body>test</body>\n' > "$tmp/site/index.html"
touch "$tmp/site/"{style.css,launcher.mjs,backup.mjs,import.mjs,sync.mjs,devices.mjs,i18n.mjs,ja2.js,ja2.wasm,ja2.data}
printf 'Synthetic game archive' > "$tmp/data/Binarydata.slf"
python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$tmp/password"
chmod 644 "$tmp/password"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
cat > "$envfile" <<ENV
SOURCREAM_PORT=$port
SOURCREAM_USERNAME=volumeqa
SOURCREAM_SITE_DIR=$tmp/site
SOURCREAM_DATA_DIR=$tmp/data
SOURCREAM_PASSWORD_PATH=$tmp/password
SOURCREAM_PUBLIC_ORIGIN=
SOURCREAM_LEGACY_BASIC=1
ENV
export QA_URL="http://127.0.0.1:$port" QA_PASSWORD_FILE="$tmp/password" QA_ACCOUNT_FILE="$tmp/account.json"
wait_health() {
  for i in {1..100}; do if curl -sf "$QA_URL/healthz" >/dev/null 2>&1; then return; fi; sleep .1; done
  return 1
}
verify_api() {
  local embedded=0
  if [[ "$compose_file" == "$repo/compose.yaml" ]]; then embedded=1; fi
  MODE="$1" QA_EMBEDDED_SITE="$embedded" python3 - <<'PY'
import os, urllib.request, urllib.error, json, hashlib, base64
from pathlib import Path
base=os.environ['QA_URL']
auth='Basic '+base64.b64encode(('volumeqa:'+Path(os.environ['QA_PASSWORD_FILE']).read_text().strip()).encode()).decode()
def req(path, data=None, headers=None, status=200):
    req=urllib.request.Request(base+path, data=data, method='PUT' if data is not None else 'GET',
        headers={'Authorization':auth, **(headers or {})})
    with urllib.request.urlopen(req,timeout=10) as r:
        assert r.status==status, r.status
        return r.read()
def sha(b): return hashlib.sha256(b).hexdigest()
b1,b2=bytes([19])*512, bytes([23])*512
def write(data,condition,status):
    return json.loads(req('/api/saves?name=VolumeQA.sav',data,{
        'Content-Type':'application/octet-stream','Origin':base,'X-SourCream-Sync':'1',
        'X-SourCream-Save-Sha256':sha(data),**condition},status))['save']
if os.environ['MODE']=='write' or os.environ['QA_EMBEDDED_SITE']=='1':
    try:
        urllib.request.urlopen(base+'/ja2.wasm',timeout=10)
        raise AssertionError('unauthenticated engine')
    except urllib.error.HTTPError as error:
        assert error.code == 401
    if os.environ['QA_EMBEDDED_SITE'] == '1':
        assert req('/ja2.wasm').startswith(b'\x00asm\x01\x00\x00\x00')
        for path in ('/ja2.js','/ja2.data','/style.css','/launcher.mjs','/sync.mjs'):
            assert req(path), path
        assert b'sourcream-selfhost' in req('/')
if os.environ['MODE']=='write':
    assert json.loads(req('/api/saves'))['saves']==[]
    assert write(b1,{'If-None-Match':'*'},201)['revision']==1
    assert write(b2,{'If-Match':'"1"'},200)['revision']==2
saves=json.loads(req('/api/saves'))['saves']
assert len(saves)==1
s=saves[0]
assert (s['name'],s['revision'],s['sha256'])==('VolumeQA.sav',2,sha(b2))
assert req('/api/saves/'+s['id'])==b2
assert req('/api/saves/'+s['id']+'?revision=1')==b1

# Browser cookie session and separate user save survive the exact same volume
# migration/recreate/backup path, not merely a process restart.
from http.cookies import SimpleCookie
account_file=Path(os.environ['QA_ACCOUNT_FILE'])
account_password='volume-test-account-password-123'
def browser(path,method='GET',body=None,cookie=None,account=None,headers=None,raw=None):
    h={'X-SourCream-Sync':'1','Origin':base,**(headers or {})}
    if cookie: h['Cookie']=cookie
    if account: h['X-SourCream-Account']=account
    if body is not None: raw=json.dumps(body).encode();h['Content-Type']='application/json'
    with urllib.request.urlopen(urllib.request.Request(base+path,data=raw,method=method,headers=h),timeout=10) as r:
        return r.status,r.read(),r.headers
def login(username,password):
    code,body,h=browser('/api/auth/login','POST',{'username':username,'password':password,'remember':True})
    assert code==200
    c=SimpleCookie();c.load(h['Set-Cookie'])
    return json.loads(body)['id'],'sourcream_session='+c['sourcream_session'].value
if os.environ['MODE']=='write':
    oid,oc=login('volumeqa',Path(os.environ['QA_PASSWORD_FILE']).read_text().strip())
    code,body,_=browser('/api/accounts','POST',{'username':'volume-user','password':account_password},oc,oid)
    assert code==201
    aid,ac=login('volume-user',account_password)
    assert json.loads(browser('/api/saves',cookie=ac,account=aid)[1])['saves']==[]
    data=b'A'*512
    code,body,_=browser('/api/saves?name=VolumeUser.sav','PUT',cookie=ac,account=aid,
        headers={'Content-Type':'application/octet-stream','If-None-Match':'*','X-SourCream-Save-Sha256':sha(data)},raw=data)
    assert code==201
    account_file.write_text(json.dumps({'id':aid,'cookie':ac,'save':json.loads(body)['save']['id']}))
saved=json.loads(account_file.read_text())
assert json.loads(browser('/api/auth/session',cookie=saved['cookie'])[1])['id']==saved['id']
assert browser('/api/saves/'+saved['save'],cookie=saved['cookie'],account=saved['id'])[1]==b'A'*512
aid,ac=login('volume-user',account_password)
assert aid==saved['id']
assert browser('/api/saves/'+saved['save'],cookie=ac,account=aid)[1]==b'A'*512

PY
}
compose "$project" up -d --no-build
wait_health || { compose "$project" logs; exit 1; }
verify_api write
if [[ "$source_mode" == 1 ]]; then
  # Migrate the existing Compose project in place, removing only the staged
  # site bind; the image's embedded engine and existing save volume take over.
  compose_file="$repo/compose.yaml"
  compose "$project" up -d --no-build
  wait_health
  verify_api read
  echo 'SELFHOST_SOURCE_MIGRATION_OK'
fi
# Restart/recreate with the same volume; must retain both revisions.
compose "$project" down
compose "$project" up -d --no-build
wait_health
verify_api read
# Stop and copy the complete actual named volume, then restore to a fresh one.
compose "$project" stop
(umask 077; docker run --rm --read-only --network none --user 0:0 \
  -v "$volume:/state:ro" --entrypoint tar "$test_image" \
  -czf - -C /state . > "$tmp/state.tgz")
# Read the entire archive before checking it. grep -q on the pipe can
# close it prematurely, causing tar to fail with SIGPIPE under pipefail.
tar -tzf "$tmp/state.tgz" > "$tmp/state.entries"
for database in saves.sqlite3 accounts.sqlite3 security-audit.sqlite3; do
  grep -Fxq "./$database" "$tmp/state.entries"
done
compose "$project" down
docker volume create --label "com.docker.compose.project=$restore" \
  --label com.docker.compose.volume=sourcream-state "$restored" >/dev/null
docker run --rm -i --read-only --network none --user 0:0 \
  -v "$restored:/state:rw" --entrypoint tar "$test_image" \
  -xzpf - --numeric-owner -C /state < "$tmp/state.tgz"
compose "$restore" up -d --no-build
wait_health || { compose "$restore" logs; exit 1; }
verify_api read
echo 'SELFHOST_VOLUME_OK: two revisions, user accounts, sessions and saves survive recreate and tar backup/restore to separate volume'
