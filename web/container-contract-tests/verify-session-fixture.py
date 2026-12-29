"""Disposable loopback protocol QA against the actual native session worker.
No campaign save, no user DB, no browser rendering claim. Explicit fixture inputs.
"""
import argparse, base64, hashlib, http.client, json, os, pathlib, secrets, shlex, shutil, signal, socket, sqlite3, struct, subprocess, tempfile, time, uuid
import requests
P=pathlib.Path
ap=argparse.ArgumentParser()
for x in ('dll','wasm','engine','game','map','radar','seed','qa_parent','seed_sha','map_sha','radar_sha'):ap.add_argument(x)
ap.add_argument("--browser",action="store_true")
ap.add_argument("--look",action="store_true")
ap.add_argument("--pickup",action="store_true")
ap.add_argument("--race",action="store_true")
ap.add_argument("--crash-before",action="store_true")
ap.add_argument("--combat",action="store_true")
ap.add_argument("--combat-pickup",action="store_true")
a=ap.parse_args()
if not __debug__: raise RuntimeError("QA requires Python assertions enabled")
assert not a.look or not (a.pickup or a.race or a.combat or a.crash_before);assert not a.race or (a.pickup and (not a.browser or a.combat));assert not (a.browser and a.combat) or a.combat_pickup;assert not a.crash_before or a.race;assert not a.combat or (a.pickup and a.race and not a.crash_before);assert not a.combat_pickup or a.combat
paths={k:P(getattr(a,k)).resolve(strict=True) for k in ('dll','wasm','engine','game','map','radar','seed','qa_parent')}
# All imported resources are explicitly generated synthetic inputs in
# a dedicated QA root. No personal save/production DB import or fallback.
qa=paths['qa_parent']
assert qa.is_dir() and qa!=P.home().resolve() and qa!=P(qa.anchor)
marker=qa/'SC13-DISPOSABLE-CONTAINER-QA'
assert marker.is_file() and not marker.is_symlink() and marker.read_bytes()==b'SC13-DISPOSABLE-CONTAINER-QA\n'
for key in ('map','radar','seed'):
 raw=P(getattr(a,key)).absolute()
 assert raw==paths[key] and paths[key].is_relative_to(qa) and paths[key].is_file()
def check_disk():
 assert shutil.disk_usage(P(qa.anchor)).free>35*2**30
 assert shutil.disk_usage(qa).free>120*2**30
check_disk()
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
assert all(sha(paths[k])==getattr(a,k+'_sha') for k in ('map','radar','seed'))
seed=paths['seed']; seed_root=seed.parents[3]
assert seed.name==('ContainerCombatSeed.sav' if a.combat else 'ContainerPickupSeed.sav' if a.pickup else 'ContainerQaSeed.sav') and seed_root.name.startswith('container-closed-session-seed-') and (seed_root/'shell-result.txt').read_text().strip()=='full-save-closed-seed 1 0'
meta=(seed_root/'shell-seed.txt').read_text().split();assert meta[0]=='container-seed-1' and len(meta)==11
p1,p2,world,ap1,g1,g2,balance,grid1,grid2,target=map(int,meta[1:])
assert (p1,p2,grid1,grid2,target)==(51,52,16099,16101 if a.race else 18514,16100) and g1!=g2 and balance==39000
root=P(tempfile.mkdtemp(prefix='sc13-container-session-qa-',dir=paths['qa_parent']));print('QA',root,flush=True)
site=root/'site';site.mkdir();state=root/'state';state.mkdir()
for f in (P(__file__).resolve().parents[1]/'launcher').iterdir():
 if f.is_file():shutil.copyfile(f,site/f.name)
for f in ('ja2.js','ja2.wasm','ja2.data'):shutil.copyfile(paths['wasm']/f,site/f)
# Explicit QA wrapper invoked by worker whose environment is otherwise empty.
# It verifies the worker's own HOME and source hashes before staging the
# only map/radar allowed for this synthetic fixture. No fallback.
wrapper=root/'native-fixture-worker';q=shlex.quote
wrapper.write_text('#!/bin/sh\nset -eu\ncase "$SC13_SESSION_DIR" in '+q(str(state))+'/session-proof-*/ipc) ;; *) exit 2;; esac\n[ "$HOME" = "${SC13_SESSION_DIR%/ipc}/home" ]\nmkdir -p "$HOME/.ja2/data/maps" "$HOME/.ja2/data/radarmaps" "$HOME/tmp"\n'+
 f'[ "$(sha256sum {q(str(paths["map"]))} | cut -d\' \' -f1)" = {q(a.map_sha)} ]\n[ "$(sha256sum {q(str(paths["radar"]))} | cut -d\' \' -f1)" = {q(a.radar_sha)} ]\n'+
 f'if [ -f {q(str(root/"start-initiative"))} ]; then echo 1 > "$SC13_SESSION_DIR/qa-initiative"; export SC13_SESSION_QA_INITIATIVE=1 SC13_SESSION_QA_CONTAINER_COMBAT=1; fi\nif [ -f {q(str(root/"hold-pickup"))} ]; then : > "$SC13_SESSION_DIR/qa-container-hold-before-checkpoint"; export SC13_SESSION_QA_CONTAINER_HOLD=1; fi\ncp {q(str(paths["map"]))} "$HOME/.ja2/data/maps/P16.dat"\ncp {q(str(paths["radar"]))} "$HOME/.ja2/data/radarmaps/P16.sti"\nexport SC13_CONTAINER_VFS_FIXTURE={q(str(paths["map"]))}\nexport TMPDIR="$HOME/tmp"\ncd {q(str(paths["engine"].parent))}\nexec nice -n 10 {q(str(paths["engine"]))} "$@"\n');wrapper.chmod(0o700)
password=secrets.token_urlsafe(24);pf=root/'pass';pf.write_text(password);pf.chmod(0o600)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
base=f'http://127.0.0.1:{port}';env={k:v for k,v in os.environ.items() if not k.startswith(('SC13_','SOURCREAM_'))}
env.update(ASPNETCORE_URLS=base,SOURCREAM_USERNAME='owner',SOURCREAM_PASSWORD_FILE=str(pf),SOURCREAM_WEB_ROOT=str(site),SOURCREAM_GAME_PATH=str(paths['game']/'data'),SOURCREAM_STATE_PATH=str(state),SOURCREAM_PUBLIC_ORIGIN='',SOURCREAM_LEGACY_BASIC='0',SOURCREAM_COOP_NATIVE_PROOF=str(wrapper),SOURCREAM_COOP_ENGINE_GAME_ROOT=str(paths['game']),DOTNET_ROLL_FORWARD='Major')
for flag in ('LOBBY','SESSION_PROOF','PROJECTION_PROOF','COMMAND_PROOF','M2_INITIAL_ECONOMY','M2_LIVE_ECONOMY','M2_RECRUIT_PROOF','M2_ROSTER_PROOF','M2_LIFECYCLE_PROOF','M2_GROUPS_PROOF','M2_CLOCK_PROOF','M2_ENCOUNTER_QUEUE','M3_BATTLE_ENTRY_PROOF','M3_MULTI_ENTRY_PROOF','M3_INITIATIVE_PROOF','M2_INVENTORY_PROOF','M2_MULTI_PROOF','M3_DOOR_VIEW_PROOF','M3_ROOM_VIEW_PROOF','M3_VISIBLE_LOOT_PROOF','CONTAINER_VIEW_PROOF','CONTAINER_ACTION_PROOF','M2_MOTION_PROOF','M2_SECTOR_PROOF','M2_SECTOR_ENTRY_PROOF','M3_ACTIONS_PROOF','M3_AID_PROOF'):env['SOURCREAM_COOP_'+flag]='1'
if a.pickup:
 env['SOURCREAM_COOP_M2_LOOT_PROOF']='1';env['SOURCREAM_COOP_CONTAINER_PICKUP_PROOF']='1';assert (seed_root/'shell-item-hidden.txt').read_text().strip()=='original-hidden-before-open 1'
if a.crash_before:(root/"hold-pickup").touch()
if a.combat:assert (seed_root/"shell-combat.txt").exists();(root/"start-initiative").touch()
if a.combat_pickup:env["SOURCREAM_COOP_CONTAINER_COMBAT_PICKUP_PROOF"]="1"
proc=None; log=None; sockets=[]
def start():
 global proc,log
 check_disk()
 log=(root/'server.log').open('ab');proc=subprocess.Popen(['nice','-n','10','dotnet',str(paths['dll'])],env=env,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
 for _ in range(200):
  try:
   if requests.get(base+'/healthz',timeout=1).status_code==204:return
  except requests.RequestException:pass
  if proc.poll() is not None:raise RuntimeError('server failed to start')
  time.sleep(.1)
 raise RuntimeError('server startup timeout')
def stop():
 global proc,log
 for w in sockets:w.close()
 sockets.clear()
 if proc:
  proc.terminate()
  try:proc.wait(timeout=25)
  except subprocess.TimeoutExpired:os.killpg(proc.pid,signal.SIGTERM);proc.wait(timeout=10)
  proc=None;log.close()
def crash_own_worker():
 global proc,log
 assert proc is not None
 os.killpg(proc.pid,signal.SIGKILL);proc.wait(timeout=15);proc=None;log.close()
 for w in sockets:w.close()
 sockets.clear()
def req(c,path,account=None,body=None,method='GET',expected=200):
 h={'Origin':base,'X-SourCream-Sync':'1'}
 if account:h['X-SourCream-Account']=account
 r=c.request(method,base+path,headers=h,json=body,timeout=30)
 assert r.status_code==expected,(path,r.status_code,expected)
 return r.json() if r.content else None
def change(c,account,path,body={},expected=200):return req(c,path,account,dict(body,requestId=uuid.uuid4().hex),'POST',expected)
# Tiny, bounded RFC6455 client limited to loopback and this QA route.
class WS:
 def __init__(self,c,account,cid):
  self.account=account;self.sock=socket.create_connection(('127.0.0.1',port),timeout=12);self.sock.settimeout(12);self.buf=b'';sockets.append(self)
  key=base64.b64encode(secrets.token_bytes(16)).decode();cookie='; '.join(k+'='+v for k,v in c.cookies.items())
  req=f'GET /api/coop/campaigns/{cid}/session HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: {base}\r\nCookie: {cookie}\r\n\r\n';self.sock.sendall(req.encode())
  while b'\r\n\r\n' not in self.buf:
   chunk=self.sock.recv(4096)
   if not chunk:raise EOFError('QA websocket handshake closed')
   self.buf+=chunk
   assert len(self.buf)<65536
  h,self.buf=self.buf.split(b'\r\n\r\n',1);assert h.startswith(b'HTTP/1.1 101 '),h.split(b'\r\n')[0]
  self.ask('join')
 def get(self,n):
  while len(self.buf)<n:
   x=self.sock.recv(65536)
   if not x:raise EOFError('QA socket closed')
   self.buf+=x
  x,self.buf=self.buf[:n],self.buf[n:];return x
 def send(self,opcode,payload):
  n=len(payload);mask=secrets.token_bytes(4);head=bytes([128|opcode]);head+=bytes([128|n]) if n<126 else bytes([254])+struct.pack('!H',n) if n<65536 else bytes([255])+struct.pack('!Q',n)
  self.sock.sendall(head+mask+bytes(x^mask[i%4] for i,x in enumerate(payload)))
 def recv(self):
  parts=[]
  while True:
   h=self.get(2);op=h[0]&15;n=h[1]&127;assert not(h[1]&128)
   if n==126:n=struct.unpack('!H',self.get(2))[0]
   elif n==127:n=struct.unpack('!Q',self.get(8))[0]
   assert n<2**20
   payload=self.get(n)
   if op==9:self.send(10,payload);continue
   if op==8:raise EOFError('QA server closed socket')
   assert op in (0,1);parts.append(payload)
   if h[0]&128:return json.loads(b''.join(parts))
 def ask(self,op,command=None):
  msg={'op':op,'account':self.account}
  if command is not None:msg['command']=command
  self.send(1,json.dumps(msg).encode());return self.recv()
 def close(self):
  try:self.sock.close()
  except OSError:pass
 def snap(self):return self.ask('resync')
def pair_ready(w1,w2,opened=None):
 deadline=time.monotonic()+130
 while time.monotonic()<deadline:
  check_disk()
  x,y=w1.snap(),w2.snap()
  if all(z.get('phase')=='paused' and z.get('paused') and (z.get('projection') or {}).get('kind')=='snapshot' and z.get('containerActionEnabled') for z in (x,y)):
   b1=x['projection'].get('containers',[]);b2=y['projection'].get('containers',[])
   if opened is None or any(b['id']==target and b['open']==opened for b in b1):
    assert x['world']==y['world']==world and x['generation']==y['generation'] and x['projection']['sector']==[16,16,0]
    if a.race:assert any(b['id']==target and (opened is None or b['open']==opened) for b in b2)
    else:assert not any(b['id']==target for b in b2) and any(b['id']==18515 and b['open'] for b in b2)
    return x,y
  time.sleep(.2)
 raise RuntimeError('QA projection did not settle')
def command(s,actor,grid):return dict(epoch=s['epoch'],requestId=uuid.uuid4().hex,rev=s['projection']['rev'],actor=actor,action='container-open',grid=grid,turnGeneration=s['generation'])
def read_state(cid):
 with sqlite3.connect(state/'coop-lobby.sqlite3') as db:return db.execute('SELECT epoch,generation,hash,world,dirty,checkpoint FROM session_runtime WHERE campaign_id=?',(cid,)).fetchone()
try:
 start();c=requests.Session();d=requests.Session();o=req(c,'/api/auth/login',body={'username':'owner','password':password},method='POST')['id'];friend=req(c,'/api/accounts',o,{'username':'Alice','password':password},'POST',201)['id'];assert req(d,'/api/auth/login',body={'username':'Alice','password':password},method='POST')['id']==friend
 cid=change(c,o,'/api/coop/campaigns',{'name':'Synthetic closed container QA'},201)['id'];route='/api/coop/campaigns/'+cid
 change(c,o,route+'/invite',{'username':'Alice'});change(d,friend,route+'/accept');change(c,o,route+'/ready',{'ready':True});change(d,friend,route+'/ready',{'ready':True});change(c,o,route+'/lock');stop()
 # Explicit disposable seed, exactly native-generated above. No real campaign
 # state is imported; initial wallet is reconciled to measured fixture balance.
 with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
  db.execute('PRAGMA foreign_keys=ON');pm=json.dumps([{'slot':1,'account':o,'profile':p1},{'slot':2,'account':friend,'profile':p2}]);blob=seed.read_bytes()
  db.execute('INSERT INTO bootstrap VALUES(?,?,0,\'checkpoint\',?,?,?)',(cid,'qa',a.seed_sha,blob,pm))
  db.execute('INSERT INTO coop_initial_economy VALUES(?,?,?,?,?,?,?)',(cid,45000,3000,45000,25,9750,a.seed_sha))
  for slot,account,profile in ((1,o,p1),(2,friend,p2)):db.execute('INSERT INTO coop_initial_account VALUES(?,?,?,?,?)',(cid,account,slot,profile,14625))
  db.execute('INSERT INTO coop_wallet VALUES(?,0,?,?,25,9750)',(cid,a.seed_sha,balance))
  for slot,account in ((1,o),(2,friend)):db.execute('INSERT INTO coop_wallet_account VALUES(?,?,?,14625,1)',(cid,account,slot))
  db.execute('INSERT INTO session_runtime(campaign_id,epoch,generation,world,hash,checkpoint,dirty) VALUES(?,0,0,?,?,?,0)',(cid,world,a.seed_sha,blob))
 if a.look:
  start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,False)
  def actor(z,p):return next(v for v in z['projection']['actors'] if v['id']==p and v['owner'] in (1,2))
  def own(z,p):return next(v for v in z['projection']['privates'] if v['profile']==p)
  before=actor(x,p1);peerBefore=actor(y,p2);privateBefore=own(x,p1);peerPrivate=own(y,p2);g=x['generation'];prior=read_state(cid)
  # Genuine synthetic fixture west neighbor is opposite closed east box.
  lookGrid=grid1-1 if before['direction']!=6 else grid1-160
  expectedDirection=6 if lookGrid==grid1-1 else 0
  def look(z,profile=p1,grid=lookGrid):return dict(command(z,profile,grid),action='look')
  wrong=look(y);assert w2.ask('command',wrong)['command']['result']=='forbidden';w1.snap()
  far=look(x,grid=grid1-3);assert w1.ask('command',far)['command']['result']=='unavailable';w2.snap()
  stale=look(x);stale['rev']+=1;assert w1.ask('command',stale)['command']['result']=='stale-view';w2.snap()
  assert read_state(cid)[:5]==prior[:5]
  if a.browser:
   w1.close();w2.close();sockets.clear()
   script=P(__file__).with_name('verify-browser-fixture.cjs')
   def browser_look(phase,gen):
    subprocess.run(['node',str(script),base,cid,str(root),str(paths['game']/'data'),str(paths['map']),a.map_sha,str(paths['radar']),a.radar_sha,phase,str(world),str(gen),'look',str(lookGrid),str(before['direction']),str(expectedDirection)],check=True,timeout=450,env={**os.environ,'SC13_CONTAINER_QA_EPHEMERAL_PASSWORD':password})
   browser_look('open',g);cur=read_state(cid)
   browserProof=json.loads((root/'browser-look.json').read_text());revoked=browserProof['revoked']
  else:
   req1=look(x);deadline=time.monotonic()+100
   while True:
    r=w1.ask('command',req1)['command'];w2.snap();assert r['result'] in ('pending','applied'),r
    if r['result']=='applied':assert r['outcome']=='complete';break
    assert time.monotonic()<deadline
   x,y=pair_ready(w1,w2);assert x['generation']==g+1 and actor(x,p1)['direction']==expectedDirection and actor(x,p1)['grid']==grid1 and actor(y,p2)['direction']==peerBefore['direction'] and actor(y,p2)['grid']==grid2
   assert own(x,p1)['ap']==privateBefore['ap'] and own(x,p1)['inventory']==privateBefore['inventory'] and own(y,p2)['ap']==peerPrivate['ap'] and own(y,p2)['inventory']==peerPrivate['inventory']
   revoked=not any(b['id']==target for b in x['projection']['containers']);cur=read_state(cid)
   assert w1.ask('command',req1)['command']['result']=='applied';w2.snap()
  assert cur[1]==g+1 and cur[3]==world and cur[4]==0 and hashlib.sha256(cur[5]).hexdigest()==cur[2]
  with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
   rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation',(cid,)).fetchall()
   assert rows==[(g+1,cur[2],p1,'look',lookGrid,grid1,privateBefore['ap'],grid1,privateBefore['ap'],'complete',world)],rows
   assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
  stop();start()
  if a.browser:browser_look('reload',g+1)
  else:
   w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2);assert actor(x,p1)['direction']==expectedDirection and x['generation']==g+1 and own(x,p1)['inventory']==privateBefore['inventory'] and own(y,p2)['inventory']==peerPrivate['inventory'];assert w1.ask('command',req1)['command']['result']=='applied';w2.snap()
  final=read_state(cid);assert final[0]==cur[0]+1 and final[1:5]==cur[1:5] and hashlib.sha256(final[5]).hexdigest()==cur[2]
  proof={'kind':'synthetic-original-peaceful-look-browser-v1' if a.browser else 'synthetic-original-peaceful-look-protocol-v1','source':a.seed_sha,'committed':cur[2],'world':world,'generation':g+1,'epoch':final[0],'beforeDirection':before['direction'],'afterDirection':expectedDirection,'ap':privateBefore['ap'],'ownerScope':True,'revokedContainer':revoked,'retryAndRestart':True,'browserAck':a.browser}
  (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
 if a.combat:
  start();w1,w2=WS(c,o,cid),WS(d,friend,cid);workers=[w1,w2];actors=[p1,p2];grids=[grid1,grid2]
  def combat_pair(opened):
   deadline=time.monotonic()+140
   while time.monotonic()<deadline:
    x,y=w1.snap(),w2.snap()
    if all(z.get('phase')=='paused' and z.get('round') and z['round']['owner'] in (1,2) and (z.get('projection') or {}).get('kind')=='snapshot' for z in (x,y)):
     assert x['world']==y['world']==world and x['generation']==y['generation'] and x['round']==y['round']
     if all(any(b['id']==target and b['open']==opened for b in z['projection'].get('containers',[])) for z in (x,y)):return [x,y]
    time.sleep(.1)
   raise RuntimeError('original combat fixture did not settle with B')
  pair=combat_pair(False);(root/'start-initiative').unlink();turn=pair[0]['round'];g=pair[0]['generation'];wi=turn['owner']-1;li=1-wi;print('original combat round',turn['round'],'index',turn['index'],'owner',wi+1,'generation',g,flush=True)
  assert not turn['interrupt'] and pair[0]['encounter']['stage']=='tactical'
  def request(z,actor,action='combat-container-open'):
   r=z['round'];return dict(epoch=z['epoch'],requestId=uuid.uuid4().hex,rev=z['projection']['rev'],actor=actor,action=action,grid=target,turnEncounter=r['encounter'],turnRound=r['round'],turnIndex=r['index'],turnGeneration=z['generation'],turnInterrupt=r['interrupt'])
  def ap_for(z,p):return next(v['ap'] for v in z['projection']['privates'] if v['profile']==p)
  wrong=request(pair[li],actors[li]);assert workers[li].ask('command',wrong)['command']['result']=='forbidden';workers[wi].snap()
  wrongActor=request(pair[wi],actors[li]);assert workers[wi].ask('command',wrongActor)['command']['result']=='forbidden';workers[li].snap()
  wrongInterrupt=request(pair[wi],actors[wi]);wrongInterrupt['turnInterrupt']=True;assert workers[wi].ask('command',wrongInterrupt)['command']['result']=='stale-view';workers[li].snap()
  wrongIndex=request(pair[wi],actors[wi]);wrongIndex['turnIndex']+=1;assert workers[wi].ask('command',wrongIndex)['command']['result']=='stale-view';workers[li].snap()
  peaceLook=dict(epoch=pair[wi]['epoch'],requestId=uuid.uuid4().hex,rev=pair[wi]['projection']['rev'],actor=actors[wi],action='look',grid=grids[wi]+160,turnGeneration=g)
  assert workers[wi].ask('command',peaceLook)['command']['result']=='stale-view';workers[li].snap()

  before=ap_for(pair[wi],actors[wi]);otherAP=ap_for(pair[li],actors[li])
  if a.browser:
   assert before>=6
   for w in workers:w.close()
   sockets.clear()
   script=P(__file__).with_name('verify-browser-fixture.cjs')
   def browser_combat(phase,gen):
    subprocess.run(['node',str(script),base,cid,str(root),str(paths['game']/'data'),str(paths['map']),a.map_sha,str(paths['radar']),a.radar_sha,phase,str(world),str(gen),'combat',str(wi+1),str(before),str(otherAP)],check=True,timeout=450,env={**os.environ,'SC13_CONTAINER_QA_EPHEMERAL_PASSWORD':password})
   browser_combat('open',g);cur=read_state(cid)
   assert cur[1]==g+2 and cur[3]==world and cur[4]==0 and hashlib.sha256(cur[5]).hexdigest()==cur[2]
   with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
    rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation',(cid,)).fetchall()
    assert len(rows)==2 and rows[0][0]==g+1 and rows[0][2:]==(actors[wi],'combat-container-open',target,grids[wi],before,grids[wi],before-3,'complete',world),rows
    assert rows[1]==(g+2,cur[2],actors[wi],'combat-container-pickup',target,grids[wi],before-3,grids[wi],before-6,'complete',world),rows
    assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
   stop();start();browser_combat('reload',g+2)
   final=read_state(cid);assert final[0]==cur[0]+1 and final[1:5]==cur[1:5] and hashlib.sha256(final[5]).hexdigest()==cur[2]
   proof={'kind':'synthetic-original-container-combat-pickup-browser-v1','source':a.seed_sha,'committed':cur[2],'world':world,'generation':g+2,'epoch':final[0],'owner':wi+1,'round':turn['round'],'index':turn['index'],'apBefore':before,'apAfterOpen':before-3,'apAfterPickup':before-6,'wrongTurn':True,'wrongInterrupt':True,'retryAndRestart':True,'browserAck':True}
   (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
  req1=request(pair[wi],actors[wi]);deadline=time.monotonic()+100
  while True:
   r=workers[wi].ask('command',req1)['command'];workers[li].snap();assert r['result'] in ('pending','applied'),r
   if r['result']=='applied':assert r['outcome']=='complete';break
   assert time.monotonic()<deadline
  pair=combat_pair(True);assert pair[0]['round']==turn and pair[0]['generation']==g+1 and ap_for(pair[wi],actors[wi])==before-3 and ap_for(pair[li],actors[li])==otherAP
  cur=read_state(cid);assert cur[1]==g+1 and cur[3]==world and cur[4]==0
  with sqlite3.connect(state/'coop-lobby.sqlite3') as db:assert db.execute('SELECT generation,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=?',(cid,)).fetchall()==[(g+1,actors[wi],'combat-container-open',target,grids[wi],before,grids[wi],before-3,'complete',world)]
  assert workers[wi].ask('command',req1)['command']['result']=='applied';workers[li].snap()
  if a.combat_pickup:
   contents=pair[wi]['projection']['containerItems'];assert len(contents)==1 and contents[0]['item']==243 and contents[0]['grid']==target and pair[li]['projection']['containerItems']==contents
   itemId=contents[0]['id']
   def pickup_request(z,actor):return dict(request(z,actor,'combat-container-pickup'),groundId=itemId)
   wrong=pickup_request(pair[li],actors[li]);assert workers[li].ask('command',wrong)['command']['result']=='forbidden';workers[wi].snap()
   wrongActor=pickup_request(pair[wi],actors[li]);assert workers[wi].ask('command',wrongActor)['command']['result']=='forbidden';workers[li].snap()
   interrupt=pickup_request(pair[wi],actors[wi]);interrupt['turnInterrupt']=True;assert workers[wi].ask('command',interrupt)['command']['result']=='invalid';workers[li].snap()
   stale=pickup_request(pair[wi],actors[wi]);stale['turnGeneration']-=1;assert workers[wi].ask('command',stale)['command']['result']=='stale-view';workers[li].snap()
   pick=pickup_request(pair[wi],actors[wi]);deadline=time.monotonic()+100
   while True:
    r=workers[wi].ask('command',pick)['command'];workers[li].snap();assert r['result'] in ('pending','applied'),r
    if r['result']=='applied':assert r['outcome']=='complete';break
    assert time.monotonic()<deadline
   pair=combat_pair(True);assert pair[0]['round']==turn and pair[0]['generation']==g+2 and ap_for(pair[wi],actors[wi])==before-6 and ap_for(pair[li],actors[li])==otherAP and all(not z['projection']['containerItems'] for z in pair)
   def count(z,p):return sum(i['count'] for i in next(v['inventory'] for v in z['projection']['privates'] if v['profile']==p) if i['item']==243 and i['condition']==73)
   assert count(pair[wi],actors[wi])==1 and count(pair[li],actors[li])==0
   pickupCommit=read_state(cid);assert pickupCommit[1]==g+2 and pickupCommit[3]==world and pickupCommit[4]==0 and hashlib.sha256(pickupCommit[5]).hexdigest()==pickupCommit[2]
   with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
    rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation',(cid,)).fetchall()
    assert rows==[(g+1,cur[2],actors[wi],'combat-container-open',target,grids[wi],before,grids[wi],before-3,'complete',world),(g+2,pickupCommit[2],actors[wi],'combat-container-pickup',target,grids[wi],before-3,grids[wi],before-6,'complete',world)],rows
    assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
   assert workers[wi].ask('command',pick)['command']['result']=='applied';workers[li].snap()
   stop();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);workers=[w1,w2];pair=combat_pair(True)
   assert pair[0]['round']==turn and pair[0]['generation']==g+2 and ap_for(pair[wi],actors[wi])==before-6 and count(pair[wi],actors[wi])==1 and count(pair[li],actors[li])==0 and all(not z['projection']['containerItems'] for z in pair)
   assert workers[wi].ask('command',pick)['command']['result']=='applied';workers[li].snap();assert workers[wi].ask('command',pickup_request(pair[wi],actors[wi]))['command']['result']=='forbidden'
   final=read_state(cid);assert final[0]==pickupCommit[0]+1 and final[1:5]==pickupCommit[1:5]
   proof={'kind':'synthetic-original-container-combat-pickup-v1','source':a.seed_sha,'committed':pickupCommit[2],'world':world,'generation':g+2,'epoch':final[0],'owner':wi+1,'round':turn['round'],'index':turn['index'],'apBefore':before,'apAfterOpen':before-3,'apAfterPickup':before-6,'wrongTurn':True,'wrongInterrupt':True,'retryAndRestart':True}
   (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
  stop();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);workers=[w1,w2];pair=combat_pair(True);assert pair[0]['round']==turn and pair[0]['generation']==g+1 and ap_for(pair[wi],actors[wi])==before-3
  assert workers[wi].ask('command',req1)['command']['result']=='applied';workers[li].snap();assert workers[wi].ask('command',request(pair[wi],actors[wi]))['command']['result']=='unavailable'
  final=read_state(cid);assert final[0]==cur[0]+1 and final[1:5]==cur[1:5]
  proof={'kind':'synthetic-original-container-combat-opening-v1','source':a.seed_sha,'committed':cur[2],'world':world,'generation':g+1,'epoch':final[0],'owner':wi+1,'round':turn['round'],'index':turn['index'],'apBefore':before,'apAfter':before-3,'wrongTurn':True,'wrongInterrupt':True,'retryAndRestart':True}
  (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
 if a.browser:
  script=P(__file__).with_name('verify-browser-fixture.cjs')
  def browser(phase,g):
   subprocess.run(['node',str(script),base,cid,str(root),str(paths['game']/'data'),str(paths['map']),a.map_sha,str(paths['radar']),a.radar_sha,phase,str(world),str(g),'pickup' if a.pickup else 'open'],check=True,timeout=450,env={**os.environ,'SC13_CONTAINER_QA_EPHEMERAL_PASSWORD':password})
  start();browser('open',0);cur=read_state(cid);expected=2 if a.pickup else 1;assert cur[1]==expected and cur[3]==world and cur[4]==0 and hashlib.sha256(cur[5]).hexdigest()==cur[2]
  with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
   rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=?',(cid,)).fetchall()
   assert len(rows)==expected and rows[0][0]==1 and rows[0][2:]==(p1,'container-open',target,grid1,ap1,grid1,ap1,'complete',world),rows
   if a.pickup:assert rows[1]==(2,cur[2],p1,'container-pickup',target,grid1,ap1,grid1,ap1,'complete',world),rows
   else:assert rows[0][1]==cur[2]
   assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
  stop();start();browser('reload',expected);final=read_state(cid);assert final[0]==cur[0]+1 and final[1:5]==cur[1:5] and hashlib.sha256(final[5]).hexdigest()==cur[2]
  proof={'kind':'synthetic-original-container-pickup-browser-v1' if a.pickup else 'synthetic-original-container-session-browser-v1','source':a.seed_sha,'committed':cur[2],'world':world,'generation':expected,'epoch':final[0],'ownerScope':True,'retryAndRestart':True,'browserAck':True}
  (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
 start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,False);g=x['generation'];print('two authenticated native projections',g,x['world'],flush=True)
 if a.pickup:assert x['projection']['containerItems']==[] and y['projection']['containerItems']==[] and not x['projection']['ground']
 for bad in ((command(y,p1,target),) if a.race else (command(y,p1,target),command(y,p2,target))):
  res=w2.ask('command',bad);assert res['command']['result']=='forbidden';w1.snap()
 x,y=pair_ready(w1,w2,False);req1=command(x,p1,target);deadline=time.monotonic()+100
 while True:
  response=w1.ask('command',req1);w2.snap();r=response['command'];assert r['result'] in ('pending','applied'),r
  if r['result']=='applied':assert r['outcome']=='complete';break
  assert time.monotonic()<deadline
 x,y=pair_ready(w1,w2,True);assert x['generation']==g+1
 cur=read_state(cid);assert cur[1]==g+1 and cur[3]==world and cur[4]==0 and hashlib.sha256(cur[5]).hexdigest()==cur[2]
 with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
  rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=?',(cid,)).fetchall()
  assert rows==[(g+1,cur[2],p1,'container-open',target,grid1,ap1,grid1,ap1,'complete',world)],rows
  assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
 retry=w1.ask('command',req1)['command'];assert retry['result']=='applied' and retry['generation']==g+1;w2.snap();assert read_state(cid)[:5]==cur[:5]
 if a.race:
  contents=x['projection']['containerItems'];assert len(contents)==1 and contents[0]['grid']==target and contents[0]['item']==243 and y['projection']['containerItems']==contents
  itemId=contents[0]['id']
  def pick(z,actor):
   r=command(z,actor,target);r.update(action='container-pickup',groundId=itemId);return r
  def inv(z,p):return next(v['inventory'] for v in z['projection']['privates'] if v['profile']==p)
  def count(z,p):return sum(i['count'] for i in inv(z,p) if i['item']==243 and i['condition']==73)
  if a.crash_before:
   held=pick(x,p1);response=w1.ask('command',held);assert response['command']['result']=='pending';deadline=time.monotonic()+100
   while True:
    old1,old2=w1.snap(),w2.snap();markers=list(state.glob('session-proof-*/ipc/qa-container-stable-hold'))
    if markers:
     assert len(markers)==1 and old1['generation']==old2['generation']==g+1
     assert old1['projection']['containerItems']==old2['projection']['containerItems']==contents and count(old1,p1)==count(old2,p2)==0
     interim=read_state(cid);assert interim[1:4]==cur[1:4] and interim[4]==1
     with sqlite3.connect(state/'coop-lobby.sqlite3') as db:assert db.execute('SELECT count(*) FROM coop_combat_action WHERE campaign_id=?',(cid,)).fetchone()[0]==1
     break
    assert time.monotonic()<deadline
   crash_own_worker();(root/'hold-pickup').unlink();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,True)
   assert x['generation']==g+1 and x['epoch']==cur[0]+1 and x['projection']['containerItems']==y['projection']['containerItems']==contents and count(x,p1)==count(y,p2)==0
   assert w1.ask('command',held)['command']['result']=='abandoned';w2.snap();print('before-checkpoint crash rolled back and pending id abandoned',flush=True)
  x,y=pair_ready(w1,w2,True);queries=[pick(x,p1),pick(y,p2)];workers=[w1,w2]
  # Both requests dispatched before receiving either result, both players
  # see and are adjacent to the same now-open fixture item.
  for worker,query in zip(workers,queries):worker.send(1,json.dumps({'op':'command','account':worker.account,'command':query}).encode())
  outcomes=[worker.recv()['command'] for worker in workers];winners=[i for i,r in enumerate(outcomes) if r['result'] in ('pending','applied')];assert len(winners)==1,outcomes
  wi=winners[0];li=1-wi;winner=(p1,p2)[wi];loser=(p1,p2)[li];deadline=time.monotonic()+100
  while outcomes[wi]['result']!='applied':
   outcomes[wi]=workers[wi].ask('command',queries[wi])['command'];workers[li].snap();assert outcomes[wi]['result'] in ('pending','applied') and time.monotonic()<deadline
  assert outcomes[wi]['outcome']=='complete' and outcomes[li]['result'] in ('busy','stale-view','forbidden')
  x,y=pair_ready(w1,w2,True);pair=[x,y];assert x['generation']==g+2 and not x['projection']['containerItems'] and not y['projection']['containerItems'] and count(pair[wi],winner)==1 and count(pair[li],loser)==0
  pickupCommit=read_state(cid);assert pickupCommit[1]==g+2 and pickupCommit[3]==world and pickupCommit[4]==0 and hashlib.sha256(pickupCommit[5]).hexdigest()==pickupCommit[2]
  with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
   rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation',(cid,)).fetchall()
   expected_grid=(grid1,grid2)[wi];assert len(rows)==2 and rows[1][:6]==(g+2,pickupCommit[2],winner,'container-pickup',target,expected_grid) and rows[1][7]==expected_grid and rows[1][6]==rows[1][8] and rows[1][9:] == ('complete',world),rows
   assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
  assert workers[wi].ask('command',queries[wi])['command']['result']=='applied';workers[li].snap()
  stop();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,True);pair=[x,y];workers=[w1,w2]
  assert x['generation']==g+2 and x['epoch']==pickupCommit[0]+1 and not x['projection']['containerItems'] and not y['projection']['containerItems'] and count(pair[wi],winner)==1 and count(pair[li],loser)==0
  assert workers[wi].ask('command',queries[wi])['command']['result']=='applied';workers[li].snap();assert workers[li].ask('command',queries[li])['command']['result']!='applied'
  final=read_state(cid);assert final[1:5]==pickupCommit[1:5] and hashlib.sha256(final[5]).hexdigest()==pickupCommit[2]
  proof={'kind':'synthetic-original-container-pickup-race-v1','source':a.seed_sha,'committed':pickupCommit[2],'world':world,'generation':g+2,'epoch':final[0],'winnerSlot':wi+1,'bothEligible':True,'beforeCheckpointCrash':a.crash_before,'retryAndRestart':True}
  (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
 if a.pickup:
  contents=x['projection']['containerItems'];assert len(contents)==1 and contents[0]['grid']==target and contents[0]['item']==243 and contents[0]['count']==1 and y['projection']['containerItems']==[]
  assert not any(z['id']==contents[0]['id'] for z in x['projection']['ground'])
  def pick(s,actor,item,stale=False):
   r=command(s,actor,target);r.update(action='container-pickup',groundId=item)
   if stale:r['turnGeneration']-=1
   return r
  itemId=contents[0]['id']
  for bad in (pick(y,p1,itemId),pick(y,p2,itemId)):
   assert w2.ask('command',bad)['command']['result']=='forbidden';w1.snap()
  assert w1.ask('command',pick(x,p1,itemId,True))['command']['result']=='stale-view';w2.snap()
  x,y=pair_ready(w1,w2,True);pickReq=pick(x,p1,itemId);deadline=time.monotonic()+100
  while True:
   response=w1.ask('command',pickReq);w2.snap();r=response['command'];assert r['result'] in ('pending','applied'),r
   if r['result']=='applied':assert r['outcome']=='complete';break
   assert time.monotonic()<deadline
  x,y=pair_ready(w1,w2,True);assert x['generation']==g+2 and x['projection']['containerItems']==[] and y['projection']['containerItems']==[]
  def own_items(z,p):return next(v['inventory'] for v in z['projection']['privates'] if v['profile']==p)
  assert sum(i['count'] for i in own_items(x,p1) if i['item']==243 and i['condition']==73)==1 and not any(i['item']==243 for i in own_items(y,p2))
  pickupCommit=read_state(cid);assert pickupCommit[1]==g+2 and pickupCommit[3]==world and pickupCommit[4]==0 and hashlib.sha256(pickupCommit[5]).hexdigest()==pickupCommit[2]
  with sqlite3.connect(state/'coop-lobby.sqlite3') as db:
   rows=db.execute('SELECT generation,checkpoint_hash,profile,kind,target,before_grid,before_ap,after_grid,after_ap,outcome,world FROM coop_combat_action WHERE campaign_id=? ORDER BY generation',(cid,)).fetchall()
   assert rows==[(g+1,cur[2],p1,'container-open',target,grid1,ap1,grid1,ap1,'complete',world),(g+2,pickupCommit[2],p1,'container-pickup',target,grid1,ap1,grid1,ap1,'complete',world)],rows
   assert db.execute('SELECT aggregate FROM coop_wallet WHERE campaign_id=?',(cid,)).fetchone()[0]==balance
  assert w1.ask('command',pickReq)['command']['result']=='applied';w2.snap();assert read_state(cid)[:5]==pickupCommit[:5]
  stop();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,True);assert x['generation']==g+2 and x['epoch']==pickupCommit[0]+1 and not x['projection']['containerItems'] and not y['projection']['containerItems']
  assert sum(i['count'] for i in own_items(x,p1) if i['item']==243 and i['condition']==73)==1 and not any(i['item']==243 for i in own_items(y,p2))
  assert w1.ask('command',pickReq)['command']['result']=='applied';w2.snap();assert w1.ask('command',pick(x,p1,itemId))['command']['result']=='forbidden'
  final=read_state(cid);assert final[1:5]==pickupCommit[1:5] and hashlib.sha256(final[5]).hexdigest()==pickupCommit[2]
  proof={'kind':'synthetic-original-container-pickup-session-protocol-v1','source':a.seed_sha,'committed':pickupCommit[2],'world':world,'generation':g+2,'epoch':final[0],'ownerScope':True,'retryAndRestart':True,'browserAck':False,'pickup':True}
  (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True);raise SystemExit(0)
 stop();start();w1,w2=WS(c,o,cid),WS(d,friend,cid);x,y=pair_ready(w1,w2,True);assert x['generation']==g+1 and x['epoch']==cur[0]+1
 assert w1.ask('command',req1)['command']['result']=='applied';w2.snap();assert w1.ask('command',command(x,p1,target))['command']['result']=='unavailable'
 final=read_state(cid);assert final[1:5]==cur[1:5] and hashlib.sha256(final[5]).hexdigest()==cur[2]
 proof={'kind':'synthetic-original-container-session-protocol-v1','source':a.seed_sha,'committed':cur[2],'world':world,'generation':g+1,'epoch':final[0],'ownerScope':True,'retryAndRestart':True,'browserAck':False}
 (root/'result.json').write_text(json.dumps(proof));print('PASS',json.dumps(proof),flush=True)
finally:
 stop();pf.unlink(missing_ok=True)
 assert all(sha(paths[k])==getattr(a,k+'_sha') for k in ('map','radar','seed'))
