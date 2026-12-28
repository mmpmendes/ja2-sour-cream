// SC-13 M1a.1 disposable WASM renderer proof. This file is compiled only
// with SC13_REPLICA_EXPERIMENT and an explicit fixture marker in MEMFS.
// Not a network interface, campaign loader, or production client.
#include "GameScreen.h"
#include "CoopProofProfiles.h"
#include "Map_Information.h"
#include "RenderWorld.h"
#include "StrategicMap.h"
#include "Strategic.h"
#include "Squads.h"
#include "Animation_Control.h"
#include "Soldier_Control.h"
#include "Soldier_Profile.h"
#include "Overhead.h"
#include "WorldDef.h"
#include "Video.h"
#include <filesystem>
#include <fstream>
#include <sstream>
#include <array>
#include <vector>
#include <algorithm>
#include <emscripten/emscripten.h>
extern ScreenID guiCurrentScreen;
namespace {
bool replicaReady=false;
bool replicaProbeTick() {
    static const int participants=[](){std::ifstream in("/sc13-replica-enable");int n=0;if(in>>n && (n==4||n==10))return n;return 0;}();
    static int stage=0,frames=0;
    static unsigned sequence=0;
    if(!participants) return false;
    auto err=[](const char* reason){std::ofstream("/sc13-replica-error")<<reason;};
    if(stage==0 && guiCurrentScreen==MAINMENU_SCREEN) {
        if(++frames<10) return false;
        try { LoadSavedGame("M0Fixture"); } catch(...) {err("fixture load failed");stage=4;return true;}
        SetPendingNewScreen(guiScreenToGotoAfterLoadingSavedGame);
        stage=1;frames=0;
        return false;
    }
    if(stage==1 && guiCurrentScreen==MAP_SCREEN) {
        if(++frames<20) return false;
        if(!gfWorldLoaded) SetCurrentWorldSector(SGPSector(9,1));
        EnterTacticalScreen();
        stage=2;frames=0;
        return false;
    }
    if((stage==1||stage==2) && guiCurrentScreen==GAME_SCREEN && gfWorldLoaded) {
        if(++frames<20) return false;
        for(int i=1;i<=participants;++i) {
            auto* p=FindSoldierByProfileIDOnPlayerTeam(kCoopProofProfiles[i-1]);
            if(!p||!p->bActive) {err("fixture profile missing");stage=4;return true;}
            p->sSector=gWorldSector;p->ubStrategicInsertionCode=INSERTION_CODE_CENTER;
            if(!AddCharacterToSquad(p,i-1)) {err("fixture squad failed");stage=4;return true;}
            if(!p->bInSector) UpdateMercInSector(*p,gWorldSector);
        }
        stage=3;
        replicaReady=true;
        std::ofstream("/sc13-replica-ready")<<gsRenderCenterX<<' '<<gsRenderCenterY<<' '<<guiGameCycleCounter<<' '<<GetWorldTotalSeconds();
    }
    if(stage==4) return true;
    if(stage!=3) return false;
    // From here no gameplay tick, input dispatch, AI or clock advancement.
    if(!std::filesystem::exists("/sc13-replica-frame")) return true;
    std::ifstream input("/sc13-replica-frame");
    unsigned next; int x,y,selection;
    struct Unit {int profile,grid;float x,y;int direction,animation,frame,height,life,ap;};
    std::vector<Unit> units(participants);
    bool good=bool(input>>next>>x>>y>>selection)&&next>sequence&&x>=100&&x<=1500&&y>=100&&y<=1500&&std::find(kCoopProofProfiles.begin(),kCoopProofProfiles.begin()+participants,selection)!=kCoopProofProfiles.begin()+participants;
    for(auto& u:units) {
        good=good&&bool(input>>u.profile>>u.grid>>u.x>>u.y>>u.direction>>u.animation>>u.frame>>u.height>>u.life>>u.ap)
          &&u.profile==kCoopProofProfiles[&u-units.data()]&&u.grid>=0&&u.grid<WORLD_MAX&&u.direction>=0&&u.direction<8
          &&u.animation>=0&&u.animation<NUMANIMATIONSTATES&&u.frame>=0&&u.frame<10000;
    }
    input.close();std::filesystem::remove("/sc13-replica-frame");
    if(!good) {err("invalid fixture projection");return true;}
    for(const auto& u:units) {
        auto* p=FindSoldierByProfileIDOnPlayerTeam(u.profile);
        if(!p||!p->bInSector){err("missing replica soldier");return true;}
        if(p->dXPos!=u.x||p->dYPos!=u.y) EVENT_SetSoldierPositionXY(p,u.x,u.y,SSP_NONE);
        p->bDirection=u.direction;p->bDesiredDirection=u.direction;
        if(p->usAnimState!=u.animation) {
            if(!SetSoldierAnimationSurface(p,u.animation)){err("animation surface failed");return true;}
            p->usAnimState=u.animation;
        }
        p->usAniFrame=u.frame;
        // Friendly profiles explicitly admitted to this fixture projection are visible.
        // A renderer without the overhead tick must initialize this render-only field.
        p->bVisible=1;p->bLastRenderVisibleValue=1;
        p->ubDesiredHeight=u.height;p->bLife=u.life;p->bActionPoints=u.ap;
    }
    SetSelectedMan(FindSoldierByProfileIDOnPlayerTeam(selection));
    gsRenderCenterX=x;gsRenderCenterY=y;
    SetRenderFlags(RENDER_FLAG_FULL);RenderWorld();InvalidateScreen();RefreshScreen();
    sequence=next;
    std::ofstream ack("/sc13-replica-ack");
    ack<<sequence<<' '<<gsRenderCenterX<<' '<<gsRenderCenterY<<' '<<guiGameCycleCounter<<' '<<GetWorldTotalSeconds()<<'\n';
    for(const auto& u:units) {
        auto* p=FindSoldierByProfileIDOnPlayerTeam(u.profile);
        ack<<int(p->ubProfile)<<' '<<p->sGridNo<<' '<<p->dXPos<<' '<<p->dYPos<<' '<<int(p->bDirection)<<' '<<p->usAnimState<<' '<<p->usAniFrame<<' '<<int(p->ubDesiredHeight)<<' '<<int(p->bLife)<<' '<<int(p->bActionPoints)<<'\n';
    }
    return true;
}
}

// Experimental synchronous visual-only entry point: browser requestAnimationFrame
// owns the draw cadence instead of making a request and waiting another RAF.
// Reuses the original renderer and projection validation. Never advances GameLoop.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaDraw() {
    if(!replicaReady) return 0;
    return replicaProbeTick()?1:0;
}
