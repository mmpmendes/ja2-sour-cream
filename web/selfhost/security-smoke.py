"""Loopback-only synthetic regression tests for login limits and private audit."""
import concurrent.futures
import http.client
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

DLL = str(Path(sys.argv[1]).resolve())
PASS = "fixture-secret-only-123"
BAD = "fixture-incorrect-123"
NAME = "FixtureOwner"

with tempfile.TemporaryDirectory() as td:
    root = Path(td)
    for folder in ("site", "data", "state"):
        (root / folder).mkdir()
    (root / "site/index.html").write_text("<html><head></head><body>fixture</body></html>")
    for f in ("style.css", "launcher.mjs", "backup.mjs", "import.mjs", "ja2.js",
              "ja2.wasm", "ja2.data", "sync.mjs", "devices.mjs", "i18n.mjs"):
        (root / "site" / f).write_bytes(b"fixture")
    (root / "data/archive.slf").write_bytes(b"synthetic archive")
    (root / "password").write_text(PASS)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = dict(os.environ, ASPNETCORE_URLS=base, SOURCREAM_USERNAME=NAME,
        SOURCREAM_PASSWORD_FILE=str(root / "password"), SOURCREAM_WEB_ROOT=str(root / "site"),
        SOURCREAM_GAME_PATH=str(root / "data"), SOURCREAM_STATE_PATH=str(root / "state"),
        SOURCREAM_PUBLIC_ORIGIN="", SOURCREAM_LEGACY_BASIC="0", SOURCREAM_TRUSTED_CF_PROXY_IP="")
    proc = None

    def request(method, path, body=None, source="127.0.0.1", cookie=None, account=None, headers=None):
        h = {"Origin": base, "X-SourCream-Sync": "1"}
        if cookie:
            h["Cookie"] = cookie
        if account:
            h["X-SourCream-Account"] = account
        h.update(headers or {})
        if body is not None:
            h["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=12, source_address=(source, 0))
        try:
            c.request(method, path, body=body, headers=h)
            r = c.getresponse()
            return r.status, r.read(), dict(r.getheaders())
        finally:
            c.close()

    def login(user=NAME, password=BAD, **kwargs):
        return request("POST", "/api/auth/login", {"username":user, "password":password}, **kwargs)

    def start(proxy=""):
        global proc
        env["SOURCREAM_TRUSTED_CF_PROXY_IP"] = proxy
        proc = subprocess.Popen(["dotnet", DLL], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        for _ in range(100):
            try:
                if request("GET", "/healthz")[0] == 204:
                    return
            except OSError:
                pass
            if proc.poll() is not None:
                raise RuntimeError(proc.stderr.read().decode())
            time.sleep(.1)
        raise RuntimeError("startup timeout")

    def stop():
        global proc
        if proc:
            proc.terminate()
            proc.wait(timeout=10)
            proc.stderr.close()
            proc = None

    try:
        start()
        # Real, case-normalized account and an unknown name share identical
        # HTTP refusal semantics; direct clients cannot spoof IP headers.
        assert login()[0:2] == login("unknown-fixture")[0:2] == (401, b"")
        for i in range(7):
            assert login(NAME.swapcase(), headers={"CF-Connecting-IP":f"192.0.2.{i+1}",
                "X-Forwarded-For":f"198.51.100.{i+1}"})[0] == 401
        code, _, h = login(password=PASS)
        assert code == 429 and 1 <= int(h["Retry-After"]) <= 60
        # Same account, another peer: account-wide failure delays are bounded,
        # not a global lockout. Other names retain independent pair budgets.
        assert login("unrelated-fixture")[0] == 401
        code, _, h = login(password=PASS, source="127.0.0.2")
        assert code == 200
        owner = h["Set-Cookie"].split(";",1)[0]
        assert request("GET","/api/security/audit")[0] == 401
        assert request("GET","/api/security/audit",cookie=owner)[0] == 403
        assert request("GET","/api/security/audit",cookie=owner,account="owner")[0] == 200
        code,body,_ = request("POST","/api/accounts",{"username":"fixture-member","password":PASS},
            cookie=owner,account="owner")
        assert code == 201
        member=json.loads(body)["id"]
        code,_,h=login("fixture-member",PASS,source="127.0.0.3")
        assert code==200
        mc=h["Set-Cookie"].split(";",1)[0]
        assert request("GET","/api/security/audit",cookie=mc,account=member)[0]==403
        code,body,_=request("POST","/api/devices",{"name":"fixture-device"},cookie=owner,account="owner")
        assert code==201
        device=json.loads(body)
        token=device["token"]
        assert request("DELETE","/api/devices/"+device["device"]["id"],cookie=owner,account="owner")[0]==204
        assert request("PUT","/api/accounts/"+member,{"active":False},cookie=owner,account="owner")[0]==204
        assert request("GET","/api/auth/session",cookie=mc)[0]==401
        assert request("PUT","/api/accounts/"+member,{"active":True,"password":PASS},cookie=owner,account="owner")[0]==204
        assert request("POST","/api/auth/logout",cookie=owner,account="owner")[0]==204
        # Source-wide budget prevents username churn and oversized/invalid
        # bodies from evading the limit.
        for _ in range(40):
            assert request("POST","/api/auth/login",{},source="127.0.0.4")[0]==400
        assert login(source="127.0.0.4")[0]==429
        # Bounded parallel work; one source cannot consume every hash worker.
        for i in range(10):
            assert login("burst-target",source=f"127.0.0.{30+i}")[0]==401
        barrier=threading.Barrier(16)
        def burst(i):
            barrier.wait(timeout=5)
            return login("burst-target",source=f"127.0.0.{60+i}")[0]
        with concurrent.futures.ThreadPoolExecutor(16) as pool:
            codes=list(pool.map(burst,range(16)))
        assert set(codes)=={401,429},codes
        print("LOGIN_LIMITS_OK: normalized pair, source budget, untrusted headers, other peer login, bounded concurrency")
        stop()
        dbpath=root/"state/security-audit.sqlite3"
        with sqlite3.connect(dbpath) as db:
            rows=db.execute("SELECT kind,outcome,actor,target,source FROM event").fetchall()
            events={(r[0],r[1]) for r in rows}
            expected={("login","success"),("login","credentials-refused"),("login","limited"),
                ("logout","success"),("account-created","success"),("account-disabled","success"),
                ("account-enabled","success"),("account-password-changed","success"),("sessions-revoked","success"),
                ("device-registered","success"),("device-revoked","success")}
            assert expected <= events, expected-events
            assert not any(v in repr(rows) for v in (PASS,BAD,NAME,NAME.swapcase(),token,owner,mc,
                "fixture-member","fixture-device","127.0.0.1","192.0.2.1"))
            # Log identifiers remain stable across a restart; the log has
            # age and count retention even after downtime.
            target=db.execute("SELECT target FROM event WHERE kind='login' AND outcome='credentials-refused' ORDER BY id LIMIT 1").fetchone()[0]
            key=db.execute("SELECT key FROM metadata").fetchone()[0]
            db.execute("INSERT INTO event(utc,kind,outcome) VALUES(0,'fixture-expired','success')")
            db.executemany("INSERT INTO event(utc,kind,outcome) VALUES(?,?,?)",
                [(int(time.time()),"fixture-cap","success")]*10010)
        start("127.0.0.1")
        # A configured connector may supply exactly one valid CF address; a
        # different socket peer still cannot influence its source with headers.
        for i in range(8):
            assert login(headers={"CF-Connecting-IP":"192.0.2.10"})[0]==401
        assert login(password=PASS,headers={"CF-Connecting-IP":"192.0.2.10"})[0]==429
        assert login(password=PASS,headers={"CF-Connecting-IP":"192.0.2.11"})[0]==200
        for i in range(8):
            assert login(source="127.0.0.2",headers={"CF-Connecting-IP":f"192.0.2.{20+i}"})[0]==401
        assert login(password=PASS,source="127.0.0.2",headers={"CF-Connecting-IP":"192.0.2.90"})[0]==429
        # A trusted IPv6 source uses its /64 rather than one address per request.
        for i in range(8):
            assert login("ipv6-target",headers={"CF-Connecting-IP":f"2001:db8:0:1::{i+1}"})[0]==401
        code,_,h=login("ipv6-target",headers={"CF-Connecting-IP":"2001:db8:0:1::a"})
        assert code==429 and 1 <= int(h["Retry-After"]) <= 60
        # Expiry must work without restart; test by honoring Retry-After.
        code,_,h=login(password=PASS,headers={"CF-Connecting-IP":"192.0.2.10"})
        assert code==429
        time.sleep(int(h["Retry-After"])+.1)
        assert login(password=PASS,headers={"CF-Connecting-IP":"192.0.2.10"})[0]==200
        stop()
        with sqlite3.connect(dbpath) as db:
            assert db.execute("SELECT count(*) FROM event").fetchone()[0] == 10000
            assert db.execute("SELECT count(*) FROM event WHERE utc=0").fetchone()[0] == 0
            assert db.execute("SELECT key FROM metadata").fetchone()[0] == key
            assert db.execute("SELECT count(*) FROM event WHERE kind='login' AND outcome='credentials-refused' AND target=?", (target,)).fetchone()[0] > 0
        print("AUDIT_OK: private admin API, login/account/session/device events, redaction, persistence, retention, trusted proxy")
    finally:
        stop()
