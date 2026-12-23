#!/usr/bin/env python3
"""Test scope policy with representative paths and actual Git history."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest

spec=importlib.util.spec_from_file_location("native_scope",Path(__file__).with_name("native-scope.py"))
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class ScopeTests(unittest.TestCase):
    def test_web_only(self):
        for files in [
            ["web/launcher/style.css","web/launcher/index.html"],
            ["web/selfhost/AccountStore.cs","web/tests/selfhost-accounts-browser.cjs"],
            ["deploy/selfhost/Dockerfile.source","compose.yaml",".dockerignore"],
            ["web/stage-preview.py","web/build-selfhost-web.sh","web/probe/build.sh"],
            [".github/workflows/web-cutscenes.yml",".github/workflows/selfhost-ci.yml"],
            ["README.md","web/README.md","docs/PT-PT-LOCALIZATION-PLAN.md"],
        ]:
            self.assertFalse(mod.native_required(files),files)
    def test_native_mixed_unknown(self):
        for p in ["src/game/Foo.cc","rust/stracciatella/src/lib.rs","android/app/build.gradle",
                  "assets/externalized/example.json","dependencies/README","cmake/foo.cmake",
                  "CMakeLists.txt","min-rust-version","version",".ci/ci-build.sh",
                  ".github/workflows/github-ci.yml",".github/workflows/android-debug-apk.yml",
                  "web/native-bridge-unknown.cc","web/launcher-extra/foo.cc","unexpected.txt",
                  "docs/unknown.md",
                  "../web/launcher/foo.css","/web/launcher/foo.css",""]:
            self.assertTrue(mod.native_required([p]),p)
            self.assertTrue(mod.native_required(["web/launcher/style.css",p]),p)
        self.assertTrue(mod.native_required([]))
    def test_non_pr_and_unknown_refs(self):
        for event in ["push","workflow_dispatch","schedule"]:
            self.assertTrue(mod.scope(event)[0])
        self.assertTrue(mod.scope("pull_request","bad","bad")[0])
    def test_git_diff_real_history(self):
        with tempfile.TemporaryDirectory() as td:
            repo=Path(td)
            def git(*args):
                return subprocess.check_output(["git",*args],cwd=repo,text=True,stderr=subprocess.DEVNULL).strip()
            def write(path,data):
                f=repo/path;f.parent.mkdir(parents=True,exist_ok=True);f.write_text(data)
            git("init","-b","main");git("config","user.email","ci@example.invalid");git("config","user.name","CI")
            write("src/native.cc","original");write("web/launcher/style.css","original")
            git("add",".");git("commit","-m","base")
            base=git("rev-parse","HEAD")
            git("checkout","-b","web")
            write("web/launcher/style.css","change");git("add",".");git("commit","-m","web")
            web=git("rev-parse","HEAD")
            self.assertFalse(mod.scope("pull_request",base,web,cwd=repo)[0])
            # Base advances independently: PR diff must still only see Web.
            git("checkout","main");write("src/other.cc","base-only");git("add",".");git("commit","-m","advance base")
            advanced=git("rev-parse","HEAD")
            self.assertFalse(mod.scope("pull_request",advanced,web,cwd=repo)[0])
            git("checkout","web");git("mv","src/native.cc","web/launcher/native.cc")
            git("commit","-m","move native to web")
            moved=git("rev-parse","HEAD")
            self.assertTrue(mod.scope("pull_request",advanced,moved,cwd=repo)[0])
            self.assertTrue(mod.scope("pull_request","0"*40,moved,cwd=repo)[0])

if __name__=="__main__":
    unittest.main()
