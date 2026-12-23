# Source from ci-build.sh before invoking CMake or Gradle.
# These helpers run only on Linux-based CI runners (including Android/MinGW).
sc_prepare_compiler_cache() {
    local ci_dir="$1"
    SC_SCCACHE_REAL=$(command -v sccache || true)
    SC_SCCACHE_DISABLED_FILE="$2/disabled"
    export SC_SCCACHE_REAL SC_SCCACHE_DISABLED_FILE
    if [[ -z "$SC_SCCACHE_REAL" ]] ||
       ! timeout 30s "$SC_SCCACHE_REAL" --show-stats >/dev/null 2>&1; then
        echo '::warning::Compiler cache could not start; building without it.'
        touch "$SC_SCCACHE_DISABLED_FILE"
    fi
    # CMake and Cargo discover the same launcher by name, including in
    # Android Gradle's nested native builds.
    export PATH="$ci_dir/compiler-cache:$PATH"
}
