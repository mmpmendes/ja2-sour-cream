"""Private real-engine worker proof. No network, no personal saves, no sound."""
import hashlib, json, os, shutil, subprocess, sys, tempfile, time
from pathlib import Path
engine=Path(sys.argv[1]).resolve(); game=Path(sys.argv[2]).resolve()
qa=Path(tempfile.mkdtemp(prefix="session-qa-",dir=sys.argv[3]))
env=dict(os.environ,SDL_VIDEODRIVER="dummy",SDL_RENDER_DRIVER="software",SDL_AUDIODRIVER="dummy")
args=[str(engine),"-gamedir",str(game),"-window","-nosound"]
def home(name):
    h=qa/name
    (h/".ja2/SavedGames").mkdir(parents=True)
    return h
h=home("bootstrap-home"); ipc=qa/"bootstrap"; ipc.mkdir()
(ipc/"drafts").write_text('1 "Alpha QA" "Alpha" 1 0 0 55 75 55 55 55 55 75 55 55 55 0 0 0 0 1 1 0 0 1 0 1 0 1 1 0 0\n2 "Bravo QA" "Bravo" 0 0 0 60 65 55 55 55 55 70 60 55 55 5 3 3 1 2 3 1 2 2 1 3 1 0 1 1 0\n')
with (qa/"bootstrap.log").open("wb") as log:
    subprocess.run(args,cwd=engine.parent,env=dict(env,HOME=str(h),SC13_BOOTSTRAP_PROOF_DIR=str(ipc)),stdout=log,stderr=subprocess.STDOUT,timeout=75,check=True)
initial=h/".ja2/SavedGames/CoopInitial.sav"
assert initial.is_file() and (ipc/"result").is_file()
initial_hash=hashlib.sha256(initial.read_bytes()).hexdigest()
def launch(src,label):
    h=home(label+"-home"); ipc=qa/label; ipc.mkdir()
    shutil.copyfile(src,h/".ja2/SavedGames/CoopSession.sav")
    log=(qa/(label+".log")).open("wb")
    p=subprocess.Popen(args,cwd=engine.parent,env=dict(env,HOME=str(h),SC13_SESSION_DIR=str(ipc),SC13_SESSION_LOCK=str(qa/"shared.native.lock")),stdout=log,stderr=subprocess.STDOUT)
    return p,log,h,ipc
def status(ipc):
    try:
        mode,seq,world,save,paused=(ipc/"status").read_text().split()
        return dict(mode=mode,seq=int(seq),world=int(world),save=int(save),paused=int(paused))
    except (OSError,ValueError):return None
def wait(p,ipc,predicate,timeout=20):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        assert p.poll() is None,("worker died",p.returncode,qa)
        s=status(ipc)
        if s and predicate(s):return s
        time.sleep(.05)
    raise AssertionError(("timeout",status(ipc),qa))
def permit(ipc,seq,on):
    t=ipc/"permit.new";t.write_text(f"{seq} {int(on)} {int(time.time()*1000)+1500}\n");t.replace(ipc/"permit")
def wait_ready(p,ipc):
    seq=0;end=time.monotonic()+60
    while time.monotonic()<end:
        assert p.poll() is None,("worker died",p.returncode,qa)
        seq+=1;permit(ipc,seq,False)
        s=status(ipc)
        if s and s["mode"]=="paused" and s["paused"]==1:return seq,s
        time.sleep(.25)
    raise AssertionError(("startup timeout",qa))
def stop(p,log):
    p.terminate()
    try:p.wait(5)
    except subprocess.TimeoutExpired:p.kill();p.wait()
    log.close()
def pulse(p,ipc,seq,seconds):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        assert p.poll() is None,("worker died",p.returncode,qa)
        seq+=1;permit(ipc,seq,True);time.sleep(.25)
    return seq,status(ipc)

# Real fresh two-IMP campaign: the first strategic action triggers an
# original arrival transition. It can be unsafe to save mid-animation.
p,log,h,ipc=launch(initial,"opening")
try:
    seq,before=wait_ready(p,ipc)
    time.sleep(1.5);assert status(ipc)["world"]==before["world"]
    seq,active=pulse(p,ipc,seq,3.0)
    assert active["world"]>before["world"],(before,active,qa)
    paused=wait(p,ipc,lambda s:s["mode"] in ("paused","checkpoint-pending") and s["paused"]==1 and s["seq"]==seq)
    time.sleep(2);assert status(ipc)["world"]==paused["world"]
    permit(ipc,seq,True);time.sleep(.8);assert status(ipc)["world"]==paused["world"]
    seq,resumed=pulse(p,ipc,seq,3)
    assert resumed["seq"]>paused["seq"] and resumed["mode"] in ("running","native-hold")
    # The original checkpoint is never overwritten, even if transition
    # requires a later safe point before a fresh checkpoint can be committed.
    assert hashlib.sha256(initial.read_bytes()).hexdigest()==initial_hash
finally:stop(p,log)

# Separate previously generated disposable QA checkpoint after arrival.
# It is not a two-player campaign acceptance test; it proves the real
# save/restart mechanics at a safe tactical or strategic game boundary.
fixture=Path(sys.argv[4]).resolve()
fixture_hash=hashlib.sha256(fixture.read_bytes()).hexdigest()
assert fixture_hash=="7ce2c301c7f9d0ad7becc842b20290862969fe15c5a4b736b95d12eb503ac607"
p,log,h,ipc=launch(fixture,"stable")
try:
    seq,stable=wait_ready(p,ipc)
    seq,live=pulse(p,ipc,seq,3)
    assert live["mode"] in ("native-hold","running")
    seq+=1;permit(ipc,seq,False)
    final=wait(p,ipc,lambda s:s["mode"]=="paused" and s["save"]>=1 and s["paused"]==1)
    time.sleep(.75);assert status(ipc)["world"]==final["world"]
    save=h/".ja2/SavedGames/CoopSessionAuto.sav";assert save.is_file()
    fingerprint=hashlib.sha256(save.read_bytes()).hexdigest()
    assert hashlib.sha256((ipc/"checkpoint-1.sav").read_bytes()).hexdigest()==fingerprint
    duplicate,dlog,dh,dipc=launch(fixture,"duplicate")
    try:
        until=time.monotonic()+60
        while duplicate.poll() is None and time.monotonic()<until:
            seq+=1;permit(ipc,seq,False);time.sleep(.25)
        assert duplicate.poll() is not None and (dipc/"error").read_text().strip()=="lease busy"
    finally:stop(duplicate,dlog)
    # No controller pulses: worker must exit naturally and release lease.
    p.wait(timeout=20)
    assert p.returncode==0
finally:stop(p,log)
p2,log2,h2,ipc2=launch(save,"restarted")
try:
    seq,restarted=wait_ready(p2,ipc2)
    assert restarted["world"]==final["world"],(final,restarted)
    time.sleep(1.5);assert status(ipc2)["world"]==final["world"]
    assert hashlib.sha256(fixture.read_bytes()).hexdigest()==fixture_hash
    assert hashlib.sha256(save.read_bytes()).hexdigest()==fingerprint
finally:stop(p2,log2)
results=dict(opening=dict(initial=before,running=active,watchdogPause=paused,resume=resumed),stableFixture=dict(initial=stable,running=live,explicitPause=final,restart=restarted),initialUnchanged=True,checkpointUnchanged=True,duplicateWorkerDenied=True,orphanExited=True)
(qa/"results.json").write_text(json.dumps(results,indent=2))
print(json.dumps(results,indent=2));print("PASS native opening permit expiry and safe fixture autosave+restart",qa)
