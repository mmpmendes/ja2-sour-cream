"""Loopback-only tactic fixture: real engine, two authenticated WASM viewers."""
import hashlib,http.cookiejar,json,os,shutil,signal,socket,sqlite3,subprocess,sys,tempfile,time,uuid,shlex
from pathlib import Path
from urllib.request import build_opener,HTTPCookieProcessor,Request,urlopen
from urllib.error import HTTPError
dll,wasm,fixture,game,artifacts=map(lambda x:Path(x).resolve(),sys.argv[1:])
artifacts.mkdir(parents=True,exist_ok=True)
password=os.environ.get("SC13_QA_PASSWORD") or __import__("secrets").token_urlsafe(24)
before=hashlib.sha256(fixture.read_bytes()).hexdigest()
# Only isolated integrated QA state created by this runner. SQLite's backup
# API snapshots the durable authority and test accounts consistently. Never
# import an arbitrary user save or production DB into this path.
QA_DATABASES=("accounts.sqlite3","coop-lobby.sqlite3","security-audit.sqlite3")
def integrated_export(state,artifact,cid):
 out=artifact/"integrated-state";out.mkdir(mode=0o700,exist_ok=False)
 with sqlite3.connect(state/"coop-lobby.sqlite3") as db:
  epoch,gen,digest,dirty,world=db.execute("SELECT epoch,generation,hash,dirty,world FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
  assert dirty==0 and len(digest)==64
 hashes={}
 for name in QA_DATABASES:
  source=state/name
  assert source.is_file() and not source.is_symlink()
  with sqlite3.connect(source) as src,sqlite3.connect(out/name) as dst:src.backup(dst)
  os.chmod(out/name,0o600);hashes[name]=hashlib.sha256((out/name).read_bytes()).hexdigest()
 manifest={"kind":"sc13-isolated-integrated-qa-v1","cid":cid,"epoch":epoch,"generation":gen,"hash":digest,"world":world,"databases":hashes}
 (out/"manifest.json").write_text(json.dumps(manifest));return manifest
def integrated_import(path,state):
 source=Path(path).absolute();assert source.name=="integrated-state" and source.resolve()==source and not source.is_symlink()
 assert source.parent.name.startswith(("m3-integrated-","m2-m3-integrated-","m2-manual-saves-","m2-manual-archive."))
 manifest_path=source/"manifest.json";assert not manifest_path.is_symlink()
 m=json.loads(manifest_path.read_text());assert m["kind"]=="sc13-isolated-integrated-qa-v1" and set(m["databases"] )==set(QA_DATABASES)
 assert len(m["cid"])==32 and all(ch in "0123456789abcdef" for ch in m["cid"])
 for name,digest in m["databases"].items():
  f=source/name;assert f.is_file() and not f.is_symlink() and hashlib.sha256(f.read_bytes()).hexdigest()==digest;shutil.copyfile(f,state/name)
 with sqlite3.connect(state/"coop-lobby.sqlite3") as db:
  row=db.execute("SELECT epoch,generation,hash,dirty,world,checkpoint FROM session_runtime WHERE campaign_id=?",(m["cid"],)).fetchone()
  assert row[:5]==(m["epoch"],m["generation"],m["hash"],0,m["world"]) and hashlib.sha256(row[5]).hexdigest()==m["hash"]
 return m
with tempfile.TemporaryDirectory(prefix="sc13-projection-qa-") as tmp:
 root=Path(tmp)
 for folder in ("site","state"): (root/folder).mkdir()
 resume_path=os.getenv("SOURCREAM_COOP_INTEGRATED_RESUME_STATE","")
 resume=integrated_import(resume_path,root/"state") if resume_path else None
 handoff_path=os.getenv("SOURCREAM_COOP_HANDOFF_VERIFY_STATE","")
 handoff=None
 if handoff_path:
  source=Path(handoff_path).absolute();assert not resume and source.name=="verified-normal-state" and source.parent.name.startswith("m2-parallel-team-roundtrip.") and source.resolve()==source and not source.is_symlink()
  handoff=json.loads((source/"manifest.json").read_text());assert handoff["kind"]=="sc13-disposable-normal-handoff-qa-v1" and handoff["epoch"]==3 and handoff["generation"]==2 and handoff["world"]==111900 and set(handoff["databases"])==set(QA_DATABASES)
  assert handoff["expected"]==[[40,13,2,17055],[41,13,3,16565]]
  for name,digest in handoff["databases"].items():
   f=source/name;assert f.is_file() and not f.is_symlink() and hashlib.sha256(f.read_bytes()).hexdigest()==digest;shutil.copyfile(f,root/"state"/name)
  with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
   row=db.execute("SELECT epoch,generation,hash,dirty,world,checkpoint FROM session_runtime WHERE campaign_id=?",(handoff["cid"],)).fetchone();assert row[:5]==(3,2,handoff["hash"],0,111900) and hashlib.sha256(row[5]).hexdigest()==handoff["hash"]
  password=(source/"qa-pass").read_text()
 medical_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_MEDICAL_TREATMENT_QA")=="1"
 if medical_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-medics-arrivals-resume.")
 repair_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_REPAIR_QA")=="1"
 if repair_fixture:assert resume and Path(resume_path).parent.name=="m3-integrated-medics-arrivals-resume.W8Aqjs" and resume["generation"]==538 and resume["hash"]=="196e412e54c8c3e2bdcfb10d0442fbf3505e27d1217b03b1d52d7f58a0a3e2c7" and not medical_fixture and os.getenv("SOURCREAM_COOP_INTEGRATED_POSTBATTLE_CASE")=="1"
 group_training_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_GROUP_TRAINING_QA")=="1"
 training_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_SELF_TRAINING_QA")=="1" or group_training_fixture
 if training_fixture:assert resume and Path(resume_path).parent.name=="m3-integrated-medics-arrivals-resume.W8Aqjs" and resume["generation"]==538 and resume["hash"]=="196e412e54c8c3e2bdcfb10d0442fbf3505e27d1217b03b1d52d7f58a0a3e2c7" and not (medical_fixture or repair_fixture) and os.getenv("SOURCREAM_COOP_INTEGRATED_POSTBATTLE_CASE")=="1"


 vehicle_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_VEHICLE_QA")=="1"
 if vehicle_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-medics-arrivals-resume.") and not medical_fixture
 payroll_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_PAYROLL_QA")=="1"
 if payroll_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-medics-arrivals-resume.") and not medical_fixture and not vehicle_fixture
 interrupt_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_INTERRUPT_QA")=="1"
 if interrupt_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-five-continue.") and resume["generation"]==44 and not (medical_fixture or payroll_fixture or vehicle_fixture)
 door_action_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_DOOR_ACTION_QA")=="1"
 door_fixture=door_action_fixture or os.getenv("SOURCREAM_COOP_INTEGRATED_DOOR_VIEW_QA")=="1"
 if door_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-realtime-wait-series.") and resume["generation"]==141 and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture)
 room_motion_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_ROOM_MOTION_CASE")=="1"
 if room_motion_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-guided-screen.") and resume["generation"]==172 and os.getenv("SOURCREAM_COOP_INTEGRATED_TEAM_TURNS_CASE")=="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_GUIDED_SCREEN")=="1" and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture)
 room_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_ROOM_VIEW_CASE")=="1"
 if room_fixture:assert resume and ((Path(resume_path).parent.name.startswith("m3-integrated-guided-house.") and resume["generation"]==178) or (Path(resume_path).parent.name.startswith("m3-integrated-guided-doorway.") and resume["generation"]==181)) and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture)
 visible_contact_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_VISIBLE_CONTACT_QA")=="1"
 if visible_contact_fixture:assert resume and Path(resume_path).parent.name.startswith("m3-integrated-visible-loot-house.") and resume["generation"]==190 and os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_CASE")=="1" and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture or room_fixture or room_motion_fixture)
 team_control_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_TEAM_CONTROL_QA","")
 if team_control_fixture:assert team_control_fixture in ("cancel","disconnect") and resume and Path(resume_path).parent.name.startswith("m3-integrated-team-movement.") and resume["generation"]==207 and os.getenv("SOURCREAM_COOP_INTEGRATED_TEAM_TURNS_CASE")=="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_GUIDED_SCREEN")=="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_GUIDED_STEPS")=="1" and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture or room_fixture or room_motion_fixture or visible_contact_fixture)
 ai_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_AI_ACTIVITY_QA")=="1"
 if ai_fixture:assert resume and ((Path(resume_path).parent.name.startswith("m3-integrated-static-door-projection.") and resume["generation"]==166) or (Path(resume_path).parent.name=="m3-integrated-guided-south.F2Bpnq" and resume["generation"]==253 and resume["hash"]=="f0723fc3ee6f4c306dcc44d0b96f9e889074437f6f4ba79d2a545ef26ddf33b3")) and os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_CASE")=="1" and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture)
 sight_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_SIGHT_ACTIVITY_QA")=="1"
 if sight_fixture:assert resume and Path(resume_path).parent.name=="m3-integrated-guided-auto-west.RS5jUy" and resume["generation"]==309 and resume["hash"]=="d150d7207e38e1d24da999c94ccb847feadb044a759d7fc0d1502eeb72b34ab9" and os.getenv("SOURCREAM_COOP_INTEGRATED_TEAM_TURNS_CASE")=="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_ONLY")=="1" and not (medical_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture or room_fixture or room_motion_fixture or visible_contact_fixture or team_control_fixture or ai_fixture)
 noise_fixture=os.getenv("SOURCREAM_COOP_INTEGRATED_ORIGINAL_NOISE_QA")=="1"
 if noise_fixture:assert resume and Path(resume_path).parent.name=="m3-integrated-guided-new-areas-retry.EtkhZs" and resume["generation"]==327 and resume["hash"]=="0093862ac5fc4c2cc11a0fc4a792abf169bbfcebe1c205927f3880ded3ce94b2" and os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_CASE")=="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_REPEATS")=="1" and not (medical_fixture or repair_fixture or payroll_fixture or vehicle_fixture or interrupt_fixture or door_fixture or room_fixture or room_motion_fixture or visible_contact_fixture or team_control_fixture or ai_fixture or sight_fixture)
 optimized_imps=os.getenv("SOURCREAM_COOP_INTEGRATED_OPTIMIZED_IMPS")=="1"
 if optimized_imps:assert not resume and os.getenv("SOURCREAM_COOP_INTEGRATED_CASE")=="1"
 prearrival_only=os.getenv("SOURCREAM_COOP_INTEGRATED_PREARRIVAL_ONLY")=="1"
 if prearrival_only:assert optimized_imps and os.getenv("SOURCREAM_COOP_INTEGRATED_OPEN_SAVE")=="1"
 integrity_case=os.getenv("SOURCREAM_COOP_INTEGRATED_MANUAL_INTEGRITY_CASE")=="1"
 if integrity_case:
  # Explicit QA fault injection only into the freshly cloned disposable
  # database, after verifying the source manifest. Never export this copy.
  assert resume and Path(resume_path).parent.name.startswith("m2-manual-archive.")
  with sqlite3.connect(root/"state"/"coop-lobby.sqlite3") as db:
   first=db.execute("SELECT save_id,payload FROM coop_manual_save WHERE campaign_id=? AND kind='manual'",(resume["cid"],)).fetchone()
   second=db.execute("SELECT save_id,checkpoint FROM coop_manual_save WHERE campaign_id=? AND kind='archive' ORDER BY generation LIMIT 1",(resume["cid"],)).fetchone()
   assert first and second and first[0]!=second[0]
   for col,(key,blob) in zip(("payload","checkpoint"),(first,second)):
    damaged=bytearray(blob);damaged[len(damaged)//2]^=1
    db.execute(f"UPDATE coop_manual_save SET {col}=? WHERE campaign_id=? AND save_id=?",(bytes(damaged),resume["cid"],key))
  (artifacts/"corrupted-targets.json").write_text(json.dumps([first[0],second[0]]))

 for f in (Path(__file__).parent.parent/"launcher").iterdir():shutil.copy(f,root/"site")
 for f in ("ja2.js","ja2.wasm","ja2.data"):shutil.copy(wasm/f,root/"site"/f)
 (root/"pass").write_text(password)
 with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
 base=f"http://127.0.0.1:{port}"
 env=dict(os.environ,ASPNETCORE_URLS=base,SOURCREAM_USERNAME="owner",SOURCREAM_PASSWORD_FILE=str(root/"pass"),SOURCREAM_WEB_ROOT=str(root/"site"),
          SOURCREAM_GAME_PATH=str(game/"data"),SOURCREAM_STATE_PATH=str(root/"state"),SOURCREAM_PUBLIC_ORIGIN="",SOURCREAM_LEGACY_BASIC="0",
          SOURCREAM_COOP_LOBBY="1",SOURCREAM_COOP_SESSION_PROOF="1",SOURCREAM_COOP_PROJECTION_PROOF="1",
          SOURCREAM_COOP_ENGINE_GAME_ROOT=str(game))
 if os.getenv("SC13_ORIGINAL_COVER_CASE")=="1":
  assert resume and os.getenv("SOURCREAM_COOP_INTEGRATED_LAYOUT_CASE")=="1"
  # This is a discarded, earlier encounter copy. Never export its save.
  assert Path(resume_path).parent.name=="m3-integrated-guided-original-drassen-b13-airport-observe.KiITzw"
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-original-cover-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_ORIGINAL_COVER_PATH="+shlex.quote(str(artifacts))+"\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if os.getenv("SC13_VIRTUAL_SIGHT_CASE")=="1":
  assert resume and os.getenv("SOURCREAM_COOP_INTEGRATED_LAYOUT_CASE")=="1"
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-virtual-sight-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_VIRTUAL_SIGHT_PATH="+shlex.quote(str(artifacts))+"\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if medical_fixture or repair_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-medical-native-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_DEPARTURE=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if payroll_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-payroll-native-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_PAYROLL=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if vehicle_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-vehicle-native-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_VEHICLE=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if interrupt_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-interrupt-native-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_INTERRUPT=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if door_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-door-view-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_DOOR_VIEW=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if visible_contact_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-visible-contact-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_VISIBLE_CONTACTS=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if ai_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-ai-activity-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_AI_ACTIVITY=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+" \"$@\"\n")
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if sight_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-sight-activity-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_SIGHT_ACTIVITY=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if noise_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-original-noise-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_ORIGINAL_NOISE=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if group_training_fixture:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-group-training-launcher"
  launcher.write_text("#!/bin/sh\nexport SC13_SESSION_QA_GROUP_TRAINING=1\ncd "+shlex.quote(str(engine.parent))+"\nexec "+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 if optimized_imps:
  engine=Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve()
  assert engine.is_file() and engine.name=="ja2"
  launcher=root/"qa-imp-native-launcher"
  launcher.write_text("#!/bin/sh\ncd "+shlex.quote(str(engine.parent))+"\n"+
   'if [ -n "$SC13_BOOTSTRAP_PROOF_DIR" ] && [ -f "$SC13_BOOTSTRAP_PROOF_DIR/drafts" ]; then\n'+
   "export SC13_BOOTSTRAP_QA_TRAITS=1\n"+shlex.quote(str(engine))+' "$@"\nresult=$?\n'+
   'if [ "$result" = 0 ] && [ -f "$SC13_BOOTSTRAP_PROOF_DIR/qa-imp-traits" ]; then cp "$SC13_BOOTSTRAP_PROOF_DIR/qa-imp-traits" '+shlex.quote(str(artifacts/"qa-imp-traits"))+'; fi\nexit "$result"\nfi\nexec '+shlex.quote(str(engine))+' "$@"\n')
  launcher.chmod(0o700);env["SOURCREAM_COOP_NATIVE_PROOF"]=str(launcher)
 proc=None;log=None
 def start():
  global proc,log
  log=(artifacts/"server.log").open("ab");proc=subprocess.Popen(["dotnet",str(dll)],env=env,stdout=log,stderr=subprocess.STDOUT)
  for _ in range(150):
   try:
    if urlopen(base+"/healthz",timeout=1).status==204:return
   except OSError:pass
   if proc.poll() is not None:raise RuntimeError("Server startup failed")
   time.sleep(.1)
  raise RuntimeError("Server timeout")
 def stop():
  global proc,log
  if proc:
   proc.terminate();proc.wait(timeout=15);proc=None;log.close()
 def browser():return build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
 def req(c,path,account=None,body=None,method=None,expected=200):
  h={"Origin":base,"X-SourCream-Sync":"1"}
  if account:h["X-SourCream-Account"]=account
  if body is not None:h["Content-Type"]="application/json"
  r=Request(base+path,headers=h,data=json.dumps(body).encode() if body is not None else None,method=method)
  try:
   with c.open(r,timeout=90) as f:code=f.status;raw=f.read()
  except HTTPError as e:code=e.code;raw=e.read()
  assert code==expected,(path,code,expected,raw[:200])
  return json.loads(raw) if raw and raw.startswith(b"{") else raw
 def login(c,name):return req(c,"/api/auth/login",body={"username":name,"password":password})["id"]
 def change(c,a,path,body=None,expected=200):return req(c,path,a,{**(body or {}),"requestId":uuid.uuid4().hex},expected=expected)
 owner,alice,other=browser(),browser(),browser()
 try:
  start();o=login(owner,"owner")
  if handoff:
   subprocess.run(["node",str(Path(__file__).parent/"coop-handoff-reentry-browser.cjs"),base,password,json.dumps(handoff),str(artifacts)],check=True)
   stop()
   for name,digest in handoff["databases"].items():assert hashlib.sha256((source/name).read_bytes()).hexdigest()==digest
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    cid=handoff["cid"];assert db.execute("SELECT epoch,generation,dirty,world FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(4,6,0,111900)
    assert db.execute("SELECT aggregate,treasury,generation FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(39000,9750,6)
    assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,),(14625,)]
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   print("PASS verified normal map checkpoint reloaded both original moved grids, wallet and credit unchanged");sys.exit(0)
  if resume:
   alice_id=login(alice,"Alice");other_id=login(other,"Outsider");assert alice_id and other_id
   if room_fixture:
    runner=str(Path(__file__).parent/"coop-campaign-room-view-browser.cjs")
    subprocess.run(["node",runner,base,password,str(game/"data"),str(artifacts),json.dumps(resume)],check=True)
    stop()
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     generation,digest,dirty,world=db.execute("SELECT generation,hash,dirty,world FROM session_runtime WHERE campaign_id=?",(resume["cid"],)).fetchone()
     assert (generation,digest,dirty,world)==(resume["generation"],resume["hash"],0,resume["world"])
    assert not (artifacts/"integrated-state").exists()
    print("PASS genuine room-view QA source and native checkpoint intact, no artificial state exported")
    sys.exit(0)
   if door_fixture:
    runner=str(Path(__file__).parent/("coop-campaign-door-action-qa-browser.cjs" if door_action_fixture else "coop-campaign-door-view-qa-browser.cjs"))
    subprocess.run(["node",runner,base,password,str(game/"data"),str(artifacts),json.dumps(resume),str(root/"state")],check=True)
    stop()
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded door-view QA source intact, no artificial state exported")
    sys.exit(0)
   if interrupt_fixture:
    runner=str(Path(__file__).parent/"coop-campaign-interrupt-qa-browser.cjs")
    subprocess.run(["node",runner,base,password,str(game/"data"),str(artifacts),json.dumps(resume),str(root/"state")],check=True)
    stop()
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS disposable QA source manifest intact, no artificial state exported")
    sys.exit(0)
   postbattle=os.getenv("SOURCREAM_COOP_INTEGRATED_POSTBATTLE_CASE")=="1"
   ui_case=os.getenv("SOURCREAM_COOP_INTEGRATED_UI_CASE")=="1"
   manual_case=os.getenv("SOURCREAM_COOP_INTEGRATED_MANUAL_CASE")=="1"
   archive_case=os.getenv("SOURCREAM_COOP_INTEGRATED_ARCHIVE_CASE")=="1"
   manual_combat_case=os.getenv("SOURCREAM_COOP_INTEGRATED_MANUAL_COMBAT_CASE")=="1"
   prehire_case=os.getenv("SOURCREAM_COOP_INTEGRATED_PREHIRE_CASE")=="1"
   optimized_hire_case=os.getenv("SOURCREAM_COOP_INTEGRATED_OPTIMIZED_HIRE_CASE")=="1"
   reinforce_case=os.getenv("SOURCREAM_COOP_INTEGRATED_REINFORCE_CASE")=="1"
   if optimized_hire_case:assert Path(resume_path).parent.name.startswith(("m3-integrated-optimized-imps.","m3-integrated-both-stealth-preparation."))
   optimized_arrival_case=os.getenv("SOURCREAM_COOP_INTEGRATED_OPTIMIZED_ARRIVAL_CASE")=="1"
   if optimized_arrival_case:assert Path(resume_path).parent.name.startswith("m3-integrated-optimized-hire.")
   opening_team_case=os.getenv("SOURCREAM_COOP_INTEGRATED_OPEN_TEAM_CASE")=="1"
   team_turns_case=os.getenv("SOURCREAM_COOP_INTEGRATED_TEAM_TURNS_CASE")=="1"
   realtime_aid_case=os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_AID_CASE")=="1"
   game_aim_case=os.getenv("SOURCREAM_COOP_INTEGRATED_GAME_AIM_CASE")=="1"
   miguel_case=os.getenv("SOURCREAM_COOP_INTEGRATED_MIGUEL_CASE")=="1"
   campaign_hideout_case=os.getenv("SOURCREAM_COOP_INTEGRATED_HIDEOUT_CASE")=="1"
   letter_route_case=os.getenv("SOURCREAM_COOP_INTEGRATED_LETTER_ROUTE_CASE")=="1"
   group_travel_case=os.getenv("SOURCREAM_COOP_INTEGRATED_GROUP_TRAVEL_CASE")=="1"
   letter_story_case=os.getenv("SOURCREAM_COOP_INTEGRATED_LETTER_STORY_CASE")=="1"
   realtime_npc_case=os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_NPC_CASE")=="1"
   realtime_wait_case=os.getenv("SOURCREAM_COOP_INTEGRATED_REALTIME_WAIT_CASE")=="1"
   letter_recovery_case=os.getenv("SOURCREAM_COOP_INTEGRATED_LETTER_RECOVERY_CASE")=="1"
   withdrawn_case=os.getenv("SOURCREAM_COOP_INTEGRATED_WITHDRAWN_CASE")=="1"
   path_stop_case=os.getenv("SOURCREAM_COOP_INTEGRATED_PATH_STOP_CASE")=="1"
   campaign_withdrawal_case=os.getenv("SOURCREAM_COOP_INTEGRATED_WITHDRAWAL_CASE")=="1"
   end_turn_selection_case=os.getenv("SOURCREAM_COOP_INTEGRATED_END_TURN_SELECTION_CASE")=="1"
   warning_case=os.getenv("SOURCREAM_COOP_INTEGRATED_GAME_WARNING_CASE")=="1"
   layout_case=os.getenv("SOURCREAM_COOP_INTEGRATED_LAYOUT_CASE")=="1"
   if manual_case:
    # The existing authenticated outsider cookie is reused; do not make a
    # sixth login just to test isolation (the real rate limiter rejects it).
    req(other, f"/api/coop/campaigns/{resume['cid']}/manual-saves",other_id,expected=404)
    change(other,other_id,f"/api/coop/campaigns/{resume['cid']}/manual-saves",{"action":"save","name":"Unauthorized","epoch":resume["epoch"]+1,"generation":resume["generation"]},expected=404)

   rescue=os.getenv("SOURCREAM_COOP_INTEGRATED_RESCUE_RECRUIT_CASE")=="1" or os.getenv("SOURCREAM_COOP_INTEGRATED_RESCUE_ARRIVAL_CASE")=="1"
   explore=os.getenv("SOURCREAM_COOP_INTEGRATED_RESCUE_EXPLORE_CASE")=="1"
   search=os.getenv("SOURCREAM_COOP_INTEGRATED_RESCUE_SEARCH_CASE")=="1"
   runner=str(Path(__file__).parent/("coop-campaign-group-training-browser.cjs" if group_training_fixture else "coop-campaign-self-training-browser.cjs" if training_fixture else "coop-campaign-repair-browser.cjs" if repair_fixture else "coop-campaign-realtime-wait-browser.cjs" if realtime_wait_case else "coop-campaign-realtime-npc-browser.cjs" if realtime_npc_case else "coop-vehicle-reservation-browser.cjs" if vehicle_fixture else "coop-campaign-payroll-browser.cjs" if payroll_fixture else "coop-campaign-reinforce-browser.cjs" if reinforce_case else "coop-campaign-optimized-hire-browser.cjs" if optimized_hire_case else "coop-campaign-optimized-arrival-browser.cjs" if optimized_arrival_case else "coop-manual-saves-browser.cjs" if manual_case else "coop-manual-archive-browser.cjs" if archive_case else "coop-manual-integrity-browser.cjs" if integrity_case else "coop-manual-combat-browser.cjs" if manual_combat_case else "coop-campaign-prehire-browser.cjs" if prehire_case else "coop-campaign-opening-team-browser.cjs" if opening_team_case else "coop-campaign-team-turns-browser.cjs" if team_turns_case else "coop-campaign-realtime-aid-browser.cjs" if realtime_aid_case else "coop-campaign-game-aim-browser.cjs" if game_aim_case else "coop-campaign-game-warning-browser.cjs" if warning_case else "coop-campaign-end-turn-selection-browser.cjs" if end_turn_selection_case else "coop-campaign-withdrawal-browser.cjs" if campaign_withdrawal_case else "coop-campaign-path-stop-browser.cjs" if path_stop_case else "coop-campaign-withdrawn-browser.cjs" if withdrawn_case else "coop-campaign-letter-recovery-browser.cjs" if letter_recovery_case else "coop-campaign-letter-story-browser.cjs" if letter_story_case else "coop-campaign-group-travel-browser.cjs" if group_travel_case else "coop-campaign-letter-route-browser.cjs" if letter_route_case else "coop-campaign-hideout-browser.cjs" if campaign_hideout_case else "coop-campaign-miguel-browser.cjs" if miguel_case else "coop-campaign-tactical-layout-browser.cjs" if layout_case else "coop-campaign-search-browser.cjs" if search else "coop-campaign-explore-browser.cjs" if explore else "coop-campaign-postbattle-browser.cjs" if postbattle or rescue else "coop-campaign-resume-browser.cjs"))
   if medical_fixture:
    assert postbattle and Path(resume_path).parent.name.startswith("m3-integrated-medics-arrivals-resume.")
    assert Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).name=="qa-medical-native-launcher"
   subprocess.run(["node",runner,base,password,str(game/"data"),str(artifacts),json.dumps(resume)]+([str(root/"state")] if medical_fixture or repair_fixture or payroll_fixture or vehicle_fixture else []),check=True);stop()
   final=json.loads((artifacts/"integrated-resume-final.json").read_text())
   if os.getenv("SC13_LOOK_UI_CASE")=="1":
    assert layout_case and resume and final["generation"]==resume["generation"]+1 and final["world"]==resume["world"]
    proof=final["lookUI"];assert proof["beforeDirection"]!=proof["afterDirection"]
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(resume["cid"],)).fetchone()
     assert epoch==resume["epoch"]+1 and gen==final["generation"] and dirty==0 and hashlib.sha256(original).hexdigest()==digest
     rows=db.execute("SELECT profile,kind,target,before_grid,after_grid,before_ap,after_ap,before_height,after_height,outcome,world FROM coop_combat_action WHERE campaign_id=? AND generation=?",(resume["cid"],gen)).fetchall()
     assert rows==[(proof["profile"],"combat-look" if proof["combat"] else "battle-look",proof["target"],proof["grid"],proof["grid"],proof["beforeAp"],proof["afterAp"],proof["height"],proof["height"],"complete",resume["world"])]
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS original look durable receipt and discard-copy source integrity")
    sys.exit(0)
   if os.getenv("SC13_POSTURE_STEP_CASE")=="1":
    assert layout_case and resume and final["generation"]==resume["generation"]+4 and final["world"]==resume["world"]
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(resume["cid"],)).fetchone()
     assert epoch==resume["epoch"]+1 and gen==final["generation"] and dirty==0 and hashlib.sha256(original).hexdigest()==digest
     assert db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=? AND generation>? AND result='applied' ORDER BY generation",(resume["cid"],resume["generation"])).fetchall()==[(final["profile"],a["kind"],"applied",a["generation"]) for a in final["postureSteps"]]
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS original four posture command receipts, no boundary actions, discarded copy source intact")
    sys.exit(0)
   if os.getenv("SC13_PRONE_UI_CASE")=="1":
    # Original mutating stance trial in a discarded copy, never export a
    # replacement for the user's current development campaign.
    assert layout_case and resume and final["generation"]==resume["generation"]+1
    proof=final["proneUI"];assert proof["afterHeight"]==1 and proof["world"]==resume["world"]
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(resume["cid"],)).fetchone()
     assert epoch==resume["epoch"]+1 and gen==final["generation"] and dirty==0 and digest!=resume["hash"] and hashlib.sha256(original).hexdigest()==digest
     rows=db.execute("SELECT profile,kind,target,before_height,after_height,outcome,world FROM coop_combat_action WHERE campaign_id=? AND generation=?",(resume["cid"],gen)).fetchall()
     if proof["hostile"]:
      assert rows==[(proof["profile"],"combat-prone" if proof["combat"] else "battle-prone",1,proof["beforeHeight"],1,"complete",resume["world"])]
     else:
      assert not rows and db.execute("SELECT actor,action,result FROM session_command WHERE campaign_id=? AND generation=? AND result='applied'",(resume["cid"],gen)).fetchall()==[(proof["profile"],"prone","applied")]
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS original prone receipt and durable checkpoint in discarded copy, source intact")
    sys.exit(0)
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(resume["cid"],)).fetchone()
    assert (epoch==final["epoch"] and epoch>resume["epoch"]+1 if vehicle_fixture or manual_case or archive_case or manual_combat_case or prehire_case or optimized_hire_case and resume["generation"]>0 else epoch==resume["epoch"]+1) and gen==final["generation"] and (gen==resume["generation"] and digest==resume["hash"] if team_control_fixture=="disconnect" and gen==resume["generation"] or (reinforce_case and not final["hires"]) or (postbattle and os.getenv("SOURCREAM_COOP_INTEGRATED_MEDIC_RECRUIT_CASE")!="1" and os.getenv("SOURCREAM_COOP_INTEGRATED_MEDICAL_ASSIGN_CASE")!="1" and not os.getenv("SOURCREAM_COOP_INTEGRATED_RECOVERY_PLAN") and not os.getenv("SOURCREAM_COOP_INTEGRATED_RECOVERY_RETURN_PLAN") and os.getenv("SOURCREAM_COOP_INTEGRATED_MEDIC_ARRIVAL_CASE")!="1" and not medical_fixture and not repair_fixture and not training_fixture) or ui_case or layout_case or integrity_case or ((realtime_npc_case or team_turns_case) and final.get("observeOnly") and gen==resume["generation"] and digest==resume["hash"]) or ((letter_recovery_case or letter_story_case or campaign_hideout_case or miguel_case) and gen==resume["generation"]) or (campaign_withdrawal_case and final.get("retreatDeferred") and gen==resume["generation"]) or (opening_team_case and final.get("initialRound") and not final.get("stealthChanges")) or (explore and final.get("sectorResult")!="applied") else gen>resume["generation"]) and dirty==0 and hashlib.sha256(original).hexdigest()==digest
    if reinforce_case:
     assert len(final["hires"])<=1
     if final["hires"]:
      h=final["hires"][0]
      assert db.execute("SELECT a.slot,h.profile,h.days,h.gear,h.total,h.result FROM coop_hire_intent h JOIN coop_wallet_account a ON a.campaign_id=h.campaign_id AND a.account=h.account WHERE h.campaign_id=? AND h.generation=?",(resume["cid"],gen)).fetchall()==[(1,h["profile"],7,1,h["price"],"applied")]
      assert final["wallet"][0]>=4000 and final["wallet"][1]==final["initialWallet"][1]
     assert db.execute("SELECT slot,balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(resume["cid"],)).fetchall()==list(enumerate(final["wallet"],1))
     assert db.execute("SELECT treasury FROM coop_wallet WHERE campaign_id=?",(resume["cid"],)).fetchone()==(final["treasury"],)
     print("PASS original AIM quotes and exact individual ledger")
    if optimized_arrival_case:
     expected=sorted((r["profile"],p["slot"],r["kind"]) for p in final["arrival"] for r in p["roster"])
     assert len(expected) in ((4,5) if os.getenv("SOURCREAM_COOP_INTEGRATED_MEDIC_MARKS_OPENING")=="1" else (4,)) and db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=? ORDER BY profile",(resume["cid"],)).fetchall()==expected
     assert db.execute("SELECT slot,balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(resume["cid"],)).fetchall()==list(enumerate(final["wallet"],1))
     print("PASS original arrival receipts for both IMPs and all originally hired mercenaries")
    if optimized_hire_case:
     assert final["world"]==90000 and len(final["hires"]) in ((2,3) if os.getenv("SOURCREAM_COOP_INTEGRATED_MEDIC_MARKS_OPENING")=="1" else (2,)) and len({h["profile"] for h in final["hires"]})==len(final["hires"])
     for h in final["hires"]:
      rows=db.execute("SELECT a.slot,h.profile,h.days,h.gear,h.total,h.result,h.generation FROM coop_hire_intent h JOIN coop_wallet_account a ON a.campaign_id=h.campaign_id AND a.account=h.account WHERE h.campaign_id=? AND h.generation=?",(resume["cid"],h["generation"])).fetchall()
      assert rows==[(h["slot"],h["profile"],h["days"],int(h["gear"]),h["total"],"applied",h["generation"])]
     assert db.execute("SELECT slot,balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(resume["cid"],)).fetchall()==list(enumerate(final["wallet"],1))
     assert db.execute("SELECT treasury FROM coop_wallet WHERE campaign_id=?",(resume["cid"],)).fetchone()==(10500,)
     if final["ballot"]:assert db.execute("SELECT count(*) FROM coop_manual_vote WHERE campaign_id=? AND ballot_id=? AND vote=1",(resume["cid"],final["ballot"]["id"])).fetchone()[0]==2
     print("PASS original start, separate pre-arrival contracts, exact individual ledger")
    if os.getenv("SOURCREAM_COOP_INTEGRATED_MEDIC_RECRUIT_CASE")=="1":
     assert len(final["hires"])==1
     h=final["hires"][0]
     assert db.execute("SELECT profile,days,gear,total,result,generation FROM coop_hire_intent WHERE campaign_id=? AND generation=?",(resume["cid"],gen)).fetchall()==[(h["profile"],h["days"],1,h["price"],"applied",gen)]
     print("PASS original medic recruitment receipt, individual payment")
    if os.getenv("SOURCREAM_COOP_INTEGRATED_MEDICAL_ASSIGN_CASE")=="1" or os.getenv("SOURCREAM_COOP_INTEGRATED_RECOVERY_PLAN") or os.getenv("SOURCREAM_COOP_INTEGRATED_RECOVERY_RETURN_PLAN"):
     if not os.getenv("SOURCREAM_COOP_INTEGRATED_RECOVERY_WAIT_SECONDS"):assert final["medicalAssignments"]
     for a in final["medicalAssignments"]:
      rows=db.execute("SELECT payload,result,assignment,target_group FROM coop_squad_intent WHERE campaign_id=? AND generation=?",(resume["cid"],a["generation"])).fetchall()
      assert len(rows)==1 and rows[0][1:3]==("applied",a["assignment"]) and json.loads(rows[0][0])["actor"]==a["profile"]
      if "target" in a:assert json.loads(rows[0][0])["target"]==a["target"] and rows[0][3]==a["group"]
     print("PASS original medical assignment receipts")
    if manual_case:
     assert digest==resume["hash"]==final["restoredHash"]
     assert not db.execute("PRAGMA foreign_key_check").fetchall()
     rows=db.execute("SELECT kind,generation,checkpoint_hash,payload_hash,payload,checkpoint FROM coop_manual_save WHERE campaign_id=? ORDER BY generation",(resume["cid"],)).fetchall()
     if os.getenv("SOURCREAM_COOP_INTEGRATED_RPC_SAVE_CASE")=="1":
      rows=[r for r in rows if r[1]>=resume["generation"]]
      assert db.execute("SELECT profile,slot,generation FROM coop_rpc_owner WHERE campaign_id=?",(resume["cid"],)).fetchall()==[(59,2,resume["generation"])]
      assert any(t["table"]=="coop_rpc_owner" and any(r[1]==59 for r in t["rows"]) for t in json.loads(rows[0][4])["tables"])
      print("PASS original RPC retained in manual save and restored ownership ledger")
     assert len(rows)==2 and rows[0][0:3]==("manual",resume["generation"],resume["hash"]) and rows[1][0]=="archive" and rows[1][2]!=resume["hash"]
     assert all(hashlib.sha256(r[4]).hexdigest()==r[3] and hashlib.sha256(r[5]).hexdigest()==r[2] for r in rows)
     assert db.execute("SELECT count(*) FROM coop_manual_ballot WHERE campaign_id=? AND status='applied'",(resume["cid"],)).fetchone()[0]==(2 if os.getenv("SOURCREAM_COOP_INTEGRATED_RPC_SAVE_CASE")=="1" else 1)
     assert db.execute("SELECT count(*) FROM coop_manual_ballot WHERE campaign_id=? AND status='rejected'",(resume["cid"],)).fetchone()[0]==1
     assert db.execute("SELECT count(*) FROM coop_manual_vote WHERE campaign_id=? AND ballot_id=? AND vote=1",(resume["cid"],final["ballot"]["id"])).fetchone()[0]==2
     print("PASS exact native checkpoint, archived prior timeline, unanimous durable voting and foreign keys")
    if game_aim_case:
     prop=final["proof"]
     rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchall()
     assert len(rows)==1 and rows[0][0].endswith(":game-aim:1") and rows[0][1:]==("applied",gen)
     applied=db.execute("SELECT profile,before_ap,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchone()
     assert applied and applied[0]==prop["actor"] and applied[1]>applied[2] and applied[3:]==("complete",resume["world"])
     print("PASS original game action receipt and exact idempotency")
    if miguel_case:
     assert final["world"]==resume["world"]
     if final["questDone"] and not final.get("departureCase") and not final.get("rpcCase"):
      rows=db.execute("SELECT target,read_letter,quest,world FROM coop_npc_action WHERE campaign_id=? AND generation>? AND actor=1",(resume["cid"],resume["generation"])).fetchall()
      assert any(r[0]==57 and r[1]==1 and r[3]==resume["world"] for r in rows)
      print("PASS original Miguel read-letter quest receipt")
    if miguel_case and final.get("rpcCase"):
     assert final["rpcRecruited"] and db.execute("SELECT profile,slot,generation FROM coop_rpc_owner WHERE campaign_id=?",(resume["cid"],)).fetchall()==[(59,2,gen)]
     print("PASS original RPC durable ownership record")
    if miguel_case and final.get("departed"):
     assert final["sector"]==[10,1,0] and final["questDone"]
     action=next(a for a in final["actions"] if "exit" in a and a["result"]=="applied")
     row=db.execute("SELECT actor,group_id,grid,from_x,from_y,from_z,to_x,to_y,to_z,world FROM coop_exit_grid WHERE campaign_id=? AND generation=?",(resume["cid"],action["generation"])).fetchone()
     assert row==(1,31,action["exit"],10,1,1,10,1,0,resume["world"]),row
     print("PASS original visible exit moved only the owned group to surface")
    if campaign_hideout_case:
     assert final["world"]==resume["world"]
     if final.get("walkPause"):
      assert final["lastGrid"]==19087 and db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND request_id=? AND generation=? AND actor=1 AND action='walk:19087' AND result='applied'",(resume["cid"],final["proofId"],gen)).fetchone()[0]==1
      print("PASS resumed original walk receipt after real peer absence")
     if final.get("longWalk"):
      assert final["lastGrid"]==15223 and db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND generation=? AND actor=1 AND action='walk:15223' AND result='applied'",(resume["cid"],gen)).fetchone()[0]==1
      print("PASS durable receipt for previous long original walk")
     if final["hideout"]:
      rows=db.execute("SELECT actor,group_id,from_x,from_y,from_z,to_x,to_y,to_z,world FROM coop_npc_story WHERE campaign_id=? AND generation>?",(resume["cid"],resume["generation"])).fetchall()
      assert (1,31,10,1,0,10,1,1,resume["world"]) in rows
      print("PASS original guide transferred only the owning group's campaign hideout")
      if os.getenv("SOURCREAM_COOP_INTEGRATED_EXPECT_LETTER_DONE")=="1":
       row=db.execute("SELECT delivered,read_letter,quest,world FROM coop_npc_action WHERE campaign_id=? AND generation=? AND actor=1",(resume["cid"],gen)).fetchone()
       assert row==(1,1,2,resume["world"]),row
       print("PASS original completed letter handoff in durable checkpoint")
    if group_travel_case:
     for route in final["routes"]:
      rows=db.execute("SELECT a.slot,m.payload,m.result,m.next_x,m.next_y FROM coop_group_move m JOIN coop_wallet_account a ON a.campaign_id=m.campaign_id AND a.account=m.account WHERE m.campaign_id=? AND m.generation=?",(resume["cid"],route["generation"])).fetchall()
      assert len(rows)==1 and rows[0][0]==route["owner"] and rows[0][2]=="applied"
      payload=json.loads(rows[0][1]);assert payload["group"]==route["group"] and payload["actor"]==route["actor"] and [payload["x"],payload["y"]]==final["dest"][:2]
     if final["entered"]:assert db.execute("SELECT count(*) FROM coop_sector_visit WHERE campaign_id=? AND generation=? AND result='applied'",(resume["cid"],gen)).fetchone()==(1,)
     print("PASS original group route receipts, ownership and checkpoint")
    if letter_route_case:
     assert final["world"]>resume["world"] and all(m["slot"]==1 for m in final["owner"]) and all(m["slot"]==2 for m in final["ally"])
     assert db.execute("SELECT count(*) FROM coop_lifecycle_death WHERE campaign_id=? AND profile=51",(resume["cid"],)).fetchone()[0]==1
     print("PASS distinct original strategic routes and persistent ownership")
    if realtime_wait_case:
     for prop in final.get("waits",[final["wait"]]):
      rows=db.execute("SELECT kind,target,before_grid,after_grid,outcome,world,generation FROM coop_combat_action WHERE campaign_id=? AND request_id=? AND profile=?",(resume["cid"],prop["id"],prop["profile"])).fetchall()
      assert len(rows)==1 and rows[0][0:2]==("battle-wait",0) and rows[0][4] in ("complete","interrupted","lost") and rows[0][5:]==(resume["world"],prop.get("generation",gen)),rows
      assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchone()==(1,)
      print("PASS original realtime wait checkpoint receipt and exact-once ledger",rows[0])
    if realtime_npc_case and final.get("guideReleased"):
     released=final["guideReleased"]
     assert db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=? AND request_id=?",(resume["cid"],released["id"])).fetchall()==[(released["profile"],"walk:"+str(released["grid"]),"applied",gen)]
     assert db.execute("SELECT count(*) FROM coop_npc_action WHERE campaign_id=? AND request_id=?",(resume["cid"],released["id"])).fetchone()==(0,)
     print("PASS ordinary walk after original guide transition, no NPC receipt")
    if realtime_npc_case and final.get("guideScopeGuard"):
     assert final.get("follow") and final["guideScopeGuard"] is True
     stories=db.execute("SELECT actor,group_id,from_x,from_y,from_z,to_x,to_y,to_z,world FROM coop_npc_story WHERE campaign_id=? AND generation>?",(resume["cid"],resume["generation"])).fetchall()
     if any(s.get("localSector")==[10,1,1] and s.get("view")==1 and s.get("state") for s in final["states"]):
      assert stories==[(51,30,10,1,0,10,1,1,resume["world"])],stories
      row=db.execute("SELECT n.kind FROM coop_npc_action n JOIN coop_npc_story s USING(campaign_id,account_id,request_id) WHERE n.campaign_id=? AND s.generation>?",(resume["cid"],resume["generation"])).fetchall()
      assert len(row)==1 and row[0][0] in ("walk","npc-wait"),row
      print("PASS exact original scoped guide group transition receipt",row[0][0])
    if realtime_npc_case and final.get("recruited"):
     recruit=final["recruited"]
     assert db.execute("SELECT slot,generation,salary FROM coop_rpc_owner WHERE campaign_id=? AND profile=?",(resume["cid"],recruit["profile"])).fetchall()==[(recruit["slot"],recruit["generation"],0)]
     print("PASS original free RPC durable ownership and zero salary")
    if realtime_npc_case and final.get("delivered"):
     prop=final["delivered"]
     rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=? AND actor=?",(resume["cid"],prop["id"],prop["profile"])).fetchall()
     assert len(rows)==1 and rows[0][0].startswith("npc-letter:") and rows[0][1:]==("applied",gen)
     receipt=db.execute("SELECT actor,target,kind,delivered,read_letter,quest,given,world FROM coop_npc_action WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchone()
     assert receipt and receipt[0]==prop["profile"] and receipt[1] in (57,101) and receipt[2]=="npc-letter" and receipt[6:]==(1,resume["world"]),receipt
     print("PASS original realtime letter transfer receipt and diary",receipt)
    if letter_story_case:
     prop=final.get("delivered")
     if prop:
      rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=? AND actor=?",(resume["cid"],prop["id"],prop["profile"])).fetchall()
      assert len(rows)==1 and rows[0][0].startswith("npc-letter:") and rows[0][1:]==("applied",gen)
      print("PASS original recovered-letter quest interaction receipt")
    if letter_recovery_case:
     prop=final.get("found")
     if prop:
      rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=? AND actor=?",(resume["cid"],prop["id"],prop["profile"])).fetchall()
      assert len(rows)==1 and rows[0][0].startswith("pickup:") and rows[0][1:]==("applied",gen)
      print("PASS original recovered quest letter receipt")
     else:print("Original quest letter absent from searched visible positions")
    if withdrawn_case:
     prop=final["proof"]
     rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchall()
     assert len(rows)==1 and rows[0][0].startswith("end-turn:") and rows[0][1:]==("applied",gen)
     assert db.execute("SELECT count(*) FROM coop_lifecycle_death WHERE campaign_id=? AND profile=51 AND kind='imp'",(resume["cid"],)).fetchone()[0]==1
     print("PASS remaining player's original turn after withdrawal and persistent IMP death")
    if path_stop_case:
     prop=final["proof"]
     rows=db.execute("SELECT profile,kind,before_grid,after_grid,before_ap,after_ap,outcome,world,generation FROM coop_combat_action WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchall()
     assert rows==[(prop["actor"],"combat-stop-path",prop["grid"],prop["grid"],prop["ap"],prop["ap"],"complete",resume["world"],gen)]
     print("PASS original explicit stop receipt and exact replay conservation")
    if campaign_withdrawal_case:
     prop=final["proof"]
     if prop:
      rows=db.execute("SELECT profile,outcome,world,generation FROM coop_combat_action WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchall()
      assert rows==[(prop["actor"],prop.get("outcome","withdrawn"),resume["world"],gen)]
      print("PASS original withdrawal receipt after persistent IMP death")
     else:
      assert final["retreatDeferred"] and not db.execute("SELECT 1 FROM coop_combat_action WHERE campaign_id=? AND generation>? AND outcome IN ('withdrawn','withdrawn-final')",(resume["cid"],resume["generation"])).fetchone()
      print("Original withdrawal unavailable at genuine position; no withdrawal receipt committed")
     assert db.execute("SELECT count(*) FROM coop_lifecycle_death WHERE campaign_id=? AND profile=51 AND kind='imp'",(resume["cid"],)).fetchone()[0]==1
    if end_turn_selection_case:
     prop=final["proof"]
     rows=db.execute("SELECT action,result,generation FROM session_command WHERE campaign_id=? AND request_id=?",(resume["cid"],prop["id"])).fetchall()
     assert len(rows)==1 and rows[0][0].startswith("end-turn:") and rows[0][1:]==("applied",gen)
     print("PASS one durable original player end-turn receipt")
    if warning_case:
     prop=final["proof"]
     rows=db.execute("SELECT request_id,generation,profile,before_ap,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? AND request_id IN (?,?) ORDER BY generation",(resume["cid"],prop["id"],prop["confirmed"])).fetchall()
     assert len(rows)==2 and rows[0][0:3]==(prop["id"],prop["warning"],prop["actor"]) and rows[1][0:3]==(prop["confirmed"],gen,prop["actor"])
     assert rows[0][3]==rows[0][4] and rows[0][5:]==("confirmation-required",resume["world"]) and rows[1][3]>rows[1][4] and rows[1][5:]==("complete",resume["world"])
     print("PASS distinct original game warning and explicit confirmation receipts")
    if realtime_aid_case:
     rows=db.execute("SELECT generation,giver,giver_slot,target,target_slot,before_kit,after_kit,before_bleeding,after_bleeding,world FROM coop_aid_effect WHERE campaign_id=? AND generation>?",(resume["cid"],resume["generation"])).fetchall()
     assert rows and all(g==gen and a==final["helper"] and v==final["target"] and s==final.get("helperSlot",1) and t==final.get("targetSlot",1) and bk>ak and bb>=ab and w==resume["world"] for g,a,s,v,t,bk,ak,bb,ab,w in rows)
     assert db.execute("SELECT count(*) FROM coop_combat_action WHERE campaign_id=? AND generation=? AND kind='battle-aid' AND outcome='complete'",(resume["cid"],gen)).fetchone()[0]==1
     print("PASS original realtime service receipts and own-team ownership")
    if team_turns_case:
     # Check original game action receipts only after the actual run;
     # do not provide hidden information to the gameplay conductor.
     if final["reloads"]:
      assert db.execute("SELECT count(*) FROM coop_combat_action WHERE campaign_id=? AND generation>? AND kind IN ('combat-reload','battle-reload') AND outcome='complete'",(resume["cid"],resume["generation"])).fetchone()[0]==final["reloads"]
     if final.get("stealthChanges"):
      assert db.execute("SELECT count(*) FROM coop_combat_action WHERE campaign_id=? AND generation>? AND kind IN ('battle-stealth-on','combat-stealth-on') AND outcome='complete' AND before_ap=after_ap AND before_grid=after_grid",(resume["cid"],resume["generation"])).fetchone()[0]==final["stealthChanges"]
      print("PASS original own stealth toggles without AP or position changes")
     if final.get("doorActions"):
      assert db.execute("SELECT count(*) FROM coop_combat_action WHERE campaign_id=? AND generation>? AND kind IN ('battle-door-open','battle-door-close')",(resume["cid"],resume["generation"])).fetchone()[0]==final["doorActions"]
     assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND generation>? AND action LIKE 'end-turn%' AND result='applied'",(resume["cid"],resume["generation"])).fetchone()[0]==final["turns"]
     print("PASS original player-end-turn receipts and any completed game inventory action")
    if opening_team_case and final.get("stealthChanges"):
     for row in final["stealthChanges"]:
      receipt=db.execute("SELECT profile,kind,target,before_grid,after_grid,before_ap,after_ap,outcome FROM coop_combat_action WHERE campaign_id=? AND generation=?",(resume["cid"],row["generation"])).fetchone()
      assert receipt[:3]==(row["profile"],row["action"],int(row["desired"])) and receipt[3]==receipt[4] and receipt[5]==receipt[6] and receipt[7]=="complete"
     print("PASS exact original own stealth action receipts")
    if opening_team_case and final.get("round"):
     # Verify the original authoritative initiative receipt after play. These
     # counts are deliberately NOT projected to players or used to decide moves.
     h,snapshot=db.execute("SELECT checkpoint_hash,snapshot FROM coop_round_state WHERE campaign_id=?",(resume["cid"],)).fetchone()
     assert h==digest
     turns=[list(map(int,line.split())) for line in snapshot.splitlines()[1:]]
     player_turns=[(x[1],x[3]) for x in turns if x[0]==1]
     assert sorted(x[0] for x in player_turns)==[1,2] and all(1<=n<=(3 if os.getenv("SOURCREAM_COOP_INTEGRATED_FIVE_OPENING")=="1" else 2) for _,n in player_turns)
     print("PASS original initiative one turn per owner, private counts not projected")
    if prehire_case:
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(resume["cid"],)).fetchone()==(gen,digest,42000-sum(x["price"] for x in final["hires"]),10500)
     assert set(db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=?",(resume["cid"],)).fetchall())=={(51,1,"imp"),(52,2,"imp"),*((h["profile"],h["slot"],"aim") for h in final["hires"])}
     assert db.execute("SELECT count(*) FROM coop_manual_save WHERE campaign_id=?",(resume["cid"],)).fetchone()[0]==2
     print("PASS original arrival and separate recruitment ledgers reconciled")
    if manual_combat_case:
     assert digest==resume["hash"]==final["restoredHash"]
     assert not db.execute("PRAGMA foreign_key_check").fetchall()
     assert db.execute("SELECT count(*) FROM coop_manual_save WHERE campaign_id=?",(resume["cid"],)).fetchone()[0]==2
     assert db.execute("SELECT count(*) FROM coop_manual_vote WHERE campaign_id=? AND ballot_id=? AND vote=1",(resume["cid"],final["ballot"]["id"])).fetchone()[0]==2
     print("PASS exact original mid-combat checkpoint restored")
    if archive_case:
     target=db.execute("SELECT checkpoint_hash,checkpoint FROM coop_manual_save WHERE campaign_id=? AND save_id=?",(resume["cid"],final["archive"]["id"])).fetchone()
     assert target and digest==target[0]==hashlib.sha256(target[1]).hexdigest() and original==target[1]
     assert db.execute("SELECT count(*) FROM coop_manual_save WHERE campaign_id=?",(resume["cid"],)).fetchone()[0]==3
     assert db.execute("SELECT count(*) FROM coop_manual_ballot WHERE campaign_id=? AND status='applied'",(resume["cid"],)).fetchone()[0]==2
     assert db.execute("SELECT status FROM coop_manual_ballot WHERE campaign_id=? AND ballot_id=?",(resume["cid"],final["staleBallot"]["id"])).fetchone()[0]=="stale"
     assert not db.execute("PRAGMA foreign_key_check").fetchall()
     print("PASS exact archived native bytes restored and all revisions retained")
    if payroll_fixture:
     p=final["payroll"];slot=p["ownerSlot"];profile=p["profile"];rate=p["due"]
     row=db.execute("SELECT slot,account,salary FROM coop_rpc_owner WHERE campaign_id=? AND profile=?",(resume["cid"],profile)).fetchone()
     assert row and row[0]==slot and row[2]==rate
     salary=db.execute("SELECT generation,ordinal,amount,treasury_delta FROM coop_wallet_event WHERE campaign_id=? AND generation>? AND code=22 AND second=?",(resume["cid"],resume["generation"],profile)).fetchall()
     if p["paid"]:
      assert len(salary)==1 and salary[0][2:]==(-rate,0)
      assert db.execute("SELECT account,amount FROM coop_wallet_share WHERE campaign_id=? AND generation=? AND ordinal=?",(resume["cid"],salary[0][0],salary[0][1])).fetchall()==[(row[1],-rate)]
     else:assert not salary and p["debt"]==-rate
     assert not db.execute("PRAGMA foreign_key_check").fetchall()
     print("PASS original paid RPC salary ledger, native debt/decision and exact owner debit")
    if not medical_fixture and not repair_fixture and not training_fixture and not payroll_fixture and not vehicle_fixture and not noise_fixture:(artifacts/"integrated-original-resume.sav").write_bytes(original)
   if integrity_case:
    assert digest==resume["hash"] and gen==resume["generation"]
    assert hashlib.sha256((Path(resume_path)/"coop-lobby.sqlite3").read_bytes()).hexdigest()==resume["databases"]["coop-lobby.sqlite3"]
    print("PASS corrupted QA copy discarded, verified source database unchanged")
    sys.exit(0)
   if vehicle_fixture:
    assert hashlib.sha256((Path(resume_path)/"coop-lobby.sqlite3").read_bytes()).hexdigest()==resume["databases"]["coop-lobby.sqlite3"]
    with sqlite3.connect(root/"state"/"coop-lobby.sqlite3") as db:
     assert db.execute("SELECT vehicle,slot FROM coop_vehicle_reservation WHERE campaign_id=?",(resume["cid"],)).fetchall()==[(final["vehicle"],1)]
     assert db.execute("SELECT count(*) FROM coop_vehicle_intent WHERE campaign_id=?",(resume["cid"],)).fetchone()==(1,)
     assert not db.execute("PRAGMA foreign_key_check").fetchall()
     assert db.execute("SELECT slot,balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(resume["cid"],)).fetchall()==list(enumerate(final["wallet"],1))
     assert db.execute("SELECT treasury FROM coop_wallet WHERE campaign_id=?",(resume["cid"],)).fetchone()==(final["treasury"],)
     payload=db.execute("SELECT payload FROM coop_manual_save WHERE campaign_id=? AND save_id=?",(resume["cid"],final["savedId"])).fetchone()[0]
     assert json.loads(payload)["format"]==4 and any(t["table"]=="coop_vehicle_reservation" and t["rows"] for t in json.loads(payload)["tables"])
    print("PASS vehicle reservation metadata and original checkpoint restored in discarded QA; source intact, no QA save exported")
    sys.exit(0)
   if payroll_fixture:
    assert hashlib.sha256((Path(resume_path)/"coop-lobby.sqlite3").read_bytes()).hexdigest()==resume["databases"]["coop-lobby.sqlite3"]
    print("PASS disposable original paid RPC payroll QA; source campaign unmodified and no QA save exported")
    sys.exit(0)
   if training_fixture:
    receipt=final["training"];assert (receipt["afterAgility"]>receipt["initialAgility"] or receipt["afterAgility"]==receipt["initialAgility"] and receipt["afterGain"]>receipt["initialGain"]) and receipt["afterWorld"]>receipt["beforeWorld"] and receipt["stat"]==2
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     row=db.execute("SELECT payload FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment=? AND result='applied'",(resume["cid"],receipt["assigned"],29 if group_training_fixture else 26)).fetchone()
     assert row and json.loads(row[0])["target"]==2 and json.loads(row[0])["actor"]==receipt["actor"]
     if group_training_fixture:
      teacher=db.execute("SELECT payload FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment=28 AND result='applied'",(resume["cid"],receipt["teachAssigned"])).fetchone()
      assert teacher and json.loads(teacher[0])["target"]==2 and json.loads(teacher[0])["actor"]==receipt["instructor"]
      assert db.execute("SELECT COUNT(*) FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment BETWEEN 0 AND 19 AND result='applied'",(resume["cid"],receipt["learnerReturned"])).fetchone()==(1,)

     assert db.execute("SELECT COUNT(*) FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment BETWEEN 0 AND 19 AND result='applied'",(resume["cid"],receipt["returned"])).fetchone()==(1,)
    if group_training_fixture:
     assert "SC13 QA original instructor bonus positive=1" in (artifacts/"server.log").read_text()
     print("PASS positive original instructor bonus with both players' explicit assignments")
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS original self-training QA, source unchanged, own actual original progression, no export")
    sys.exit(0)
   if repair_fixture:
    receipt=final["repair"];assert receipt["finalOwn"]==100 and receipt["initialOwn"]==95 and receipt["initialOther"]==receipt["finalOther"]==40 and receipt["afterWorld"]>receipt["beforeWorld"]
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT COUNT(*) FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment=25 AND result='applied'",(resume["cid"],receipt["assigned"])).fetchone()==(1,)
     assert db.execute("SELECT COUNT(*) FROM coop_squad_intent WHERE campaign_id=? AND generation=? AND assignment BETWEEN 0 AND 19 AND result='applied'",(resume["cid"],receipt["returned"])).fetchone()==(1,)
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded original repair QA, source unchanged, own property only, no export")
    sys.exit(0)
   if medical_fixture:
    assert final["medicalTreatment"]["afterLife"]>final["medicalTreatment"]["beforeLife"]
    assert hashlib.sha256((Path(resume_path)/"coop-lobby.sqlite3").read_bytes()).hexdigest()==resume["databases"]["coop-lobby.sqlite3"]
    print("PASS original medical treatment in discarded QA baseline; main campaign unchanged")
    sys.exit(0)
   if team_control_fixture:
    check=json.loads((artifacts/"team-control-result.json").read_text())
    assert check=={"kind":team_control_fixture,"before":resume["generation"],"after":gen,"noRemaining":True} and (gen==resume["generation"]+1 or team_control_fixture=="disconnect" and gen==resume["generation"])
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT COUNT(*) FROM coop_combat_action WHERE campaign_id=? AND generation>? AND kind='battle-walk'",(resume["cid"],resume["generation"])).fetchone()==(gen-resume["generation"],)
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded team control QA; at most one accepted native motion, source unchanged, no export",team_control_fixture)
    sys.exit(0)
   if room_motion_fixture:
    transitions=json.loads((artifacts/"guided-room-transitions.json").read_text())
    assert any(r["generation"]>resume["generation"] and r["exclusive"] for r in transitions)
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS normal room motion QA, source intact, no artificial state exported")
    sys.exit(0)
   if visible_contact_fixture:
    import re
    rows=re.findall(r"SC13 QA original authorised contact current=([01]) renderBlocked=([01]) unsupported=([01])",(artifacts/"server.log").read_text())
    assert rows
    flags=dict(zip(("current","renderBlocked","unsupported"),[any(r[i]=="1" for r in rows) for i in range(3)]))
    (artifacts/"visible-contact-result.json").write_text(json.dumps(flags))
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded original current contact boolean probe, source untouched, no hidden info and no export",json.dumps(flags))
    sys.exit(0)
   if ai_fixture:
    import re
    rows=re.findall(r"SC13 QA realtime AI original entry=([01]) eligible=([01]) decision=([01]) executed=([01])",(artifacts/"server.log").read_text())
    assert len(rows)==len(final.get("waits",[final["wait"]])),rows
    flags=dict(zip(("entry","eligible","decision","executed"),[any(r[i]=="1" for r in rows) for i in range(4)]))
    (artifacts/"ai-activity-result.json").write_text(json.dumps(flags))
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded original realtime AI activity probe, source untouched, no positions/counts/actions and no export",json.dumps(flags))
    sys.exit(0)
   if sight_fixture:
    import re
    rows=re.findall(r"SC13 QA own original sight scan=([01]) comparison=([01]) seen=([01])",(artifacts/"server.log").read_text())
    assert len(rows)==final["walks"] and rows
    flags=dict(zip(("scan","comparison","seen"),[any(r[i]=="1" for r in rows) for i in range(3)]))
    (artifacts/"sight-activity-result.json").write_text(json.dumps(flags))
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded original own sight call probe, no hidden positions/identities/counts and no export",json.dumps(flags))
    sys.exit(0)
   if noise_fixture:
    assert final["noiseProof"]=={"owner":True,"peer":False}
    for name,digest in resume["databases"].items():assert hashlib.sha256((Path(resume_path)/name).read_bytes()).hexdigest()==digest
    assert not (artifacts/"integrated-state").exists()
    print("PASS discarded original noise QA, only authenticated owner saw actual original notice, source untouched, no export")
    sys.exit(0)
   integrated_export(root/"state",artifacts,resume["cid"])
   print("PASS resumed same original integrated campaign and preserved actual checkpoint")
   sys.exit(0)
  a=req(owner,"/api/accounts",o,{"username":"Alice","password":password},expected=201)["id"];assert login(alice,"Alice")==a
  ghost=req(owner,"/api/accounts",o,{"username":"Outsider","password":password},expected=201)["id"];assert login(other,"Outsider")==ghost
  if os.getenv("SOURCREAM_COOP_INTEGRATED_CASE")=="1":
   runner=str(Path(__file__).parent/"coop-campaign-integration-browser.cjs")
   subprocess.run(["node",runner,base,password,str(game/"data"),str(artifacts)],check=True);stop()
   final=json.loads((artifacts/"integrated-final.json").read_text());cid=final["cid"]
   if optimized_imps:
    traits=sorted([list(map(int,row.split())) for row in (artifacts/"qa-imp-traits").read_text().splitlines()])
    both_stealth=os.getenv("SOURCREAM_COOP_INTEGRATED_BOTH_STEALTH")=="1"
    expected=[[51,85,85,85,70,85,35,85,0,0,0,1,0],[52,70,85,80,45,85,35,85,65,0,0,1,0]] if both_stealth else [[51,75,85,80,50,85,70,85,0,0,0,1,0],[52,70,85,80,45,85,35,85,65,0,0,0,1]]
    assert traits==expected,traits
    print("PASS original UI creates exact 590-point IMPs, "+("both expert Stealthy, minimum positive leadership" if both_stealth else "expert Stealthy and expert Night Ops")+", 85 marksmanship and wisdom both")
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and (gen==0 if prearrival_only else gen>=1) and dirty==0 and hashlib.sha256(original).hexdigest()==digest
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,42000,10500)
    if os.getenv("SOURCREAM_COOP_INTEGRATED_OPEN_SAVE")=="1":
     opened=json.loads((artifacts/"integrated-open-save.json").read_text())
     saved=db.execute("SELECT generation,world,checkpoint_hash,checkpoint FROM coop_manual_save WHERE campaign_id=? AND kind='manual'",(cid,)).fetchone()
     bootstrap=db.execute("SELECT hash,checkpoint FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()
     assert saved[:2]==(0,opened["world"]) and saved[2:]==bootstrap and hashlib.sha256(saved[3]).hexdigest()==saved[2]
     print("PASS initial manual revision contains original bootstrap bytes and original loaded clock")

    assert db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==([] if prearrival_only else [(51,1,"imp"),(52,2,"imp")])
    if (artifacts/"integrated-tactical.json").exists():
     tactical=json.loads((artifacts/"integrated-tactical.json").read_text())
     assert db.execute("SELECT profile,target,outcome FROM coop_combat_action WHERE campaign_id=? AND kind='battle-equip' ORDER BY generation",(cid,)).fetchall()==[(51,6,"complete"),(52,6,"complete")]
     assert db.execute("SELECT count(*) FROM coop_combat_action WHERE campaign_id=? AND kind='battle-walk'",(cid,)).fetchone()[0]==tactical["walks"]
     (artifacts/"integrated-original-tactical.sav").write_bytes(original)
    elif not prearrival_only:(artifacts/"integrated-original-arrival.sav").write_bytes(original)
   integrated_export(root/"state",artifacts,cid)
   assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
   print("PASS original prearrival campaign without fixture injection" if prearrival_only else "PASS integrated original arrival from UI without fixture injection, not M4 acceptance")
   sys.exit(0)
  route="/api/coop/campaigns"
  cid=change(owner,o,route,{"name":"Tactical projection QA"},201)["id"];p=route+"/"+cid
  chat_case=os.getenv("SOURCREAM_COOP_M2_CHAT_CASE")=="1"
  if chat_case:req(owner,p+"/communications",o,expected=404)
  change(owner,o,p+"/invite",{"username":"Alice"});change(alice,a,p+"/accept")
  change(owner,o,p+"/ready",{"ready":True});change(alice,a,p+"/ready",{"ready":True});change(owner,o,p+"/lock")
  for c,account,name,male,agi in [(owner,o,"Alpha",True,61),(alice,a,"Bravo",False,79)]:
   draft={"full":name+" QA","nick":name,"male":male,"portrait":0,"voice":0,"stats":[55,agi,55,55,55,55,55,55,55,55],"answers":[0]*16}
   req(c,p+"/draft",account,draft,method="PUT",expected=204)
  req(owner,p+"/bootstrap",o,method="POST")
  ck=req(owner,p+"/checkpoint",o);assert ck["profile"]==51 and req(alice,p+"/checkpoint",a)["profile"]==52
  req(other,"/coop/replica/"+cid,ghost,expected=404)
  if os.getenv("SOURCREAM_COOP_M2_NATURAL_CASE")=="1":
   # No fixture injection. Genuine original IMP bootstrap, original clock,
   # and normal client speed buttons only.
   runner=str(Path(__file__).parent/"coop-natural-arrival-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=1 and dirty==0 and digest!=ck["hash"]
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,42000,10500)
    assert db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(51,1,"imp"),(52,2,"imp")]
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,str(artifacts),"restart"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
    assert db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(51,1,"imp"),(52,2,"imp")]
   assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
   print("PASS natural original bootstrap-to-arrival, both IMPs, restart, no QA save injected")
   sys.exit(0)
  stop()
  live=os.getenv("SOURCREAM_COOP_M2_LIVE_ECONOMY")=="1"
  move_case=os.getenv("SOURCREAM_COOP_M2_MOVE_CASE","")
  travel=move_case=="travel"
  trade_case=os.getenv("SOURCREAM_COOP_M2_TRADE_CASE","")
  observer_case=os.getenv("SOURCREAM_COOP_M2_OBSERVER_CASE","")
  observer=observer_case in ("1","aim-survivor","crash","departure-full","departure-partial","arrival-aim")
  arrival=observer_case=="arrival-aim"
  departure=observer_case in ("departure-full","departure-partial")
  survivor=observer_case=="aim-survivor"
  aim_fixture=survivor or departure or arrival
  credit=os.getenv("SOURCREAM_COOP_M2_CREDIT_PROOF")=="1"
  squad_mode=os.getenv("SOURCREAM_COOP_M2_SQUAD_CASE","")
  squad_case=squad_mode in ("1","crash")
  mine_case=os.getenv("SOURCREAM_COOP_M2_MINE_CASE")=="1"
  encounter_case=os.getenv("SOURCREAM_COOP_M2_ENCOUNTER_CASE")=="1"
  battle_case=os.getenv("SOURCREAM_COOP_M3_BATTLE_ENTRY_CASE")=="1"
  multi_battle_case=os.getenv("SOURCREAM_COOP_M3_MULTI_ENTRY_CASE")=="1"
  initiative_case=os.getenv("SOURCREAM_COOP_M3_INITIATIVE_CASE")=="1"
  withdrawal_case=os.getenv("SOURCREAM_COOP_M3_WITHDRAWAL_CASE","")
  aid_case=os.getenv("SOURCREAM_COOP_M3_AID_CASE")=="1"
  due_case=os.getenv("SOURCREAM_COOP_M3_DUE_CASE")=="1"
  auto_case=os.getenv("SOURCREAM_COOP_M3_AUTORESOLVE_CASE","")
  observe_case=os.getenv("SOURCREAM_COOP_M3_OBSERVATION_CASE")=="1"
  contact_case=os.getenv("SOURCREAM_COOP_M3_CONTACT_CASE")=="1"
  combat_case=os.getenv("SOURCREAM_COOP_M3_ACTIONS_CASE")=="1" or contact_case or observe_case or aid_case or withdrawal_case
  interrupt_case=os.getenv("SOURCREAM_COOP_M3_INTERRUPT_CASE")=="1"
  encounter_sha=os.getenv("SOURCREAM_COOP_M2_ENCOUNTER_FIXTURE_SHA","")
  mine_sha=os.getenv("SOURCREAM_COOP_M2_MINE_FIXTURE_SHA","")
  sector_visit=os.getenv("SOURCREAM_COOP_M2_SECTOR_VISIT_CASE")=="1"
  parallel_case=os.getenv("SOURCREAM_COOP_PARALLEL_BROWSER_CASE")=="1"
  parallel_team=os.getenv("SOURCREAM_COOP_PARALLEL_TEAM_CASE")=="1"
  if parallel_case:
   if parallel_team:
    assert credit and os.getenv("SOURCREAM_COOP_M2_CREDIT_CASE")=="departure"
    proof=json.loads(fixture.with_suffix(".json").read_text());assert proof["kind"]=="explicit-disposable-sc13-parallel-team-v1" and proof["sha256"]==before and proof["sourceSha256"]=="676380d80e0d79f1b2022bac38b206a29a6363e5cda582117104ce4711a97afa" and proof["actors"]==[[40,1,13,2],[51,1,13,2],[41,2,13,3],[52,2,13,3]]
   else:proof=json.loads(fixture.with_suffix(".json").read_text());assert proof["kind"]=="explicit-disposable-sc13-sector-context-fixture-v1" and proof["sha256"]==before and proof["sourceSha256"]=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"

  exit_grid_case=os.getenv("SOURCREAM_COOP_M2_EXIT_GRID_CASE","")
  sector_case=os.getenv("SOURCREAM_COOP_M2_SECTOR_CASE")=="1" or exit_grid_case
  sector_sha=os.getenv("SOURCREAM_COOP_M2_SECTOR_FIXTURE_SHA","")
  loot_case=os.getenv("SOURCREAM_COOP_M2_LOOT_CASE")=="1"
  money_case=os.getenv("SOURCREAM_COOP_M2_MONEY_CASE")=="1"
  npc_case=os.getenv("SOURCREAM_COOP_M2_NPC_CASE")=="1"
  npc_follow_case=os.getenv("SOURCREAM_COOP_M2_NPC_FOLLOW_CASE")=="1"
  motion_case=os.getenv("SOURCREAM_COOP_M2_MOTION_CASE")=="1" or loot_case or money_case or npc_case or npc_follow_case
  motion_sha=os.getenv("SOURCREAM_COOP_M2_MOTION_FIXTURE_SHA","")
  multi_case=os.getenv("SOURCREAM_COOP_M2_MULTI_CASE")=="1"
  merc_departure=os.getenv("SOURCREAM_COOP_M2_CREDIT_CASE")=="departure" or squad_case or multi_case or motion_case
  common=os.getenv("SOURCREAM_COOP_M2_COMMON_PROOF")=="1"
  common_case=os.getenv("SOURCREAM_COOP_M2_COMMON_CASE","positive")
  initial_treasury=0 if common and common_case=="insufficient" else 9750
  initial_personal=(39000-initial_treasury)//2
  initial_owner=initial_personal-(3665 if aim_fixture else 0)
  initial_aggregate=39000-(3665 if aim_fixture else 0)
  # Deliberately seed a separate disposable tactical fixture created by the
  # actual M0 QA motor with two profiles; not actual campaign progression.
  with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
   db.execute("INSERT INTO session_runtime(campaign_id,epoch,generation,hash,checkpoint,dirty) VALUES(?,0,0,?,?,0)",(cid,before,fixture.read_bytes()))
   if live:
    # Explicit fixture-only wallet seed: this older M0 save was measured at
    # 39000 following two IMPs without the new supplemental IMP funding.
    # The real 42000 M2 bootstrap remains untouched. Not campaign progression.
    assert before==(proof["sha256"] if parallel_case else "ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d" if travel or trade_case or sector_visit else encounter_sha if encounter_case or battle_case or multi_battle_case or initiative_case or interrupt_case or combat_case or auto_case or due_case else mine_sha if mine_case else sector_sha if sector_case else motion_sha if motion_case else "0f101777b275335db81bcb4feed8039b66727e31c3f14ad67b0638f5a48e4f7d" if multi_case else "d8a7f89268c855ab339d9db755f0b707b04e8338af5a35897ff968d61b23b132" if merc_departure else "c83fa37464cbf7350c7c5f3d476c7c02ac767ff2bce938240f9d18494ce27e11" if aim_fixture else "0c3dbd196c39e1b6478f450b2a4aa32305cdd3fd67600a4ff534d3954674cfee" if observer else "ff37b36e227d747e6facdba7114418d2f32a9eb27938352a0536e9efa618e24c" if credit else "44458e9b549910510da284847dd6e9fbb811510b8a61715a512b9d0bfcbb7fca" if common else "384ca01450a9b97f59f2dc16aae8d82c2dbd1bd3c0770a3ce804fb959318667d")
    db.execute("UPDATE coop_wallet SET hash=?,aggregate=?,treasury=? WHERE campaign_id=?",(before,initial_aggregate,initial_treasury,cid))
    db.execute("UPDATE coop_wallet_account SET balance=? WHERE campaign_id=?",(initial_personal,cid))
    if aim_fixture:
     db.execute("UPDATE coop_wallet_account SET balance=? WHERE campaign_id=? AND slot=1",(initial_owner,cid))
     db.execute("INSERT INTO coop_recruit VALUES(?,1,1,?,1,1,3665,1900,5100,0)",(cid,o))
    if credit: db.execute("UPDATE coop_credit_account SET hash=?,site=1 WHERE campaign_id=?",(before,cid))
    if merc_departure:
     db.execute("UPDATE coop_credit_account SET status=4 WHERE campaign_id=?",(cid,))
     db.execute("INSERT INTO coop_credit_owner VALUES(?,40,1,?,1,200,1)",(cid,o))
     db.execute("INSERT INTO coop_credit_owner VALUES(?,41,2,?,1,150,1)",(cid,a))

  start()
  if live:
   w=req(owner,p+"/economy",o);assert w=={"kind":"checkpoint","generation":0,"checkpointHash":before,"commonPercent":25,"treasury":initial_treasury,"personal":initial_owner,"active":True},w
   req(other,p+"/economy",ghost,expected=404)
  if parallel_case:
   assert live and (not credit or parallel_team) and os.getenv("SOURCREAM_COOP_PARALLEL_SECTORS")=="1"
   runner=str(Path(__file__).parent/"coop-parallel-browser.cjs")
   crash=os.getenv("SOURCREAM_COOP_PARALLEL_CRASH_CASE")=="1"
   assert not(parallel_team and crash)
   subprocess.run(["node",runner,base,password,cid,str(artifacts),str(game/"data"),"crash" if crash else "team" if parallel_team else "normal"],check=True)
   if crash:
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(1,1,1)
     stage=db.execute("SELECT stage_id FROM session_context_stage WHERE campaign_id=?",(cid,)).fetchone()[0]
    path=root/"state"/("parallel-context-"+cid+"-"+stage)/"staging.sqlite"
    with sqlite3.connect(path) as db:assert db.execute("SELECT count(*) FROM sc13_context_command WHERE result='applied'").fetchone()[0]==2
    proc.kill();proc.wait(timeout=10);proc=None;log.close();time.sleep(13);start()
    subprocess.run(["node",runner,base,password,cid,str(artifacts),str(game/"data"),"recover"],check=True)
   stop()
   browser_final=json.loads((artifacts/"browser-result.json").read_text());expected_gen=browser_final["generation"]
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty,stamp,checkpoint=db.execute("SELECT epoch,generation,hash,dirty,world,checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==(2 if crash or os.getenv("SOURCREAM_COOP_PARALLEL_VOTE_HANDOFF")=="1" else 1)+(1 if browser_final.get("normalHandoff") else 0) and epoch==browser_final.get("epoch",epoch) and gen==expected_gen and dirty==0 and digest!=before and stamp==proof["world"] and hashlib.sha256(checkpoint).hexdigest()==digest
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(expected_gen,digest,39000,9750)
    assert db.execute("SELECT count(*) FROM session_context_publication WHERE campaign_id=?",(cid,)).fetchone()[0]==(browser_final.get("parallelGeneration",expected_gen) if crash else 2)
    assert db.execute("SELECT count(*) FROM session_context_stage WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,),(14625,)]
    if parallel_team:assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
   print("PASS authenticated browser parallel contexts, actual native moves, single main authority + wallet, disposable fixture")
  elif interrupt_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-interrupt-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,"first",str(artifacts)])
   try:
    for _ in range(2200):
     if (artifacts/"initiative-ready").exists() or (artifacts/"initiative-natural").exists():break
     assert run.poll() is None
     time.sleep(.1)
    actual=list((root/"state").glob("session-proof-*/ipc/encounter"))
    assert len(actual)==1,actual
    ipc=actual[0].parent
    if (artifacts/"initiative-ready").exists():(ipc/"qa-initiative").touch()
    else:assert (artifacts/"initiative-natural").exists()
    for _ in range(2200):
     if (artifacts/"interrupt-ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"interrupt-ready").exists()
    (ipc/"qa-interrupt").touch();(artifacts/"interrupt-go").touch()
    assert run.wait(timeout=310)==0
    assert (ipc/"qa-interrupt-confirmed").exists()
    (artifacts/"qa-interrupt-confirmed").write_bytes((ipc/"qa-interrupt-confirmed").read_bytes())
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=15)
   stop()
   mid=json.loads((artifacts/"interruption-mid.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==mid["generation"] and dirty==0
    assert db.execute("SELECT checkpoint_hash FROM coop_round_state WHERE campaign_id=?",(cid,)).fetchone()[0]==digest
    assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND action LIKE 'end-turn:%' AND result='applied'",(cid,)).fetchone()[0]==3
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   final=json.loads((artifacts/"interruption-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,final["generation"],0)
    assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND action LIKE 'end-turn:%' AND result='applied'",(cid,)).fetchone()[0]==4
   print("PASS original resolved interrupt fixture, separate owner control and mid-interrupt recovery")
  elif due_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-due-queue-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"first",str(artifacts)],check=True);stop()
   initial=json.loads((artifacts/"due-first.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert (epoch,gen,dirty)==(1,1,1) and digest!=before
    assert db.execute("SELECT generation,checkpoint_hash,outcome,world,mask,x,y FROM coop_auto_result WHERE campaign_id=?",(cid,)).fetchall()==[(1,digest,"victory",initial["world"],1,13,2)]
   assert (artifacts/"server.log").read_text().count("Cooperative QA original due event: prebattle")>=1
   start();subprocess.run(["node",runner,base,password,cid,"second",str(artifacts)],check=True);stop()
   final=json.loads((artifacts/"due-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,last,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert (epoch,gen,dirty)==(2,2,0) and last!=digest
    assert db.execute("SELECT generation,checkpoint_hash,outcome,world,mask,x,y FROM coop_auto_result WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[(1,digest,"victory",initial["world"],1,13,2),(2,last,"victory",final["world"],2,13,3)]
   assert (artifacts/"server.log").read_text().count("Cooperative QA original due event: prebattle")>=2
   start();subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True);stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(3,2,last,0)
   print("PASS two original encounters, deterministic due continuation and recovery without clock advance")
  elif auto_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-autoresolve-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"invasion" if auto_case=="invasion" else "first",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    if auto_case=="invasion":
     assert db.execute("SELECT count(*) FROM coop_auto_result WHERE campaign_id=?",(cid,)).fetchone()[0]==0
     assert gen==0 and digest==before
    else:
     final=json.loads((artifacts/"auto-final.json").read_text());result=final["autoResult"]
     assert epoch==1 and gen==final["generation"] and digest!=before and dirty==0
     assert db.execute("SELECT generation,checkpoint_hash,outcome,world,mask,x,y,z FROM coop_auto_result WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,result["outcome"],result["world"],3,result["x"],result["y"],result["z"])
     assert db.execute("SELECT actor,result FROM session_command WHERE campaign_id=? AND action LIKE 'battle-enter:%'",(cid,)).fetchall()==[(52,"cancelled")]
     assert db.execute("SELECT actor,result FROM session_command WHERE campaign_id=? AND action LIKE 'battle-auto:%' ORDER BY actor",(cid,)).fetchall()==[(51,"ready"),(52,"applied")]
   if auto_case!="invasion":
    start();subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True);stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest)
   print("PASS original autoresolve permission, votes and durable outcome")
  elif combat_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/("coop-withdrawal-browser.cjs" if withdrawal_case else "coop-aid-browser.cjs" if aid_case else "coop-observation-browser.cjs" if observe_case else "coop-combat-contact-browser.cjs" if contact_case else "coop-combat-actions-browser.cjs"))
   run=subprocess.Popen(["node",runner,base,password,cid,"first",str(artifacts),str(game/"data")])
   try:
    for _ in range(2200):
     if (artifacts/"initiative-ready").exists() or (artifacts/"initiative-natural").exists():break
     assert run.poll() is None
     time.sleep(.1)
    if (artifacts/"initiative-ready").exists():
     actual=list((root/"state").glob("session-proof-*/ipc/encounter"))
     assert len(actual)==1,actual
     (actual[0].parent/"qa-initiative").write_text("2\n" if contact_case or observe_case else "")
    else:assert (artifacts/"initiative-natural").exists()
    if observe_case:req(other,p+"/observe/2",ghost,expected=404)
    if aid_case:
     for _ in range(2200):
      if (artifacts/"aid-ready").exists():break
      assert run.poll() is None
      time.sleep(.1)
     assert (artifacts/"aid-ready").exists()
     actual=list((root/"state").glob("session-proof-*/ipc/encounter"));assert len(actual)==1
     (actual[0].parent/"qa-aid").touch()
     for _ in range(2200):
      f=actual[0].parent/"qa-aid-confirmed"
      if f.exists() and f.stat().st_size>0:break
      assert run.poll() is None
      time.sleep(.1)
     assert f.exists();(artifacts/"aid-fixture").write_bytes(f.read_bytes())
    if withdrawal_case=="final":
     for _ in range(2200):
      if (artifacts/"final-withdrawal-ready").exists():break
      assert run.poll() is None
      time.sleep(.1)
     assert (artifacts/"final-withdrawal-ready").exists()
     actual=list((root/"state").glob("session-proof-*/ipc/encounter"));assert len(actual)==1
     (actual[0].parent/"qa-final-withdrawal").touch()
     for _ in range(400):
      f=actual[0].parent/"qa-final-withdrawal-confirmed"
      if f.exists() and f.stat().st_size>0:break
      assert run.poll() is None
      time.sleep(.1)
     assert f.exists();(artifacts/"final-withdrawal-fixture").write_bytes(f.read_bytes())
    assert run.wait(timeout=600)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=15)
   stop()
   result=json.loads((artifacts/"combat-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==result["generation"] and digest!=before and dirty==0
    turnhash,raw=db.execute("SELECT checkpoint_hash,snapshot FROM coop_round_state WHERE campaign_id=?",(cid,)).fetchone()
    assert turnhash==digest and (int(raw.split()[3])==0 if withdrawal_case=="final" else int(raw.split()[3])==result["round"]["round"] and int(raw.split()[4])==result["round"]["index"])
    rows=db.execute("SELECT kind,before_ap,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    if withdrawal_case=="final":
     assert len(rows)==2 and all(r[0] in ("combat-retreat","battle-retreat") and r[4]==result["world"] for r in rows) and [r[3] for r in rows]==["withdrawn","withdrawn-final"],rows
    elif withdrawal_case:
     assert len(rows)==1 and rows[0][0]=="combat-retreat" and rows[0][3]=="withdrawn" and rows[0][4]==result["world"],rows
    elif aid_case:
     assert any(r[0]=="combat-aid" and r[3]=="complete" for r in rows),rows
     effects=db.execute("SELECT giver,giver_slot,target,target_slot,before_ap,after_ap,before_kit,after_kit,before_bleeding,after_bleeding,world FROM coop_aid_effect WHERE campaign_id=? ORDER BY generation,ordinal",(cid,)).fetchall()
     assert effects and any(r[1]!=r[3] and r[4]>r[5] and r[6]>r[7] and r[8]>r[9] and r[10]==result["world"] for r in effects),effects
     print("Original completed aid receipts",effects)
    elif observe_case:assert not rows,rows
    elif contact_case:assert any(r[0]=="combat-equip" and r[1]==r[2] and r[3]=="complete" for r in rows) and any(r[0]=="combat-contact" and r[1]>r[2] and r[3]=="complete" for r in rows) and all(r[4]==result["world"] for r in rows),rows
    else:assert len(rows)==2 and all(r[1]>r[2] and r[4]==result["world"] for r in rows),rows
    print("Actual original action receipts",rows)
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts),str(game/"data")],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest)
   print("PASS original combat actions persist with authoritative checkpoint")
  elif initiative_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-initiative-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,"first",str(artifacts)])
   try:
    for _ in range(2200):
     if (artifacts/"initiative-ready").exists() or (artifacts/"initiative-natural").exists():break
     assert run.poll() is None
     time.sleep(.1)
    if (artifacts/"initiative-ready").exists():
     actual=list((root/"state").glob("session-proof-*/ipc/encounter"))
     assert len(actual)==1,actual
     (actual[0].parent/"qa-initiative").touch()
    else:assert (artifacts/"initiative-natural").exists()
    assert run.wait(timeout=310)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=15)
   stop()
   result=json.loads((artifacts/"round-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==result["generation"] and digest!=before and dirty==0
    turnhash,raw=db.execute("SELECT checkpoint_hash,snapshot FROM coop_round_state WHERE campaign_id=?",(cid,)).fetchone()
    assert turnhash==digest and int(raw.split()[3])==result["round"]["round"] and int(raw.split()[4])==result["round"]["index"]
    assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=? AND action LIKE 'end-turn:%' AND result='applied'",(cid,)).fetchone()[0]==2
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest)
   print("PASS original initiative schedule persists with authoritative checkpoint")
  elif multi_battle_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-multi-battle-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"first",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==1 and digest!=before and dirty==0
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(1,digest,39000,9750)
    assert db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[(51,"battle-enter:30","ready",0),(52,"battle-enter:30","applied",1)]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,1,digest)
   print("PASS independently approved original joint battle deployment and independent browser rendering")
  elif battle_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-battle-entry-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"first",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==1 and digest!=before and dirty==0
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(1,digest,39000,9750)
    assert db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=?",(cid,)).fetchall()==[(51,"battle-enter:30","applied",1)]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,1,digest)
   print("PASS original battle entry persists without running other due encounter")
  elif encounter_case:
   assert live and not credit and len(encounter_sha)==64 and before==encounter_sha
   runner=str(Path(__file__).parent/"coop-encounter-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"first",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==0 and digest==before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(0,before,39000,9750)
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   assert (artifacts/"encounter-first.json").read_text()==(artifacts/"encounter-restart.json").read_text()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,0,before)
   print("PASS original simultaneous encounter order identical after recovery from the unchanged prior checkpoint")
  elif chat_case:
   req(other,p+"/communications",ghost,expected=404)
   req(other,p+"/communications",ghost,{"requestId":uuid.uuid4().hex,"text":"not a member"},expected=404)
   req(alice,p+"/communications",o,expected=403)
   req(owner,p+"/communications",o,{"requestId":uuid.uuid4().hex,"text":"forged","author":"Alice"},expected=400)
   assert req(owner,p+"/communications",o)=={"messages":[],"more":False}
   runner=str(Path(__file__).parent/"coop-communications-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert (epoch,gen,digest,dirty)==(1,0,before,0)
    assert db.execute("SELECT seq,author,text FROM coop_chat WHERE campaign_id=? ORDER BY seq",(cid,)).fetchall()==[(1,o,"QA mensagem <img src=x onerror=alert(1)> literal"),(2,a,"QA confirmação perdida e repetida"),(3,o,"QA do lobby enquanto o outro jogador está ausente")]
    request_id=db.execute("SELECT request_id FROM coop_chat WHERE campaign_id=? AND seq=2",(cid,)).fetchone()[0]
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_CHAT_RESTART="1"),check=True)
   assert req(alice,p+"/communications",a,{"requestId":request_id,"text":"QA confirmação perdida e repetida"})=={"seq":2}
   req(alice,p+"/communications",a,{"requestId":request_id,"text":"alterado"},expected=409)
   assert [m["seq"] for m in req(owner,p+"/communications?after=1",o)["messages"]]==[2,3]
   for i in range(8):req(alice,p+"/communications",a,{"requestId":uuid.uuid4().hex,"text":"rate QA "+str(i)})
   req(alice,p+"/communications",a,{"requestId":uuid.uuid4().hex,"text":"rate exceeded"},expected=429)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,0,before,0)
    assert db.execute("SELECT count(*) FROM coop_chat WHERE campaign_id=?",(cid,)).fetchone()[0]==11
   print("PASS campaign text authorization, durable replay, rate bound and independent engine checkpoint")
  elif mine_case:
   assert live and not credit and len(mine_sha)==64 and before==mine_sha
   runner=str(Path(__file__).parent/"coop-mine-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"initial",str(artifacts)],check=True)
   stop()
   final=json.loads((artifacts/"mine-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==final["gen"] and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000+final["amount"],final["a"][1])
    rows=db.execute("SELECT code,amount,aggregate_after,treasury_delta,minute FROM coop_wallet_event WHERE campaign_id=? ORDER BY generation,ordinal",(cid,)).fetchall()
    assert len(rows)==1 and rows[0][0] in (16,17) and rows[0][1]==final["amount"] and rows[0][2]==39000+final["amount"] and rows[0][3]==final["amount"]//4
    assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(final["a"][0],),(final["b"][0],)]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==1
   print("PASS real scheduled mine transaction and wallet split exactly once")
  elif sector_visit:
   assert live and not credit and before=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"
   runner=str(Path(__file__).parent/"coop-sector-visit-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"initial",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=6 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT result,generation FROM coop_sector_visit WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("applied",1),("applied",2),("applied",gen-1),("applied",gen)]
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original safe sector transitions, ownership and restart")
   if os.getenv("SOURCREAM_COOP_M2_SECTOR_CONTEXT_FIXTURE")=="1":
    # Separate disposable M2 test baseline only (not real campaign and
    # never integrated-state). Two groups reached different sectors via
    # original travel in this proof; freeze the verified original map save.
    assert os.getenv("SOURCREAM_COOP_M2_SECTOR_TIMING_QA")=="1" and before=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     e,g,h,dirty,w,original=db.execute("SELECT epoch,generation,hash,dirty,world,checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert (e,g,h,dirty)==(2,gen,digest,0) and hashlib.sha256(original).hexdigest()==h
    assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
    final=json.loads((artifacts/"sector-visit-final.json").read_text())
    assert final["a"][0]["x"]==13 and final["a"][0]["y"]==2 and final["b"][0]["x"]==13 and final["b"][0]["y"]==3
    (artifacts/"sector-context-fixture.sav").write_bytes(original)
    (artifacts/"sector-context-fixture.json").write_text(json.dumps({"kind":"explicit-disposable-sc13-sector-context-fixture-v1","sha256":h,"sourceSha256":before,"generation":g,"world":w,"sectors":[[13,2,0],[13,3,0]]}))
    assert not (artifacts/"integrated-state").exists()
    print("PASS isolated multi-sector QA fixture saved from original travel; never use for M4")
  elif exit_grid_case:
   assert live and not credit and len(sector_sha)==64 and before==sector_sha
   runner=str(Path(__file__).parent/"coop-exit-grid-browser.cjs")
   for mode,expected_epoch in [("up",1)] if exit_grid_case=="up-only" else [("down",1),("up",2)]:
    if expected_epoch>1:start()
    run=subprocess.Popen(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_EXIT_GRID_MODE=mode))
    try:
     for label,profile in [("A",51),("B",52)]:
      for _ in range(2200):
       if (artifacts/f"exit-{mode}-{label}-ready").exists():break
       assert run.poll() is None
       time.sleep(.1)
      assert (artifacts/f"exit-{mode}-{label}-ready").exists()
      actual=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(actual)==1
      ipc=actual[0].parent;f=ipc/"qa-exit-grid-confirmed";f.unlink(missing_ok=True);(ipc/"qa-exit-grid").write_text(str(profile))
      for _ in range(450):
       if f.exists() and f.stat().st_size>0:break
       assert run.poll() is None
       time.sleep(.1)
      assert f.exists();(artifacts/f"exit-{mode}-{label}-fixture").write_bytes(f.read_bytes())
     assert run.wait(timeout=310)==0
    finally:
     if run.poll() is None:run.terminate();run.wait(timeout=15)
    stop();final=json.loads((artifacts/f"exit-{mode}-final.json").read_text())
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert epoch==expected_epoch and gen==final["generation"] and digest!=before and dirty==0
     rows=db.execute("SELECT actor,from_z,to_z,loaded,world FROM coop_exit_grid WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
     expected=[] if exit_grid_case=="up-only" else [(51,0,1,0,final["world"]),(52,0,1,1,final["world"])]
     if mode=="up":expected += [(51,1,0,0,final["world"]),(52,1,0,1,final["world"])]
     assert rows==expected,rows
   start();subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_EXIT_GRID_MODE="restart"),check=True);stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2 if exit_grid_case=="up-only" else 3,gen,digest)
   print("PASS original independent exit-grid transitions down/up and durable checkpoints")
  elif sector_case:
   assert live and not credit and len(sector_sha)==64 and before==sector_sha
   runner=str(Path(__file__).parent/"coop-sector-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(1,0,before,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(0,before,39000,9750)
   print("PASS B13 render only, original native checkpoint unchanged")
  elif money_case and os.getenv("SOURCREAM_COOP_M2_MONEY_CRASH")=="1":
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-money-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_MONEY_CRASH="before"))
   native_pid=None
   try:
    for _ in range(1500):
     if (artifacts/"cash-ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"cash-ready").exists()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     generation,digest,dirty=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert generation==1 and dirty==0 and digest!=before
    children=set()
    for task in Path(f"/proc/{proc.pid}/task").iterdir():
     try:children.update(map(int,(task/"children").read_text().split()))
     except FileNotFoundError:pass
    exact=[]
    for pid in children:
     try:
      if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
     except FileNotFoundError:pass
    assert len(exact)==1,exact
    native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
    (artifacts/"cash-go").touch()
    for _ in range(100):
     if (artifacts/"cash-pending.json").exists():break
     time.sleep(.05)
    pending=json.loads((artifacts/"cash-pending.json").read_text())
    for _ in range(100):
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      row=db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()
      runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     if row==("pending",1):break
     time.sleep(.05)
    assert row==("pending",1) and runtime==(1,digest,1)
    proc.kill();proc.wait(timeout=10);proc=None;log.close()
    os.kill(native_pid,signal.SIGKILL);native_pid=None
    assert run.wait(timeout=25)==0
   finally:
    if native_pid is not None:
     try:os.kill(native_pid,signal.SIGCONT)
     except ProcessLookupError:pass
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_MONEY_CRASH="after"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,1,digest,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(1,digest,39000,9750)
    assert db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",1)
   print("PASS cash deposit intent abandoned; physical cash and exact preceding checkpoint preserved")
  elif money_case:
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-money-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,51000,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,1),(26625,1)]
    assert db.execute("SELECT generation,ordinal,code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(2,0,27,52,12000,51000,0)]
    assert db.execute("SELECT account,amount FROM coop_wallet_share WHERE campaign_id=?",(cid,)).fetchall()==[(a,12000)]
    rows=db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=? AND result='applied' ORDER BY generation",(cid,)).fetchall()
    assert [r[0] for r in rows]==[52,52] and [r[3] for r in rows]==[1,2] and rows[0][1].startswith("pickup:") and rows[1][1].startswith("deposit:")
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_MONEY_RESTART="1"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==1
   print("PASS original physical cash receipt credited only to collector and persisted")
  elif loot_case and os.getenv("SOURCREAM_COOP_M2_LOOT_CRASH")=="1":
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-loot-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_LOOT_CRASH="before"))
   native_pid=None
   try:
    for _ in range(1500):
     if (artifacts/"loot-ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"loot-ready").exists()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     generation,digest,dirty=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert generation==3 and dirty==0 and digest!=before
    children=set()
    for task in Path(f"/proc/{proc.pid}/task").iterdir():
     try:children.update(map(int,(task/"children").read_text().split()))
     except FileNotFoundError:pass
    exact=[]
    for pid in children:
     try:
      if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
     except FileNotFoundError:pass
    assert len(exact)==1,exact
    native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
    (artifacts/"loot-go").touch()
    for _ in range(100):
     if (artifacts/"loot-pending.json").exists():break
     time.sleep(.05)
    pending=json.loads((artifacts/"loot-pending.json").read_text())
    for _ in range(100):
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      row=db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()
      runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     if row==("pending",3):break
     time.sleep(.05)
    assert row==("pending",3) and runtime==(3,digest,1)
    proc.kill();proc.wait(timeout=10);proc=None;log.close()
    os.kill(native_pid,signal.SIGKILL);native_pid=None
    assert run.wait(timeout=25)==0
   finally:
    if native_pid is not None:
     try:os.kill(native_pid,signal.SIGCONT)
     except ProcessLookupError:pass
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_LOOT_CRASH="after"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,3,digest,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(3,digest,39000,9750)
    assert db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",3)
   print("PASS loot intent abandoned before motor action, original item remains on ground")
  elif loot_case:
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-loot-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==4 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    rows=db.execute("SELECT actor,action,result,generation FROM session_command WHERE campaign_id=? AND result='applied' ORDER BY generation",(cid,)).fetchall()
    assert [r[0] for r in rows]==[51,51,52,52] and [r[3] for r in rows]==[1,2,3,4]
    assert rows[0][1].startswith("drop:") and rows[1][1].startswith("walk:") and rows[2][1].startswith("walk:") and rows[3][1].startswith("pickup:")
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_LOOT_RESTART="1"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original letter conserved across drop/walk/pickup and restart")
  elif npc_follow_case:
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/("coop-npc-hideout-browser.cjs" if os.getenv("SOURCREAM_COOP_M2_NPC_HIDEOUT_CASE")=="1" else "coop-npc-route-browser.cjs" if os.getenv("SOURCREAM_COOP_M2_NPC_ROUTE_CASE")=="1" else "coop-npc-follow-browser.cjs"))
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True);stop()
   final=json.loads((artifacts/"npc-follow-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty,original=db.execute("SELECT epoch,generation,hash,dirty,checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==final["generation"] and digest!=before and dirty==0 and hashlib.sha256(original).hexdigest()==digest
    rows=db.execute("SELECT actor,target,kind,world FROM coop_npc_action WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    if final.get("hideout"):
     assert len(rows)==final["talks"]+final["waits"] and all(a==51 and (k=="npc-talk" and t in (57,58,59,60,101,114) or k=="npc-wait" and t==-1) and w==final["world"] for a,t,k,w in rows),rows
     story=db.execute("SELECT actor,group_id,from_x,from_y,from_z,to_x,to_y,to_z,world FROM coop_npc_story WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
     if final["sector"]==[10,1,1]:assert story==[(51,30,10,1,0,10,1,1,final["world"])],story
     else:assert not story
    else:assert rows==([(51,101,"npc-talk",final["world"])]*final["talks"] if final.get("search") else [(51,-1 if final.get("idle") else 101,"npc-wait",final["world"])]*final["waits"]),rows
    if final.get("route"):
     assert db.execute("SELECT result,next_x,next_y FROM coop_group_move WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("applied",10,1)]
     assert db.execute("SELECT result FROM coop_sector_visit WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("applied",),("applied",)]
    (artifacts/"original-follow-checkpoint.sav").write_bytes(original)
   print("PASS original NPC follow checkpoint preserved")
  elif npc_case:
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-npc-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,str(game/"data"),str(artifacts)])
   try:
    for _ in range(2200):
     if (artifacts/"npc-ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    actual=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(actual)==1
    ipc=actual[0].parent;(ipc/"qa-npc").touch()
    for _ in range(400):
     f=ipc/"qa-npc-confirmed"
     if f.exists() and f.stat().st_size>0:break
     assert run.poll() is None
     time.sleep(.1)
    assert f.exists();(artifacts/"npc-fixture").write_bytes(f.read_bytes())
    assert run.wait(timeout=310)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=15)
   stop();final=json.loads((artifacts/"npc-final.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==final["generation"] and digest!=before and dirty==0
    rows=db.execute("SELECT actor,target,kind,given,world,checkpoint_hash FROM coop_npc_action WHERE campaign_id=?",(cid,)).fetchall();assert rows==[(51,101,"npc-letter",1,final["world"],digest)],rows
    if os.getenv("SOURCREAM_COOP_M2_NPC_EXPORT")=="1":
     original=db.execute("SELECT checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()[0]
     assert hashlib.sha256(original).hexdigest()==digest
     (artifacts/"original-letter-checkpoint.sav").write_bytes(original)
     print("Original NPC facts from receipt",db.execute("SELECT delivered,read_letter,quest FROM coop_npc_action WHERE campaign_id=?",(cid,)).fetchall())
   start();subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_NPC_RESTART="1"),check=True);stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:assert db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest)
   print("PASS original NPC letter and private dialogue result persists")
  elif motion_case:
   assert live and credit and len(motion_sha)==64 and before==motion_sha
   runner=str(Path(__file__).parent/"coop-motion-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT actor,result,generation FROM session_command WHERE campaign_id=? AND result='applied' ORDER BY generation",(cid,)).fetchall()==[(40,"applied",1),(41,"applied",2)]
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_MOTION_RESTART="1"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original local tactical paths, per-owner state and native restart")
  elif multi_case:
   assert live and credit and before=="0f101777b275335db81bcb4feed8039b66727e31c3f14ad67b0638f5a48e4f7d"
   runner=str(Path(__file__).parent/"coop-multi-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT actor,result,generation FROM session_command WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[(40,"applied",1),(41,"applied",2)]
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   start()
   subprocess.run(["node",runner,base,password,cid,str(game/"data"),str(artifacts)],env=dict(os.environ,SOURCREAM_COOP_M2_MULTI_RESTART="1"),check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS multi-actor actual posture, per-owner private state and restart")
  elif squad_mode=="crash":
   assert live and credit and common and before=="d8a7f89268c855ab339d9db755f0b707b04e8338af5a35897ff968d61b23b132"
   runner=str(Path(__file__).parent/"coop-squad-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,"before-crash",str(artifacts)])
   native_pid=None
   try:
    for _ in range(1200):
     if (artifacts/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"ready").exists()
    paths=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(paths)==1
    (paths[0].parent/"qa-departure").write_text("arrival-merc\n")
    (artifacts/"go").touch()
    for _ in range(1200):
     if (artifacts/"squad-ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"squad-ready").exists()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     generation,digest,dirty=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert generation>=1 and dirty==0 and digest!=before
    children=set()
    for task in Path(f"/proc/{proc.pid}/task").iterdir():
     try:children.update(map(int,(task/"children").read_text().split()))
     except FileNotFoundError:pass
    exact=[]
    for pid in children:
     try:
      if Path(f"/proc/{pid}/exe").resolve()==(Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).parent/"ja2").resolve():exact.append(pid)
     except FileNotFoundError:pass
    assert len(exact)==1,exact
    native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
    (artifacts/"squad-go").touch()
    for _ in range(100):
     if (artifacts/"squad-pending.json").exists():break
     time.sleep(.05)
    pending=json.loads((artifacts/"squad-pending.json").read_text())
    for _ in range(100):
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      row=db.execute("SELECT result,generation FROM coop_squad_intent WHERE request_id=?",(pending["requestId"],)).fetchone()
      runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     if row==("pending",generation):break
     time.sleep(.05)
    assert row==("pending",generation) and runtime==(generation,digest,1)
    proc.kill();proc.wait(timeout=10);proc=None;log.close()
    os.kill(native_pid,signal.SIGKILL);native_pid=None
    assert run.wait(timeout=25)==0
   finally:
    if native_pid is not None:
     try:os.kill(native_pid,signal.SIGCONT)
     except ProcessLookupError:pass
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   start()
   subprocess.run(["node",runner,base,password,cid,"after-crash",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,generation,digest,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(generation,digest,39000,9750)
    assert db.execute("SELECT result,generation FROM coop_squad_intent WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",generation)
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
   print("PASS original squad intent abandoned before motor action, group/save/inventory/credit untouched")
  elif squad_case:
   assert live and credit and common and before=="d8a7f89268c855ab339d9db755f0b707b04e8338af5a35897ff968d61b23b132"
   runner=str(Path(__file__).parent/"coop-squad-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,"initial",str(artifacts)])
   try:
    for _ in range(1200):
     if (artifacts/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"ready").exists()
    paths=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(paths)==1
    (paths[0].parent/"qa-departure").write_text("arrival-merc\n")
    (artifacts/"go").touch()
    assert run.wait(timeout=120)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and dirty==0 and gen>=4 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,1),(14625,1)]
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,1,200,1),(41,2,1,150,1)]
    assert db.execute("SELECT profile,slot,kind FROM coop_arrival WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,"merc"),(41,2,"merc")]
    rows=db.execute("SELECT result,generation FROM coop_squad_intent WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    assert rows==[("applied",gen-2),("applied",gen-1),("applied",gen)]
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original squad assignment, inventory/debt conservation and checkpoint restart")
  elif trade_case=="boundaries":
   assert live and not credit and before=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"
   runner=str(Path(__file__).parent/"coop-item-trade-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"boundaries",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and dirty==0 and gen>=5
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT status FROM coop_item_offer WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("cancelled",),("cancelled",)]
    assert db.execute("SELECT count(*) FROM coop_item_intent WHERE campaign_id=? AND result='applied'",(cid,)).fetchone()[0]==0
   print("PASS trade boundary scenarios, no transfer or financial effect")
  elif trade_case=="crash":
   assert live and not credit and before=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"
   runner=str(Path(__file__).parent/"coop-item-trade-browser.cjs")
   run=subprocess.Popen(["node",runner,base,password,cid,"before-crash",str(artifacts)])
   native_pid=None
   try:
    for _ in range(1200):
     if (artifacts/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    assert (artifacts/"ready").exists()
    children=set()
    for task in Path(f"/proc/{proc.pid}/task").iterdir():
     try:children.update(map(int,(task/"children").read_text().split()))
     except FileNotFoundError:pass
    exact=[]
    for pid in children:
     try:
      if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
     except FileNotFoundError:pass
    assert len(exact)==1,exact
    native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
    (artifacts/"go").touch()
    for _ in range(100):
     if (artifacts/"pending.json").exists():break
     time.sleep(.05)
    pending=json.loads((artifacts/"pending.json").read_text())
    for _ in range(100):
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      row=db.execute("SELECT result,generation FROM coop_item_intent WHERE request_id=?",(pending["requestId"],)).fetchone()
      runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     if row==("pending",3):break
     time.sleep(.05)
    assert row==("pending",3) and runtime==(3,before,1)
    proc.kill();proc.wait(timeout=10);proc=None;log.close()
    os.kill(native_pid,signal.SIGKILL);native_pid=None
    assert run.wait(timeout=25)==0
   finally:
    if native_pid is not None:
     try:os.kill(native_pid,signal.SIGCONT)
     except ProcessLookupError:pass
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   start()
   subprocess.run(["node",runner,base,password,cid,"after-crash",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,3,before,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(3,before,39000,9750)
    assert db.execute("SELECT result,generation FROM coop_item_intent WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",3)
    assert db.execute("SELECT status FROM coop_item_offer WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("cancelled",),("abandoned",)]
   print("PASS item acceptance intent abandoned before motor action; original inventories and wallet untouched")
  elif trade_case=="1":
   assert live and not credit and before=="ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d"
   runner=str(Path(__file__).parent/"coop-item-trade-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"initial",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen==4 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,1),(14625,1)]
    assert db.execute("SELECT result,generation FROM coop_item_intent WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("offered",1),("cancelled",2),("offered",3),("applied",4)]
    assert db.execute("SELECT status FROM coop_item_offer WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("cancelled",),("accepted",)]
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
   print("PASS original item trade, consent, conservation, idempotency, same wallet and restart")
  elif move_case=="crash":
   assert live and common and not credit and before=="44458e9b549910510da284847dd6e9fbb811510b8a61715a512b9d0bfcbb7fca"
   runner=str(Path(__file__).parent/"coop-group-move-browser.cjs")
   coordination=root/"move-precommit";coordination.mkdir()
   run=subprocess.Popen(["node",runner,base,password,cid,"before-crash",str(coordination)])
   native_pid=None
   try:
    for _ in range(1200):
     if (coordination/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    children=set()
    for task in Path(f"/proc/{proc.pid}/task").iterdir():
     try:children.update(map(int,(task/"children").read_text().split()))
     except FileNotFoundError:pass
    exact=[]
    for pid in children:
     try:
      if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
     except FileNotFoundError:pass
    assert len(exact)==1,exact
    native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
    (coordination/"go").touch()
    for _ in range(100):
     if (coordination/"pending.json").exists():break
     time.sleep(.05)
    pending=json.loads((coordination/"pending.json").read_text())
    for _ in range(100):
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      row=db.execute("SELECT result,generation FROM coop_group_move WHERE request_id=?",(pending["requestId"],)).fetchone()
      runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     if row==("pending",0):break
     time.sleep(.05)
    assert row==("pending",0) and runtime==(0,before,1)
    proc.kill();proc.wait(timeout=10);proc=None;log.close()
    os.kill(native_pid,signal.SIGKILL);native_pid=None
    assert run.wait(timeout=25)==0
   finally:
    if native_pid is not None:
     try:os.kill(native_pid,signal.SIGCONT)
     except ProcessLookupError:pass
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   start()
   subprocess.run(["node",runner,base,password,cid,"after-crash",str(coordination)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,0,before,0)
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(0,before,39000,9750)
    assert db.execute("SELECT result,generation FROM coop_group_move WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",0)
   print("PASS group move intent abandoned before motor action; original route and wallet untouched")
  elif move_case in ("1","travel"):
   assert live and common and not credit and before==("ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d" if travel else "44458e9b549910510da284847dd6e9fbb811510b8a61715a512b9d0bfcbb7fca")
   runner=str(Path(__file__).parent/"coop-group-move-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"travel" if travel else "initial",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and dirty==0 and (gen>=3 if travel else gen==2) and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,39000,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,1),(14625,1)]
    rows=db.execute("SELECT payload,result,generation,next_x,next_y,eta FROM coop_group_move WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    assert len(rows)==2 and all(r[1]=="applied" and r[5]>1860 for r in rows)
    first,second=[json.loads(r[0]) for r in rows]
    base_gen=0
    if travel:
     measurement=json.loads((artifacts/"clock.json").read_text())
     assert measurement["world"]>measurement["initial"] and measurement["low"]=={"effective":2,"actual":2} and measurement["medium"]=={"effective":3,"actual":3}
     base_gen=measurement["generation"];assert base_gen>=1
    assert (first["actor"],first["group"],first["x"],first["y"],rows[0][2],rows[0][3],rows[0][4])==(51,30,14,2,base_gen+1,14,2)
    assert (second["actor"],second["group"],second["x"],second["y"],rows[1][2],rows[1][3],rows[1][4])==(52,31,13,3,base_gen+2,13,3)
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"travel-restart" if travel else "restart",str(artifacts)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original foot group routes, unique ownership, restart and no financial mutation"+("; actual independent sector arrivals and minimum clock speed" if travel else ""))
  elif arrival:
   assert live and common and not credit
   runner=str(Path(__file__).parent/"coop-observer-browser.cjs")
   coordination=root/"arrival-coordination";coordination.mkdir()
   run=subprocess.Popen(["node",runner,base,password,cid,"arrival-aim",str(coordination)])
   try:
    for _ in range(1200):
     if (coordination/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    paths=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(paths)==1
    (paths[0].parent/"qa-departure").write_text("arrival-aim\n")
    (coordination/"go").touch()
    assert run.wait(timeout=90)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   stop()
   result=json.loads((coordination/"result.json").read_text())
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=1 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,35335,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(10960,1),(14625,1)]
    assert db.execute("SELECT profile,slot,kind,days,old_end,new_end,group_id FROM coop_arrival WHERE campaign_id=?",(cid,)).fetchall()==[(1,1,"aim",1,5100,result["end"],result["group"])]
    assert db.execute("SELECT contract_end FROM coop_recruit WHERE campaign_id=? AND profile=1",(cid,)).fetchone()[0]==result["end"]
    assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"arrival-restart",str(coordination)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original arrival recalculates contract with no debit, exclusive groups in same sector and restart",result)
  elif departure:
   assert live and common and not credit
   runner=str(Path(__file__).parent/"coop-observer-browser.cjs")
   coordination=root/"departure-coordination";coordination.mkdir()
   run=subprocess.Popen(["node",runner,base,password,cid,observer_case,str(coordination)])
   try:
    for _ in range(1200):
     if (coordination/"ready.json").exists():break
     assert run.poll() is None
     time.sleep(.1)
    expected=json.loads((coordination/"ready.json").read_text())
    mode=observer_case.removeprefix("departure-")
    assert expected["refund"]>0 and expected["refund"]<=1900
    paths=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(paths)==1
    (paths[0].parent/"qa-departure").write_text(mode+"\n")
    (coordination/"go").touch()
    assert run.wait(timeout=90)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   stop()
   refund=expected["refund"]
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=1 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,35335+refund,20710+refund)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(0,0),(14625,1)]
    assert db.execute("SELECT profile,slot,kind FROM coop_lifecycle_death WHERE campaign_id=?",(cid,)).fetchall()==[(51,1,"imp")]
    assert db.execute("SELECT swept FROM coop_observer WHERE campaign_id=?",(cid,)).fetchall()==[(10960+refund,)]
    assert db.execute("SELECT profile,slot,deposit,refund,status FROM coop_departure WHERE campaign_id=?",(cid,)).fetchall()==[(1,1,1900,refund,-6)]
    assert db.execute("SELECT code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(19 if mode=="full" else 20,1,refund,35335+refund,0)]
    assert db.execute("SELECT amount FROM coop_wallet_share WHERE campaign_id=? AND account=?",(cid,o)).fetchall()==[(refund,)]
    assert db.execute("SELECT count(*) FROM coop_recruit WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,"departure-restart",str(coordination)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
    assert db.execute("SELECT count(*) FROM coop_departure WHERE campaign_id=?",(cid,)).fetchone()[0]==1
   print("PASS original AIM departure, former owner medical refund, atomic observer sweep and restart",mode,refund)
  elif survivor:
   assert live and common and not credit
   runner=str(Path(__file__).parent/"coop-observer-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"survivor"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,34485,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(10110,1),(14625,1)]
    assert db.execute("SELECT profile,slot,kind FROM coop_lifecycle_death WHERE campaign_id=?",(cid,)).fetchall()==[(51,1,"imp")]
    assert db.execute("SELECT count(*) FROM coop_observer WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    assert db.execute("SELECT code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(13,1,-850,34485,0)]
    assert db.execute("SELECT profile,slot,days FROM coop_recruit WHERE campaign_id=?",(cid,)).fetchall()==[(1,1,2)]
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,"survivor-restart"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original death does not eliminate owner of living recruit; actual renewal and restart")
  elif observer:
   assert live and common and not credit
   runner=str(Path(__file__).parent/"coop-observer-browser.cjs")
   expected_epoch=1
   if observer_case=="crash":
    coordination=root/"observer-precommit";coordination.mkdir()
    run=subprocess.Popen(["node",runner,base,password,cid,"before-crash",str(coordination)])
    host_stopped=False;native_pid=None
    try:
     for _ in range(1200):
      if (coordination/"ready.json").exists():break
      assert run.poll() is None
      time.sleep(.1)
     assert json.loads((coordination/"ready.json").read_text())=={"generation":0,"epoch":1}
     children=set()
     for task in Path(f"/proc/{proc.pid}/task").iterdir():
      try:children.update(map(int,(task/"children").read_text().split()))
      except FileNotFoundError:pass
     exact=[]
     for pid in children:
      try:
       if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
      except FileNotFoundError:pass
     assert len(exact)==1,exact
     native_pid=exact[0]
     os.kill(proc.pid,signal.SIGSTOP);host_stopped=True
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      assert db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(0,before,1)
     # A stopped host cannot commit. The expired permit causes the original
     # native worker to pause and publish the next immutable checkpoint.
     f=None
     for _ in range(100):
      fs=list((root/"state").glob("session-proof-*/ipc/checkpoint-1.lifecycle"))
      if fs:f=fs[0];break
      time.sleep(.1)
     assert f and "51 1 imp dead" in f.read_text()
     assert (f.parent/"checkpoint-1.sav").exists()
     proc.kill();proc.wait(timeout=10);proc=None;log.close();host_stopped=False
     try:os.kill(native_pid,signal.SIGKILL)
     except ProcessLookupError:pass
     native_pid=None
     assert run.wait(timeout=25)==0
     with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
      assert db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(0,before,1)
      assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,1),(14625,1)]
      assert db.execute("SELECT count(*) FROM coop_observer WHERE campaign_id=?",(cid,)).fetchone()[0]==0
      assert db.execute("SELECT count(*) FROM coop_lifecycle_death WHERE campaign_id=?",(cid,)).fetchone()[0]==0
     print("PASS native immutable death checkpoint before host commit: old wallet and active set intact")
    finally:
     if host_stopped and proc:os.kill(proc.pid,signal.SIGCONT)
     if native_pid is not None:
      try:os.kill(native_pid,signal.SIGCONT)
      except ProcessLookupError:pass
     if run.poll() is None:run.terminate();run.wait(timeout=10)
    start();expected_epoch=2
    subprocess.run(["node",runner,base,password,cid,"after-crash"],check=True)
   else:subprocess.run(["node",runner,base,password,cid,"initial"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==expected_epoch and gen>=2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,38250,23625)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(0,0),(14625,1)]
    assert db.execute("SELECT profile,slot,kind FROM coop_lifecycle_death WHERE campaign_id=?",(cid,)).fetchall()==[(51,1,"imp")]
    assert db.execute("SELECT swept FROM coop_observer WHERE campaign_id=?",(cid,)).fetchall()==[(14625,)]
    assert db.execute("SELECT code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(25,28,-750,38250,-750)]
    assert db.execute("SELECT count(*) FROM coop_common_voter WHERE campaign_id=?",(cid,)).fetchone()[0]==1
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(expected_epoch+1,gen,digest,0)
    assert db.execute("SELECT count(*) FROM coop_observer WHERE campaign_id=?",(cid,)).fetchone()[0]==1
   print("PASS original death, observer sweep once, sole active vote, native checkpoint and restart")
  elif merc_departure:
   assert credit and live and common
   runner=str(Path(__file__).parent/"coop-merc-credit-browser.cjs")
   coordination=root/"merc-departure";coordination.mkdir()
   run=subprocess.Popen(["node",runner,base,password,cid,"departure",str(coordination)])
   try:
    for _ in range(1200):
     if (coordination/"ready").exists():break
     assert run.poll() is None
     time.sleep(.1)
    paths=list((root/"state").glob("session-proof-*/ipc/roster"));assert len(paths)==1
    (paths[0].parent/"qa-departure").write_text("merc\n")
    (coordination/"go").touch()
    assert run.wait(timeout=90)==0
   finally:
    if run.poll() is None:run.terminate();run.wait(timeout=10)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert epoch==1 and gen>=2 and dirty==0 and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(gen,digest,38800,9750)
    assert db.execute("SELECT balance,active FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14425,1),(14625,1)]
    assert db.execute("SELECT profile,slot,days,rate,controlled FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,0,200,0),(41,2,1,150,1)]
    assert db.execute("SELECT profile,slot,kind,days,rate,refund FROM coop_departure WHERE campaign_id=?",(cid,)).fetchall()==[(40,1,"merc",1,200,0)]
    assert db.execute("SELECT code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(5,40,-200,38800,0)]
    assert db.execute("SELECT count(*) FROM coop_observer WHERE campaign_id=?",(cid,)).fetchone()[0]==0
   start()
   subprocess.run(["node",runner,base,password,cid,"departure-restart",str(coordination)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,gen,digest,0)
   print("PASS original MERC departure releases command control, keeps private debt, original payment and restart")
  elif credit:
   assert live
   runner=str(Path(__file__).parent/"coop-merc-credit-browser.cjs")
   req(other,p+"/credit-account",ghost,expected=404)
   subprocess.run(["node",runner,base,password,cid,"initial"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert (epoch,gen,dirty)==(1,4,0) and digest!=before
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(4,digest,38800,9750)
    assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14425,),(14625,)]
    assert db.execute("SELECT generation,code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(4,5,40,-200,38800,0)]
    assert db.execute("SELECT hash,status,site FROM coop_credit_account WHERE campaign_id=?",(cid,)).fetchone()==(digest,4,1)
    assert db.execute("SELECT profile,slot,days,rate FROM coop_credit_owner WHERE campaign_id=? ORDER BY profile",(cid,)).fetchall()==[(40,1,0,200),(41,2,1,150)]
    assert db.execute("SELECT result FROM coop_credit_intent WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("applied",)]*4
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,4,digest,0)
   print("PASS MERC account, owners, debts and one native individual payment persist across restart")
  elif common:
   assert live and common_case in ("positive","insufficient","crash")
   runner=str(Path(__file__).parent/"coop-common-militia-browser.cjs")
   req(other,p+"/common-proposals",ghost,expected=404)
   if common_case=="positive":
    subprocess.run(["node",runner,base,password,cid,"positive",str(artifacts)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     epoch,gen,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert (epoch,gen,dirty)==(1,4,0) and digest!=before
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(4,digest,38250,9000)
     assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,),(14625,)]
     assert db.execute("SELECT generation,code,second,amount,aggregate_after,treasury_delta FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchall()==[(4,25,28,-750,38250,-750)]
     assert db.execute("SELECT count(*) FROM coop_wallet_share WHERE campaign_id=?",(cid,)).fetchone()[0]==0
     assert db.execute("SELECT status FROM coop_common_proposal WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("rejected",),("applied",)]
     assert db.execute("SELECT result FROM coop_common_intent WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("proposed",),("rejected",),("proposed",),("applied",)]
     assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
    start()
    subprocess.run(["node",runner,base,password,cid,"restart",str(artifacts)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,4,digest,0)
    print("PASS treasury-only original receipt once; proposals/votes/checkpoint durable")
   elif common_case=="insufficient":
    subprocess.run(["node",runner,base,password,cid,"insufficient",str(artifacts)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,before,0)
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(2,before,39000,0)
     assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    print("PASS treasury insufficient despite 39000 global, original save untouched")
   else:
    coordination=root/"common-precommit";coordination.mkdir()
    run=subprocess.Popen(["node",runner,base,password,cid,"before-crash",str(coordination)])
    native_pid=None
    try:
     for _ in range(1000):
      if (coordination/"ready.json").exists():break
      assert run.poll() is None
      time.sleep(.1)
     assert (coordination/"ready.json").exists()
     children=set()
     for task in Path(f"/proc/{proc.pid}/task").iterdir():
      try:children.update(map(int,(task/"children").read_text().split()))
      except FileNotFoundError:pass
     exact=[]
     for pid in children:
      try:
       if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
      except FileNotFoundError:pass
     assert len(exact)==1,exact
     native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
     (coordination/"go").touch()
     for _ in range(60):
      if (coordination/"pending-vote.json").exists():break
      time.sleep(.05)
     pending=json.loads((coordination/"pending-vote.json").read_text())
     for _ in range(80):
      with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
       row=db.execute("SELECT result,generation FROM coop_common_intent WHERE request_id=?",(pending["requestId"],)).fetchone()
       runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
      if row==("pending",1):break
      time.sleep(.05)
     assert row==("pending",1) and runtime==(1,before,1),(row,runtime)
     proc.kill();proc.wait(timeout=10);proc=None;log.close()
     os.kill(native_pid,signal.SIGKILL);native_pid=None
     assert run.wait(timeout=25)==0
    finally:
     if native_pid is not None:
      try:os.kill(native_pid,signal.SIGCONT)
      except ProcessLookupError:pass
     if run.poll() is None:run.terminate();run.wait(timeout=10)
    start()
    subprocess.run(["node",runner,base,password,cid,"after-crash",str(coordination)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,1,before,0)
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(1,before,39000,9750)
     assert db.execute("SELECT result FROM coop_common_intent WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",)
     assert db.execute("SELECT status FROM coop_common_proposal WHERE campaign_id=?",(cid,)).fetchone()==("abandoned",)
     assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
    print("PASS crash after votes recorded before action: no expense, original checkpoint and treasury")
  elif os.getenv("SOURCREAM_COOP_M2_RECRUIT_PROOF")=="1":
   assert live
   runner=str(Path(__file__).parent/"coop-aim-recruit-browser.cjs");result=artifacts/"aim-result.json"
   req(other,p+"/recruits",ghost,expected=404)
   subprocess.run(["node",runner,base,password,cid,"initial",str(result)],check=True)
   q=json.loads(result.read_text())
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,generation,digest,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    assert (epoch,generation,dirty)==(1,2,0) and digest!=before
    aggregate=39000-q["race"]["total"]-q["second"]["total"]
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(2,digest,aggregate,9750)
    actual=db.execute("SELECT slot,profile,days,gear,amount,deposit,contract_end FROM coop_recruit WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    assert len(actual)==2 and len({r[1] for r in actual})==2
    for i,offer in enumerate([q["race"],q["second"]]):
     assert actual[i][0]==(1 if i==1 or q["firstOwner"]=="A" else 2) and actual[i][1:6]==(offer["profile"],offer["days"],int(offer["gear"]),offer["total"],offer["deposit"]) and actual[i][6]>0,actual
     rows=db.execute("SELECT code,second,amount FROM coop_wallet_event WHERE campaign_id=? AND generation=? ORDER BY ordinal",(cid,i+1)).fetchall()
     assert rows==[(3,offer["profile"],-(offer["total"]-offer["deposit"])),(6,offer["profile"],-offer["deposit"])],rows
    assert db.execute("SELECT count(*) FROM coop_hire_intent WHERE campaign_id=? AND result='applied'",(cid,)).fetchone()[0]==2
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   start()
   subprocess.run(["node",runner,base,password,cid,"restart",str(result)],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,2,digest,0)
    assert db.execute("SELECT count(*) FROM coop_recruit WHERE campaign_id=?",(cid,)).fetchone()[0]==2
   print("PASS AIM receipts, unique owners, exact debit, persisted original game contracts and restart")
   if os.getenv("SOURCREAM_COOP_M2_CONTRACT_PROOF")=="1":
    start()
    subprocess.run(["node",runner,base,password,cid,"contracts",str(result)],check=True)
    stop()
    con=json.loads(Path(str(result)+".contracts").read_text())
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     e,g,newhash,dirty=db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
     assert (e,g,dirty)==(3,7,0) and newhash!=digest
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(7,newhash,aggregate-2*con["price"],9750)
     row=db.execute("SELECT slot,days,amount,deposit,contract_end FROM coop_recruit WHERE campaign_id=? AND profile=?",(cid,con["profile"])).fetchone()
     assert row==(con["toSlot"],1,con["price"],con["prior"]["deposit"],con["transferred"]["end"]),row
     assert db.execute("SELECT generation,code,second,amount FROM coop_wallet_event WHERE campaign_id=? AND generation>2 ORDER BY generation",(cid,)).fetchall()==[(3,13,con["profile"],-con["price"]),(7,13,con["profile"],-con["price"])]
     assert db.execute("SELECT status FROM coop_contract_offer WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()==[("cancelled",),("accepted",)]
     assert db.execute("SELECT count(*) FROM coop_recruit WHERE campaign_id=?",(cid,)).fetchone()[0]==2
    start()
    subprocess.run(["node",runner,base,password,cid,"contract-restart",str(result)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(4,7,newhash,0)
    print("PASS contract replacement receipt, no medical deposit again, ownership and restart, cancelled offer no debit")
   else:
    # Kill only the disposable worker and host AFTER a durable hire intent,
    # BEFORE the native original hiring routine can execute.
    start()
    coordination=root/"aim-precommit";coordination.mkdir()
    shutil.copy(result,coordination/"previous-result.json")
    run=subprocess.Popen(["node",runner,base,password,cid,"before-commit",str(coordination)])
    native_pid=None
    try:
     for _ in range(1000):
      if (coordination/"ready.json").exists():break
      assert run.poll() is None
      time.sleep(.1)
     assert (coordination/"ready.json").exists()
     children=set()
     for task in Path(f"/proc/{proc.pid}/task").iterdir():
      try:children.update(map(int,(task/"children").read_text().split()))
      except FileNotFoundError:pass
     exact=[]
     for pid in children:
      try:
       if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
      except FileNotFoundError:pass
     assert len(exact)==1,exact
     native_pid=exact[0];os.kill(native_pid,signal.SIGSTOP)
     (coordination/"go").touch()
     for _ in range(60):
      if (coordination/"pending-hire.json").exists():break
      time.sleep(.05)
     pending=json.loads((coordination/"pending-hire.json").read_text())
     for _ in range(80):
      with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
       row=db.execute("SELECT result,generation FROM coop_hire_intent WHERE request_id=?",(pending["requestId"],)).fetchone()
       runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
      if row==("pending",2):break
      time.sleep(.05)
     assert row==("pending",2) and runtime==(2,digest,1),(row,runtime)
     proc.kill();proc.wait(timeout=10);proc=None;log.close()
     os.kill(native_pid,signal.SIGKILL);native_pid=None
     assert run.wait(timeout=25)==0
    finally:
     if native_pid is not None:
      try:os.kill(native_pid,signal.SIGCONT)
      except ProcessLookupError:pass
     if run.poll() is None:run.terminate();run.wait(timeout=10)
    start()
    subprocess.run(["node",runner,base,password,cid,"after-abandon",str(coordination)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(4,2,digest,0)
     assert db.execute("SELECT result,generation FROM coop_hire_intent WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",2)
     assert db.execute("SELECT count(*) FROM coop_recruit WHERE campaign_id=?",(cid,)).fetchone()[0]==2
     assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(2,digest,aggregate,9750)
    print("PASS AIM crash before native action: durable pending intent abandoned; wallet, owner count and save unchanged")

  elif os.getenv("SOURCREAM_COOP_M2_TRANSFER_PROOF")=="1":
   assert live
   runner=str(Path(__file__).parent/"coop-wallet-transfer-browser.cjs")
   subprocess.run(["node",runner,base,password,cid,"initial"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(3,before,39000,10260)
    assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(13615,),(15125,)]
    transfers=db.execute("SELECT destination_slot,amount,generation FROM coop_wallet_transfer WHERE campaign_id=? ORDER BY generation",(cid,)).fetchall()
    assert transfers==[(2,1000,1),(0,500,2),(0,10,3)],transfers
    assert db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(3,before,0)
   start()
   subprocess.run(["node",runner,base,password,cid,"restart"],check=True)
   stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,3,before,0)
    assert db.execute("SELECT count(*) FROM coop_wallet_transfer WHERE campaign_id=?",(cid,)).fetchone()[0]==3
   print("PASS M2 transfer generation, unchanged original motor save, no duplicate debit, recovered wallets")
  else:
   subprocess.run(["node",str(Path(__file__).parent/"coop-projection-browser.cjs"),base,password,cid,str(game/"data"),str(artifacts)],check=True)
   if live:
    wa=req(owner,p+"/economy",o);wb=req(alice,p+"/economy",a)
    assert wa==wb and wa["generation"]==(2 if os.getenv("SOURCREAM_COOP_COMMAND_PROOF")=="1" else 0)
    assert wa["personal"]==14625 and wa["treasury"]==9750,wa
    print("PASS M2 live wallet: native checkpoint receipts and two clients, unchanged financial balances on posture commands")

   if os.getenv("SOURCREAM_COOP_COMMAND_PROOF")=="1":
    # Abruptly stop only this disposable server after acknowledged durable commits.
    proc.kill();proc.wait(timeout=10);proc=None;log.close();time.sleep(13)
   else:stop()
   with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
    epoch,gen,digest=db.execute("SELECT epoch,generation,hash FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
    if os.getenv("SOURCREAM_COOP_COMMAND_PROOF")=="1":
     assert epoch==1 and gen==2 and digest!=before,(epoch,gen,digest)
     rows=db.execute("SELECT actor,action,result,generation FROM session_command ORDER BY generation").fetchall()
     assert rows==[(51,"crouch","applied",1),(51,"stand","applied",2)],rows
     blob=db.execute("SELECT checkpoint FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()[0]
     assert hashlib.sha256(blob).hexdigest()==digest
     epoch0,rid,rev,actor,action=db.execute("SELECT epoch,request_id,revision,actor,action FROM session_command WHERE generation=2").fetchone()
     replay={"epoch":epoch0,"requestId":rid,"rev":rev,"actor":actor,"action":action}
    else:assert (epoch,gen,digest)==(1,0,before)
    assert db.execute("SELECT hash FROM bootstrap WHERE campaign_id=?",(cid,)).fetchone()[0]==ck["hash"]
   if os.getenv("SOURCREAM_COOP_COMMAND_PROOF")=="1":
    start()
    subprocess.run(["node",str(Path(__file__).parent/"coop-command-restart.cjs"),base,password,cid,json.dumps(replay)],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(2,2,digest,0)
     assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=?",(cid,)).fetchone()[0]==2
    # Crash in the precise interval after SQLite recorded an intent but
    # before the native action. Stop only our own subprocess using its PID
    # and executable identity; no production process is touched.
    start()
    coordination=root/"precommit";coordination.mkdir()
    runner=subprocess.Popen(["node",str(Path(__file__).parent/"coop-command-restart.cjs"),base,password,cid,json.dumps(replay),"before-commit",str(coordination)])
    native_pid=None
    try:
     for _ in range(1000):
      if (coordination/"pending-request.json").exists():break
      assert runner.poll() is None
      time.sleep(.1)
     pending=json.loads((coordination/"pending-request.json").read_text())
     children=set()
     for task in Path(f"/proc/{proc.pid}/task").iterdir():
      try:children.update(map(int,(task/"children").read_text().split()))
      except FileNotFoundError:pass
     exact=[]
     for pid in children:
      try:
       if Path(f"/proc/{pid}/exe").resolve()==Path(env["SOURCREAM_COOP_NATIVE_PROOF"]).resolve():exact.append(pid)
      except FileNotFoundError:pass
     assert len(exact)==1,exact
     native_pid=exact[0]
     os.kill(native_pid,signal.SIGSTOP)
     (coordination/"go").touch()
     for _ in range(70):
      with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
       row=db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()
       runtime=db.execute("SELECT generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()
      if row==("pending",2):break
      time.sleep(.05)
     assert row==("pending",2) and runtime==(2,digest,1),(row,runtime)
     # Both processes belong exclusively to this isolated test.
     proc.kill();proc.wait(timeout=10);proc=None;log.close()
     os.kill(native_pid,signal.SIGKILL);native_pid=None
     assert runner.wait(timeout=25)==0
    finally:
     if native_pid is not None:
      try:os.kill(native_pid,signal.SIGCONT)
      except ProcessLookupError:pass
     if runner.poll() is None:runner.terminate();runner.wait(timeout=10)
    start()
    subprocess.run(["node",str(Path(__file__).parent/"coop-command-restart.cjs"),base,password,cid,json.dumps(pending),"abandoned"],check=True)
    stop()
    with sqlite3.connect(root/"state/coop-lobby.sqlite3") as db:
     assert db.execute("SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=?",(cid,)).fetchone()==(4,2,digest,0)
     assert db.execute("SELECT result,generation FROM session_command WHERE request_id=?",(pending["requestId"],)).fetchone()==("abandoned",2)
     assert db.execute("SELECT count(*) FROM session_command WHERE campaign_id=?",(cid,)).fetchone()[0]==3
     if live:
      assert db.execute("SELECT generation,hash,aggregate,treasury FROM coop_wallet WHERE campaign_id=?",(cid,)).fetchone()==(2,digest,39000,9750)
      assert db.execute("SELECT balance FROM coop_wallet_account WHERE campaign_id=? ORDER BY slot",(cid,)).fetchall()==[(14625,),(14625,)]
      assert db.execute("SELECT count(*) FROM coop_wallet_event WHERE campaign_id=?",(cid,)).fetchone()[0]==0
      print("PASS M2 live wallet: same checkpoint hash/generation after restart and abandoned command")

    print("PASS crash after durable intent and before motor action: abandoned, prior bytes intact, no automatic replay")
  assert hashlib.sha256(fixture.read_bytes()).hexdigest()==before
  print("PASS one durable authority, fixture and fresh campaign bootstrap hashes unchanged")
 finally:stop()
