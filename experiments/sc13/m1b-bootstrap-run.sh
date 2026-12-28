#!/usr/bin/env bash
# Local experiment only: native engine built from this branch, original data
# read-only, empty disposable HOME, no fixture saves, no sound.
set -euo pipefail
engine=$(realpath "${1:?native ja2 path}")
game=$(realpath "${2:?original game root}")
run=$(mktemp -d /tmp/sc13-bootstrap.XXXXXX)
mkdir -p "$run/home/.ja2/SavedGames" "$run/ipc"
cat > "$run/ipc/drafts" <<'TXT'
1 "Alpha QA" "Alpha" 1 0 0 55 75 55 55 55 55 75 55 55 55 0 0 0 0 1 1 0 0 1 0 1 0 1 1 0 0
2 "Bravo QA" "Bravo" 0 0 0 60 65 55 55 55 55 70 60 55 55 5 3 3 1 2 3 1 2 2 1 3 1 0 1 1 0
TXT
cd "$(dirname "$engine")"
export SDL_VIDEODRIVER=dummy SDL_RENDER_DRIVER=software SDL_AUDIODRIVER=dummy
run_engine() { timeout 75 "$engine" -gamedir "$game" -window -nosound; }
HOME="$run/home" SC13_BOOTSTRAP_PROOF_DIR="$run/ipc" run_engine > "$run/create.log" 2>&1
mv "$run/ipc/result" "$run/ipc/create-result"
save="$run/home/.ja2/SavedGames/CoopInitial.sav"
before=$(sha256sum "$save" | cut -d' ' -f1)
HOME="$run/home" SC13_BOOTSTRAP_PROOF_DIR="$run/ipc" SC13_BOOTSTRAP_RELOAD=1 run_engine > "$run/reload.log" 2>&1
diff <(tail -3 "$run/ipc/create-result") "$run/ipc/result"
test "$before" = "$(sha256sum "$save" | cut -d' ' -f1)"
bad=$(mktemp -d /tmp/sc13-bootstrap-bad.XXXXXX)
mkdir -p "$bad/home/.ja2/SavedGames" "$bad/ipc"
sed '1s/55 75 55 55 55 55 75 55 55 55/85 85 85 85 85 85 85 85 85 85/' "$run/ipc/drafts" > "$bad/ipc/drafts"
HOME="$bad/home" SC13_BOOTSTRAP_PROOF_DIR="$bad/ipc" run_engine > "$bad/log" 2>&1
test -s "$bad/ipc/rejected"
test -z "$(find "$bad/home/.ja2/SavedGames" -type f -print -quit)"
cat "$run/ipc/create-result"
echo "Fresh checkpoint reload matched; invalid batch rejected; artifacts: $run"
