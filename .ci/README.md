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
