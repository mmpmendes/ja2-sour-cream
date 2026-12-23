#!/usr/bin/env python3
"""Conservative PR scope gate for native builds/lint.

Skip only when every changed path is explicitly known to be Web/private-server
or documentation only. Unknown paths, deletions/renames from native paths,
missing history and non-PR events run the full native matrix.
"""
import argparse
import re
import subprocess
from pathlib import PurePosixPath

# These paths have no consumers in the native builds. Never exclude src, rust,
# android, assets, dependencies, cmake, CI scripts or the native workflow.
WEB_PREFIXES = (
    "web/launcher/",
    "web/selfhost/",
    "web/tests/",
    "web/probe/",
    "deploy/selfhost/",
)
WEB_FILES = frozenset({
    "web/README.md",
    "web/build-selfhost-web.sh",
    "web/stage-preview.py",
    "web/convert-local-cutscenes.py",
    "web/engine-smoke.cjs",
    "compose.yaml",
    ".dockerignore",
    ".github/workflows/web-cutscenes.yml",
    ".github/workflows/selfhost-ci.yml",
    ".github/workflows/selfhost-source-ci.yml",
})
DOC_FILES = frozenset({
    "README.md", "CONTRIBUTING.md", "COMPILATION.md",
    "docs/PT-PT-LOCALIZATION-PLAN.md",
})
SHA = re.compile(r"[a-fA-F0-9]{40}\Z")


def web_or_docs(path: str) -> bool:
    # Git emits repo-relative paths; anything unexpected fails open.
    p = PurePosixPath(path)
    if not path or p.is_absolute() or ".." in p.parts or "\x00" in path:
        return False
    return path in WEB_FILES or path in DOC_FILES or path.startswith(WEB_PREFIXES)


def native_required(paths):
    """Empty, unknown, mixed or native changes require native validation."""
    paths = list(paths)
    return not paths or any(not web_or_docs(path) for path in paths)


def scope(event: str, base: str = "", head: str = "", cwd=None):
    if event != "pull_request":
        return True, "non-PR event retains full native validation"
    if not SHA.fullmatch(base) or not SHA.fullmatch(head):
        return True, "missing or invalid commit IDs; full native validation"
    try:
        # A three-dot diff uses the full PR history, not just its latest commit
        # and not the synthetic merge commit. --no-renames reports deleted old
        # paths too (e.g. moving src/file.cc into web/launcher must not skip).
        result = subprocess.run(
            ["git", "diff", "--no-renames", "--name-only", "-z", f"{base}...{head}", "--"],
            cwd=cwd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=60,
        )
        paths = result.stdout.decode("utf-8", "surrogateescape").split("\x00")
        if paths[-1:] != [""]:
            return True, "unexpected diff format; full native validation"
        paths = paths[:-1]
    except (OSError, subprocess.SubprocessError):
        return True, "could not establish PR diff; full native validation"
    if native_required(paths):
        return True, "native, mixed, unknown or empty PR scope"
    return False, "only Web/private-server or documentation paths changed"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--event", required=True)
    parser.add_argument("--base", default="")
    parser.add_argument("--head", default="")
    args = parser.parse_args()
    required, reason = scope(args.event, args.base, args.head)
    print("native=" + str(required).lower())
    print("reason=" + reason)


if __name__ == "__main__":
    main()
