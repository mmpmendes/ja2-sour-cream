#!/usr/bin/env python3
"""Discarded-only two-process feasibility test; never a concurrent campaign save.
Run with explicit M2 context fixture, original executable and read-only game directory.
"""
import hashlib, json, os, pathlib, shutil, subprocess, sys, tempfile, time
P=pathlib.Path
fixture, exe, game, artifact=map(P,sys.argv[1:])
manifest=json.loads(fixture.with_suffix('.json').read_text())
digest=lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
assert manifest['kind']=='explicit-disposable-sc13-sector-context-fixture-v1'
assert manifest['sectors']==[[13,2,0],[13,3,0]]
assert manifest['sourceSha256']=='ae57f248bb4e3a43ed4291f013747137ed2ed87ecada5750d6f59d4a0e21da1d'
assert digest(fixture)==manifest['sha256']
assert artifact.is_dir() and not (artifact/'integrated-state').exists()
def atomic(p,s):
    t=p.with_name(p.name+'.tmp');t.write_text(s);t.replace(p)
class Worker:
    def __init__(self,root,slot,checkpoint=fixture,label=""):
        self.slot=slot;self.profile=50+slot;self.sector=manifest['sectors'][slot-1];self.seq=0;self.command_seq=0
        self.root=root/(str(slot)+label);self.root.mkdir();self.ipc=self.root/'ipc';self.ipc.mkdir()
        h=self.root/'home';s=h/'.ja2'/'SavedGames';s.mkdir(parents=True)
        shutil.copyfile(checkpoint,s/'CoopSession.sav')
        (self.ipc/'profiles').write_text('1 51\n2 52\n')
        (self.ipc/'finance-start').write_text('39000\n')
        (self.ipc/'recruits').write_text('')
        env={'PATH':'/usr/bin:/bin','HOME':str(h),'SDL_VIDEODRIVER':'dummy','SDL_RENDER_DRIVER':'software','SDL_AUDIODRIVER':'dummy','SC13_SESSION_DIR':str(self.ipc),'SC13_SESSION_LOCK':str(self.root/'native.lock')}
        for flag in 'FINANCE RECRUIT ROSTER LIFECYCLE GROUPS CLOCK INVENTORY MULTI MOTION SECTOR SECTOR_ENTRY'.split():env['SC13_SESSION_'+flag]='1'
        if os.getenv('SC13_CONTEXT_CAPSULE_QA')=='1':env['SC13_SESSION_QA_SECTOR_CAPSULE']='1'
        if label=='-canonical' and os.getenv('SC13_CONTEXT_PROFILE_APPLY_QA')=='1':env['SC13_SESSION_QA_PROFILE_APPLY']='1'
        if label.startswith('-unloaded-') and os.getenv('SC13_CONTEXT_UNLOADED_QA')=='1':env['SC13_SESSION_QA_MAP_SNAPSHOT']='1'
        if label=='-unloaded-patch' and os.getenv('SC13_CONTEXT_UNLOADED_PATCH_QA')=='1':env['SC13_SESSION_QA_MAP_PATCH']='1'
        if label=='-unloaded-patch' and os.getenv('SC13_CONTEXT_ACTOR_PATCH_QA')=='1':env['SC13_SESSION_QA_ACTOR_PATCH']='1'
        if label=='-unloaded-patch' and os.getenv('SC13_CONTEXT_SHARED_DEFER_QA')=='1':env['SC13_SESSION_QA_DEFER_RECONCILIATION']='1'
        if label=='-unloaded-patch' and os.getenv('SC13_CONTEXT_NPC_PATCH_QA')=='1':
            env['SC13_SESSION_QA_PROFILE_APPLY']='1';env['SC13_SESSION_QA_PROFILE_UNLOADED']='1'
        self.log=(artifact/f'worker-{slot}{label}.log').open('w')
        self.p=subprocess.Popen([str(exe),'-gamedir',str(game),'-window','-nosound'],env=env,cwd=exe.parent,stdout=self.log,stderr=subprocess.STDOUT)
        self.started=time.monotonic()
    def pulse(self):
        if self.p.poll() is not None:raise AssertionError(f'worker {self.slot} exited {self.p.returncode}')
        err=self.read('error')
        if err:raise AssertionError(f'worker {self.slot} error: {err}')
        self.seq+=1;atomic(self.ipc/'permit',f'{self.seq} 0 1 {int(time.time()*1000)+1000} 0\n')
    def read(self,name):
        try:return (self.ipc/name).read_text().strip()
        except FileNotFoundError:return ''
    def status(self):return self.read('status').split()
    def view(self,slot):return self.read(f'tactical-{slot}').splitlines()
    def grid(self):
        v=self.view(self.slot);assert v and v[0].split()[4:]==list(map(str,self.sector)),v[:1]
        a=[r.split() for r in v[1:] if r.startswith('A ') and r.split()[2]==str(self.slot)]
        assert len(a)==1 and int(a[0][1])==self.profile
        # The remote player has no tactical projection in this independent world.
        assert not any(r.startswith('A ') and r.split()[2]==str(3-self.slot) for r in v[1:])
        peer=self.view(3-self.slot);assert len(peer)==1 and peer[0].split()[-1]=='none', 'foreign sector unexpectedly present'
        return int(a[0][5])
    def scope_rows(self,rows):
        from collections import Counter
        summary=next(r.split()[1:] for r in rows if r.startswith('S '));assert len(summary)==3
        assert all(1<=len(d)<=16 and all(c in '0123456789abcdef' for c in d) for d in summary)
        profile_hashes={};event_hashes=Counter()
        for row in rows:
            if row.startswith('P '):
                _,idx,category,h=row.split();assert category in ('owned-local','owned-remote','npc-local','npc-sector','other') and idx not in profile_hashes
                profile_hashes[idx]=(category,h)
            elif row.startswith('E '):
                _,kind,h=row.split();assert kind in ('local-schedule','other');event_hashes[(kind,h)]+=1
        assert len(profile_hashes)==200
        return {'scope':summary,'profiles':profile_hashes,'events':event_hashes}
    def capsule(self,serial,grid):
        root=self.ipc/f'checkpoint-{serial}.capsule'
        rows=(root/'manifest').read_text().splitlines()
        assert rows[0].split()==['sector-capsule-1',str(serial),*map(str,self.sector),str(manifest['world'])]
        scope=self.scope_rows(rows)
        members=[r.split()[1:] for r in rows if r.startswith('M ')]
        assert len(members)==1 and members[0][:4]==[str(self.profile),str(self.slot),str(grid),'0']
        files={};total=0
        for line in rows:
            if not line.startswith('F '):continue
            _,idx,flag,size,name=line.split()
            assert 0<=int(idx)<10 and name==f'map-{idx}.bin' and name not in files
            f=root/name;assert not f.is_symlink() and f.stat().st_size==int(size)<=8*1024*1024
            files[name]=digest(f);total+=int(size)
        assert total<=32*1024*1024 and len(files)>0
        local_files=set();profile_bytes=0
        for line in rows:
            if not line.startswith('L '):continue
            _,idx,size,name=line.split()
            assert 0<=int(idx)<200 and name==f'profile-{idx}.bin' and name not in local_files and int(size)==718
            f=root/name;assert not f.is_symlink() and f.stat().st_size==718
            local_files.add(name);profile_bytes+=718
        assert set(p.name for p in root.iterdir())==set(files)|local_files|{'manifest'}
        bitmask=int(next(r.split()[1] for r in rows if r.startswith('B ')))
        assert bitmask==sum(int(r.split()[2]) for r in rows if r.startswith('F '))
        return {'sector':self.sector,**scope,'files':files,'totalBytes':total,'localProfileBytes':profile_bytes,'localProfileCount':len(local_files)}
    def stop(self):
        if self.p.poll() is None:
            self.p.terminate()
            try:self.p.wait(timeout=5)
            except subprocess.TimeoutExpired:self.p.kill();self.p.wait(timeout=5)
        self.log.close()
    def rss(self):
        for r in P(f'/proc/{self.p.pid}/status').read_text().splitlines():
            if r.startswith('VmRSS:'):return int(r.split()[1])
        return None
def wait(workers,fn,timeout=40):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        for w in workers:w.pulse()
        if fn():return
        time.sleep(.095)
    raise TimeoutError('workers did not converge: '+repr([w.status() for w in workers]))
def settled(w,scene,save=None):
    s=w.status()
    return len(s)==8 and s[0]=='paused' and int(s[2])==manifest['world'] and s[4]=='1' and s[-1]==str(scene) and (save is None or int(s[3])==save)
class LedgerBridge:
    def __init__(self,root,dll):
        self.log=(artifact/'ledger.log').open('w')
        self.p=subprocess.Popen(['dotnet',dll,'--sector-context-native-qa',str(root)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=self.log,text=True,bufsize=1)
        try:
            self.initialized=self.reply()
            assert self.initialized['result']=='initialized'
        except BaseException:
            self.close()
            raise
    def reply(self):
        import select
        if not select.select([self.p.stdout],[],[],10)[0]:raise TimeoutError('ledger bridge timed out')
        line=self.p.stdout.readline()
        if not line:raise RuntimeError('ledger bridge exited, inspect ledger.log')
        return json.loads(line)
    def call(self,op,walk=None,native_seq=0,native_save=0,slot=0):
        self.p.stdin.write(json.dumps({'op':op,'walk':walk,'nativeSeq':native_seq,'nativeSave':native_save,'slot':slot})+'\n');self.p.stdin.flush()
        return self.reply()
    def close(self):
        if self.p.poll() is None:
            self.p.stdin.close()
            try:self.p.wait(timeout=3)
            except subprocess.TimeoutExpired:self.p.terminate();self.p.wait(timeout=5)
        self.log.close()
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='sc13-sector-context-qa-',dir=artifact) as td:
        workers=[];ledger=None
        try:
            for slot in (1,2):workers.append(Worker(P(td),slot))
            wait(workers,lambda:all(settled(w,1,0) and w.read('roster') for w in workers),60)
            for w in workers:
                rev=w.read('roster').splitlines()[0].split()[1]
                atomic(w.ipc/'sector',f'1 {w.slot} {w.profile} {rev} enter\n')
            wait(workers,lambda:all(w.read('sector-result')=='1 applied 1' and settled(w,2,1) and w.view(w.slot) for w in workers),35)
            starts=[w.grid() for w in workers];print('Both original sectors simultaneously loaded:',[w.sector for w in workers],flush=True)
            initial_capsules=[w.capsule(1,w.grid()) for w in workers] if os.getenv('SC13_CONTEXT_CAPSULE_QA')=='1' else None
            original_scopes=[w.scope_rows(w.read('scope-initial').splitlines()) for w in workers] if initial_capsules else None
            if os.getenv('SC13_CONTEXT_LEDGER_QA_DLL'):
                ledger=LedgerBridge(P(td),os.environ['SC13_CONTEXT_LEDGER_QA_DLL'])
                print('Bounded shared original anchor accepted by SQLite coordinator',flush=True)
                for w in workers:w.pulse()
            # Ordinary adjacent path requests; if the original rejects a tile,
            # try another adjacent tile. Never manipulate position or inventory.
            offsets=[1,-1,160,-160,161,-161,159,-159];done={};attempts={}
            for off in offsets:
                pending=[]
                for w,g in zip(workers,starts):
                    if w.slot in done:continue
                    dst=g+off
                    if not 0<=dst<25600 or abs(dst%160-g%160)>1:continue
                    w.command_seq+=1;rev=w.view(w.slot)[0].split()[0]
                    intent={'account':'A' if w.slot==1 else 'B','id':f'worker-{w.slot}-walk-{w.command_seq}','epoch':1,'globalRevision':0,'sector':':'.join(map(str,w.sector)),'lease':1,'revision':0,'actor':w.profile,'from':g,'to':dst}
                    if ledger:assert ledger.call('begin',intent,w.command_seq,1)['result']=='pending'
                    pending.append((w,dst,rev,intent));attempts[w.slot]=w.command_seq
                dispatched=[];intents={}
                for w,dst,rev,intent in pending:
                    before=time.monotonic();atomic(w.ipc/'command',f'{w.command_seq} {w.slot} {w.profile} {rev} walk {dst}\n')
                    dispatched.append((w,dst,before));intents[w.slot]=intent
                pending=dispatched
                if not pending:continue
                outcomes={};progress={}
                def ready():
                    for w,dst,before in pending:
                        s=w.status()
                        if s and s[0]=='checkpoint-pending':progress.setdefault(w.slot,time.monotonic())
                        if w.slot in outcomes:continue
                        r=w.read('command-result').split()
                        if len(r)==3 and r[0]==str(w.command_seq):
                            assert r[1] in ('applied','rejected'),r
                            if settled(w,2,int(r[2])) and w.view(w.slot)[0].split()[2]==r[2]:
                                outcomes[w.slot]=(r,time.monotonic(),dst,before)
                    return len(outcomes)==len(pending)
                wait(workers,ready,100)
                for w,dst,before in pending:
                    r,end,_,_=outcomes[w.slot]
                    if ledger:
                        reply=ledger.call('complete' if r[1]=='applied' else 'reject',intents[w.slot],w.command_seq,int(r[2]))
                        assert reply['result']==r[1] and reply['revision']==(1 if r[1]=='applied' else 0)
                    if r[1]=='applied':
                        assert w.grid()==dst and r[2]=='2'
                        done[w.slot]={'slot':w.slot,'profile':w.profile,'sector':w.sector,'start':starts[w.slot-1],'end':dst,'startMonotonic':before,'endMonotonic':end,'durationMs':round((end-before)*1000),'progressObserved':w.slot in progress,'progressMonotonic':progress.get(w.slot),'rssKiB':w.rss()}
                    else:assert w.grid()==starts[w.slot-1] and r[2]=='1'
                if len(done)==2:break
            assert len(done)==2,done
            a,b=done[1],done[2]
            overlap=max(0,min(a['endMonotonic'],b['endMonotonic'])-max(a['startMonotonic'],b['startMonotonic']))
            assert all(settled(w,2,2) for w in workers)
            assert digest(fixture)==manifest['sha256']
            result={'kind':'discarded-native-context-feasibility','world':manifest['world'],'overlapMs':round(overlap*1000),'requestsBothApplied':True,'workers':list(done.values()),'fixtureSha256':digest(fixture),'separateHomes':True,'campaignMerge':False}
            if initial_capsules:
                finals=[w.capsule(2,w.grid()) for w in workers]
                names=['questsFacts','strategicEvents','profiles']
                from collections import Counter
                def scope_delta(i,f):
                    # Aggregate counts only: never emit profile IDs, event kinds,
                    # parameters or hash lists. This is diagnostic, not gameplay.
                    changes=Counter(category for pid,(category,h) in f['profiles'].items() if i['profiles'][pid][1]!=h)
                    added=f['events']-i['events'];removed=i['events']-f['events']
                    event_counts=lambda c:{kind:sum(n for (k,_),n in c.items() if k==kind) for kind in ('local-schedule','other')}
                    return {'changedProfilesByScope':dict(changes),'eventsAdded':sum(added.values()),'eventsRemoved':sum(removed.values()),'addedByScope':event_counts(added),'removedByScope':event_counts(removed)}

                result['capsuleQA']={'sectors':[{'sector':f['sector'],'files':len(f['files']),'bytes':f['totalBytes'],'changedFileCount':sum(i['files'].get(k)!=f['files'].get(k) for k in set(i['files'])|set(f['files'])),'scopeChanged':dict(zip(names,[x!=y for x,y in zip(i['scope'],f['scope'])])),'walkDelta':scope_delta(i,f),'entryDelta':scope_delta(orig,i)} for orig,i,f in zip(original_scopes,initial_capsules,finals)],
                  'initialNonScheduleEventsEqual':{k:v for k,v in original_scopes[0]['events'].items() if k[0]=='other'}=={k:v for k,v in original_scopes[1]['events'].items() if k[0]=='other'},
                  'entryNonScheduleEventsEqual':{k:v for k,v in initial_capsules[0]['events'].items() if k[0]=='other'}=={k:v for k,v in initial_capsules[1]['events'].items() if k[0]=='other'},
                  'initialGlobalScopeEqual':dict(zip(names,[x==y for x,y in zip(original_scopes[0]['scope'],original_scopes[1]['scope'])])),
                  'entryGlobalScopeEqual':dict(zip(names,[x==y for x,y in zip(initial_capsules[0]['scope'],initial_capsules[1]['scope'])])),
                  'finalGlobalScopeEqual':dict(zip(names,[x==y for x,y in zip(finals[0]['scope'],finals[1]['scope'])]))}
                print('QA capsule scope comparison',json.dumps(result['capsuleQA']),flush=True)
                if os.getenv('SC13_CONTEXT_PROFILE_APPLY_QA')=='1':
                    # Original local effect produced by the walk, not a fabricated profile.
                    changed=[pid for pid,(cat,h) in finals[1]['profiles'].items()
                             if cat=='npc-local' and h!=initial_capsules[1]['profiles'][pid][1]]
                    assert len(changed)==1,'fixture did not produce expected single local NPC delta'
                    pid=changed[0]
                    before=(workers[1].ipc/'checkpoint-1.capsule'/f'profile-{pid}.bin').read_bytes()
                    after=(workers[1].ipc/'checkpoint-2.capsule'/f'profile-{pid}.bin').read_bytes()
                    assert len(before)==len(after)==718 and before!=after
                    # Second proof: canonical entry effects have been serialized before local workers were admitted.
                    prepared=os.getenv('SC13_CONTEXT_CANONICAL_PREPARED')=='1'
                    canonical=Worker(P(td),2 if prepared else 1,workers[1].ipc/'checkpoint-1.sav' if prepared else fixture,'-canonical')
                    def pulse_all():return workers+[canonical]
                    def change_scene(seq,slot,profile,action,scene,save):
                        rev=canonical.read('roster').splitlines()[0].split()[1]
                        atomic(canonical.ipc/'sector',f'{seq} {slot} {profile} {rev} {action}\n')
                        wait(pulse_all(),lambda:canonical.read('sector-result')==f'{seq} applied {save}' and settled(canonical,scene,save),35)
                    def put(name,data):
                        p=canonical.ipc/name;t=p.with_suffix('.tmp');t.write_bytes(data);t.replace(p)
                    def request(seq,before_bytes):
                        put('qa-profile-before.bin',before_bytes)
                        put('qa-profile-after.bin',after)
                        atomic(canonical.ipc/'qa-profile-apply',f'{seq} {pid} 13 3 0\n')
                        wait(pulse_all(),lambda:canonical.read('qa-profile-result').startswith(f'{seq} '),20)
                        return canonical.read('qa-profile-result').split()[1:]
                    try:
                        wait(pulse_all(),lambda:settled(canonical,2 if prepared else 1,0) and canonical.read('roster'),60)
                        offset=1 if prepared else 0
                        if prepared:change_scene(1,2,52,'leave',1,1)
                        change_scene(1+offset,1,51,'enter',2,1+offset)
                        change_scene(2+offset,1,51,'leave',1,2+offset)
                        base_save=str(2+offset);next_save=str(3+offset)
                        tamper=bytes([before[0]^1])+before[1:]
                        bad=request(1,tamper)
                        good=request(2,before)
                        result['profileReplay']={'incorrectPreimage':bad,'exactPreimage':good,'canonicalOriginalEntryCheckpoint':prepared}
                        mismatch=canonical.read('qa-profile-mismatch').splitlines()
                        if good[0]=='rejected-preimage' and len(mismatch)==2:
                            result['profileReplay']['canonicalAlreadyAfter']=mismatch[0]=='1'
                            result['profileReplay']['differentByteCount']=len(mismatch[1].split())
                            # Offsets only, no profile values or ID.
                            result['profileReplay']['differentByteOffsets']=list(map(int,mismatch[1].split()))
                        print('Original NPC replay results:',result['profileReplay'],flush=True)
                        if good[0]=='applied':
                            assert bad==['rejected-preimage',base_save] and good[1]==next_save
                            old=request(3,before)
                            assert old==['rejected-preimage',next_save]
                            bs=canonical.scope_rows(canonical.read('qa-profile-scope-before').splitlines())
                            fs=canonical.scope_rows(canonical.read('qa-profile-scope-after').splitlines())
                            changed2=[q for q in bs['profiles'] if bs['profiles'][q][1]!=fs['profiles'][q][1]]
                            assert changed2==[pid] and bs['scope'][:2]==fs['scope'][:2] and bs['events']==fs['events']
                            result['profileReplay'].update(stalePreimage=old,unchangedGlobalEvents=True,unchangedQuestFacts=True,changedProfiles=1)
                            print('PASS exact original local NPC placement delta applied once; stale/tampered input rejected; global effects unchanged',flush=True)
                        else:
                            assert bad[0].startswith('rejected') and good[0].startswith('rejected') and bad[1]==good[1]==base_save
                            print('Replay safely declined; original canonical preconditions not established',flush=True)
                    finally:canonical.stop()

                if os.getenv('SC13_CONTEXT_UNLOADED_QA')=='1':
                    # Compare two ORIGINAL unloaded projections, both derived
                    # from separate real C13 checkpoints. No profile/map import.
                    def snapshot(w,seq,save):
                        atomic(w.ipc/'qa-map-snapshot',f'{seq} 13 3 0\n')
                        wait(workers+[w],lambda:w.read('qa-map-result')==f'{seq} captured {save}',30)
                        root=w.ipc/f'unloaded-{seq}'
                        rows=(root/'manifest').read_text().splitlines()
                        assert rows[0].split()==['unloaded-snapshot-1',str(seq),'13','3','0',str(manifest['world'])]
                        scope=w.scope_rows(rows);files={}
                        for row in rows:
                            if not row.startswith('F '):continue
                            _,idx,flag,size,name=row.split();assert name==f'map-{idx}.bin'
                            f=root/name;assert not f.is_symlink() and f.stat().st_size==int(size)<=8*1024*1024
                            files[name]=digest(f)
                        npcs={}
                        for row in rows:
                            if not row.startswith('L '):continue
                            _,pid,size,name=row.split();assert name==f'profile-{pid}.bin' and int(size)==718
                            f=root/name;assert not f.is_symlink() and f.stat().st_size==718
                            assert pid not in npcs;npcs[pid]=digest(f)
                        assert set(p.name for p in root.iterdir())==set(files)|{f'profile-{pid}.bin' for pid in npcs}|{'manifest'}
                        actors=[tuple(map(int,r.split()[1:])) for r in rows if r.startswith('A ')]
                        assert len(actors)==1 and len(actors[0])==15 and actors[0][:2]==(52,2)
                        return {**scope,'files':files,'flags':next(r for r in rows if r.startswith('B ')),'metadata':next(r for r in rows if r.startswith('T ')),'actors':actors,'localNpcFiles':npcs}
                    unloaded=[];persisted=None;archives=[]
                    for serial,label in ((1,'-unloaded-before'),(2,'-unloaded-after')):
                        w=Worker(P(td),2,workers[1].ipc/f'checkpoint-{serial}.sav',label)
                        try:
                            wait(workers+[w],lambda:settled(w,2,0) and w.read('roster'),60)
                            def transition(seq,slot,pid,verb,scene):
                                rev=w.read('roster').splitlines()[0].split()[1]
                                atomic(w.ipc/'sector',f'{seq} {slot} {pid} {rev} {verb}\n')
                                wait(workers+[w],lambda:w.read('sector-result')==f'{seq} applied {seq}' and settled(w,scene,seq),35)
                            transition(1,2,52,'leave',1)
                            transition(2,1,51,'enter',2)
                            transition(3,1,51,'leave',1)
                            u=snapshot(w,1,3)
                            unloaded.append(u)
                            archives.append((w.ipc/'unloaded-1',w.ipc/'checkpoint-3.sav'))
                            if serial==2:
                                checkpoint=w.ipc/'checkpoint-3.sav'
                                # Restart only this original authority and see
                                # whether the exact private map state survives.
                                w.stop()
                                w=Worker(P(td),2,checkpoint,'-unloaded-restarted')
                                wait(workers+[w],lambda:settled(w,1,0) and w.read('roster'),60)
                                restored=snapshot(w,1,0)
                                persisted=u['files']==restored['files'] and u['flags']==restored['flags'] and u['metadata']==restored['metadata']
                                assert persisted and u['actors']==restored['actors'] and u['localNpcFiles']==restored['localNpcFiles']
                        finally:w.stop()
                    diff=lambda a,b:sorted(k for k in set(a)|set(b) if a.get(k)!=b.get(k))
                    left,right=unloaded
                    fields=['profile','owner','grid','destination','insertionCode','insertionData','direction','life','maxLife','bleeding','breath','maxBreath','breathRed','ap','desiredDirection']
                    assert left['actors'][0][:2]==right['actors'][0][:2]
                    actorChanged=[name for name,old,new in zip(fields,left['actors'][0],right['actors'][0]) if old!=new]
                    result['unloadedProjectionQA']={
                      'sourceFilesChangedBeforeUnload':len(diff(initial_capsules[1]['files'],left['files'])),
                      'sourceFilesChangedAfterUnload':len(diff(finals[1]['files'],right['files'])),
                      'unloadedFilesChangedByWalk':len(diff(left['files'],right['files'])),
                      'unloadedFileNamesChangedByWalk':diff(left['files'],right['files']),
                      'nonLocalEventsUnchanged':{k:v for k,v in left['events'].items() if k[0]=='other'}=={k:v for k,v in right['events'].items() if k[0]=='other'},
                      'questsFactsUnchanged':left['scope'][0]==right['scope'][0],
                      'profileChangeCounts':dict(Counter(cat for pid,(cat,h) in right['profiles'].items() if h!=left['profiles'][pid][1])),
                      'restartMapPersistence':persisted,'actorChangedFields':actorChanged,'restartActorPersistence':True,'unloadedLocalNpcCount':len(left['localNpcFiles']),'unloadedLocalNpcChanges':len(diff(left['localNpcFiles'],right['localNpcFiles'])),'actorInsertionMatchesOriginalWalk':left['actors'][0][5]==starts[1] and right['actors'][0][5]==done[2]['end']}
                    assert result['unloadedProjectionQA']['questsFactsUnchanged'] and result['unloadedProjectionQA']['nonLocalEventsUnchanged']
                    print('Original unloaded sector projection:',json.dumps(result['unloadedProjectionQA']),flush=True)
                    if os.getenv('SC13_CONTEXT_UNLOADED_PATCH_QA')=='1':
                        # The target is a fresh process loaded from the ORIGINAL
                        # unloaded-before checkpoint. Whole map-set preimage and
                        # metadata must match. Never overwrite a full save.
                        w=Worker(P(td),2,archives[0][1],'-unloaded-patch')
                        try:
                            wait(workers+[w],lambda:settled(w,1,0) and w.read('roster'),60)
                            base=snapshot(w,1,0)
                            assert base['files']==left['files'] and base['flags']==left['flags'] and base['metadata']==left['metadata']
                            if left['flags']!=right['flags'] or left['metadata']!=right['metadata']:
                                result['mapPatchQA']={'result':'not-attempted-metadata-diff'}
                            else:
                                for name,(root,_) in zip(('qa-map-before','qa-map-after'),archives):
                                    folder=w.ipc/name;folder.mkdir()
                                    for f in root.glob('map-*.bin'):shutil.copyfile(f,folder/f.name)
                                changed=diff(left['files'],right['files']);assert changed
                                tamper=w.ipc/'qa-map-before'/changed[0]
                                goodbytes=tamper.read_bytes()
                                tamper.write_bytes(goodbytes+b'X')
                                def request(seq):
                                    atomic(w.ipc/'qa-map-patch',f'{seq} 13 3 0\n')
                                    wait(workers+[w],lambda:w.read('qa-map-patch-result').startswith(f'{seq} '),40)
                                    return w.read('qa-map-patch-result').split()[1:]
                                bad=request(1);assert bad==['rejected-preimage','0']
                                tamper.write_bytes(goodbytes)
                                good=request(2)
                                result['mapPatchQA']={'tampered':bad,'exact':good}
                                if good==['applied','1']:
                                    stale=request(3);assert stale==['rejected-preimage','1']
                                    now=snapshot(w,2,1)
                                    assert now['files']==right['files'] and now['flags']==right['flags'] and now['metadata']==right['metadata']
                                    assert now['scope']==base['scope'] and now['profiles']==base['profiles'] and now['events']==base['events']
                                    saved=w.ipc/'checkpoint-1.sav'
                                    actor_applied=False
                                    if os.getenv('SC13_CONTEXT_ACTOR_PATCH_QA')=='1':
                                        old,new=left['actors'][0],right['actors'][0]
                                        assert base['actors']==now['actors']==left['actors']
                                        assert result['unloadedProjectionQA']['actorInsertionMatchesOriginalWalk']
                                        def actor_request(seq,pre):
                                            message=' '.join(map(str,(seq,13,3,0,*pre,*new)))
                                            atomic(w.ipc/'qa-actor-patch',message+'\n')
                                            wait(workers+[w],lambda:w.read('qa-actor-result').startswith(f'{seq} '),40)
                                            return w.read('qa-actor-result').split()[1:]
                                        wrong=list(old);wrong[1]=1
                                        assert actor_request(1,wrong)==['rejected-scope','1']
                                        wrong=list(old);wrong[10]^=1
                                        bad=actor_request(2,wrong);assert bad==['rejected-preimage','1']
                                        good=actor_request(3,old)
                                        result['actorPatchQA']={'wrongOwnerRejected':True,'tampered':bad,'exact':good}
                                        if good==['applied','2']:
                                            stale=actor_request(4,old);assert stale==['rejected-preimage','2']
                                            state=snapshot(w,3,2)
                                            assert state['actors']==right['actors'] and state['files']==right['files']
                                            assert state['scope']==base['scope'] and state['profiles']==base['profiles'] and state['events']==base['events']
                                            result['actorPatchQA'].update(stale=stale,originalStrategicProjection=True,globalScopeUnchanged=True)
                                            saved=w.ipc/'checkpoint-2.sav';actor_applied=True
                                        else:assert good[0].startswith('rejected') and good[1]=='1'
                                        print('Discarded owned actor reconciliation:',json.dumps(result['actorPatchQA']),flush=True)
                                    npc_applied=False
                                    if os.getenv('SC13_CONTEXT_NPC_PATCH_QA')=='1':
                                        assert actor_applied, 'actor projection must pass before NPC proof'
                                        npc_ids=diff(left['localNpcFiles'],right['localNpcFiles'])
                                        assert len(npc_ids)==1 and set(left['localNpcFiles'])==set(right['localNpcFiles'])
                                        pid=npc_ids[0];assert base['localNpcFiles']==left['localNpcFiles']
                                        before_bytes=(archives[0][0]/f'profile-{pid}.bin').read_bytes()
                                        after_bytes=(archives[1][0]/f'profile-{pid}.bin').read_bytes()
                                        def npc_request(seq,pre):
                                            (w.ipc/'qa-profile-before.bin').write_bytes(pre)
                                            (w.ipc/'qa-profile-after.bin').write_bytes(after_bytes)
                                            atomic(w.ipc/'qa-profile-apply',f'{seq} {pid} 13 3 0\n')
                                            wait(workers+[w],lambda:w.read('qa-profile-result').startswith(f'{seq} '),40)
                                            return w.read('qa-profile-result').split()[1:]
                                        bad=npc_request(1,bytes([before_bytes[0]^1])+before_bytes[1:])
                                        assert bad==['rejected-preimage','2']
                                        good=npc_request(2,before_bytes)
                                        result['npcPatchQA']={'tampered':bad,'exact':good}
                                        if good==['applied','3']:
                                            stale=npc_request(3,before_bytes);assert stale==['rejected-preimage','3']
                                            state=snapshot(w,4,3)
                                            assert state['localNpcFiles']==right['localNpcFiles'] and state['actors']==right['actors'] and state['files']==right['files']
                                            assert state['scope'][:2]==base['scope'][:2] and state['events']==base['events']
                                            assert [q for q in base['profiles'] if base['profiles'][q][1]!=state['profiles'][q][1]]==[pid]
                                            result['npcPatchQA'].update(stale=stale,originalUnloadedProjection=True,globalQuestEventsUnchanged=True,changedProfiles=1)
                                            saved=w.ipc/'checkpoint-3.sav';npc_applied=True
                                        else:assert good[0].startswith('rejected') and good[1]=='2'
                                        print('Discarded unloaded NPC reconciliation:',json.dumps(result['npcPatchQA']),flush=True)
                                    w.stop();w=Worker(P(td),2,saved,'-unloaded-patch-restart')
                                    wait(workers+[w],lambda:settled(w,1,0) and w.read('roster'),60)
                                    restored=snapshot(w,1,0)
                                    assert restored['files']==right['files']
                                    if actor_applied:assert restored['actors']==right['actors']
                                    if npc_applied:assert restored['localNpcFiles']==right['localNpcFiles']
                                    # Normal original re-entry accepts imported
                                    # map bytes with unchanged authoritative
                                    # profiles. Player grid/profiles not merged.
                                    rev=w.read('roster').splitlines()[0].split()[1]
                                    atomic(w.ipc/'sector',f'1 2 52 {rev} enter\n')
                                    wait(workers+[w],lambda:w.read('sector-result')=='1 applied 1' and settled(w,2,1),35)
                                    reentered=w.capsule(1,w.grid())
                                    if actor_applied:
                                        assert w.grid()==done[2]['end']
                                        result['actorPatchQA'].update(exactRestart=True,originalReentryGrid=True)
                                    if npc_applied:result['npcPatchQA'].update(exactRestart=True,originalReentry=True)
                                    assert reentered['scope'][0]==base['scope'][0]
                                    assert {k:v for k,v in reentered['events'].items() if k[0]=='other'}=={k:v for k,v in base['events'].items() if k[0]=='other'}
                                    result['mapPatchQA'].update(stale=stale,originalReentry=True,exactRestart=True,changedFiles=len(changed),globalScopeUnchanged=True)
                                else:
                                    assert good[0].startswith('rejected') and good[1]=='0'
                                print('Discarded map file reconciliation:',json.dumps(result['mapPatchQA']),flush=True)
                        finally:w.stop()

            if ledger:
                recovered=ledger.call('freeze')
                assert recovered['world']==manifest['world'] and recovered['globalRevision']==0 and len(recovered['sectors'])==2
                for w in workers:
                    head=next(h for h in recovered['sectors'] if h['sector']==':'.join(map(str,w.sector)))
                    assert head['revision']==1 and head['hash']==digest(w.ipc/'checkpoint-2.sav')
                    member=next(m for m in recovered['members'] if m['actor']==w.profile)
                    assert member['sector']==head['sector'] and member['grid']==w.grid()
                profile_heads=recovered.pop('profileHeads',[])
                result['localProfileRegistry']={'count':len(profile_heads),'committedEffects':sum(p['revision'] for p in profile_heads)}
                if initial_capsules:
                    assert result['localProfileRegistry']['count']==sum(c['localProfileCount'] for c in initial_capsules)
                    assert result['localProfileRegistry']['committedEffects']==sum(sum(s['walkDelta']['changedProfilesByScope'].values()) for s in result['capsuleQA']['sectors'])
                    print('PASS exact original local profile deltas journaled with sector checkpoint; no global effects admitted',result['localProfileRegistry'],flush=True)
                result['coordinatorManifest']=recovered
                print('PASS two original local context checkpoints atomically journaled and both hashes verified on SQLite reopen',flush=True)
                if os.getenv('SC13_CONTEXT_LEDGER_QA_RESTART')=='1':
                    # Kill only A. B continues to hold its own original sector
                    # and remains on the same local checkpoint during A recovery.
                    before_b=workers[1].grid()
                    restored=ledger.call('recover',slot=1)
                    file=P(td)/'restore-1.sav'
                    assert digest(file)==next(h['hash'] for h in recovered['sectors'] if h['sector']=='13:2:0')
                    workers[0].stop()
                    workers[0]=Worker(P(td),1,file,'-restored')
                    wait(workers,lambda:settled(workers[0],2,0) and workers[0].view(1) and settled(workers[1],2,2),60)
                    assert workers[0].grid()==a['end'] and workers[1].grid()==before_b==b['end']
                    result['nativeRecovery']={'slot':1,'recoveredGrid':workers[0].grid(),'peerGrid':workers[1].grid(),'peerStayedLoaded':True,'newLease':next(h['lease'] for h in restored['sectors'] if h['sector']=='13:2:0')}
                    print('PASS original native sector A reloaded from coordinator; B stayed loaded and unchanged',flush=True)

            (artifact/'result.json').write_text(json.dumps(result,indent=2))
            print(json.dumps(result),flush=True)
            assert overlap>0 and all(r['progressObserved'] for r in done.values()) and max(a['progressMonotonic'],b['progressMonotonic'])<min(a['endMonotonic'],b['endMonotonic']),'Need overlapping original movement, repeat with different safe paths'
            print('PASS simultaneous original local walks; fixture unchanged; NO campaign state merged or exported',flush=True)
        finally:
            if ledger:ledger.close()
            for w in workers:w.stop()
