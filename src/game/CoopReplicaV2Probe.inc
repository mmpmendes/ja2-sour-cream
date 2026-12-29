// SC13 M1a.2 isolated presentation proof, compiled only with explicit
// SC13_REPLICA_V2_EXPERIMENT. The browser never loads an authoritative save.
#include "GameScreen.h"
#include "Game_Init.h"
#include "RenderWorld.h"
#include "Radar_Screen.h"
#include "StrategicMap.h"
#include "Campaign_Types.h"
#include "Strategic_Movement.h"
#include "Map_Information.h"
#include "Strategic.h"
#include "Squads.h"
#include "Soldier_Create.h"
#include "Soldier_Control.h"
#include "Soldier_Add.h"
#include "Animation_Data.h"
#include "Animation_Control.h"
#include "Soldier_Profile.h"
#include "Soldier_Profile_Type.h"
#include "Overhead.h"
#include "WorldDef.h"
#include "Structure.h"
#include "FOV.h"
#include "DisplayCover.h"
#include "PathAI.h"
#include "Render_Fun.h"
#include "WorldMan.h"
#include "Keys.h"
#include "Items.h"
#include "ItemModel.h"
#include "Handle_Items.h"
#include "World_Items.h"
#include "Video.h"
#include "Isometric_Utils.h"
#include "UILayout.h"
#include <filesystem>
#include <fstream>
#include <map>
#include <set>
#include <vector>
#include <cmath>
#include <emscripten/emscripten.h>
extern ScreenID guiCurrentScreen;
namespace {
bool v2Ready=false;
struct V2Actor {
    int id,owner,team,body,grid;float x,y;int direction,animation,frame,height,level,held,face;
    std::string name,head,pants,vest,skin;
};
struct V2Ground {int id,grid,level,item,count,local=-1;};
std::map<int,SOLDIERTYPE*> v2Actors;
std::map<int,V2Ground> v2Ground;
std::map<int,bool> v2DoorBaseline,v2AppliedDoors,v2ContainerBaseline,v2AppliedContainers;
bool v2RoomMode=false;
std::set<int> v2AppliedRooms;
// Only server-authorized colour classes, never local inference of opponents.
// This slice is ground/surface only. The caller must bind rows to its own
// selected profile, sector, revision and current overlay request.
std::map<int,int> v2Overlay;
void v2ClearOverlay(){
    for(const auto& [grid,colour]:v2Overlay)CoopReplicaCoverTile(grid,colour,false);
    v2Overlay.clear();
}
bool v2ReloadMap(const SGPSector& sector){
    v2ClearOverlay();
    SetSelectedMan(nullptr);
    for(const auto& [id,p]:v2Actors)if(p&&p->bTeam==OUR_TEAM)RemoveCharacterFromSquads(p);
    TrashAllSoldiers();v2Actors.clear();v2Ground.clear();v2AppliedDoors.clear();v2DoorBaseline.clear();v2ContainerBaseline.clear();v2AppliedContainers.clear();v2AppliedRooms.clear();
    gWorldSector=sector;
    LoadWorld(GetMapFileName(sector,FALSE));
    // Reload static original radar artwork for this same local map. If
    // optional artwork is absent, disable the radar rather than show an
    // old sector or fail the normal map renderer.
    try{LoadRadarScreenBitmap(GetMapFileName(sector,FALSE));}
    catch(...){ClearOutRadarMapImage();}

    TrashAllSoldiers();
    for(size_t i=0;i<gWorldItems.size();++i)if(gWorldItems[i].fExists)RemoveItemFromPool(gWorldItems[i]);
    return gfWorldLoaded;
}
bool v2RevealRoom(int room){
    bool exists=false;
    for(int grid=0;grid<WORLD_MAX;++grid)if(GetRoom(grid)==room){
        exists=true;
        // The geometry-only subset of the original RemoveRoomRoof.
        // Never reveal hidden objects or trigger locators/dialogue.
        SetGridNoRevealedFlag(grid);
        RemoveRoofIndexFlagsFromTypeRange(grid,FIRSTROOF,SECONDSLANTROOF,LEVELNODE_REVEAL);
        SetRecalculateWireFrameFlagRadius(grid,2);
    }
    return exists;
}
int v2RoomState(int room){
    if(room<=NO_ROOM||room>=MAX_ROOMS)return -1;
    bool exists=false,shown=true;
    for(int grid=0;grid<WORLD_MAX;++grid)if(GetRoom(grid)==room){
        exists=true;if(!(gpWorldLevelData[grid].uiFlags&MAPELEMENT_REVEALED))shown=false;
    }
    return exists?int(shown):-1;
}
void v2Error(const char* msg){std::ofstream("/sc13-v2-error")<<msg;}
ST::string v2Text(const std::string& encoded){
    if(encoded=="-")return {};
    if(encoded.size()>128||encoded.size()%2)throw std::runtime_error("invalid visual string");
    std::string out;
    auto digit=[](char c){if(c>='0'&&c<='9')return c-'0';if(c>='a'&&c<='f')return c-'a'+10;throw std::runtime_error("invalid hex");};
    for(size_t i=0;i<encoded.size();i+=2)out+=char(digit(encoded[i])*16+digit(encoded[i+1]));
    return ST::string(out.c_str());
}
const char* v2CreateFailure="create projected actor failed";
SOLDIERTYPE* v2Create(const V2Actor& a) {
    v2CreateFailure="create projected actor failed";
    // The authoritative climb uses the engine's NORMAL_ROOF structure,
    // not the editor's visual tile-type test. Fail closed if our local
    // map does not actually contain this original roof.
    if(a.level==1&&!IsHeigherLevel(a.grid)){v2CreateFailure="projected original roof structure absent";return nullptr;}
    SOLDIERCREATE_STRUCT c{};
    c.ubProfile=a.owner?a.id:NO_PROFILE;
    c.fCopyProfileItemsOver=FALSE;
    c.sSector=gWorldSector;c.bDirection=a.direction;c.sInsertionGridNo=a.grid;
    c.bTeam=a.owner?OUR_TEAM:a.team;c.bBodyType=a.body;c.fOnRoof=a.level==1;
    c.bLife=c.bLifeMax=55;c.bAgility=c.bDexterity=c.bStrength=c.bWisdom=c.bLeadership=55;
    c.bMarksmanship=c.bMedical=c.bMechanical=c.bExplosive=55;c.bExpLevel=1;c.bMorale=c.bAIMorale=50;
    c.fVisible=TRUE;c.name=v2Text(a.name);c.HeadPal=v2Text(a.head);c.PantsPal=v2Text(a.pants);c.VestPal=v2Text(a.vest);c.SkinPal=v2Text(a.skin);
    if(a.owner){
        // Minimal visual identity only, not a local copy of the authoritative profile.
        auto& p=gMercProfiles[a.id];p.zNickname=c.name;p.zName=c.name;
        p.HAIR=c.HeadPal;p.PANTS=c.PantsPal;p.VEST=c.VestPal;p.SKIN=c.SkinPal;
        p.ubBodyType=a.body;p.ubFaceIndex=a.face;p.bLife=p.bLifeMax=55;
        p.bAgility=p.bDexterity=p.bStrength=p.bWisdom=p.bLeadership=55;
        p.bMarksmanship=p.bMedical=p.bMechanical=p.bExplosive=55;p.bExpLevel=1;
    }
    auto* p=TacticalCreateSoldier(c);if(!p){v2CreateFailure="original presentation actor allocation failed";return nullptr;}
    // A renderer actor is only a projected representation: unlike an
    // editor placement, its layer and exact coordinates came from the
    // admitted frame. Use the original height setter before insertion.
    if(a.level==1&&p->bLevel!=SECOND_LEVEL)SetSoldierHeight(p,SECOND_LEVEL_Z_OFFSET);
    if(a.owner&&!AddCharacterToSquad(p,a.owner-1)){v2CreateFailure="original presentation squad assignment failed";TacticalRemoveSoldier(*p);return nullptr;}
    p->sSector=gWorldSector;p->ubStrategicInsertionCode=INSERTION_CODE_GRIDNO;p->usStrategicInsertionData=a.grid;
    p->sInsertionGridNo=a.grid;
    if(!p->bInSector)AddSoldierToSector(p);
    // Normal insertion may select a nearby sweet spot and drop the actor
    // to ground when that spot is not roof. Restore only this admitted,
    // presentation-only actor using the same projected-position routine
    // as all replicas, removing its temporary grid membership first.
    if(a.level==1&&p->bInSector&&(p->bLevel!=SECOND_LEVEL||p->sGridNo!=a.grid)){
        if(p->sGridNo!=NOWHERE)RemoveSoldierFromGridNo(*p);
        SetSoldierHeight(p,SECOND_LEVEL_Z_OFFSET);
        CoopReplicaSetProjectedPosition(p,a.grid,a.x,a.y);
    }
    if(!p->bInSector){v2CreateFailure="original presentation actor insertion failed";return nullptr;}
    return p;
}
bool v2Apply(){
    if(!std::filesystem::exists("/sc13-v2-frame"))return true;
    static unsigned sequence=0;
    std::ifstream in("/sc13-v2-frame");
    unsigned next;int x,y,selection,life,ap,actors,items;
    if(!(in>>next>>x>>y>>selection>>life>>ap>>actors>>items)||next<=sequence||x<100||x>1500||y<100||y>1500||
        actors<1||actors>40||items<0||items>64||life<0||life>100||ap<-128||ap>127){v2Error("invalid projection header");return true;}
    std::vector<V2Actor> rows(actors);std::set<int> ids;
    for(auto& a:rows){
        if(!(in>>a.id>>a.owner>>a.team>>a.body>>a.grid>>a.x>>a.y>>a.direction>>a.animation>>a.frame>>a.height>>a.level>>a.held>>a.face>>a.name>>a.head>>a.pants>>a.vest>>a.skin)
            ||!ids.insert(a.id).second||a.owner<0||a.owner>10||(a.owner&&(a.id<0||a.id>=NUM_PROFILES||a.team!=OUR_TEAM))||
            (!a.owner&&(a.id<1000||a.team<=OUR_TEAM||a.team> CIV_TEAM))||a.body<REGMALE||(a.body>REGFEMALE&&!(a.owner==0&&a.team==CIV_TEAM&&a.body>=FATCIV&&a.body<=CRIPPLECIV))||
            a.grid<0||a.grid>=WORLD_MAX||!std::isfinite(a.x)||!std::isfinite(a.y)||a.x<0||a.x>=1600||a.y<0||a.y>=1600||
            a.direction<0||a.direction>=8||a.animation<0||a.animation>=NUMANIMATIONSTATES||a.frame<0||a.frame>9999||(a.level<0||a.level>1||(a.level==1&&gWorldSector.z!=0))||a.held<0||a.held>65535||a.face<0||a.face>255){v2Error("invalid actor");return true;}
    }
    auto selected=std::find_if(rows.begin(),rows.end(),[&](const V2Actor&a){return a.id==selection&&a.owner>0;});
    const bool observing=selection==-1&&life==0&&ap==0&&items==0;
    if(!observing&&selected==rows.end()){v2Error("owner absent");return true;}
    std::vector<V2Ground> ground(items);std::set<int> gids;
    for(auto& g:ground)if(!(in>>g.id>>g.grid>>g.level>>g.item>>g.count)||!gids.insert(g.id).second||g.grid<0||g.grid>=WORLD_MAX||g.level!=0||g.item<=0||g.item>65535||g.count<=0||g.count>MAX_OBJECTS_PER_SLOT){v2Error("invalid ground");return true;}
    std::map<int,bool> doors,containers;std::set<int> rooms;bool roomMode=false;std::string tag;
    int overlayCentre=-1,overlayRadius=0,overlayMode=0;
    std::map<int,int> overlay;
    auto overlayValid=[&](int grid,int colour){
        return overlayMode&&grid>=0&&grid<WORLD_MAX&&colour>=1&&colour<=5&&(overlayMode!=2||colour!=4)&&
            std::abs(grid%WORLD_COLS-overlayCentre%WORLD_COLS)<=overlayRadius&&
            std::abs(grid/WORLD_COLS-overlayCentre/WORLD_COLS)<=overlayRadius;
    };
    while(in>>tag){
        if(tag=="D"){
            int grid,open;
            if(roomMode||!containers.empty()||!(in>>grid>>open)||grid<0||grid>=WORLD_MAX||(open!=0&&open!=1)||doors.size()>=256||!doors.emplace(grid,bool(open)).second){v2Error("invalid door snapshot");return true;}
        }else if(tag=="B"){
            int grid,open;
            if(observing||roomMode||gWorldSector.z!=0||!(in>>grid>>open)||grid<0||grid>=WORLD_MAX||(open!=0&&open!=1)||containers.size()>=64||doors.count(grid)||!containers.emplace(grid,bool(open)).second){v2Error("invalid container snapshot");return true;}
        }else if(tag=="R"){
            int room;
            if(!(in>>room)||room<NO_ROOM||room>=MAX_ROOMS||gWorldSector.z!=0){v2Error("invalid room snapshot");return true;}
            if(room==NO_ROOM){
                if(roomMode){v2Error("duplicate room authority");return true;}
                roomMode=true;
            }else if(!roomMode||!rooms.insert(room).second||observing){v2Error("invalid room ID");return true;}
        }else if(tag=="O"){
            if(observing||gWorldSector.z!=0||overlayMode||!(in>>overlayMode>>overlayCentre>>overlayRadius)||
                (overlayMode!=1&&overlayMode!=2)||overlayCentre<0||overlayCentre>=WORLD_MAX||
                overlayRadius<4||overlayRadius>11){v2Error("invalid overlay header");return true;}
        }else if(tag=="C"){
            int grid,colour;
            if(!(in>>grid>>colour)||!overlayValid(grid,colour)||overlay.size()>=529||
                !overlay.emplace(grid,colour).second){v2Error("invalid overlay tile");return true;}
        }else{v2Error("invalid presentation record");return true;}
    }
    if(!containers.empty()&&!roomMode){v2Error("container owner FOV absent");return true;}
    in.close();std::filesystem::remove("/sc13-v2-frame");
    try {
        // Removing learned room geometry requires a fresh original local
        // map baseline. It is never a native campaign reload. Suppress
        // synthetic actor FOV before creating any actors on this map.
        v2ClearOverlay();
        CoopReplicaSuppressLocalFov(roomMode);
        if(roomMode!=v2RoomMode||!std::includes(rooms.begin(),rooms.end(),v2AppliedRooms.begin(),v2AppliedRooms.end())){
            if(!v2ReloadMap(gWorldSector)){v2Error("room baseline reload failed");return true;}
        }
        v2RoomMode=roomMode;
        SetSelectedMan(nullptr);
        // Remove entities omitted by the next authorized projection.
        for(auto it=v2Actors.begin();it!=v2Actors.end();){
            if(ids.count(it->first)){++it;continue;}
            if(it->second->bTeam==OUR_TEAM)RemoveCharacterFromSquads(it->second);
            TacticalRemoveSoldier(*it->second);it=v2Actors.erase(it);
        }
        for(const auto& a:rows){
            // Reject an incoherent level/grid frame even when the actor
            // is already at level 1; never draw or ACK a roof actor over
            // ground without the corresponding original local structure.
            if(a.level==1&&!IsHeigherLevel(a.grid)){v2Error("projected original roof structure absent");return true;}
            auto*& p=v2Actors[a.id];
            if(p&&p->bLevel!=a.level){if(p->bTeam==OUR_TEAM)RemoveCharacterFromSquads(p);TacticalRemoveSoldier(*p);p=nullptr;}
            if(!p)p=v2Create(a);
            if(!p){v2Error(v2CreateFailure);return true;}
            if(p->bLevel!=a.level){v2Error("original projected actor level diverged");return true;}
            if(p->sGridNo!=a.grid||p->dXPos!=a.x||p->dYPos!=a.y)CoopReplicaSetProjectedPosition(p,a.grid,a.x,a.y);
            p->bDirection=a.direction;p->bDesiredDirection=a.direction;
            bool changedHand=p->inv[HANDPOS].usItem!=a.held;
            if(changedHand){if(a.held)CreateItem(a.held,100,&p->inv[HANDPOS]);else DeleteObj(&p->inv[HANDPOS]);}
            if(p->usAnimState!=a.animation||changedHand){
                if(!SetSoldierAnimationSurface(p,a.animation)){v2Error("animation surface failed");return true;}
                p->usAnimState=a.animation;
            }
            p->usAniFrame=a.frame;p->ubDesiredHeight=a.height;
            p->bVisible=1;p->bLastRenderVisibleValue=1;
            // Do not infer private stats of other actors.
            p->bLife=a.id==selection?life:55;p->bActionPoints=a.id==selection?ap:0;
        }
        auto eraseGround=[](const V2Ground&g){if(g.local>=0&&size_t(g.local)<gWorldItems.size()&&gWorldItems[g.local].fExists)RemoveItemFromPool(gWorldItems[g.local]);};
        for(auto it=v2Ground.begin();it!=v2Ground.end();){if(gids.count(it->first)){++it;continue;}eraseGround(it->second);it=v2Ground.erase(it);}
        // Only admitted current container geometry; no local map scan or
        // game callback. Revocation restores baseline before G is added.
        for(const auto& [grid,was]:v2AppliedContainers)if(!containers.count(grid)){
            const auto prior=v2ContainerBaseline.at(grid);
            if(CoopReplicaContainerState(grid)!=int(prior)&&!CoopReplicaSetContainerState(grid,prior)){v2Error("container baseline restore failed");return true;}
            v2ContainerBaseline.erase(grid);
        }
        for(const auto& [grid,open]:containers){
            const auto actual=CoopReplicaContainerState(grid);
            if(actual<0){v2Error("projected container absent from original map");return true;}
            v2ContainerBaseline.try_emplace(grid,bool(actual));
            if(actual!=int(open)&&!CoopReplicaSetContainerState(grid,open)){v2Error("container presentation failed");return true;}
        }
        v2AppliedContainers=containers;
        for(auto g:ground){
            auto it=v2Ground.find(g.id);
            if(it!=v2Ground.end()){
                const auto& old=it->second;if(old.grid==g.grid&&old.level==g.level&&old.item==g.item&&old.count==g.count)continue;
                eraseGround(old);v2Ground.erase(it);
            }
            OBJECTTYPE o{};CreateItems(g.item,100,g.count,&o);g.local=AddItemToPool(g.grid,&o,VISIBLE,g.level,0,-1);
            if(g.local<0){v2Error("ground render add failed");return true;}v2Ground[g.id]=g;
        }
        // Restore static local geometry whenever the authorized view no
        // longer supplies a door; this prevents an observation perspective
        // or epoch change from leaking geometry into a different view.
        for(const auto& [grid,was]:v2AppliedDoors)if(!doors.count(grid)){
            const auto prior=v2DoorBaseline.at(grid);
            if(CoopReplicaDoorState(grid)!=int(prior)&&!CoopReplicaSetDoorState(grid,prior)){v2Error("door baseline restore failed");return true;}
        }
        for(const auto& [grid,open]:doors){
            const auto actual=CoopReplicaDoorState(grid);
            if(actual<0){v2Error("projected door absent from original map");return true;}
            v2DoorBaseline.try_emplace(grid,bool(actual));
            if(actual!=int(open)&&!CoopReplicaSetDoorState(grid,open)){v2Error("door presentation failed");return true;}
        }
        v2AppliedDoors=doors;
        bool roomChanged=false;
        for(const int room:rooms)if(!v2AppliedRooms.count(room)){
            if(!v2RevealRoom(room)){v2Error("projected room absent from original map");return true;}
            roomChanged=true;
        }
        if(roomChanged){
            ExamineSlantRoofFOVSlots();InvalidateWorldRedundency();CalculateWorldWireFrameTiles(FALSE);
        }
        v2AppliedRooms=rooms;
        SetSelectedMan(observing?nullptr:v2Actors.at(selection));gsRenderCenterX=x;gsRenderCenterY=y;
        // Never paint unrevealed room interiors. Do not query their contents.
        // Old overlay is cleared even on an ordinary snapshot, observation or
        // new sector. Subsequent requests must supply a fresh validated frame.
        for(const auto& [grid,colour]:overlay){
            const auto room=GetRoom(grid);
            if(room!=NO_ROOM&&!v2AppliedRooms.count(room))continue;
            CoopReplicaCoverTile(grid,colour,true);v2Overlay.emplace(grid,colour);
        }
        SetRenderFlags(RENDER_FLAG_FULL);RenderWorld();InvalidateScreen();RefreshScreen();sequence=next;
        int localActors=0,localGround=0;CFOR_EACH_SOLDIER(p){if(p->bActive&&p->bInSector)++localActors;}CFOR_EACH_WORLD_ITEM(g){++localGround;}
        std::ofstream ack("/sc13-v2-ack");ack<<sequence<<' '<<gsRenderCenterX<<' '<<gsRenderCenterY<<' '<<guiGameCycleCounter<<' '<<GetWorldTotalSeconds()<<' '<<localActors<<' '<<localGround<<char(10);
        for(const auto& [id,p]:v2Actors)ack<<"A "<<id<<' '<<p->sGridNo<<' '<<p->dXPos<<' '<<p->dYPos<<' '<<int(p->bDirection)<<' '<<p->usAnimState<<' '<<p->usAniFrame<<' '<<int(p->bLevel)<<char(10);
        for(const auto& [id,g]:v2Ground)ack<<"G "<<id<<' '<<g.grid<<' '<<g.item<<' '<<g.count<<char(10);
        for(const auto& [grid,open]:v2AppliedDoors)ack<<"D "<<grid<<' '<<CoopReplicaDoorState(grid)<<char(10);
        for(const auto& [grid,open]:v2AppliedContainers)ack<<"B "<<grid<<' '<<CoopReplicaContainerState(grid)<<char(10);
        for(const auto& [grid,colour]:v2Overlay)ack<<"C "<<grid<<' '<<colour<<char(10);
        if(v2RoomMode){
            ack<<"R 0\n";
            for(const int room:v2AppliedRooms)ack<<"R "<<room<<' '<<v2RoomState(room)<<char(10);
        }
    }catch(...){v2Error("presentation failure");}
    return true;
}
bool replicaV2Tick(){
    static const bool enabled=std::filesystem::exists("/sc13-v2-enable");
    static int stage=0,frames=0;
    if(!enabled)return false;
    if(stage==0&&guiCurrentScreen==MAINMENU_SCREEN){
        if(++frames<10)return false;
        // Initialize a separate local renderer shell from installed assets;
        // never read any campaign save. All simulated state below is discarded.
        try {gGameOptions.ubDifficultyLevel=DIF_LEVEL_EASY;InitNewGame();SetPendingNewScreen(MAP_SCREEN);}catch(...){v2Error("fresh init failed");stage=4;return true;}
        stage=1;frames=0;return false;
    }
    if(stage==1&&guiCurrentScreen==MAP_SCREEN){
        if(++frames<5)return false;
        SGPSector initial(9,1);
#ifdef SC13_REPLICA_CONTAINER_QA_HITTEST
        if(std::filesystem::exists("/sc13-container-fixture-enable")){
            initial=SGPSector(16,16,0);
            SectorInfo[initial.AsByte()].ubTraversability[THROUGH_STRATEGIC_MOVE]=PLAINS;
        }
#endif
        try{SetCurrentWorldSector(initial);EnterTacticalScreen();}catch(...){v2Error("original fixture/local map load refused");stage=4;return true;}
        stage=2;frames=0;return false;
    }
    if((stage==1||stage==2)&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded){
        // Discard all locally generated actors and items from original sector entry.
        SetSelectedMan(nullptr);TrashAllSoldiers();
        for(size_t i=0;i<gWorldItems.size();++i)if(gWorldItems[i].fExists)RemoveItemFromPool(gWorldItems[i]);
        stage=3;v2Ready=true;
        std::ofstream("/sc13-v2-ready")<<gsRenderCenterX<<' '<<gsRenderCenterY<<' '<<guiGameCycleCounter<<' '<<GetWorldTotalSeconds();
    }
    if(stage==4)return true;
    if(stage!=3)return false;
    return v2Apply();
}
}
// Local static/rendered geometry only. Used by the presentation test;
// never reads a native authoritative campaign or any hidden information.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2DoorState(int grid){
    if(!v2Ready||grid<0||grid>=WORLD_MAX)return -1;
    return CoopReplicaDoorState(grid);
}
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2RoomState(int room){
    if(!v2Ready)return -1;return v2RoomState(room);
}
// Local-only calculation on the replica's admitted actors and remembered
// geometry. A fresh server-authorized range is required by the caller; this
// primitive cannot access the authoritative engine or hidden live entities.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2KnownTileSight(int profile,int grid,int range){
    if(!v2Ready||gWorldSector.z!=0||grid<0||grid>=WORLD_MAX||range<0||range>255)return 0;
    const auto actor=v2Actors.find(profile);
    if(actor==v2Actors.end()||GetSelectedMan()!=actor->second||actor->second->bTeam!=OUR_TEAM)return 0;
    const auto room=GetRoom(grid);
    if(room!=NO_ROOM&&!v2AppliedRooms.count(room))return 0;
    return CoopReplicaVirtualSightColour(actor->second,grid,static_cast<UINT8>(range));
}
// Experimental render-only coverage on the knowledge-limited replica.
// This is an estimate, not the authoritative private simulation: projected
// actors intentionally have synthetic private stats, and only admitted
// door and room state is applied. No server/game action is issued.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2KnownTileCover(int profile,int grid,int stance){
    if(!v2Ready||!v2RoomMode||gWorldSector.z!=0||grid<0||grid>=WORLD_MAX||
       (stance!=ANIM_STAND&&stance!=ANIM_CROUCH&&stance!=ANIM_PRONE))return 0;
    const auto actor=v2Actors.find(profile);
    if(actor==v2Actors.end()||GetSelectedMan()!=actor->second||actor->second->bTeam!=OUR_TEAM)return 0;
    const auto room=GetRoom(grid);
    if(room!=NO_ROOM&&!v2AppliedRooms.count(room))return 0;
    std::vector<const SOLDIERTYPE*> contacts;
    for(const auto& [id,p]:v2Actors)
        if(id>=1000&&p->bTeam==ENEMY_TEAM&&p->bActive&&p->bInSector&&p->bLife>=OKLIFE)
            contacts.push_back(p);
    return CoopOriginalKnownCoverColourForProof(actor->second,grid,static_cast<INT8>(stance),contacts);
}
// Presentation-side hint for a door already present in the admitted
// snapshot. It uses the original game approach selection on local geometry;
// the normal authoritative walk/door validation remains unchanged.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2DoorApproach(int profile,int grid){
    if(!v2Ready||grid<0||grid>=WORLD_MAX||!v2AppliedDoors.count(grid))return -1;
    const auto actor=v2Actors.find(profile);
    if(actor==v2Actors.end()||GetSelectedMan()!=actor->second||actor->second->bTeam!=OUR_TEAM)return -1;
    auto* p=actor->second;
    if(std::abs(grid%WORLD_COLS-p->sGridNo%WORLD_COLS)>2||std::abs(grid/WORLD_COLS-p->sGridNo/WORLD_COLS)>2)return -1;
    auto* structure=FindStructure(grid,STRUCTURE_ANYDOOR);if(!structure)return -1;
    auto* base=FindBaseStructure(structure);if(!base||base->sGridNo!=grid)return -1;
    const auto old=p->ubDoorHandleCode;uint8_t direction=0;
    const auto adjacent=FindAdjacentGridExAdvanced(p,*base,grid,&direction);p->ubDoorHandleCode=old;
    return adjacent>=0&&adjacent<WORLD_MAX?adjacent:-1;
}
// Original local approach hint, only for a B admitted by this frame.
// Never executes interaction or grants server authority. JS only shows an
// explicit opening for adjacent selected owned actors.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2ContainerApproach(int profile,int grid){
    if(!v2Ready||grid<0||grid>=WORLD_MAX||!v2AppliedContainers.count(grid)||v2AppliedContainers.at(grid))return -1;
    const auto actor=v2Actors.find(profile);
    if(actor==v2Actors.end()||GetSelectedMan()!=actor->second||actor->second->bTeam!=OUR_TEAM||actor->second->bLevel!=0)return -1;
    auto* p=actor->second;
    if(std::abs(grid%WORLD_COLS-p->sGridNo%WORLD_COLS)>1||std::abs(grid/WORLD_COLS-p->sGridNo/WORLD_COLS)>1||!CoopOrdinaryContainerAt(grid))return -1;
    const auto old=p->ubDoorHandleCode;UINT8 direction=0;
    const auto adjacent=FindAdjacentGridEx(p,grid,&direction,nullptr,FALSE,TRUE);p->ubDoorHandleCode=old;
    return adjacent==p->sGridNo?adjacent:-1;
}
// Estimate only a short route on the local, admitted presentation geometry.
 // It cannot access the authoritative engine. JS additionally verifies each
 // returned step against the fresh per-player sight envelope and local LOS.
static std::vector<int> v2PreviewRoute;
static int v2PreviewAP=-1;
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2KnownPath(int profile,int target,int radius,int stealth){
    v2PreviewRoute.clear();v2PreviewAP=-1;
    if(stealth!=0&&stealth!=1)return 0;
    if(!v2Ready||!v2RoomMode||gWorldSector.z!=0||target<0||target>=WORLD_MAX||radius<4||radius>11)return 0;
    const auto a=v2Actors.find(profile);
    if(a==v2Actors.end()||GetSelectedMan()!=a->second||a->second->bTeam!=OUR_TEAM||a->second->bLevel!=0)return 0;
    auto* p=a->second;
    const auto origin=p->sGridNo;
    if(origin<0||origin>=WORLD_MAX||std::abs(target%WORLD_COLS-origin%WORLD_COLS)>radius||std::abs(target/WORLD_COLS-origin/WORLD_COLS)>radius)return 0;
    const auto height=gAnimControl[p->usAnimState].ubEndHeight;
    const auto mode=height==ANIM_PRONE?CRAWLING:height==ANIM_CROUCH?SWATTING:WALKING;
    UINT8 steps[32];
    INT16 cost=-1;
    const int count=CoopReplicaPreviewSteps(p,target,mode,static_cast<UINT8>(radius),steps,32,stealth!=0,&cost);
    if(count<=0)return 0;
    int grid=origin;
    std::set<int> seen{origin};
    std::vector<int> cells;
    for(int i=0;i<count;++i){
        if(steps[i]>=8)return 0;
        const int next=NewGridNo(grid,DirectionInc(steps[i]));
        if(next<0||next>=WORLD_MAX||!seen.insert(next).second||
           std::abs(next%WORLD_COLS-grid%WORLD_COLS)>1||std::abs(next/WORLD_COLS-grid/WORLD_COLS)>1||
           std::abs(next%WORLD_COLS-origin%WORLD_COLS)>radius||std::abs(next/WORLD_COLS-origin/WORLD_COLS)>radius)return 0;
        const auto room=GetRoom(next);
        if(room!=NO_ROOM&&!v2AppliedRooms.count(room))return 0;
        if(auto* door=FindStructure(next,STRUCTURE_ANYDOOR)){
            auto* base=FindBaseStructure(door);
            if(!base||!v2AppliedDoors.count(base->sGridNo))return 0;
        }
        cells.push_back(next);grid=next;
    }
    if(grid!=target)return 0;
    v2PreviewRoute=std::move(cells);v2PreviewAP=cost;
    return static_cast<int>(v2PreviewRoute.size());
}
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2PathGrid(int index){
    return index>=0&&static_cast<size_t>(index)<v2PreviewRoute.size()?v2PreviewRoute[index]:-1;
}
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2PathAP(){
    return v2PreviewRoute.empty()?-1:v2PreviewAP;
}
// Only the existing local original interface and its admitted actors.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2RadarDraw(){
    if(!v2Ready||!gfWorldLoaded||!CoopReplicaDrawRadar())return 0;
    InvalidateScreen();RefreshScreen();
    EM_ASM({Module.sc13ReplicaRadarRect=Array.of($0,$1,$2,$3);},RADAR_WINDOW_X,RADAR_WINDOW_TM_Y,RADAR_WINDOW_WIDTH,RADAR_WINDOW_HEIGHT);
    return 1;
}
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2RadarPan(int x,int y){
    if(!v2Ready||!gfWorldLoaded)return -1;
    int wx=0,wy=0;
    if(!CoopReplicaPanRadar(x,y,&wx,&wy)||wx<0||wx>32767||wy<0||wy>32767)return -1;
    return (wx<<16)|wy;
}
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2Draw(){
    if(!v2Ready)return 0;return v2Apply()?1:0;
}

// Read the original local item description for an already projected item.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2ItemName(int id){
    if(!v2Ready||id<=0||id>65535)return 0;
    const auto* item=GCM->getItem(uint16_t(id),ItemSystem::nothrow);
    if(!item)return 0;
    EM_ASM({Module.sc13ReplicaItemLabel=UTF8ToString($0);},item->getShortName().c_str());
    return 1;
}

// Explicit local-coordinate query, no simulation or server authority here.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2Grid(int x,int y){
    if(!v2Ready||x<g_ui.m_VIEWPORT_START_X||x>=g_ui.m_VIEWPORT_END_X||
       y<g_ui.m_VIEWPORT_WINDOW_START_Y||y>=g_ui.m_VIEWPORT_WINDOW_END_Y)return -1;
    INT16 wx,wy;
    if(!GetTacticalScreenWorldCoords(x,y,&wx,&wy))return -1;
    return (wy/CELL_Y_SIZE)*WORLD_COLS+wx/CELL_X_SIZE;
}
// QA-only roundtrip projection of a grid's centre into the current viewport.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2GridScreen(int grid){
    if(!v2Ready||grid<0||grid>=WORLD_MAX)return -1;
    INT16 wx,wy,x,y;
    ConvertGridNoToCenterCellXY(grid,&wx,&wy);
    CellXYToScreenXY(wx,wy,&x,&y);
    y-=10;
    if(sc13ReplicaV2Grid(x,y)!=grid)return -1;
    return (int(x)<<16)|int(y);
}

#if defined(SC13_REPLICA_CONTAINER_QA_HITTEST)
// Pre-main capability check for the local disposable browser fixture.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2FixtureCapable(){return 1;}
void CoopQAOriginalInteractiveSpriteHit(GridNo,INT16,INT16,int&,int&,int&,int&,int&,int&);
// Local discarded QA hit-test only; not present in the ordinary build.
// Six explicit clicks, small pixel neighborhood, only rooms already admitted
// to this owner's original rendered view. No map enumeration, pool or state
// changes; a returned base is NOT authority to act on it.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2QAContainerSprite(int profile,int x,int y,int hand)
{
    static unsigned used=0;
    EM_ASM({Module.sc13ReplicaQAHit={};Module.sc13ReplicaQAHit.rawReason=0;Module.sc13ReplicaQAHit.rawBase=-1;Module.sc13ReplicaQAHit.interactiveReason=0;Module.sc13ReplicaQAHit.interactiveBase=-1;Module.sc13ReplicaQAHit.admittedCandidates=0;});
    if(hand!=1||used>=6||!v2Ready||!v2RoomMode||gWorldSector.z!=0)return -1;
    const auto actor=v2Actors.find(profile);
    if(actor==v2Actors.end()||GetSelectedMan()!=actor->second||actor->second->bTeam!=OUR_TEAM||actor->second->bLevel!=0)return -1;
    const int pixelGrid=sc13ReplicaV2Grid(x,y);
    if(pixelGrid<0||pixelGrid>=WORLD_MAX)return -1;
    ++used;
    int bottom=-1,base=-1,interactiveReason=0,rawBottom=-1,rawBase=-1,rawReason=0,admittedCandidates=0;
    const int gx=pixelGrid%WORLD_COLS,gy=pixelGrid/WORLD_COLS;
    for(int dy=-3;dy<=3;++dy)for(int dx=-3;dx<=3;++dx){
        if(gx+dx<0||gx+dx>=WORLD_COLS||gy+dy<0||gy+dy>=WORLD_ROWS)continue;
        const auto grid=static_cast<GridNo>((gy+dy)*WORLD_COLS+gx+dx);
        const auto room=GetRoom(grid);
        if(room==NO_ROOM||!v2AppliedRooms.count(room))continue;
        ++admittedCandidates;
        CoopQAOriginalInteractiveSpriteHit(grid,x,y,bottom,base,interactiveReason,rawBottom,rawBase,rawReason);
    }
    const auto admittedBase=[](int g){
        if(g<0||g>=WORLD_MAX)return false;
        const auto room=GetRoom(g);return room!=NO_ROOM&&v2AppliedRooms.count(room);
    };
    if(!admittedBase(base))base=-1;
    if(!admittedBase(rawBase))rawBase=-1;
    EM_ASM({Module.sc13ReplicaQAHit.rawReason=$0;Module.sc13ReplicaQAHit.rawBase=$1;Module.sc13ReplicaQAHit.interactiveReason=$2;Module.sc13ReplicaQAHit.interactiveBase=$3;Module.sc13ReplicaQAHit.admittedCandidates=$4;},rawReason,rawBase,interactiveReason,base,admittedCandidates);
    return base;
}
#endif

// Local base map replacement only: do not run the strategic campaign or
// acquire local enemies. The next frame will recreate authorized actors.
extern "C" EMSCRIPTEN_KEEPALIVE int sc13ReplicaV2Sector(int x,int y,int z){
    if(!v2Ready||x<1||x>16||y<1||y>16||z<0||z>3)return 0;
    const SGPSector sector(x,y,z);
    if(gWorldSector==sector)return 1;
    try{
        // Direct original map load exercises its tileset/world geometry
        // without SetCurrentWorldSector's campaign arrival/AI processing.
        return v2ReloadMap(sector)?1:0;
    }catch(...){v2Error("local sector presentation failed");return 0;}
}
