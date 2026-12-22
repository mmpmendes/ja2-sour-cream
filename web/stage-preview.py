"""Stage only known browser build files. Do not copy game data or the build tree."""
import argparse
from pathlib import Path
import shutil

ENGINE = ("ja2.js", "ja2.wasm", "ja2.data")
LAUNCHER = ("index.html", "style.css", "import.mjs", "backup.mjs", "sync.mjs", "devices.mjs", "launcher.mjs")
ASSET_LIMIT = 25 * 1024 * 1024


def stage(build: Path, out: Path) -> None:
    launcher = Path(__file__).resolve().parent / "launcher"
    sources = [build / name for name in ENGINE] + [launcher / name for name in LAUNCHER]
    for source in sources:
        if not source.is_file() or source.is_symlink() or source.stat().st_size == 0:
            raise ValueError(f"Missing preview file: {source.name}")
        if source.stat().st_size > ASSET_LIMIT:
            raise ValueError(f"File over 25 MiB: {source.name}")
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise ValueError("The preview destination must be empty.")
    for source in sources:
        shutil.copyfile(source, out / source.name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build_dir", type=Path)
    parser.add_argument("preview_dir", type=Path)
    args = parser.parse_args()
    try:
        stage(args.build_dir, args.preview_dir)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
