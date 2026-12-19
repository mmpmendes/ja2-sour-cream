#define SDL_MAIN_USE_CALLBACKS
#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>
#include <cstdint>
#include <cstdio>

extern "C" std::uint32_t sour_cream_probe(std::uint32_t input);

namespace
{
SDL_Window* window = nullptr;
SDL_Renderer* renderer = nullptr;
unsigned frames = 0;
}

SDL_AppResult SDL_AppInit(void**, int, char**)
{
    if (sour_cream_probe(35) != 42)
    {
        std::fputs("Rust ABI/filesystem probe failed\n", stderr);
        return SDL_APP_FAILURE;
    }
    if (!SDL_Init(SDL_INIT_VIDEO) ||
        !SDL_CreateWindowAndRenderer("Sour Cream WebAssembly probe", 320, 200, 0,
                                     &window, &renderer))
    {
        std::fprintf(stderr, "SDL setup failed: %s\n", SDL_GetError());
        return SDL_APP_FAILURE;
    }
    return SDL_APP_CONTINUE;
}

SDL_AppResult SDL_AppEvent(void*, SDL_Event* event)
{
    return event->type == SDL_EVENT_QUIT ? SDL_APP_SUCCESS : SDL_APP_CONTINUE;
}

SDL_AppResult SDL_AppIterate(void*)
{
    if (!SDL_SetRenderDrawColor(renderer, 17, 26, 43, 255) ||
        !SDL_RenderClear(renderer))
    {
        return SDL_APP_FAILURE;
    }
    const SDL_FRect block{80.0f, 50.0f, 160.0f, 100.0f};
    if (!SDL_SetRenderDrawColor(renderer, 38, 196, 123, 255) ||
        !SDL_RenderFillRect(renderer, &block) || !SDL_RenderPresent(renderer))
    {
        return SDL_APP_FAILURE;
    }
    if (frames < 3 && ++frames == 3)
    {
        std::puts("SC11_PROBE_OK rust=42 fs=ok sdl_frames=3");
        std::fflush(stdout);
    }
    return SDL_APP_CONTINUE;
}

void SDL_AppQuit(void*, SDL_AppResult)
{
    SDL_DestroyRenderer(renderer);
    SDL_DestroyWindow(window);
}
