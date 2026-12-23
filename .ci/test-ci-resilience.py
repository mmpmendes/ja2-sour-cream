#!/usr/bin/env python3
"""Exercise the actual CI cache launcher and CMake mirror policy offline."""
import hashlib
import http.server
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CI = ROOT / ".ci"
WRAPPER = CI / "compiler-cache" / "sccache"
SDL_BUILDER = ROOT / "dependencies/lib-sdl3/builder/CMakeLists.txt.in"


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.cache = self.bin / "sccache"
        self.cache.write_text(
            """#!/bin/bash
echo "$1" >> "$FAKE_CACHE_LOG"
if [[ "$1" == --show-stats ]]; then
    [[ "$FAKE_MODE" != preflight_fail ]]
    exit $?
fi
if [[ "$FAKE_MODE" == startup_fail ]]; then
    echo 'sccache: error: Timed out waiting for server startup. Maybe the remote service is unreachable?' >&2
    exit 2
fi
if [[ "$FAKE_MODE" == connection_reset ]]; then
    echo 'sccache: error: failed to execute compile' >&2
    echo 'sccache: caused by: Connection reset by peer (os error 104)' >&2
    exit 2
fi
if [[ "$FAKE_MODE" == unrelated_cache_error ]]; then
    echo 'sccache: error: failed to execute compile' >&2
    echo 'sccache: caused by: Compiler not supported' >&2
    exit 2
fi
[[ "$SCCACHE_IGNORE_SERVER_IO_ERROR" == 1 ]] || exit 99
exec "$@"
"""
        )
        self.cache.chmod(0o755)
        self.cc = self.bin / "compiler"
        self.cc.write_text(
            """#!/bin/bash
echo "$*" >> "$FAKE_COMPILER_LOG"
exec "$REAL_CC" "$@"
"""
        )
        self.cc.chmod(0o755)
        self.env = os.environ | {
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "FAKE_CACHE_LOG": str(self.root / "cache.log"),
            "FAKE_COMPILER_LOG": str(self.root / "compiler.log"),
            "REAL_CC": shutil.which("cc") or shutil.which("gcc"),
        }
        (self.root / "good.c").write_text("int main(void) { return 0; }\n")
        (self.root / "bad.c").write_text("this is not valid C;\n")

    def build(self, mode, source="good", count=1):
        script = """
set -e
source "$1/ci-cache.sh"
sc_prepare_compiler_cache "$1" "$2"
for ((i=0;i<$3;i++)); do
    sccache "$4" -c "$5" -o "$2/out$i.o"
done
"""
        return subprocess.run(
            ["bash", "-c", script, "test", str(CI), str(self.root), str(count),
             str(self.cc), str(self.root / f"{source}.c")],
            env=self.env | {"FAKE_MODE": mode}, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30,
        )

    def lines(self, name):
        return (self.root / name).read_text().splitlines()

    def test_healthy_cache(self):
        result = self.build("healthy", count=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.lines("cache.log")), 3)
        self.assertEqual(len(self.lines("compiler.log")), 2)
        self.assertFalse((self.root / "disabled").exists())

    def test_preflight_failure_compiles_without_cache(self):
        result = self.build("preflight_fail", count=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.lines("cache.log"), ["--show-stats"])
        self.assertEqual(len(self.lines("compiler.log")), 2)
        self.assertTrue((self.root / "disabled").exists())

    def test_late_startup_timeout_compiles_directly_for_remaining_commands(self):
        result = self.build("startup_fail", count=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.lines("cache.log")), 2)
        self.assertEqual(len(self.lines("compiler.log")), 2)
        self.assertIn("compiling directly", result.stderr)
        self.assertTrue((self.root / "disabled").exists())

    def test_connection_reset_compiles_directly_for_remaining_commands(self):
        result = self.build("connection_reset", count=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.lines("cache.log")), 2)
        self.assertEqual(len(self.lines("compiler.log")), 2)
        self.assertTrue((self.root / "disabled").exists())

    def test_generic_cache_error_does_not_trigger_fallback(self):
        result = self.build("unrelated_cache_error")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "compiler.log").exists())
        self.assertFalse((self.root / "disabled").exists())

    def test_real_compiler_error_is_not_retried_or_ignored(self):
        result = self.build("healthy", source="bad")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len(self.lines("compiler.log")), 1)
        self.assertFalse((self.root / "disabled").exists())

    def test_direct_compile_error_remains_failure(self):
        result = self.build("startup_fail", source="bad")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len(self.lines("compiler.log")), 1)
        self.assertTrue((self.root / "disabled").exists())

    def test_missing_cache_is_optional(self):
        result = subprocess.run(
            [str(WRAPPER), str(self.cc), "-c", str(self.root / "good.c"),
             "-o", str(self.root / "no-cache.o")],
            env=self.env | {"SC_SCCACHE_REAL": "", "SC_SCCACHE_DISABLED_FILE": str(self.root / "disabled")},
            text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.root / "no-cache.o").exists())


class MirrorTests(unittest.TestCase):
    def test_official_mirror_and_hash_policy(self):
        template = SDL_BUILDER.read_text()
        self.assertIn("https://libsdl.org/release/SDL3-3.4.14.zip", template)
        self.assertIn("https://github.com/libsdl-org/SDL/releases/download/release-3.4.14/SDL3-3.4.14.zip", template)
        self.assertRegex(template, r'URL_HASH "SHA256=[a-f0-9]{64}"')
        self.assertIn("TLS_VERIFY TRUE", template)

    def test_cmake_falls_back_to_second_mirror_and_verifies_hash(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("fixture/CMakeLists.txt", "cmake_minimum_required(VERSION 3.18)\nproject(fixture NONE)\n")
        payload = archive.getvalue()
        requests = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                if self.path.startswith("/unavailable"):
                    self.send_error(503)
                    return
                self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_port}"
        # Reuse actual builder template, changing only URLs/hash to a
        # controlled ZIP fixture and exposing the download step for testing.
        template = SDL_BUILDER.read_text()
        template = template.replace("https://libsdl.org/release/SDL3-3.4.14.zip", base + "/unavailable.zip")
        template = template.replace("https://github.com/libsdl-org/SDL/releases/download/release-3.4.14/SDL3-3.4.14.zip", base + "/mirror.zip")
        template = template.replace("    BUILD_ALWAYS 1", "    STEP_TARGETS download\n    BUILD_ALWAYS 1")
        template = re.sub(r"@[A-Z_]+@", "", template)
        for digest, expected in ((hashlib.sha256(payload).hexdigest(), True), ("0" * 64, False)):
            with self.subTest(valid_hash=expected), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                script = re.sub(r"SHA256=[a-f0-9]{64}", "SHA256=" + digest, template)
                (root / "CMakeLists.txt").write_text(script)
                subprocess.run(
                    ["cmake", "-S", str(root), "-B", str(root / "build")],
                    check=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30)
                outcome = subprocess.run(
                    ["cmake", "--build", str(root / "build"), "--target", "sdl3-download"],
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
                self.assertEqual(outcome.returncode == 0, expected, outcome.stdout)
        self.assertIn("/unavailable.zip", requests)
        self.assertIn("/mirror.zip", requests)


if __name__ == "__main__":
    unittest.main(verbosity=2)
