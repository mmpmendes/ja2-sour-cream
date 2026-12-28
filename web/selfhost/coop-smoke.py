"""Isolated API and optional real Chrome lobby integration, no game data/saves."""
import concurrent.futures, hashlib, http.cookiejar, json, os, shutil, socket, sqlite3, subprocess, sys, tempfile, time, uuid
from pathlib import Path
from urllib.request import build_opener, HTTPCookieProcessor, Request, urlopen
from urllib.error import HTTPError

dll=Path(sys.argv[1]).resolve()
password=os.environ.get("SC13_QA_PASSWORD") or __import__("secrets").token_urlsafe(24)
with tempfile.TemporaryDirectory(prefix="sc13-lobby-qa-") as tmp:
    root=Path(tmp)
    for n in ("site","state","data"): (root/n).mkdir()
    for f in (Path(__file__).parent.parent/"launcher").iterdir(): shutil.copy(f,root/"site")
    for f in ("ja2.js","ja2.wasm","ja2.data"): (root/"site"/f).write_bytes(b"fixture")
    (root/"data/fixture.slf").write_bytes(b"fixture")
    (root/"pass").write_text(password)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0)); port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    env=dict(os.environ,ASPNETCORE_URLS=base,SOURCREAM_USERNAME="owner",
             SOURCREAM_PASSWORD_FILE=str(root/"pass"),SOURCREAM_WEB_ROOT=str(root/"site"),
             SOURCREAM_GAME_PATH=str(root/"data"),SOURCREAM_STATE_PATH=str(root/"state"),
             SOURCREAM_PUBLIC_ORIGIN="",SOURCREAM_LEGACY_BASIC="0",SOURCREAM_COOP_LOBBY="0")
    native=os.environ.get("SOURCREAM_COOP_NATIVE_PROOF")
    if native:
        env["SOURCREAM_GAME_PATH"]=str(Path(os.environ["SOURCREAM_COOP_ENGINE_GAME_ROOT"])/"data")
    proc=None
    def start(enabled):
        global proc
        env["SOURCREAM_COOP_LOBBY"]="1" if enabled else "0"
        proc=subprocess.Popen(["dotnet",str(dll)],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        for _ in range(100):
            try:
                if urlopen(base+"/healthz",timeout=1).status==204:return
            except OSError:pass
            if proc.poll() is not None:raise RuntimeError(proc.stderr.read().decode())
            time.sleep(.1)
        raise RuntimeError("Start timeout")
    def stop():
        global proc
        if proc:
            proc.terminate();proc.wait(timeout=10);proc.stderr.close();proc=None
    def browser():return build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def req(client,path,body=None,account=None,origin=None,headers=None,method=None):
        h={"X-SourCream-Sync":"1","Origin":origin or base,**(headers or {})}
        if account:h["X-SourCream-Account"]=account
        raw=None
        if body is not None:h["Content-Type"]="application/json";raw=json.dumps(body).encode()
        request=Request(base+path,data=raw,headers=h,method=method)
        try:
            with client.open(request,timeout=90 if path.endswith(("/bootstrap","/imp-schema","/draft")) else 10) as r: return r.status,r.read()
        except HTTPError as e:return e.code,e.read()
    def login(c,name):
        code,raw=req(c,"/api/auth/login",{"username":name,"password":password})
        assert code==200,(name,code,raw);return json.loads(raw)["id"]
    def create_account(owner,name):
        code,raw=req(owner,"/api/accounts",{"username":name,"password":password},"owner")
        assert code==201,(code,raw);return json.loads(raw)["id"]
    route="/api/coop/campaigns"
    def co(c,a,body=None,suffix="",origin=None):
        if suffix and body is not None and "requestId" not in body: body={**body,"requestId":uuid.uuid4().hex}
        code,raw=req(c,route+suffix,body,a,origin)
        try:
            value=json.loads(raw)
            if not suffix and body is None and code==200:
                assert value.pop("impCreation")==bool(native)
                assert value.pop("initialEconomy")==bool(native and os.environ.get("SOURCREAM_COOP_M2_INITIAL_ECONOMY")=="1")
                assert value.pop("sessionProof")==bool(native and os.environ.get("SOURCREAM_COOP_SESSION_PROOF")=="1")
                assert value.pop("replicaProof")==bool(native and os.environ.get("SOURCREAM_COOP_SESSION_PROOF")=="1" and os.environ.get("SOURCREAM_COOP_PROJECTION_PROOF")=="1")
            return code,value
        except (ValueError,TypeError):return code,raw
    def check(code,expected):
        assert code==expected,(code,expected)
    owner,alice,bob,other=browser(),browser(),browser(),browser()
    try:
        start(False)
        login(owner,"owner")
        check(req(owner,"/coop")[0],404)
        assert b'class="game-modes"' not in req(owner,"/")[1]
        assert not (root/"state/coop-lobby.sqlite3").exists()
        aid=create_account(owner,"Alice");bid=create_account(owner,"Bob")
        stop();start(True)
        assert b'class="game-modes"' in req(owner,"/")[1]
        assert b'href="/coop"' in req(owner,"/")[1]
        assert b'id="play"' in req(owner,"/")[1]
        check(req(other,"/coop")[0],401)
        check(req(other,route)[0],401)
        assert login(alice,"Alice")==aid and login(bob,"Bob")==bid
        check(co(alice,aid)[0],200)
        assert co(alice,aid)[1]=={"campaigns":[]}
        form={"name":"Operation QA","requestId":"1"*32}
        check(co(owner,"owner",form,origin="https://evil.invalid")[0],403)
        check(co(owner,aid,form)[0],403)
        check(co(owner,"owner",{**form,"creator":aid})[0],400)
        code,view=co(owner,"owner",form);check(code,201)
        cid=view["id"];p="/"+cid
        assert view["capacity"]==2 and view["members"][0]["slot"]==1 and not view["locked"]
        check(co(owner,"owner",form)[0],200)
        check(co(owner,"owner",{**form,"name":"different"})[0],409)
        if os.environ.get("SOURCREAM_COOP_M2_INITIAL_ECONOMY")=="1":
            assert view["commonPercent"]==25
            check(co(owner,"owner",{**form,"commonPercent":25})[0],200)
            check(co(owner,"owner",{**form,"commonPercent":40})[0],409)
            check(co(owner,"owner",{**form,"requestId":"2"*32,"commonPercent":101})[0],400)
            check(co(owner,"owner",{"ready":True,"commonPercent":40},p+"/ready")[0],400)
        else:
            assert "commonPercent" not in view
            check(co(owner,"owner",{**form,"commonPercent":25})[0],400)

        check(co(bob,bid,{"ready":True},p+"/ready")[0],404)
        check(co(owner,"owner",{},p+"/lock")[0],409)
        # Separate concurrent requests compete for the same remaining slot.
        second=browser();login(second,"owner")
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            jobs=[pool.submit(co,client,"owner",{"username":name},p+"/invite") for client,name in [(owner,"Alice"),(second,"Bob")]]
            results=[j.result()[0] for j in jobs]
        assert sorted(results)==[200,409],results
        chosen,chosenId,loser,loserId,chosenName=(alice,aid,bob,bid,"Alice") if results[0]==200 else (bob,bid,alice,aid,"Bob")
        assert co(loser,loserId)[1]=={"campaigns":[]}
        check(co(loser,loserId,{},p+"/accept")[0],404)
        check(co(chosen,chosenId,{"ready":True},p+"/ready")[0],409)
        check(co(chosen,chosenId,{"username":"owner"},p+"/invite")[0],403)
        check(co(owner,"owner",{"username":chosenName},p+"/withdraw")[0],200)
        assert co(chosen,chosenId)[1]=={"campaigns":[]}
        check(co(owner,"owner",{"username":chosenName},p+"/invite")[0],200)
        check(co(chosen,chosenId,{},p+"/decline")[0],204)
        check(co(owner,"owner",{"username":chosenName},p+"/invite")[0],200)
        check(co(chosen,chosenId,{},p+"/accept")[0],200)
        check(co(chosen,chosenId,{},p+"/accept")[0],200)
        check(co(chosen,chosenId,{},p+"/lock")[0],403)
        check(co(owner,"owner",{},p+"/lock")[0],409)
        check(co(owner,"owner",{"ready":True},p+"/ready")[0],200)
        ready_id=uuid.uuid4().hex
        check(co(chosen,chosenId,{"ready":True,"requestId":ready_id},p+"/ready")[0],200)
        check(co(chosen,chosenId,{"ready":False},p+"/ready")[0],200)
        stop();start(True)
        code,old=co(chosen,chosenId,{"ready":True,"requestId":ready_id},p+"/ready")
        check(code,200)
        assert next(m for m in old["members"] if m["isYou"])["status"]=="joined"
        check(co(chosen,chosenId,{"ready":False,"requestId":ready_id},p+"/ready")[0],409)
        check(co(owner,"owner",{},p+"/lock")[0],409)
        check(co(chosen,chosenId,{"ready":True},p+"/ready")[0],200)
        code,locked=co(owner,"owner",{},p+"/lock");check(code,200)
        assert locked["locked"] and all(m["status"]=="ready" for m in locked["members"])
        check(co(owner,"owner",{"username":"not-a-member"},p+"/invite")[0],409)
        check(co(chosen,chosenId,{"ready":False},p+"/ready")[0],409)
        assert co(owner,"owner",{},p+"/lock")[1]==locked
        # Co-op state never enters the existing personal save API.
        assert json.loads(req(owner,"/api/saves",account="owner")[1])=={"saves":[]}
        assert json.loads(req(chosen,"/api/saves",account=chosenId)[1])=={"saves":[]}
        stop();start(True)
        assert co(owner,"owner")[1]=={"campaigns":[locked]}
        assert co(chosen,chosenId)[1]["campaigns"][0]["locked"]
        assert co(loser,loserId)[1]=={"campaigns":[]}
        check(req(chosen,"/api/auth/logout",{},chosenId)[0],204)
        check(co(chosen,chosenId)[0],401)
        print("PASS API: opt-in, mode choice, auth, origin, isolation, races, retries, fixed roster, restart, personal saves")
        if native:
            # Account-scoped drafts; no client-supplied profile IDs.
            login(chosen,chosenName)
            schemaRoute=route+p+"/imp-schema"
            check(req(loser,schemaRoute,account=loserId)[0],404)
            check(req(other,schemaRoute)[0],401)
            code,raw=req(owner,schemaRoute,account="owner");check(code,200)
            schema=json.loads(raw)
            assert schema["budget"]==590 and schema["cost"]==3000
            assert len(schema["genders"])==2 and all(len(g["questions"])==16 and g["portraitCount"]==8 and g["voiceCount"]==3 for g in schema["genders"])
            assert schema["genders"][0]["questions"][0]!=schema["genders"][1]["questions"][0]
            assetRoute=route+p+"/imp-asset/1/portrait/0"
            code,raw=req(owner,assetRoute,account="owner");check(code,200);assert raw[:2]==b"BM"
            check(req(loser,assetRoute,account=loserId)[0],404)
            check(req(owner,route+p+"/imp-asset/1/portrait/99",account="owner")[0],404)
            code,raw=req(chosen,route+p+"/imp-asset/0/voice/0",account=chosenId);check(code,200);assert raw[:4]==b"RIFF" and raw[20:22]==b"\x01\x00"
            draft1={"full":"Álvaro QA","nick":"Álvaro","male":True,"portrait":0,"voice":0,
                "stats":[55,75,55,55,55,55,75,55,55,55],"answers":[0,0,0,0,1,1,0,0,1,0,1,0,1,1,0,0]}
            draft2={"full":"Brávo QA","nick":"Brávo","male":False,"portrait":0,"voice":0,
                "stats":[60,65,55,55,55,55,70,60,55,55],"answers":[5,3,3,1,2,3,1,2,2,1,3,1,0,1,1,0]}
            dr=route+p+"/draft"; boot=route+p+"/bootstrap"; ck=route+p+"/checkpoint"
            check(req(loser,dr,draft1,loserId,method="PUT")[0],404)
            check(req(owner,dr,{**draft1,"stats":[85]*10},"owner",method="PUT")[0],400)
            check(req(owner,dr,{**draft1,"profile":52},"owner",method="PUT")[0],400)
            check(req(owner,dr,{**draft1,"portrait":8},"owner",method="PUT")[0],400)
            check(req(owner,dr,draft1,"owner",method="PUT")[0],204)
            assert json.loads(req(chosen,dr,account=chosenId)[1])=={"draft":None,"readyCount":1}
            check(req(owner,boot,account="owner",method="POST")[0],409)
            check(req(chosen,dr,draft2,chosenId,method="PUT")[0],204)
            check(req(chosen,boot,account=chosenId,method="POST")[0],403)
            with concurrent.futures.ThreadPoolExecutor(2) as pool:
                jobs=[pool.submit(req,c,boot,account="owner",method="POST") for c in (owner,second)]
                answers=[j.result()[0] for j in jobs]
            assert sorted(answers)==[200,409],answers
            a=json.loads(req(owner,ck,account="owner")[1]);b=json.loads(req(chosen,ck,account=chosenId)[1])
            assert a["status"]==b["status"]=="checkpoint" and a["hash"]==b["hash"] and a["profile"]!=b["profile"]
            assert set(a)==set(b)=={"status","hash","profile"}
            check(req(loser,ck,account=loserId)[0],404)
            initial=route+p+"/initial-economy"
            if os.environ.get("SOURCREAM_COOP_M2_INITIAL_ECONOMY")=="1":
                ea=json.loads(req(owner,initial,account="owner")[1])
                eb=json.loads(req(chosen,initial,account=chosenId)[1])
                assert ea=={"kind":"initial-only","baseCash":45000,"impCost":3000,"gross":48000,"commonPercent":25,
                            "treasury":10500,"checkpointHash":a["hash"],"personal":15750,"impProfile":a["profile"]},ea
                assert eb=={**ea,"impProfile":b["profile"]},eb
                check(req(loser,initial,account=loserId)[0],404)
                check(req(owner,initial,account=chosenId)[0],403)
            else: check(req(owner,initial,account="owner")[0],404)

            if os.environ.get("SOURCREAM_COOP_SESSION_PROOF")=="1":
                sr=route+p+"/session"
                check(req(loser,sr,account=loserId)[0],404)
                check(req(owner,sr,account="owner",origin="https://evil.invalid")[0],403)
                check(req(other,sr)[0],401)
                check(req(owner,sr,account="owner")[0],400)

            check(req(owner,dr,draft1,"owner",method="PUT")[0],409)
            before=a
            stop();start(True)
            assert json.loads(req(owner,ck,account="owner")[1])==before
            check(req(owner,boot,account="owner",method="POST")[0],200)
            if os.environ.get("SOURCREAM_COOP_M2_INITIAL_ECONOMY")=="1":
                assert json.loads(req(owner,initial,account="owner")[1])==ea
                assert json.loads(req(chosen,initial,account=chosenId)[1])==eb
                print("PASS M2 initial allocation: native gross 48000, 2 IMP debits, treasury 10500, private 15750 each; restart and retry")
            with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                row=db.execute("SELECT checkpoint,hash,profile_map FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()
                assert hashlib.sha256(row[0]).hexdigest()==row[1]==a["hash"]
                assert {m["account"]:m["profile"] for m in json.loads(row[2])}=={"owner":a["profile"],chosenId:b["profile"]}
                if os.environ.get("SOURCREAM_COOP_M2_INITIAL_ECONOMY")=="1":
                    receipt=db.execute("SELECT code,profile,amount,aggregate_after FROM coop_initial_finance_receipt WHERE campaign_id=? ORDER BY ordinal",(cid,)).fetchall()
                    assert receipt==[(1,0,3000,48000),(7,a["profile"],-3000,45000),(7,b["profile"],-3000,42000)],receipt
                    print("PASS M2 native finance receipt: additional IMP funding and each original IMP debit attributed, persisted once")
                    attempt=db.execute("SELECT attempt FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]
                    reload=root/"native-economy-reload"
                    home=reload/"home";save_dir=home/".ja2/SavedGames";save_dir.mkdir(parents=True)
                    ipc=reload/"ipc";ipc.mkdir()
                    (save_dir/"CoopInitial.sav").write_bytes(row[0])
                    shutil.copy(root/"state"/("bootstrap-proof-"+attempt)/"ipc/drafts",ipc/"drafts")
                    env_reload={"PATH":"/usr/bin:/bin","HOME":str(home),"SC13_BOOTSTRAP_PROOF_DIR":str(ipc),
                                "SC13_BOOTSTRAP_RELOAD":"1","SDL_VIDEODRIVER":"dummy","SDL_RENDER_DRIVER":"software",
                                "SDL_AUDIODRIVER":"dummy"}
                    subprocess.run([native,"-gamedir",os.environ["SOURCREAM_COOP_ENGINE_GAME_ROOT"],"-window","-nosound"],
                                   cwd=Path(native).parent,env=env_reload,stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL,timeout=75,check=True)
                    result=(ipc/"result").read_text().splitlines()
                    assert result[0].startswith("count=2 balance=42000 daymin="),result
                    assert hashlib.sha256((save_dir/"CoopInitial.sav").read_bytes()).hexdigest()==a["hash"]
                    print("PASS M2 native independent checkpoint reload: original engine balance 42000, unchanged save hash")

            assert json.loads(req(owner,"/api/saves",account="owner")[1])=={"saves":[]}
            print(f"PASS real native worker: fresh campaign checkpoint, profiles {a['profile']}/{b['profile']}, account ownership, concurrent/retry/restart, no personal saves")
        if os.environ.get("CHROMIUM_EXECUTABLE"):
            subprocess.run(["node",str(Path(__file__).parent/"coop-browser-smoke.cjs"),base,password,"session" if native and os.environ.get("SOURCREAM_COOP_SESSION_PROOF")=="1" else "native" if native else "lobby"],check=True)
            if native and os.environ.get("SOURCREAM_COOP_SESSION_PROOF")=="1":
                # The browser scenario disconnected during the original, unsafe
                # arrival; no new native checkpoint may be falsely committed.
                with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                    browser_cid=db.execute("SELECT id FROM campaign WHERE name='Browser QA'").fetchone()[0]
                    epoch,generation,dirty,hash0=db.execute("SELECT epoch,generation,dirty,hash FROM session_runtime WHERE campaign_id=?",(browser_cid,)).fetchone()
                    assert epoch==1 and generation==0 and dirty==1
                    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(browser_cid,)).fetchone()[0]==hash0
                # Only this disposable process is killed. Wait for the native
                # watchdog proof to release the orphan's independent OS lock.
                proc.kill();proc.wait(timeout=10);proc.stderr.close();proc=None
                time.sleep(13)
                start(True)
                runner=str(Path(__file__).parent/"coop-session-restart.cjs")
                subprocess.run(["node",runner,base,password,"recovery","Alice","Browser QA","2","0"],check=True)
                stop()
                with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(browser_cid,)).fetchone()==(2,0,hash0)
                fixture_path=os.environ.get("SOURCREAM_COOP_STABLE_QA_SAVE")
                if fixture_path:
                    # Deliberately separate disposable post-creation fixture:
                    # verifies supervisor autosave transport, not playable co-op.
                    fixture=Path(fixture_path).read_bytes()
                    fhash=hashlib.sha256(fixture).hexdigest()
                    assert fhash=="7ce2c301c7f9d0ad7becc842b20290862969fe15c5a4b736b95d12eb503ac607"
                    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                        db.execute("INSERT INTO session_runtime(campaign_id,epoch,generation,hash,checkpoint,dirty) VALUES(?,0,0,?,?,0)",(cid,fhash,fixture))
                    start(True)
                    subprocess.run(["node",runner,base,password,"stable",chosenName,"Operation QA","1","0"],check=True)
                    stop()
                    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                        row=db.execute("SELECT epoch,generation,world,hash,checkpoint,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
                        assert row[0:2]==(1,1) and row[2] is not None and hashlib.sha256(row[4]).hexdigest()==row[3] and row[5]==0
                    start(True)
                    subprocess.run(["node",runner,base,password,"stable-restart",chosenName,"Operation QA","2","1"],check=True)
                    stop()
                    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
                        assert db.execute("SELECT epoch,generation,world,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,1,row[2],row[3])
                    print("PASS transactional autosave/restart on isolated stable fixture; earlier bootstrap and original fixture preserved")
    finally:stop()
