"""Create a private installation bundle from a matching local Web engine build.

No game data, credentials, personal saves, videos, local config, or Git tree
are copied. The archive is not uploaded or published by this script.
"""
import argparse
import hashlib
import io
from pathlib import Path
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
FILES = (
    "deploy/selfhost/compose.yaml",
    "deploy/selfhost/.env.example",
    "deploy/selfhost/README.md",
    "deploy/selfhost/INSTALL-PT.md",
    "web/selfhost/Dockerfile",
    "web/selfhost/.dockerignore",
    "web/selfhost/Program.cs",
    "web/selfhost/SaveStore.cs",
    "web/selfhost/DeviceStore.cs",
    "web/selfhost/AccountStore.cs",
    "web/selfhost/LoginProtection.cs",
    "web/selfhost/SecurityAudit.cs",
    "web/selfhost/SourCream.SelfHost.csproj",
    "SFI Source Code license agreement.txt",
)
# These changes do not alter the already-built C++/Rust/WASM engine. Any
# other change requires rebuilding instead of claiming compatibility.
NON_ENGINE = (
    ".github/", "docs/", "deploy/selfhost/", "web/launcher/", "web/tests/",
    "web/selfhost/", "web/stage-preview.py", "web/build-selfhost-web.sh",
    "web/README.md",
)


def git(*args: str) -> str:
    return subprocess.check_output(["git", "-C", str(ROOT), *args], text=True).strip()


def add(archive: tarfile.TarFile, name: str, data: bytes) -> None:
    info = tarfile.TarInfo(name)
    info.size = len(data)
    info.mode = 0o644
    info.uid = info.gid = 0
    info.mtime = 0
    archive.addfile(info, io.BytesIO(data))


def package(build: Path, output: Path, engine_commit: str | None) -> None:
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit or restore tracked changes before packaging.")
    head = git("rev-parse", "HEAD")
    if engine_commit is None:
        marker = build / "SC_BUILD_COMMIT"
        if not marker.is_file() or marker.is_symlink():
            raise ValueError("Specify --engine-commit for an existing verified build.")
        engine_commit = marker.read_text().strip()
    engine = git("rev-parse", "--verify", engine_commit + "^{commit}")
    changed = git("diff", "--name-only", engine, head).splitlines()
    if any(name != "compose.yaml" and not name.startswith(NON_ENGINE) for name in changed):
        raise ValueError("Engine-affecting source differs; build the current revision first.")
    if output.exists():
        raise ValueError("Refusing to overwrite an existing archive.")
    with tempfile.TemporaryDirectory(prefix="sourcream-package-") as temp:
        site = Path(temp) / "site"
        subprocess.run(["python3", str(ROOT / "web/stage-preview.py"), str(build), str(site)], check=True)
        sources = {name: ROOT / name for name in FILES}
        sources.update({f"deploy/selfhost/site/{file.name}": file for file in sorted(site.iterdir())})
        for file in sources.values():
            if not file.is_file() or file.is_symlink() or file.stat().st_size == 0:
                raise ValueError(f"Missing or unsafe package file: {file.name}")
        contents = {name: file.read_bytes() for name, file in sources.items()}
        contents["VERSION.txt"] = f"Source: {head}\nEngine source: {engine}\n".encode()
        contents["SHA256SUMS"] = "".join(
            f"{hashlib.sha256(data).hexdigest()}  {name}\n"
            for name, data in sorted(contents.items())
        ).encode()
        prefix = f"sour-cream-selfhost-{head[:12]}"
        # Open exclusively: don't overwrite even if another process creates output.
        with output.open("xb") as file, tarfile.open(fileobj=file, mode="w:gz") as archive:
            for name, data in sorted(contents.items()):
                add(archive, f"{prefix}/{name}", data)
    print(f"Private bundle created: {output} ({output.stat().st_size} bytes)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine_build", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--engine-commit", help="Verified source revision of an existing WASM build")
    args = parser.parse_args()
    try:
        package(args.engine_build.resolve(), args.output.resolve(), args.engine_commit)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
