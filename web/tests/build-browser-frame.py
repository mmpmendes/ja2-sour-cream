"""Build the real BrowserFrame/MainLoop bodies with an in-browser event fixture."""
import argparse
from pathlib import Path
import subprocess

PREFIX = r'''
#include <emscripten/emscripten.h>
#include <cassert>
#include <cstdio>
#include <deque>
#include <vector>

constexpr int SDL_EVENT_QUIT = -1;
constexpr int Background = -2;
constexpr int Foreground = -3;
struct SDL_Event { int type; };
std::deque<int> queue;
std::vector<int> input;
int clocks = 0;
int ticks = 0;
int audioTicks = 0;
int autosaveTicks = 0;
bool webGameCycles = true;
double webAutosaveIntervalMs = 0;
double webAutosaveElapsedMs = 0;
double webAutosaveLastFrame = 0;
int WebAutosaveMinutes() { return 5; }
void BrowserAutoSave() { ++autosaveTicks; }

void SoundServiceBrowserBuffers() { ++audioTicks; }

void UpdateJA2Clock()
{
    ++clocks;
    if (clocks == 1) {
        for (int i = 0; i < 130; ++i) queue.push_back(i);
        queue.push_back(Background);
    } else if (clocks == 2) {
        assert(ticks == 1 && audioTicks == 1 && input.size() == 128);
    } else if (clocks == 3) {
        assert(ticks == 1 && audioTicks == 2 && input.size() == 130);
        queue.push_back(Foreground);
        queue.push_back(130);
    } else if (clocks == 4) {
        assert(ticks == 2 && audioTicks == 3 && input.size() == 131);
        queue.push_back(SDL_EVENT_QUIT);
        queue.push_back(131);
    } else {
        assert(false && "A frame followed shutdown");
    }
}
bool SDL_PollEvent(SDL_Event* event)
{
    if (queue.empty()) return false;
    event->type = queue.front();
    queue.pop_front();
    return true;
}
void DispatchSdlEvent(SDL_Event& event, bool& active)
{
    if (event.type == Background) active = false;
    else if (event.type == Foreground) active = true;
    else {
        assert(event.type == static_cast<int>(input.size()));
        input.push_back(event.type);
    }
}
void deinitGameAndExit()
{
    assert(input.size() == 131 && queue.size() == 1 && ticks == 2);
    emscripten_async_call([](void*) {
        assert(clocks == 4 && ticks == 2 && audioTicks == 3 && autosaveTicks == 3);
        std::puts("SC11_FRAME_OK: FIFO, cap, focus, audio while paused, quit, returned to page");
    }, nullptr, 100);
}
namespace FPS {
void GameLoopPtr()
{
    ++ticks;
}
}
'''

SUFFIX = r'''
int main()
{
    MainLoop();
    std::puts("SC11_FRAME_MAIN_RETURNED");
    return 0;
}
'''

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--compiler", default="em++")
    args = parser.parse_args()
    source = (Path(__file__).resolve().parents[2] / "src/sgp/SGP.cc").read_text()
    start = source.index("static void BrowserFrame()")
    browser_code = source[start:source.index("\n#else", start)]
    args.out.mkdir(parents=True, exist_ok=True)
    cpp = args.out / "frame-check.cc"
    cpp.write_text(PREFIX + browser_code + SUFFIX)
    subprocess.run([args.compiler, "-std=c++20", "-O2", str(cpp), "-o",
                    str(args.out / "frame-check.html")], check=True)

if __name__ == "__main__":
    main()
