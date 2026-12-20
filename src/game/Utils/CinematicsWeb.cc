#include "Cinematics.h"
#include <emscripten.h>

// The browser owns playback of optional user-local WebM files.
// Only Intro.cc uses this interface and it plays one clip at a time.
struct SMKFLIC {};
static SMKFLIC gWebFlic;

void SmkShutdown()
{
	EM_ASM({ if (Module.webMovie) Module.webMovie.stop(); });
}

void SmkInitialize()
{
	SmkShutdown();
}

SMKFLIC* SmkPlayFlic(const char* filename, UINT32, UINT32, BOOLEAN)
{
	const int started = EM_ASM_INT({
		return Module.webMovie && Module.webMovie.start(UTF8ToString($0)) ? 1 : 0;
	}, filename);
	return started ? &gWebFlic : nullptr;
}

BOOLEAN SmkPollFlics()
{
	return EM_ASM_INT({ return Module.webMovie && Module.webMovie.active() ? 1 : 0; }) != 0;
}

void SmkCloseFlic(SMKFLIC* flic)
{
	if (flic == &gWebFlic) SmkShutdown();
}
