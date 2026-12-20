"""Exercise the actual strategic autosave scheduler with a deterministic clock."""
from pathlib import Path
import subprocess
import tempfile

prefix = r'''
#include <cassert>
#include <string>
enum ScreenID { MAP_SCREEN, LAPTOP_SCREEN, NO_PENDING_SCREEN };
enum { DIF_DEAD_IS_DEAD = 2, INCOMBAT = 1, LOADING_SAVED_GAME = 2 };
struct { int ubGameSaveMode = 0; } gGameOptions;
struct { int uiFlags = 0; } gTacticalStatus;
ScreenID guiCurrentScreen = MAP_SCREEN, guiPendingScreen = NO_PENDING_SCREEN,
    guiPreviousOptionScreen = LAPTOP_SCREEN;
bool gfPreBattleInterfaceActive = false, webGameCycles = true, canSave = true,
    visible = true, meanwhile = false, fail = false;
double webAutosaveIntervalMs = 1000, webAutosaveElapsedMs = 0, webAutosaveLastFrame = 0, timeNow = 0;
int tries = 0, failures = 0;
double emscripten_get_now() { return timeNow; }
bool WebTabVisible() { return visible; }
bool AreInMeanwhile() { return meanwhile; }
bool CanGameBeSaved() { return canSave; }
int GetNextIndexForAutoSave() { return 2; }
std::string GetAutoSaveName(int index) { assert(index == 2); return "Auto02"; }
bool SaveGame(const std::string& n, const std::string& d) {
    assert(guiPreviousOptionScreen == MAP_SCREEN && n == "Auto02" && n == d);
    ++tries;
    return !fail;
}
void NotifyWebAutosaveFailure() { ++failures; }
'''
suffix = r'''
void advance(int delta, int count) {
    for (int i = 0; i < count; ++i) { timeNow += delta; BrowserAutoSave(); }
}
int main() {
    advance(100, 9); assert(tries == 0);
    advance(2000, 1); assert(tries == 0); // Don't catch up after suspension.
    advance(100, 1); assert(tries == 1 && guiPreviousOptionScreen == LAPTOP_SCREEN);

    auto blocked = [](auto& value, auto blockedValue) {
        const auto old = value;
        value = blockedValue;
        advance(100, 20);
        assert(tries == 1);
        value = old;
    };
    blocked(guiCurrentScreen, LAPTOP_SCREEN);
    blocked(guiPendingScreen, LAPTOP_SCREEN);
    blocked(gGameOptions.ubGameSaveMode, DIF_DEAD_IS_DEAD);
    blocked(gTacticalStatus.uiFlags, INCOMBAT);
    blocked(gTacticalStatus.uiFlags, LOADING_SAVED_GAME);
    blocked(gfPreBattleInterfaceActive, true);
    blocked(webGameCycles, false);
    blocked(visible, false);
    blocked(canSave, false);
    blocked(meanwhile, true);
    blocked(webAutosaveIntervalMs, 0.0);

    fail = true;
    advance(100, 10); assert(tries == 2 && failures == 1 && guiPreviousOptionScreen == LAPTOP_SCREEN);
    advance(100, 1); assert(tries == 2);
}
'''
source = (Path(__file__).resolve().parents[2] / "src/sgp/SGP.cc").read_text()
body = source[source.index("static void BrowserAutoSave()"):source.index("static void BrowserFrame()")]
with tempfile.TemporaryDirectory() as output:
    root = Path(output)
    code = root / "timer.cc"
    code.write_text(prefix + body + suffix)
    binary = root / "timer-check"
    subprocess.run(["c++", "-std=c++20", "-Wall", "-Wextra", "-Werror", str(code), "-o", str(binary)], check=True)
    subprocess.run([str(binary)], check=True)
print("SC11_AUTOSAVE_TIMER_OK")
