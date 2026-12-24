#!/usr/bin/env bash
# Synthetic data only. Requires curl, Python and a locally built server DLL.
set -euo pipefail
dll="${1:?Pass the absolute path to the server DLL}"
tmp=$(mktemp -d)
pid=
trap 'if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
mkdir "$tmp/data" "$tmp/site"
printf '<!doctype html><head></head><body>test</body>\n' > "$tmp/site/index.html"
touch "$tmp/site/"{style.css,launcher.mjs,backup.mjs,import.mjs,ja2.js,ja2.wasm,ja2.data,sync.mjs,devices.mjs,i18n.mjs}
printf 'Synthetic archive example\n' > "$tmp/data/Binarydata.slf"
printf 'only-for-test-123\n' > "$tmp/password"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export ASPNETCORE_URLS="http://127.0.0.1:$port"
export SOURCREAM_GAME_PATH="$tmp/data" SOURCREAM_WEB_ROOT="$tmp/site"
export SOURCREAM_USERNAME=qa SOURCREAM_PASSWORD_FILE="$tmp/password"
mkdir "$tmp/state"
export SOURCREAM_STATE_PATH="$tmp/state" SOURCREAM_PUBLIC_ORIGIN= SOURCREAM_LEGACY_BASIC=1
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
assert re.fullmatch('[a-f0-9]{12}',m['buildId'])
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
# Saves: actual isolated HTTP/SQLite round trip, competing revision writers and restart.
python3 - "$ASPNETCORE_URLS" "$tmp" <<'PYTEST'
import base64, concurrent.futures, hashlib, json, pathlib, sys, urllib.error, urllib.parse, urllib.request
host,tmp=sys.argv[1:]
auth="Basic "+base64.b64encode(b"qa:only-for-test-123").decode()
a,b,c=[bytes([x])*432 for x in range(3)]
def req(path, data=None, headers=None, authenticated=True):
    h = {"Authorization":auth} if authenticated else {}
    h.update(headers or {})
    r=urllib.request.Request(host+path,data=data,headers=h,method="PUT" if data is not None else "GET")
    try:
        with urllib.request.urlopen(r,timeout=10) as f: return f.status,f.read(),f.headers
    except urllib.error.HTTPError as e: return e.code,e.read(),e.headers
def put(name,data,match,extra=None):
    h={"Content-Type":"application/octet-stream", "X-SourCream-Save-Sha256":hashlib.sha256(data).hexdigest(),
       "X-SourCream-Sync":"1",**match,**(extra or {})}
    return req("/api/saves?name="+urllib.parse.quote(name,safe=""),data,h)
new={"If-None-Match":"*"}
assert req("/api/saves",authenticated=False)[0]==401
assert json.loads(req("/api/saves")[1])=={"saves":[]}
assert put("slot.sav",a,new,{"Origin":"https://other.invalid"})[0]==403
assert put("slot.sav",a,new,{"Sec-Fetch-Site":"cross-site"})[0]==403
assert put("slot.sav",a,new,{"X-SourCream-Sync":"0"})[0]==403
assert put("slot.sav",a,{},{"Origin":host})[0]==428
assert put("../slot.sav",a,new)[0]==400
assert put("slot.sav",a,new,{"X-SourCream-Save-Sha256":"0"*64})[0]==400
assert put("slot.sav",b"small",new)[0]==400
code,body,h=put("Café.sav",a,new,{"Origin":host,"Sec-Fetch-Site":"same-origin"})
assert code==201 and h["ETag"]=='"1"',(code,body)
save=json.loads(body)["save"]
assert save["size"]==432 and save["revision"]==1 and save["name"]=="Café.sav"
path="/api/saves/"+save["id"]
assert put("CAFE\u0301.SAV",b,new)[0]==412
assert req(path)[1]==a
assert put("ΟΣ.sav",a,new)[0]==201
assert put("ος.sav",b,new)[0]==412
assert put("İ.sav",a,new)[0]==201
assert put("i\u0307.sav",b,new)[0]==412
with concurrent.futures.ThreadPoolExecutor(2) as pool:
    codes=sorted(pool.map(lambda data: put("Café.sav",data,{"If-Match":'"1"'})[0],(b,c)))
assert codes==[200,412],codes
code,data,h=req(path)
assert code==200 and data in (b,c) and h["ETag"]=='"2"'
assert req(path+"?revision=1")[1]==a
assert put("Café.sav",data,{"If-Match":'"2"'})[2]["ETag"]=='"2"'
for rev in range(2,7):
    assert put("Café.sav",bytes([rev+1])*432,{"If-Match":f'"{rev}"'})[0]==200
assert req(path+"?revision=1")[0]==404
assert req(path+"?revision=3")[0]==200
assert req(path)[2]["ETag"]=='"7"'
pathlib.Path(tmp,"save-id").write_text(save["id"])
PYTEST
kill "$pid"; wait "$pid" || true; pid=
dotnet "$dll" &
pid=$!
for i in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .1; done
curl -fsS "${qa[@]}" "$ASPNETCORE_URLS/api/saves/$(cat "$tmp/save-id")" > "$tmp/persisted"
python3 -c 'from pathlib import Path; import sys; assert Path(sys.argv[1]).read_bytes()==bytes([7])*432' "$tmp/persisted"
python3 - "$ASPNETCORE_URLS" "$tmp" <<'PYTEST'
import base64, hashlib, json, pathlib, re, sqlite3, sys, urllib.error, urllib.request
host,tmp=sys.argv[1:]
auth="Basic "+base64.b64encode(b"qa:only-for-test-123").decode()
def req(path, method="GET", data=None, headers=None, credential=auth):
    h={"Authorization":credential} if credential else {}
    h.update(headers or {})
    r=urllib.request.Request(host+path,data=data,headers=h,method=method)
    try:
        with urllib.request.urlopen(r,timeout=10) as f: return f.status,f.read(),f.headers
    except urllib.error.HTTPError as e: return e.code,e.read(),e.headers
def pair(name,h=None):
    return req("/api/devices","POST",json.dumps({"name":name}).encode(),
        {"Content-Type":"application/json","X-SourCream-Sync":"1",**(h or {})})
assert req("/api/devices",credential="")[0]==401
assert pair("Android",{"Origin":"https://other.invalid"})[0]==403
assert pair("Android",{"Sec-Fetch-Site":"cross-site"})[0]==403
assert pair("Android",{"X-SourCream-Sync":"0"})[0]==403
for invalid in ("", " ", "\tPhone", "x"*81, 123, None):
    assert pair(invalid)[0]==400
assert pair("x"*1024)[0]==413
status,body,headers=pair("Android",{"Origin":host,"Sec-Fetch-Site":"same-origin"})
assert status==201 and headers["Cache-Control"]=="private, no-store"
result=json.loads(body); device=result["device"]; token=result["token"]
assert re.fullmatch(r"[a-zA-Z0-9_-]{43}",token)
assert re.fullmatch(r"[a-f0-9]{32}",device["id"])
assert device["name"]=="Android" and device["createdUtc"]
raw=base64.urlsafe_b64decode(token+"=")
with sqlite3.connect(pathlib.Path(tmp,"state","saves.sqlite3")) as db:
    assert db.execute("SELECT digest FROM device").fetchone()==(hashlib.sha256(raw).digest(),)
assert json.loads(req("/api/devices")[1])=={"devices":[device]}
assert pair("ANDROID")[0]==409
bearer="Bearer "+token
for path in ("/api/devices","/api/game/manifest","/ja2.wasm","/"):
    assert req(path,credential=bearer)[0]==401
assert req("/api/saves",credential="Bearer "+token[:-1]+"!")[0]==401
assert req("/api/saves",credential="Bearer "+token+"=")[0]==401
assert req("/api/saves",credential=bearer)[0]==200
data=b"z"*432
h={"Content-Type":"application/octet-stream","If-None-Match":"*",
   "X-SourCream-Save-Sha256":hashlib.sha256(data).hexdigest()}
assert req("/api/saves?name=android.sav","PUT",data,h,bearer)[0]==403
h["X-SourCream-Sync"]="1"
created=req("/api/saves?name=android.sav","PUT",data,h,bearer)
assert created[0]==201, created
assert req("/api/saves/"+json.loads(created[1])["save"]["id"],credential=bearer)[1]==data
for i in range(15): assert pair(f"Device {i}")[0]==201
assert pair("Overflow")[0]==507
path="/api/devices/"+device["id"]
assert req(path,"DELETE",headers={"X-SourCream-Sync":"1"},credential=bearer)[0]==401
assert req(path,"DELETE",headers={"X-SourCream-Sync":"1","Origin":"https://other.invalid"})[0]==403
assert req(path,"DELETE",headers={"X-SourCream-Sync":"1","Origin":host})[0]==204
assert req("/api/saves",credential=bearer)[0]==401
assert pair("Replacement")[0]==201
pathlib.Path(tmp,"revoked-token").write_text(token)
PYTEST
kill "$pid"; wait "$pid" || true; pid=
dotnet "$dll" &
pid=$!
for i in {1..100}; do if curl -sf "$ASPNETCORE_URLS/healthz" >/dev/null 2>&1; then break; fi; sleep .1; done
[[ $(status -H "Authorization: Bearer $(cat "$tmp/revoked-token")" "$ASPNETCORE_URLS/api/saves") == 401 ]]
printf 'changed' >> "$tmp/data/Binarydata.slf"
[[ $(status "${qa[@]}" "$ASPNETCORE_URLS/api/game/files/$id") == 503 ]]
[[ $(status "${qa[@]}" "$ASPNETCORE_URLS/api/game/manifest") == 503 ]]
echo "Self-host backend smoke passed"
