#!/usr/bin/env python3
"""Discarded-only original serialized entry barrier, then independent workers.
This does not merge or publish a campaign; global events retain original rules.
"""
import importlib.util
import pathlib, json, tempfile, time
path=pathlib.Path(__file__).with_name('coop-sector-context-native-qa.py')
spec=importlib.util.spec_from_file_location('context_qa',path)
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
P=qa.P;fixture=qa.fixture;artifact=qa.artifact;Worker=qa.Worker;wait=qa.wait;settled=qa.settled;atomic=qa.atomic
manifest=qa.manifest
import os
import subprocess
assert os.environ.get('SC13_CONTEXT_CAPSULE_QA')=='1'

def transition(w,workers,seq,slot,verb,scene,save):
    rev=w.read('roster').splitlines()[0].split()[1]
    atomic(w.ipc/'sector',f'{seq} {slot} {50+slot} {rev} {verb}\n')
    wait(workers,lambda:w.read('sector-result')==f'{seq} applied {save}' and settled(w,scene,save),40)

def grid_for(w,slot):
    v=w.view(slot);assert v and v[0].split()[4:]==list(map(str,manifest['sectors'][slot-1]))
    a=[r.split() for r in v[1:] if r.startswith('A ') and r.split()[2]==str(slot)]
    assert len(a)==1 and int(a[0][1])==50+slot
    return int(a[0][5])

def scoped_capsule(w,slot,serial):
    root=w.ipc/f'checkpoint-{serial}.capsule'
    rows=(root/'manifest').read_text().splitlines()
    assert rows[0].split()==['sector-capsule-1',str(serial),*map(str,manifest['sectors'][slot-1]),str(manifest['world'])]
    return w.scope_rows(rows)

def non_schedule(s):
    return {k:v for k,v in s['events'].items() if k[0]=='other'}

def scope_delta(a,b):
    from collections import Counter
    return dict(Counter(cat for pid,(cat,h) in b['profiles'].items() if a['profiles'][pid][1]!=h))

def snapshot(w,workers,slot,seq,save):
    x,y,z=manifest['sectors'][slot-1]
    atomic(w.ipc/'qa-map-snapshot',f'{seq} {x} {y} {z}\n')
    wait(workers,lambda:w.read('qa-map-result').startswith(f'{seq} '),30)
    assert w.read('qa-map-result')==f'{seq} captured {save}',w.read('qa-map-result')
    root=w.ipc/f'unloaded-{seq}'
    rows=(root/'manifest').read_text().splitlines()
    assert rows[0].split()==['unloaded-snapshot-1',str(seq),str(x),str(y),str(z),str(manifest['world'])]
    maps={r.split()[4]:qa.digest(root/r.split()[4]) for r in rows if r.startswith('F ')}
    npcs={r.split()[1]:qa.digest(root/r.split()[3]) for r in rows if r.startswith('L ')}
    actors=[tuple(map(int,r.split()[1:])) for r in rows if r.startswith('A ')]
    assert len(actors)==1 and actors[0][:2]==(50+slot,slot)
    assert set(f.name for f in root.iterdir())==set(maps)|{f'profile-{i}.bin' for i in npcs}|{'manifest'}
    return {**w.scope_rows(rows),'maps':maps,'npcs':npcs,'actors':actors,
            'flags':next(r for r in rows if r.startswith('B ')),'metadata':next(r for r in rows if r.startswith('T ')),'root':root}

def unload_projection(root,workers,slot,source,label):
    w=Worker(root,slot,source,'-unloaded-'+label)
    try:
        active=workers+[w]
        wait(active,lambda:settled(w,2,0) and w.read('roster'),60)
        transition(w,active,1,slot,'leave',1,1)
        transition(w,active,2,3-slot,'enter',2,2)
        otherGrid=grid_for(w,3-slot);otherScope=scoped_capsule(w,3-slot,2)
        transition(w,active,3,3-slot,'leave',1,3)
        r=snapshot(w,active,slot,1,3);r['canonicalCheckpoint']=w.ipc/'checkpoint-3.sav';r['otherEntry']=w.ipc/'checkpoint-2.sav';r['otherGrid']=otherGrid;r['otherScope']=otherScope;return r
    finally:w.stop()

def diff(a,b):
    return [k for k in sorted(set(a)|set(b)) if a.get(k)!=b.get(k)]

def unload_from_map(root,workers,slot,anchor):
    w=Worker(root,slot,anchor,'-unloaded-dual-map-baseline')
    try:
        active=workers+[w];wait(active,lambda:settled(w,1,0) and w.read('roster'),60)
        transition(w,active,1,3-slot,'enter',2,1)
        transition(w,active,2,3-slot,'leave',1,2)
        return snapshot(w,active,slot,1,2)
    finally:w.stop()

def reconcile_both(root,workers,anchor,entry_saves,after_saves,expected_grids,exact_anchor=None):
    import shutil
    sides={}
    # Native original unload projection for BOTH actors from original before
    # and after walk. These are independent proof processes, not new global
    # authority or synthetic NPC positions.
    for slot in (2,1):
        if exact_anchor is not None:
            before=exact_anchor if slot==2 else unload_from_map(root,workers,slot,anchor)
        else:before=unload_projection(root,workers,slot,entry_saves[slot],f'dual-{slot}-before')
        after=unload_projection(root,workers,slot,after_saves[slot],f'dual-{slot}-after')
        assert before['scope'][0]==after['scope'][0] and non_schedule(before)==non_schedule(after)
        sides[slot]=(before,after)
        print('Original unloaded dual projection',slot,{'mapChanges':len(diff(before['maps'],after['maps'])),'npcChanges':len(diff(before['npcs'],after['npcs']))},flush=True)
    # The canonical candidate starts from the original authoritative anchor.
    # All mutations are private; if any preimage fails discard the whole
    # candidate and keep the original authority/hash untouched.
    w=Worker(root,1,anchor,'-unloaded-patch')
    active=workers+[w]
    seq={'snapshot':0,'map':0,'actor':0,'npc':0,'sector':0};save=0
    proofs=[]; evidence=[]
    outcome={'sectors':proofs,'candidateComplete':False,'originalAnchorUnchanged':True}
    def capture(slot):
        seq['snapshot']+=1
        return snapshot(w,active,slot,seq['snapshot'],save)
    def request(kind,filename,receipt,payload):
        nonlocal save
        seq[kind]+=1
        atomic(w.ipc/filename,f"{seq[kind]} {payload}\n")
        wait(active,lambda:w.read(receipt).startswith(f"{seq[kind]} "),40)
        r=w.read(receipt).split()
        if r[1]=='applied':assert int(r[2])==save+1;save+=1
        elif r[1]=='staged':assert int(r[2])==save
        else:assert r[1].startswith('rejected') and int(r[2])==save
        return r[1]
    try:
        wait(active,lambda:settled(w,1,0) and w.read('roster'),60)
        for slot in (2,1):
            before,after=sides[slot];base=capture(slot)
            proof={'slot':slot,'startingSave':save}
            proofs.append(proof)
            fields=('maps','npcs','actors','flags','metadata')
            mismatched=[k for k in fields if before[k]!=base[k]]
            if mismatched:
                proof['result']='rejected-baseline';proof['mismatchedFields']=mismatched
                proof['mapMismatchNames']=diff(before['maps'],base['maps'])
                if 'map-2.bin' in proof['mapMismatchNames']:
                    # Original MODIFY_MAP records (3x uint16 + type/extra).
                    # Emit counts and equality diagnostics, not raw tile data.
                    import struct,collections
                    def records(projection):
                        data=(projection['root']/'map-2.bin').read_bytes()
                        assert len(data)%8==0
                        return list(struct.iter_unpack('<HHHBB',data))
                    pre,actual,post=map(records,(before,base,after))
                    counts=lambda rows:dict(collections.Counter(r[3] for r in rows))
                    extras=collections.Counter(actual)-collections.Counter(pre)
                    missing=collections.Counter(pre)-collections.Counter(actual)
                    map_delta=collections.Counter(post)-collections.Counter(pre)
                    # These counts distinguish generated state records from
                    # actual structural changes; no assumption of equivalence.
                    proof['map2Diagnostic']={'beforeCounts':counts(pre),'actualCounts':counts(actual),'afterCounts':counts(post),
                       'extraTypes':dict(collections.Counter({t:sum(n for r,n in extras.items() if r[3]==t) for t in {r[3] for r in extras}})),
                       'missingTypes':dict(collections.Counter({t:sum(n for r,n in missing.items() if r[3]==t) for t in {r[3] for r in missing}})),
                       'allExtraAreIdenticalDuplicates':all(r in pre for r in extras),
                       'allMissingAreIdenticalDuplicates':all(r in actual for r in missing),
                       'uniqueRecordSetsEqual':set(pre)==set(actual),
                       'afterDeltaTypes':dict(collections.Counter({t:sum(n for r,n in map_delta.items() if r[3]==t) for t in {r[3] for r in map_delta}}))}

                print('Safe shared-candidate baseline rejection',slot,mismatched,flush=True)
                return outcome
            if before['flags']!=after['flags'] or before['metadata']!=after['metadata'] or set(before['npcs'])!=set(after['npcs']):
                proof['result']='rejected-unsupported-projection';return outcome
            x,y,z=manifest['sectors'][slot-1];coord=f'{x} {y} {z}'
            changed=diff(before['maps'],after['maps'])
            if changed:
                for name,projection in [('qa-map-before',before),('qa-map-after',after)]:
                    folder=w.ipc/name
                    if folder.exists():shutil.rmtree(folder)
                    folder.mkdir()
                    for f in projection['root'].glob('map-*.bin'):shutil.copyfile(f,folder/f.name)
                r=request('map','qa-map-patch','qa-map-patch-result',coord)
                if r not in ('applied','staged'):proof['result']=r;proof['component']='map';return outcome
            old,new=before['actors'][0],after['actors'][0]
            assert old[5]!=new[5] and new[5]==expected_grids[slot]
            r=request('actor','qa-actor-patch','qa-actor-result',coord+' '+' '.join(map(str,(*old,*new))))
            if r not in ('applied','staged'):proof['result']=r;proof['component']='actor';return outcome
            changed_npcs=diff(before['npcs'],after['npcs'])
            for pid in changed_npcs:
                (w.ipc/'qa-profile-before.bin').write_bytes((before['root']/f'profile-{pid}.bin').read_bytes())
                (w.ipc/'qa-profile-after.bin').write_bytes((after['root']/f'profile-{pid}.bin').read_bytes())
                r=request('npc','qa-profile-apply','qa-profile-result',f'{pid} {coord}')
                if r not in ('applied','staged'):proof['result']=r;proof['component']='npc';return outcome
            result=capture(slot)
            assert all(result[k]==after[k] for k in fields)
            assert result['scope'][:2]==base['scope'][:2] and result['events']==base['events']
            assert set(q for q,(cat,h) in base['profiles'].items() if h!=result['profiles'][q][1])==set(changed_npcs)
            proof.update(result='staged' if os.getenv('SC13_CONTEXT_SHARED_DEFER_QA')=='1' else 'applied',mapChanges=len(changed),npcChanges=len(changed_npcs),endingSave=save)
            # Original re-entry is the verification and also unloads the
            # other sector, which is the next exact-preimage comparison.
            seq['sector']+=1;save+=1
            transition(w,active,seq['sector'],slot,'enter',2,save)
            assert grid_for(w,slot)==expected_grids[slot]
            reentry=scoped_capsule(w,slot,save)
            assert reentry['scope'][0]==base['scope'][0] and non_schedule(reentry)==non_schedule(base)
            seq['sector']+=1;save+=1
            transition(w,active,seq['sector'],slot,'leave',1,save)
            proof['originalReentry']=True;proof['verifiedCheckpointSave']=save
            evidence.append({'slot':slot,'before':str(before['root']),'base':str(base['root']),
                             'after':str(after['root']),'staged':str(result['root']),
                             'entry':str(entry_saves[slot]),'local':str(after_saves[slot]),
                             'reentry':str(w.ipc/f'checkpoint-{save-1}.sav'),
                             'end':str(w.ipc/f'checkpoint-{save}.sav'),
                             'grid':expected_grids[slot]})
            print('Shared canonical sector reconciliation applied',slot,proof,flush=True)
        # One original authoritative candidate contains both actor positions.
        # It is still discardable; no global SQLite publication yet.
        remote=capture(2)
        assert remote['actors'][0][5]==expected_grids[2]
        seq['sector']+=1;save+=1
        transition(w,active,seq['sector'],1,'enter',2,save)
        assert grid_for(w,1)==expected_grids[1]
        outcome.update(candidateComplete=True,finalCheckpointSha256=qa.digest(w.ipc/f'checkpoint-{save}.sav'),bothOriginalReentry=True)
        if os.getenv('SC13_CONTEXT_SHARED_LEDGER_QA_DLL'):
            # Keep raw native files private and alive until independent C# validation.
            assert os.getenv('SC13_CONTEXT_SHARED_DEFER_QA')=='1'
            evidence[-1]['end']=str(w.ipc/f'checkpoint-{save}.sav')
            record={'anchor':str(anchor),'candidate':str(w.ipc/f'checkpoint-{save}.sav'),
                    'remote':str(remote['root']),'sectors':evidence}
            (root/'shared-reconciliation.json').write_text(json.dumps(record))
            proc=subprocess.run([os.environ.get('SC13_CONTEXT_DOTNET','dotnet'),os.environ['SC13_CONTEXT_SHARED_LEDGER_QA_DLL'],
                                 '--sector-context-shared-qa',str(root)],capture_output=True,text=True,timeout=40)
            (artifact/'shared-ledger.log').write_text(proc.stdout+'\n'+proc.stderr)
            assert proc.returncode==0,proc.stderr
            outcome['atomicLedger']=json.loads(proc.stdout)
            assert outcome['atomicLedger']['hash']==outcome['finalCheckpointSha256']
            if os.getenv('SC13_CONTEXT_SHARED_REANCHOR_QA')=='1':outcome['reanchorLedger']=reanchor(root,workers,expected_grids)
        return outcome
    finally:w.stop()

def reanchor(root,workers,grids):
    committed=root/'shared-committed.sav';assert committed.is_file()
    r=Worker(root,1,committed,'-reanchor-authority');fresh=[]
    active=workers+[r]
    try:
        wait(active,lambda:settled(r,2,0) and r.read('roster'),60)
        assert grid_for(r,1)==grids[1]
        transition(r,active,1,1,'leave',1,1)
        transition(r,active,2,2,'enter',2,2);assert grid_for(r,2)==grids[2]
        entries={2:r.ipc/'checkpoint-2.sav'}
        transition(r,active,3,2,'leave',1,3)
        transition(r,active,4,1,'enter',2,4);assert grid_for(r,1)==grids[1]
        entries[1]=r.ipc/'checkpoint-4.sav'
        transition(r,active,5,1,'leave',1,5)
        canonical=r.ipc/'checkpoint-5.sav'
        fresh=[Worker(root,i,entries[i],'-reanchor-local') for i in (1,2)];active+=fresh
        wait(active,lambda:all(settled(w,2,0) and w.view(w.slot) for w in fresh),60)
        progress={};receipts={};record=[]
        for w in fresh:
            g=w.grid();assert g==grids[w.slot] and g//160==(g+1)//160
            rev=w.view(w.slot)[0].split()[0]
            atomic(w.ipc/'command',f'1 {w.slot} {w.profile} {rev} walk {g+1}\n')
            record.append({'slot':w.slot,'entry':str(entries[w.slot]),'local':str(w.ipc/'checkpoint-1.sav'),'from':g,'to':g+1})
        def check():
            for w in fresh:
                if w.status() and w.status()[0]=='checkpoint-pending':progress.setdefault(w.slot,time.monotonic())
                if w.read('command-result')=='1 applied 1' and settled(w,2,1):receipts.setdefault(w.slot,time.monotonic())
            return len(receipts)==2
        wait(active,check,100);assert set(progress)=={1,2} and max(progress.values())<min(receipts.values())
        (root/'reanchor.json').write_text(json.dumps({'prior':str(committed),'canonical':str(canonical),'sectors':record}))
        proc=subprocess.run([os.environ.get('SC13_CONTEXT_DOTNET','dotnet'),os.environ['SC13_CONTEXT_SHARED_LEDGER_QA_DLL'],'--sector-context-reanchor-qa',str(root)],capture_output=True,text=True,timeout=40)
        (artifact/'reanchor-ledger.log').write_text(proc.stdout+'\n'+proc.stderr)
        assert proc.returncode==0,proc.stderr
        return json.loads(proc.stdout)
    finally:
        for w in fresh+[r]:w.stop()

with tempfile.TemporaryDirectory(prefix='sc13-sector-context-qa-',dir=artifact) as td:
    root=P(td);working=[];authority=None
    try:
        # One original authoritative engine serializes entry effects; do not
        # run two entry transitions simultaneously or invent NPC state.
        authority=Worker(root,1,fixture,'-authority');working=[authority]
        wait(working,lambda:settled(authority,1,0) and authority.read('roster'),60)
        transition(authority,working,1,2,'enter',2,1)
        c13grid=grid_for(authority,2)
        c13scope=scoped_capsule(authority,2,1)
        c13save=authority.ipc/'checkpoint-1.sav'
        transition(authority,working,2,2,'leave',1,2)
        transition(authority,working,3,1,'enter',2,3)
        b13grid=grid_for(authority,1)
        b13scope=scoped_capsule(authority,1,3)
        b13save=authority.ipc/'checkpoint-3.sav'
        transition(authority,working,4,1,'leave',1,4)
        anchor=authority.ipc/'checkpoint-4.sav'
        exact_anchor=None
        if os.getenv('SC13_CONTEXT_SHARED_EXACT_ANCHOR')=='1':
            # Seed the authority from the exact original pre-walk unloaded
            # projection, not a separately executed approximation of it.
            exact_anchor=unload_projection(root,working,2,c13save,'canonical-anchor')
            anchor=exact_anchor['canonicalCheckpoint']
            b13save=exact_anchor['otherEntry'];b13grid=exact_anchor['otherGrid'];b13scope=exact_anchor['otherScope']
            assert non_schedule(c13scope)==non_schedule(b13scope) and c13scope['scope'][0]==b13scope['scope'][0]
        anchorHash=qa.digest(anchor)
        assert c13scope['scope'][0]==b13scope['scope'][0] and non_schedule(c13scope)==non_schedule(b13scope)
        print('Serialized authoritative visits finished; common strategic time and nonlocal events intact',flush=True)
        a=Worker(root,1,b13save,'-shared-entry');b=Worker(root,2,c13save,'-shared-entry')
        working=[authority,a,b]
        wait(working,lambda:all(settled(w,2,0) and w.view(w.slot) for w in (a,b)),60)
        assert a.grid()==b13grid and b.grid()==c13grid
        initial=[w.scope_rows(w.read('scope-initial').splitlines()) for w in (a,b)]
        # Run normal parallel adjacent paths from original entry checkpoints.
        progress={};receipts={}
        for w in (a,b):
            g=w.grid();dst=g+1
            assert g//160==dst//160
            rev=w.view(w.slot)[0].split()[0]
            atomic(w.ipc/'command',f'1 {w.slot} {w.profile} {rev} walk {dst}\n')
        def check():
            for w in (a,b):
                if w.status() and w.status()[0]=='checkpoint-pending':progress.setdefault(w.slot,time.monotonic())
                if w.read('command-result')=='1 applied 1' and settled(w,2,1):receipts.setdefault(w.slot,time.monotonic())
            return len(receipts)==2
        wait(working,check,100)
        assert a.grid()==b13grid+1 and b.grid()==c13grid+1
        finals=[w.capsule(1,w.grid()) for w in (a,b)]
        assert all(i['scope'][0]==f['scope'][0] and non_schedule(i)==non_schedule(f) for i,f in zip(initial,finals))
        assert set(progress)=={1,2} and max(progress.values())<min(receipts.values())
        assert settled(authority,1,4) and qa.digest(anchor)==anchorHash
        result={'kind':'discarded-shared-entry-barrier','originalEntryCheckpoints':2,'commonClock':manifest['world'],
                'entryNonlocalEventsEqual':True,'originalAnchorUnchanged':True,
                'sameGameSource':qa.digest(fixture)==manifest['sha256'],
                'workerProfileDeltas':[scope_delta(i,f) for i,f in zip(initial,finals)],
                'entryProfileDelta':scope_delta(c13scope,b13scope),
                'workerMovementOverlap':True,'campaignMerged':False}
        if os.getenv('SC13_CONTEXT_SHARED_RECONCILE_QA')=='1':
            result['sharedReconciliation']=reconcile_both(root,working,anchor,
                {1:b13save,2:c13save},{1:a.ipc/'checkpoint-1.sav',2:b.ipc/'checkpoint-1.sav'},
                {1:b13grid+1,2:c13grid+1},exact_anchor)
            assert qa.digest(anchor)==anchorHash
            print('Shared candidate reconciliation result',json.dumps(result['sharedReconciliation']),flush=True)
        (artifact/'result.json').write_text(json.dumps(result,indent=2))
        print('PASS serialized original visits, distinct local workers, concurrent movement; canonical anchor untouched',json.dumps(result),flush=True)
    finally:
        for w in working:w.stop()
