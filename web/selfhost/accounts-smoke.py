"""Isolated multi-account, cookie, legacy data and device token smoke.
Usage: python3 accounts-smoke.py /absolute/path/SourCream.SelfHost.dll
"""
import base64
import hashlib
import http.cookiejar
import http.client
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import quote

DLL = Path(sys.argv[1]).resolve()
OWNER = "only-for-owner-123"
ALICE = "only-for-alice-123"
BOB = "only-for-bob-123"
TOKEN = bytes(range(32))
BEARER = "Bearer " + base64.urlsafe_b64encode(TOKEN).decode().rstrip("=")
OLD_ID = "a" * 32
OLD = b"old" * 160

with tempfile.TemporaryDirectory() as td:
    root = Path(td)
    for name in ("data", "site", "state"):
        (root / name).mkdir()
    (root / "site/index.html").write_text("<!doctype html><head></head><body>test</body>")
    for f in ("style.css", "launcher.mjs", "backup.mjs", "import.mjs", "sync.mjs", "devices.mjs", "i18n.mjs",
              "ja2.js", "ja2.wasm", "ja2.data"):
        (root / "site" / f).write_bytes(b"fixture")
    (root / "data/Binarydata.slf").write_bytes(b"original-game-fixture")
    (root / "password").write_text(OWNER)
    # Exact legacy schema plus real existing revisions and device token digest.
    with sqlite3.connect(root / "state/saves.sqlite3") as db:
        db.executescript("""
           CREATE TABLE device(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,
             created TEXT NOT NULL,digest BLOB NOT NULL UNIQUE);
           CREATE TABLE slot(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,revision INTEGER NOT NULL);
           CREATE TABLE history(id TEXT NOT NULL REFERENCES slot(id),revision INTEGER NOT NULL,
             sha256 TEXT NOT NULL,updated TEXT NOT NULL,data BLOB NOT NULL,PRIMARY KEY(id,revision));
        """)
        db.execute("INSERT INTO slot VALUES(?,?,?,?)",(OLD_ID,"old.sav","old.sav",2))
        for rev, value in [(1,b"previous"*64),(2,OLD)]:
            db.execute("INSERT INTO history VALUES(?,?,?,?,?)",
                (OLD_ID,rev,hashlib.sha256(value).hexdigest(),"2026-01-01T00:00:00Z",value))
        db.execute("INSERT INTO device VALUES(?,?,?,?,?)",("b"*32,"phone","Phone","2026-01-01T00:00:00Z",hashlib.sha256(TOKEN).digest()))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0)); port = sock.getsockname()[1]
    BASE = f"http://127.0.0.1:{port}"
    env = dict(os.environ, ASPNETCORE_URLS=BASE, SOURCREAM_USERNAME="owner",
        SOURCREAM_PASSWORD_FILE=str(root / "password"), SOURCREAM_WEB_ROOT=str(root / "site"),
        SOURCREAM_GAME_PATH=str(root / "data"), SOURCREAM_STATE_PATH=str(root / "state"),
        SOURCREAM_PUBLIC_ORIGIN="", SOURCREAM_LEGACY_BASIC="0")
    proc = None
    def start():
        global proc
        proc = subprocess.Popen(["dotnet",str(DLL)],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        for _ in range(100):
            try:
                if urllib.request.urlopen(BASE+"/healthz",timeout=1).status==204:return
            except OSError: pass
            if proc.poll() is not None: raise RuntimeError(proc.stderr.read().decode())
            time.sleep(.1)
        raise RuntimeError("Server startup timed out")
    def stop():
        global proc
        if proc:
            proc.terminate();proc.wait(timeout=10);proc.stderr.close();proc=None
    def opener():return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def req(client,path,method="GET",value=None,h=None,raw=None):
        headers=dict(h or {})
        if value is not None:
            raw=json.dumps(value).encode();headers["Content-Type"]="application/json"
        request=urllib.request.Request(BASE+path,data=raw,method=method,headers=headers)
        try:
            with client.open(request,timeout=10) as r:return r.status,r.read(),r.headers
        except urllib.error.HTTPError as e:return e.code,e.read(),e.headers
    def auth_headers(account=None,origin=None):
        h={"Origin":origin or BASE,"X-SourCream-Sync":"1"}
        if account:h["X-SourCream-Account"]=account
        return h
    def login(client,user,password,remember=False,expected=None):
        return req(client,"/api/auth/login","POST",{"username":user,"password":password,"remember":remember,"expectedAccount":expected},auth_headers())
    def saves(client,account):return req(client,"/api/saves",h={"X-SourCream-Account":account})
    def put(client,account,name,data):
        h=auth_headers(account);h.update({"Content-Type":"application/octet-stream","If-None-Match":"*",
            "X-SourCream-Save-Sha256":hashlib.sha256(data).hexdigest()})
        return req(client,"/api/saves?name="+quote(name),"PUT",h=h,raw=data)
    try:
        start()
        owner,alice,bob,other=opener(),opener(),opener(),opener()
        code,body,h=req(other,"/")
        assert code==200 and b"Identify yourself" in body and not h.get("WWW-Authenticate")
        import re
        assert h.get("X-Frame-Options")=="DENY"
        assert h.get("Cross-Origin-Resource-Policy")=="same-origin"
        csp=h.get("Content-Security-Policy", "")
        assert "frame-ancestors 'none'" in csp and "object-src 'none'" in csp
        assert "'unsafe-inline'" not in csp and "'unsafe-eval'" not in csp
        nonce=re.search(rb'<script type="module" nonce="([A-Za-z0-9+/=]+)"',body).group(1).decode()
        assert "'nonce-"+nonce+"'" in csp
        _,body2,h2=req(other,"/")
        assert nonce.encode() not in body2 and "'nonce-"+nonce+"'" not in h2.get("Content-Security-Policy", "")

        assert req(other,"/ja2.wasm")[0]==401
        assert req(other,"/api/saves")[0]==401
        basic="Basic "+base64.b64encode(("owner:"+OWNER).encode()).decode()
        assert req(other,"/api/saves",h={"Authorization":basic})[0]==401
        assert req(other,"/api/auth/login","POST",{"username":"owner","password":OWNER},auth_headers(origin="https://evil.invalid"))[0]==403
        assert login(other,"owner","wrong-password-123")[0]==401
        code,body,h=login(owner,"owner",OWNER,True)
        assert code==200 and json.loads(body)["admin"]
        cookie=h["Set-Cookie"];assert "httponly" in cookie.lower() and "samesite=strict" in cookie.lower() and "max-age=2592000" in cookie.lower()
        assert b'sourcream-account" content="owner"' in req(owner,"/")[1]
        assert saves(owner,"owner")[0]==200
        assert req(owner,"/api/saves")[0]==409
        assert req(owner,"/api/saves/"+OLD_ID,h={"X-SourCream-Account":"owner"})[1]==OLD
        device=req(other,"/api/saves/"+OLD_ID,h={"Authorization":BEARER})
        assert device[0]==200 and device[1]==OLD
        assert req(other,"/api/devices",h={"Authorization":BEARER})[0]==401
        def create(name,password):
            code,body,_=req(owner,"/api/accounts","POST",{"username":name,"password":password},auth_headers("owner"))
            assert code==201,(code,body)
            return json.loads(body)["id"]
        aid,bid=create("Alice",ALICE),create("Bob",BOB)
        assert req(owner,"/api/accounts","POST",{"username":"ALICE","password":BOB},auth_headers("owner"))[0]==409
        assert login(alice,"Alice",ALICE)[0]==200
        assert login(bob,"Bob",BOB)[0]==200
        assert json.loads(saves(alice,aid)[1])=={"saves":[]}
        assert json.loads(saves(bob,bid)[1])=={"saves":[]}
        a,b=b"A"*512,b"B"*512
        ca,ba,_=put(alice,aid,"same.sav",a)
        cb,bb,_=put(bob,bid,"same.sav",b)
        assert ca==cb==201
        ida,idb=json.loads(ba)["save"]["id"],json.loads(bb)["save"]["id"]
        assert ida!=idb
        assert req(alice,"/api/saves/"+idb,h={"X-SourCream-Account":aid})[0]==404
        assert req(bob,"/api/saves/"+ida,h={"X-SourCream-Account":bid})[0]==404
        assert req(alice,"/api/saves/"+OLD_ID,h={"X-SourCream-Account":aid})[0]==404
        assert put(bob,aid,"cross.sav",b)[0]==409
        assert req(bob,"/api/accounts",h={"X-SourCream-Account":bid})[0]==403
        assert req(alice,"/api/devices",h={"X-SourCream-Account":aid})[0]==403
        # Authorization follows endpoint routing, not request casing or a
        # trailing slash. A non-owner must never obtain device capabilities.
        for path in ("/api/devices", "/API/DEVICES", "/Api/Devices/", "/api/DEVICES"):
            assert req(alice,path,h=auth_headers(aid))[0]==403
            assert req(alice,path,"POST",{"name":"Unauthorized fixture"},auth_headers(aid))[0]==403
            assert req(alice,path.rstrip("/")+"/"+"b"*32,"DELETE",h=auth_headers(aid))[0]==403
            assert req(owner,path,h=auth_headers("owner"))[0]==200
        for path in ("/api/saves", "/API/SAVES", "/Api/Saves/"):
            assert req(alice,path,h=auth_headers("owner"))[0]==409
            assert req(alice,path,h=auth_headers(aid))[0]==200
        for path in ("/API/DEVICES", "/Api/Devices/"):
            assert req(other,path,h={"Authorization":BEARER})[0]==401
        assert len(json.loads(req(owner,"/api/devices",h=auth_headers("owner"))[1])["devices"])==1

        assert login(alice,"Bob",BOB,expected=aid)[0]==409
        assert json.loads(saves(alice,aid)[1])["saves"][0]["id"]==ida
        # A browser upload admitted before account deactivation must not
        # write after the operator has revoked that session.
        jar=next(handler.cookiejar for handler in alice.handlers if isinstance(handler, urllib.request.HTTPCookieProcessor))
        delayed=b"Q"*512
        conn=http.client.HTTPConnection("127.0.0.1",port,timeout=10)
        try:
            conn.putrequest("PUT","/api/saves?name=revocation-fixture.sav")
            for k,v in dict(auth_headers(aid), **{"Content-Type":"application/octet-stream",
                "Content-Length":str(len(delayed)),"If-None-Match":"*",
                "X-SourCream-Save-Sha256":hashlib.sha256(delayed).hexdigest(),
                "Cookie":"; ".join(f"{cookie.name}={cookie.value}" for cookie in jar)}).items():
                conn.putheader(k,v)
            conn.endheaders();conn.send(delayed[:128]);time.sleep(.4)
            assert req(owner,"/api/accounts/"+aid,"PUT",{"active":False},auth_headers("owner"))[0]==204
            conn.send(delayed[128:]);response=conn.getresponse()
            assert response.status==401, "Revoked session completed an in-flight write"
            response.read()
        finally:conn.close()
        assert saves(alice,aid)[0]==401
        assert login(alice,"Alice",ALICE)[0]==401
        assert req(owner,"/api/accounts/"+aid,"PUT",{"active":True,"password":"new-alice-pass-123"},auth_headers("owner"))[0]==204
        assert login(alice,"Alice",ALICE)[0]==401
        assert login(alice,"Alice","new-alice-pass-123")[0]==200
        assert req(alice,"/api/saves/"+ida,h={"X-SourCream-Account":aid})[1]==a
        assert all(save["name"]!="revocation-fixture.sav" for save in json.loads(saves(alice,aid)[1])["saves"])
        assert req(alice,"/api/auth/logout","POST",h=auth_headers(aid,origin="https://evil.invalid"))[0]==403
        assert req(alice,"/api/auth/logout","POST",h=auth_headers(aid))[0]==204
        assert saves(alice,aid)[0]==401
        with sqlite3.connect(root/"state/accounts.sqlite3") as db:
            rows=db.execute("SELECT password FROM account").fetchall()
            assert len(rows)==3 and all(OWNER not in x[0] and BOB not in x[0] and "new-alice" not in x[0] for x in rows)
            assert all(len(x[0])>60 for x in rows)
        stop();start()
        assert req(owner,"/api/auth/session")[0]==200
        assert req(bob,"/api/saves/"+idb,h={"X-SourCream-Account":bid})[1]==b
        assert req(other,"/api/saves/"+OLD_ID,h={"Authorization":BEARER})[1]==OLD
        # The bootstrap password is changed by the server operator, invalidating
        # old owner cookies while preserving the original save database.
        stop();(root/"password").write_text("rotated-owner-pass-123");start()
        assert req(owner,"/api/auth/session")[0]==401
        assert login(owner,"owner","rotated-owner-pass-123")[0]==200
        assert req(owner,"/api/saves/"+OLD_ID,h={"X-SourCream-Account":"owner"})[1]==OLD
        assert req(owner,"/api/auth/revoke-all","POST",h=auth_headers("owner"))[0]==204
        assert req(owner,"/api/auth/session")[0]==401
        stop()
        env["SOURCREAM_PUBLIC_ORIGIN"]="https://example.invalid"
        start()
        assert login(owner,"owner","rotated-owner-pass-123")[0]==403
        code,_,headers=req(owner,"/api/auth/login","POST",{"username":"owner","password":"rotated-owner-pass-123"},auth_headers(origin="https://example.invalid"))
        assert code==200 and "secure" in headers["Set-Cookie"].lower() and headers["Set-Cookie"].startswith("__Host-sourcream_session=")
        print("ACCOUNT_AUTH_OK: migration, hashes, cookies, separation, admin, reset, disabled/revoked sessions, device compatibility, trusted origin")
    finally:stop()
