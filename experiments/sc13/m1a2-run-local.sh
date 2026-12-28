#!/usr/bin/env bash
# Requires prebuilt disposable native and experimental WASM site.
# Does not expose a server beyond loopback or use a production save.
set -euo pipefail
if [[ $# != 5 ]]; then echo "Usage: $0 NATIVE_ENGINE SITE TWO_IMP_QA_FIXTURE GAME_ROOT TMP_WORK_ROOT" >&2; exit 2; fi
engineexe=$(realpath "$1"); site=$(realpath "$2"); fixture=$(realpath "$3"); game=$(realpath "$4"); work=$(realpath "$5")
run=$(mktemp -d "$work/v2-run.XXXXXX")
mkdir -p "$run/home/.ja2/SavedGames" "$run/ipc"
cp "$fixture" "$run/home/.ja2/SavedGames/M0Fixture.sav"
before=$(sha256sum "$fixture" | cut -d' ' -f1)
(
 cd "$(dirname "$engineexe")"
 export HOME="$run/home" SC13_REPLICA_V2_SERVER=1 SC13_M1A_PLAYERS=2 SC13_M1A=1 SC13_M0_DIR="$run/ipc" SDL_VIDEODRIVER=dummy SDL_RENDER_DRIVER=software SDL_AUDIODRIVER=dummy
 exec "$engineexe" -gamedir "$game" -window -nosound > "$run/game.log" 2>&1
) &
engine=$!
trap 'touch "$run/ipc/stop"; for i in {1..20}; do kill -0 "$engine" 2>/dev/null || break; sleep .2; done; kill "$engine" 2>/dev/null || true; wait "$engine" 2>/dev/null || true' EXIT
for i in {1..400}; do test -s "$run/ipc/v2-state-2" && break; kill -0 "$engine" || { tail -50 "$run/game.log"; exit 1; }; sleep .1; done
test -s "$run/ipc/v2-state-2"
echo "$run"
node "$(dirname "$0")/m1a2-proof.mjs" "$run/ipc" "$site" "$game/data" "$engine" 2>&1 | tee "$run/test.log"
after=$(sha256sum "$fixture" | cut -d' ' -f1)
copy=$(sha256sum "$run/home/.ja2/SavedGames/M0Fixture.sav" | cut -d' ' -f1)
test "$before" = "$after" && test "$before" = "$copy"
echo "fixture unchanged: $after"
