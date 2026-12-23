"""Split staging uses exactly the same allowlist as the complete preview."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root=Path(__file__).resolve().parents[2]
engine_files={"ja2.js","ja2.wasm","ja2.data"}
launcher_files={"index.html","style.css","import.mjs","backup.mjs","sync.mjs","devices.mjs","launcher.mjs","i18n.mjs"}
with tempfile.TemporaryDirectory() as tmp:
    t=Path(tmp)
    (t/"web").mkdir(); (t/"engine").mkdir()
    shutil.copy(root/"web/stage-preview.py",t/"web/stage-preview.py")
    build=t/"engine"
    for filename in engine_files:
        (build/filename).write_bytes(filename.encode())
    (build/"private.slf").write_bytes(b"not included")
    script=t/"web/stage-preview.py"
    # Engine staging must work with no launcher directory at all.
    subprocess.run([sys.executable,str(script),str(build),str(t/"engine-only")],check=True,
        env={**os.environ,"SC_WEB_STAGE":"engine"})
    assert {p.name for p in (t/"engine-only").iterdir()}==engine_files
    launcher=t/"web/launcher";launcher.mkdir()
    for filename in launcher_files:
        (launcher/filename).write_bytes(filename.encode())
    (launcher/"private.txt").write_bytes(b"not included")
    # Launcher staging must not read any engine files (even an absent path).
    subprocess.run([sys.executable,str(script),"absent-engine",str(t/"launcher-only"),"--kind","launcher"],check=True)
    assert {p.name for p in (t/"launcher-only").iterdir()}==launcher_files
    subprocess.run([sys.executable,str(script),str(build),str(t/"complete")],check=True)
    assert {p.name for p in (t/"complete").iterdir()}==engine_files|launcher_files
    for filename in engine_files|launcher_files:
        split=(t/("engine-only" if filename in engine_files else "launcher-only")/filename).read_bytes()
        assert split==(t/"complete"/filename).read_bytes()
    # Contract: engine stage depends on source, not launcher or backend source.
    docker=(root/"deploy/selfhost/Dockerfile.source").read_text()
    engine=docker.split("FROM engine-tools AS engine\n",1)[1].split("\nFROM ",1)[0]
    assert "COPY web/launcher" not in engine and "COPY web/selfhost" not in engine
    assert "SC_WEB_STAGE=engine" in engine
    assert "COPY --from=launcher /site/ /site/" in docker
print("SPLIT_STAGE_OK: identical allowlist and independent engine/launcher inputs")
