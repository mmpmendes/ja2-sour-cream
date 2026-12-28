"""Private, explicitly synthetic strategic fixture; not a campaign playthrough.
Uses the actual original militia assignment, training cost and save routines.
No player accounts, original game files or personal saves are altered.
"""
from pathlib import Path
import hashlib, os, shutil, subprocess, sys, time

exe, source, game, root = map(lambda x: Path(x).resolve(), sys.argv[1:])
root.mkdir(parents=True, exist_ok=True)
original=hashlib.sha256(source.read_bytes()).hexdigest()
assert original=="384ca01450a9b97f59f2dc16aae8d82c2dbd1bd3c0770a3ce804fb959318667d"
def isolated(label,seed,filename):
    q=root/label;ipc=q/"ipc";ipc.mkdir(parents=True)
    home=q/"home";saved=home/".ja2/SavedGames";saved.mkdir(parents=True)
    shutil.copy(seed,saved/filename)
    env={"PATH":"/usr/bin:/bin","HOME":str(home),"SDL_VIDEODRIVER":"dummy","SDL_RENDER_DRIVER":"software","SDL_AUDIODRIVER":"dummy"}
    return q,ipc,saved,env
q,ipc,saved,env=isolated("fixture",source,"M0Fixture.sav")
env.update(SC13_M0_DIR=str(ipc),SC13_M2_MILITIA_FIXTURE="1")
with (q/"engine.log").open("w") as log:
    subprocess.run([str(exe),"-gamedir",str(game),"-window","-nosound"],cwd=exe.parent,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=90,check=True)
profile,x,y,before,after,cost=map(int,(ipc/"militia-result").read_text().split())
assert (profile,before,after,cost)==(51,39000,38250,750)
receipt=(ipc/"militia-finance.journal").read_text();rows=receipt.splitlines()
assert rows[0]=="sc13-finance-1 39000 38250 1"
code,sector,minute,amount,ending=map(int,rows[1].split())
assert (code,sector,amount,ending)==(25,(y-1)*16+x-1,-750,38250)
fixture=saved/"M2MilitiaFixture.sav";fixture_hash=hashlib.sha256(fixture.read_bytes()).hexdigest()
assert (saved/"M2MilitiaPaid.sav").exists()
def run(label,seed,balance,actions):
    q,ipc,saved,env=isolated(label,seed,"CoopSession.sav")
    (ipc/"profiles").write_text("1 51\n2 52\n");(ipc/"recruits").write_text("");(ipc/"finance-start").write_text(str(balance)+"\n")
    env.update(SC13_SESSION_DIR=str(ipc),SC13_SESSION_FINANCE="1",SC13_SESSION_RECRUIT="1",SC13_SESSION_MILITIA="1")
    with (q/"engine.log").open("w") as log:
        proc=subprocess.Popen([str(exe),"-gamedir",str(game),"-window","-nosound"],cwd=exe.parent,env=env,stdout=log,stderr=subprocess.STDOUT)
        seq=0
        def atomic(name,s):
            t=ipc/(name+".test");t.write_text(s);t.replace(ipc/name)
        def wait(fn,timeout=80):
            nonlocal seq
            deadline=time.monotonic()+timeout
            while time.monotonic()<deadline:
                assert proc.poll() is None,(label,proc.returncode)
                if (ipc/"error").exists():raise RuntimeError((ipc/"error").read_text())
                seq+=1;atomic("permit",f"{seq} 0 1 {int(time.time()*1000)+1500}\n")
                value=fn()
                if value:return value
                time.sleep(.15)
            raise TimeoutError(label)
        try:
            cat=wait(lambda:(ipc/"militia-catalogue").read_text() if (ipc/"militia-catalogue").exists() and (ipc/"status").exists() else None)
            if actions:
                rev=int(cat.splitlines()[0].split()[1]);assert f"51 1 {x} {y} 750" in cat
                def action(n,slot,treasury):
                    atomic("militia",f"{n} {slot} 51 {rev} {x} {y} 750 {treasury}\n")
                    def result():
                        f=ipc/"militia-result"
                        if not f.exists():return None
                        v=f.read_text().split();return v if int(v[0])==n else None
                    return wait(result,15)
                assert action(1,2,9750)==["1","unavailable","0"]
                assert action(2,1,749)==["2","insufficient","0"]
                assert action(3,1,9750)==["3","applied","1"]
                assert (ipc/"checkpoint-1.finance").read_text()==receipt
                assert action(4,1,9750)[1] in ("stale-catalogue","unavailable")
                assert not (ipc/"checkpoint-2.sav").exists()
                print("PASS native militia receipt: owner/treasury guard, one original payment and duplicate rejected")
                return ipc/"checkpoint-1.sav"
            assert len(cat.splitlines())==1,cat
            print("PASS independent native reload: aggregate 38250 and no second militia offer")
        finally:
            if proc.poll() is None:proc.terminate()
            proc.wait(timeout=10)
cp=run("worker",fixture,39000,True);run("reload",cp,38250,False)
assert hashlib.sha256(fixture.read_bytes()).hexdigest()==fixture_hash
assert hashlib.sha256(source.read_bytes()).hexdigest()==original
print("QA militia fixture:",fixture,fixture_hash)
