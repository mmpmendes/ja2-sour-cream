# Sour Cream CI scope

The GitHub CI workflow begins with **Decide native CI scope**. For pull
requests it evaluates the full three-dot Git diff between the base and head.
Only when every changed path belongs to an explicitly recognized Web,
private-server or documentation path does it skip the native build and
lint matrices. The workflow still reports a successful scope job.

- UI, browser accounts, save API, self-host Docker files: keep the relevant
  Web and self-host workflows; skip native Linux, MinGW and Android builds
  and native lint when no native input changed.
- C++, Rust, Android, assets, dependencies, CMake, native CI scripts,
  unknown paths or any combination with Web changes: keep all five native
  jobs.
- Pushes to master/nightly and release tags: preserve the existing full
  validation. macOS remains intentionally disabled.

Renames and deletes are classified by their old and new paths; the scope
script deliberately defaults to running native jobs if history is missing,
the diff fails, or the path is unknown. It does not depend on GitHub's
limited changed-file path filter.

Test locally using Python and Git:

```bash
python3 .ci/test-native-scope.py
python3 .ci/native-scope.py --event pull_request --base <base-sha> --head <head-sha>
```

This first step does not remove any WebAssembly, backend, source Compose
or Android APK workflow. The WebAssembly and source Compose workflows
both build the engine because they currently validate different entry
points (standalone Web and the complete server image). Any later shared
artifact/build optimization must preserve both sets of runtime tests.

## Resilience to infrastructure errors

Cache restore/save and sccache installation are best-effort optimizations.
The Linux, MinGW and Android CI build script preflights the installed
sccache daemon with a bounded timeout. If the cache is absent or does not
start, the CI launcher invokes the actual compiler directly. If a
recognized server startup/connect failure happens during a build, the
launcher records a per-job fallback marker and invokes the compiler
directly for this and subsequent calls. Any genuine compile failure
(including in fallback mode) still fails the job. The existing build,
package, test and publish commands are unchanged.

SDL3 3.4.14 is downloaded from two official release locations using a
single SHA-256 digest (both archives were verified byte-for-byte identical).
TLS verification remains enabled, with bounded download and inactivity
timeouts. A failed external project now stops CMake at the actual build
error instead of continuing to an unrelated missing SDL3Config.cmake error.
The explicit localization plan document is also recognized as docs-only;
unknown paths and native code still select the full native matrix.

Run the offline resilience regressions with:

```bash
python3 -B .ci/test-ci-resilience.py
python3 -B .ci/test-native-scope.py
```

These exercise actual compiler invocations with a simulated cache, an
ordinary compiler error, a compiler error during fallback, and CMake's
mirror fallback and hash verification using a local ZIP fixture. Native
matrix validation remains required for changes to this CI logic.
