// LOCAL M0 EXPERIMENT ONLY. Enabled by SC13_M0_DIR in disposable QA.
// This is not a networking interface, production feature or actual co-op mode.
#include "GameScreen.h"
#include "CoopProofProfiles.h"
#include "CoopFinanceJournal.h"
#include "AIMMembers.h"
#include "Merc_Hiring.h"
#include "Mercs_No_Account.h"
#include "Mercs_Files.h"
#include "Mercs_Account.h"
#include "Mercs.h"
#include "MERCListingModel.h"
#include "VSurface.h"
#include "Overhead.h"
#include "RenderWorld.h"
#include "StrategicMap.h"
#include "Town_Militia.h"
#include "Assignments.h"
#include "Strategic_Movement.h"
#include "Strategic_AI.h"
#include "Strategic_Mines.h"
#include "Map_Screen_Interface_Bottom.h"
#include "Map_Screen_Interface_Map.h"
#include "Strategic_Pathing.h"
#include "Game_Events.h"
#include "Strategic_Town_Loyalty.h"
#include "Queen_Command.h"
#include "Map_Information.h"
#include "Finances.h"
#include "IMP_Compile_Character.h"
#include "Soldier_Profile.h"
#include "Soldier_Profile_Type.h"
#include "SDL3/SDL.h"
#include "Squads.h"
#include "Strategic.h"
#include "Strategic_Merc_Handler.h"
#include "Game_Event_Hook.h"
#include "Handle_UI.h"
#include "Animation_Control.h"
#include "Soldier_Control.h"
#include "Soldier_Create.h"
#include "WorldDef.h"
#include "Points.h"
#include "PathAI.h"
#include "Items.h"
#include "Handle_Items.h"
#include "World_Items.h"
#include "Exit_Grids.h"
#include "Quests.h"
#include "Facts.h"
#include "Animation_Data.h"
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <chrono>

extern ScreenID guiCurrentScreen;
extern bool M0CreateIMPsForProof(int count);

namespace {
struct M0Probe {
    std::filesystem::path dir;
    int stage = 0, frames = 0;
    unsigned seq = 0, commandSeq = 0, revision = 0;
    bool m1 = std::getenv("SC13_M1A") != nullptr;
    const int participants = []{const auto* n=std::getenv("SC13_M1A_PLAYERS");return n&&std::string(n)=="10"?10:n&&std::string(n)=="4"?4:2;}();
    std::array<ProfileID,10> selection = []{std::array<ProfileID,10> a{};a.fill(NO_PROFILE);return a;}();
    unsigned movingId=0; int movingSession=0, movingGrid=0, movingTicks=0;
    void finishCommand(unsigned id,const std::string& result) {
        std::ostringstream out; out<<id<<' '<<result<<'\n'<<controlState();file("command-response",out.str());
    }
    SOLDIERTYPE* player(int session) const { return session >= 1 && session <= participants ? FindSoldierByProfileIDOnPlayerTeam(kCoopProofProfiles[session-1]) : nullptr; }
    std::string controlState() const {
        std::ostringstream o; o << revision; for(int i=0;i<participants;++i) o << ' ' << int(selection[i]); o << ' ' << int(Soldier2ID(GetSelectedMan())) << '\n';
        for (int i=1;i<=participants;++i) {
            auto* p=player(i); if (!p) {o << "missing\n"; continue;}
            o << int(p->ubProfile) << ' ' << int(p->bInSector) << ' ' << p->sGridNo << ' ' << p->sFinalDestination << ' ' << int(p->usAnimState) << ' ' << int(p->ubDesiredHeight) << ' ' << int(p->bActionPoints) << ' ' << int(p->bLife) << '\n';
        } return o.str();
    }
    std::string replicaLast;
    unsigned replicaSequence = 0;
    void publishReplica() {
        if (!std::getenv("SC13_REPLICA_SERVER")) return;
        std::ostringstream data;
        // Experimental projection: only the known allied IMPs in the fixture.
        // Never export arbitrary soldiers, saves, hidden state or camera requests.
        for(int i=1;i<=participants;++i) {
            const auto* p=player(i);
            if(!p || !p->bInSector) continue;
            data << int(p->ubProfile) << ' ' << p->sGridNo << ' '
                 << p->dXPos << ' ' << p->dYPos << ' ' << int(p->bDirection) << ' '
                 << p->usAnimState << ' ' << p->usAniFrame << ' '
                 << int(p->ubDesiredHeight) << ' ' << int(p->bLife) << ' '
                 << int(p->bActionPoints) << '\n';
        }
        auto value=data.str();
        if(value!=replicaLast) {
            replicaLast=value;
            file("replica-state",std::to_string(++replicaSequence)+"\n"+value);
        }
    }
    std::array<std::string,10> v2Last{};
    std::array<unsigned,10> v2Revision{};
    struct Dropped {int index=-1,slot=-1;};
    std::array<Dropped,10> dropped{};
    static std::string hex(const ST::string& value) {
        static constexpr char digits[]="0123456789abcdef";
        std::string out;
        for(const unsigned char c:std::string(value.c_str())) {out+=digits[c>>4];out+=digits[c&15];}
        return out.empty()?"-":out;
    }
    void publishV2() {
        if(!std::getenv("SC13_REPLICA_V2_SERVER")) return;
        std::ostringstream audit;
        for(int i=1;i<=participants;++i) {
            const auto* own=player(i);
            if(!own||!own->bInSector) continue;
            std::ostringstream data;
            int hidden=0, contacts=0, hiddenGround=0;
            auto emit=[&](const SOLDIERTYPE& s,int owner,int id){
                const int face=owner?gMercProfiles[s.ubProfile].ubFaceIndex:0;
                data<<"A "<<id<<' '<<owner<<' '<<int(s.bTeam)<<' '<<int(s.ubBodyType)<<' '
                    <<s.sGridNo<<' '<<s.dXPos<<' '<<s.dYPos<<' '<<int(s.bDirection)<<' '
                    <<s.usAnimState<<' '<<s.usAniFrame<<' '<<int(s.ubDesiredHeight)<<' '
                    <<int(s.bLevel)<<' '<<s.inv[HANDPOS].usItem<<' '<<face<<' '
                    <<hex(owner?s.name:ST::string("Contact"))<<' '<<hex(s.HeadPal)<<' '
                    <<hex(s.PantsPal)<<' '<<hex(s.VestPal)<<' '<<hex(s.SkinPal)<<'\n';
            };
            // In this co-op same-sector slice allied appearances/positions are public.
            // Non-allies require the owner's authoritative CURRENT sight; unsupported
            // bodies/roof levels are omitted (conservative, not full fog support).
            for(int j=1;j<=participants;++j) {
                const auto* s=player(j);
                if(s&&s->bInSector&&s->sGridNo>=0&&s->sGridNo<WORLD_MAX&&s->bLife>0&&s->bLevel==0)
                    emit(*s,j,s->ubProfile);
            }
            CFOR_EACH_SOLDIER(s) {
                if(!s->bActive||!s->bInSector||s->bTeam==OUR_TEAM) continue;
                if(own->bOppList[s->ubID]!=SEEN_CURRENTLY||s->bLastRenderVisibleValue==-1||s->ubBodyType>REGFEMALE||
                    s->bLevel!=0||s->sGridNo<0||s->sGridNo>=WORLD_MAX||s->bLife<=0) {++hidden;continue;}
                emit(*s,0,1000+s->ubID);++contacts;
            }
            // Exact life/AP and inventory belong only to the authenticated owner.
            data<<"P "<<int(own->ubProfile)<<' '<<int(own->bLife)<<' '<<int(own->bActionPoints)<<'\n';
            for(int slot=0;slot<NUM_INV_SLOTS;++slot) {
                const auto& o=own->inv[slot];
                if(o.usItem&&o.ubNumberOfObjects) data<<"I "<<slot<<' '<<o.usItem<<' '<<int(o.ubNumberOfObjects)<<' '<<int(o.bStatus[0])<<'\n';
            }
            // Narrow ground visibility: revealed item at own occupied tile only.
            // Never disclose invisible/hidden/trapped objects or other tiles.
            for(size_t j=0;j<gWorldItems.size();++j) {
                const auto& wi=gWorldItems[j];
                if(!wi.fExists) continue;
                if(wi.bVisible!=VISIBLE||wi.sGridNo!=own->sGridNo||wi.ubLevel!=own->bLevel||
                    (wi.usFlags&(WORLD_ITEM_DONTRENDER|WORLD_ITEM_ARMED_BOMB))||wi.o.bTrap>0) {++hiddenGround;continue;}
                data<<"G "<<j<<' '<<wi.sGridNo<<' '<<int(wi.ubLevel)<<' '<<wi.o.usItem<<' '<<int(wi.o.ubNumberOfObjects)<<'\n';
            }
            auto value=data.str();
            if(value!=v2Last[i-1]) {v2Last[i-1]=value;auto name="v2-state-"+std::to_string(i);
                file(name.c_str(),std::to_string(++v2Revision[i-1])+" "+std::to_string(gWorldSector.x)+" "+std::to_string(gWorldSector.y)+" "+std::to_string(gWorldSector.z)+"\n"+value);}
            audit<<i<<' '<<hidden<<' '<<contacts<<' '<<hiddenGround<<'\n';
        }
        // Private proof evidence only. Never exposed by bridge.
        static std::string lastAudit;auto a=audit.str();if(a!=lastAudit){lastAudit=a;file("v2-audit",a);}
    }
    bool v2ItemCommand(SOLDIERTYPE* p,int session,const std::string& action,int dest) {
        if(!std::getenv("SC13_REPLICA_V2_SERVER")||(gTacticalStatus.uiFlags&INCOMBAT)||p->bLevel!=0) return false;
        auto& pending=dropped[session-1];
        if(action=="drop") {
            if(pending.index>=0||dest<BIGPOCK1POS||dest>=NUM_INV_SLOTS) return false;
            auto& o=p->inv[dest];
            if(!o.usItem||o.ubNumberOfObjects!=1||o.bTrap>0) return false;
            OBJECTTYPE copy=o;
            const auto index=AddItemToPool(p->sGridNo,&copy,VISIBLE,p->bLevel,0,-1);
            if(index<0) return false;
            pending={index,dest};DeleteObj(&o);return true;
        }
        if(action=="pickup") {
            if(dest!=pending.index||dest<0||size_t(dest)>=gWorldItems.size()||pending.slot<BIGPOCK1POS||p->inv[pending.slot].usItem) return false;
            auto& wi=gWorldItems[dest];
            if(!wi.fExists||wi.bVisible!=VISIBLE||wi.sGridNo!=p->sGridNo||wi.ubLevel!=p->bLevel||wi.o.ubNumberOfObjects!=1) return false;
            OBJECTTYPE copy=wi.o;
            if(!PlaceObject(p,pending.slot,&copy)) return false;
            RemoveItemFromPool(wi);pending={};return true;
        }
        return false;
    }
    bool setupM1() {
        // Test fixture only: use actual strategic squad and insertion routines on the two persisted IMPs.
        for (int i=1;i<=participants;++i) {
            auto* p=player(i); if(!p || !p->bActive) return false;
            p->sSector=gWorldSector; p->ubStrategicInsertionCode=INSERTION_CODE_CENTER;
            if(!AddCharacterToSquad(p, i-1)) return false;
            if(!p->bInSector) UpdateMercInSector(*p,gWorldSector);
            if(!p->bInSector || p->sGridNo<0 || p->sGridNo>=WORLD_MAX) return false;
        }
        for(int i=1;i<=participants;++i) for(int j=i+1;j<=participants;++j) if(player(i)->sGridNo==player(j)->sGridNo) return false;
        return true;
    }
    void command() {
        unsigned id=0; int session=0, profile=0, dest=-1; std::string action;
        {std::ifstream in(dir/"command"); if(!(in>>id>>session>>profile>>action)) {file("error","invalid command\n");return;} if(action=="walk"||action=="drop"||action=="pickup") in>>dest;}
        std::filesystem::remove(dir/"command");
        std::string result="forbidden";
        auto* p=player(session); auto* original=GetSelectedMan();
        if(id<=commandSeq) result="stale";
        else {
            commandSeq=id;
            if(p && profile==p->ubProfile && p->bActive && p->bInSector && p->bLife>=OKLIFE) {
                if(action=="select") {
                    SetSelectedMan(p); selection[session-1]=GetSelectedMan()->ubProfile;
                    SetSelectedMan(original); result="selected";
                } else if(selection[session-1]==p->ubProfile && (action=="drop"||action=="pickup")) {
                    if(v2ItemCommand(p,session,action,dest)){++revision;result=action=="drop"?"dropped":"picked";} else result="not-applied";
                } else if(selection[session-1]==p->ubProfile && (action=="crouch" || action=="stand")) {
                    auto old=p->usAnimState; auto height=action=="crouch" ? ANIM_CROUCH : ANIM_STAND;
                    SetSelectedMan(p); UIHandleSoldierStanceChange(p,height); SetSelectedMan(original);
                    if(p->usAnimState!=old && p->ubDesiredHeight==height) {++revision;result="applied";} else result="not-applied";
                } else if(selection[session-1]==p->ubProfile && action=="walk") {
                    result="invalid-destination";
                    if(dest>=0 && dest<WORLD_MAX && dest!=p->sGridNo && NewOKDestination(p,dest,TRUE,p->bLevel) && FindBestPath(p,dest,p->bLevel,WALKING,NO_COPYROUTE,0)>0) {
                        SetSelectedMan(p); EVENT_GetNewSoldierPath(p,dest,WALKING); SetSelectedMan(original);
                        if(p->sFinalDestination==dest) {movingId=id;movingSession=session;movingGrid=dest;movingTicks=0;return;}
                        result="path-not-applied";
                    }
                }
            }
        }
        finishCommand(id,result);
    }
    INT16 centerX = 0, centerY = 0;
    explicit M0Probe(const char* root) : dir(root ? root : "") {}
    std::string fingerprint() const {
        std::ostringstream s;
        s << guiGameCycleCounter << ':' << GetWorldTotalSeconds() << ':' << GetCurrentBalance()
          << ':' << int(gTacticalStatus.ubCurrentTeam) << ':' << int(gWorldSector.x) << ':' << int(gWorldSector.y) << ':' << int(gWorldSector.z)
          << ':' << int(Soldier2ID(GetSelectedMan()));
        CFOR_EACH_SOLDIER(merc) {
            s << ';' << int(merc->ubID) << ',' << int(merc->ubProfile) << ',' << int(merc->bInSector)
              << ',' << merc->sGridNo << ',' << int(merc->bLife) << ',' << int(merc->bActionPoints) << ',' << int(merc->bAgility);
        }
        return s.str();
    }
    void file(const char* name, const std::string& value) {
        auto temp=dir/(std::string(name)+".tmp");
        { std::ofstream out(temp); out << value; }
        std::filesystem::rename(temp,dir/name);
    }
    bool tick() {
        if(dir.empty()) return false;
        if (stage == 0 && guiCurrentScreen == MAINMENU_SCREEN) {
            if(++frames < 10) return false;
            LoadSavedGame(std::getenv("SC13_M0_RELOAD") ? "M0WithIMP" : "M0Fixture");
            SetPendingNewScreen(guiScreenToGotoAfterLoadingSavedGame);
            stage=1;frames=0;file("loaded","fixture loaded\n");
            return false;
        }
        if(stage==1&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&std::getenv("SC13_M3_QA_HOSTILES_INVARIANT")){
            // Disposable read-only invariant check. Never expose enemy
            // identities, coordinates, exact counts or private state.
            // No gameplay command, save, fact or other mutation is issued.
            if(++frames<30)return false;
            std::ostringstream result;
            result<<"hostile="<<int(gTacticalStatus.fEnemyInSector)
                  <<" loaded="<<int(NumEnemyInSector()>0)
                  <<" capable="<<int(NumCapableEnemyInSector()>0)
                  <<" strategic="<<int(NumHostilesInSector(gWorldSector)>0)
                  <<" round="<<int(bool(gTacticalStatus.uiFlags&INCOMBAT))<<'\n';
            file("hostiles-invariant",result.str());requestGameExit();return true;
        }
        if(stage==1&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&std::getenv("SC13_M2_NPC_INSPECT")){
            if(++frames<30)return false;
            std::ostringstream result;result<<"world "<<GetWorldTotalSeconds()<<" sector "<<gWorldSector.x<<' '<<gWorldSector.y<<' '<<int(gWorldSector.z)<<" quest "<<int(gubQuest[QUEST_DELIVER_LETTER])<<" delivered "<<int(CheckFact(FACT_LETTER_DELIVERED,0))<<" read "<<int(CheckFact(FACT_MIGUEL_READ_LETTER,0))<<'\n';
            for(auto id:{FATIMA,MIGUEL,DIMITRI,CARLOS,PACOS}){const auto& p=GetProfile(id);auto* s=FindSoldierByProfileID(id);
                result<<int(id)<<' '<<p.sSector.x<<' '<<p.sSector.y<<' '<<int(p.sSector.z)<<' '<<int(p.bMercStatus);
                if(s)result<<" loaded "<<int(s->bInSector)<<' '<<s->sGridNo<<' '<<int(s->ubQuoteActionID)<<' '<<int(s->bAction)<<' '<<int(s->bNextAction)<<' '<<int(s->ubQuoteRecord);
                result<<'\n';}
            file("original-quest-state",result.str());
            // Disposable diagnostic only: numeric original script conditions,
            // no dialogue text or state mutation, never available to clients.
            if(std::getenv("SC13_M2_NPC_SCRIPT_INSPECT")){
                std::ostringstream records,details;
                details<<"omerta "<<int(CheckFact(FACT_OMERTA_LIBERATED,0))<<" first-battle-won "<<int(CheckFact(FACT_FIRST_BATTLE_WON,0))<<'\n';
                for(auto id:{FATIMA,DIMITRI,MIGUEL,CARLOS,PACOS,IRA})if(const auto* script=GCM->getScriptRecords(id)){
                    const auto& p=GetProfile(id);details<<int(id)<<" misc3 "<<int(p.ubMiscFlags3)<<" quote "<<int(p.ubQuoteActionID)<<' '<<int(p.ubQuoteRecord)<<" insert "<<int(p.fUseProfileInsertionInfo)<<" doneTraversalUnused "<<int(NPCHasUnusedRecordWithGivenApproach(id,APPROACH_DONE_TRAVERSAL))<<'\n';
                    for(int i=0;i<NUM_NPC_QUOTE_RECORDS;++i){const auto& r=script[i];
                        records<<int(id)<<' '<<i<<' '<<r.fFlags<<' '<<int(r.ubQuest)<<' '<<r.usFactMustBeTrue<<' '<<r.usFactMustBeFalse<<' '<<int(r.ubApproachRequired)<<' '<<int(r.ubOpinionRequired)<<' '<<r.sRequiredGridno<<' '<<r.sActionData<<' '<<r.usGoToGridno<<' '<<int(r.ubTriggerNPC)<<' '<<int(r.ubTriggerNPCRec)<<' '<<r.usSetFactTrue<<'\n';}
                }
                file("original-npc-records",records.str());file("original-npc-diagnostic",details.str());
            }
            requestGameExit();return true;
        }
        if(stage==1&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&std::getenv("SC13_M2_EXIT_INSPECT")){
            if(++frames<30)return false;
            std::ostringstream result;result<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<'\n';
            for(int grid=0;grid<WORLD_MAX;++grid){EXITGRID e{};if(GetExitGrid(grid,&e))result<<grid<<' '<<e.ubGotoSector.x<<' '<<e.ubGotoSector.y<<' '<<int(e.ubGotoSector.z)<<' '<<e.usGridNo<<' '<<NumHostilesInSector(e.ubGotoSector)<<'\n';}
            file("original-exits",result.str());requestGameExit();return true;
        }
        if(stage==1 && guiCurrentScreen==MAP_SCREEN) {
            if(++frames<20) return false;
            if(std::getenv("SC13_M3_AUTO_FIXTURE")){
                // Synthetic test setup only: enemy mobile group follows the
                // actual original strategic path into a friendly sector with
                // both stationary IMPs. Original PBI decides availability.
                const bool queue=std::getenv("SC13_M3_AUTO_QUEUE_FIXTURE")!=nullptr;
                const SGPSector origin(13,2,0), enemyOrigin(14,2,0), second(13,3,0), enemySecond(14,3,0);
                auto* a=FindSoldierByProfileIDOnPlayerTeam(51);auto* b=FindSoldierByProfileIDOnPlayerTeam(52);
                if(!a||!b||a->sSector!=origin||b->sSector!=origin||GetCurrentBalance()!=39000||PauseStateLocked()||
                   !GetSoldierGroup(*a)||!GetSoldierGroup(*b)||GetSoldierGroup(*a)->fBetweenSectors||GetSoldierGroup(*b)->fBetweenSectors||
                   StrategicMap[origin.AsStrategicIndex()].fEnemyControlled||NumHostilesInSector(origin)!=0){file("error","invalid auto fixture base\n");requestGameExit();return true;}
                auto* g=CreateNewEnemyGroupDepartingFromSector(enemyOrigin.AsByte(),0,1,0);
                if(!g){file("error","original enemy group fixture failed\n");requestGameExit();return true;}
                g->ubMoveType=ONE_WAY;g->pEnemyGroup->ubIntention=PURSUIT;
                if(!MoveGroupFromSectorToSector(*g,enemyOrigin,origin)||!g->fBetweenSectors||g->ubNext!=origin){file("error","original enemy arrival route failed\n");requestGameExit();return true;}
                auto* g2=g;uint32_t eta=g->uiArrivalTime;
                if(queue){
                    if(StrategicMap[second.AsStrategicIndex()].fEnemyControlled||NumHostilesInSector(second)!=0){file("error","second original friendly sector invalid\n");requestGameExit();return true;}
                    SetGroupSectorValue(second,*GetSoldierGroup(*b));
                    // Synthetic initial defenders for the two disposable
                    // scenarios, actual original battle calculates outcome.
                    for(const auto& sector:{origin,second})SectorInfo[sector.AsByte()].ubNumberOfCivsAtLevel[REGULAR_MILITIA]=4;
                    g2=CreateNewEnemyGroupDepartingFromSector(enemySecond.AsByte(),0,1,0);
                    if(!g2||g2->ubGroupID<=g->ubGroupID){file("error","second original enemy group failed\n");requestGameExit();return true;}
                    g2->ubMoveType=ONE_WAY;g2->pEnemyGroup->ubIntention=PURSUIT;
                    if(!MoveGroupFromSectorToSector(*g2,enemySecond,second)||!g2->fBetweenSectors||g2->ubNext!=second){file("error","second original enemy route failed\n");requestGameExit();return true;}
                    eta=std::max(g->uiArrivalTime,g2->uiArrivalTime);
                    for(auto* q:{g,g2}){DeleteStrategicEvent(EVENT_GROUP_ARRIVAL,q->ubGroupID);DeleteStrategicEvent(EVENT_GROUP_ABOUT_TO_ARRIVE,q->ubGroupID);q->setArrivalTime(eta);}
                    for(auto* q:{g2,g})if(!AddStrategicEvent(EVENT_GROUP_ARRIVAL,eta,q->ubGroupID)){file("error","original paired enemy event failed\n");requestGameExit();return true;}
                }
                PauseGame();StopTimeCompression();guiPreviousOptionScreen=MAP_SCREEN;
                if(!SaveGame(queue?"M3AutoQueueFixture":"M3AutoFixture","Private original mobile encounter QA")){file("error","auto fixture save failed\n");requestGameExit();return true;}
                std::ostringstream result;result<<int(g->ubGroupID)<<' '<<int(g2->ubGroupID)<<' '<<eta*60<<'\n';
                file("auto-fixture",result.str());requestGameExit();return true;
            }
            if(std::getenv("SC13_M2_ENCOUNTER_FIXTURE")){
                // Explicit QA: two actual routes leaving the controlled
                // B13 fixture, two synthetic hostile destinations, equal
                // original group arrival timestamp posted in reverse order.
                const bool garrison=std::getenv("SC13_M3_GARRISON_FIXTURE")!=nullptr;
                const SGPSector origin(13,2,0), first=garrison?SGPSector(13,3,0):SGPSector(14,2,0), second=(garrison||std::getenv("SC13_M3_SAME_SECTOR_FIXTURE"))?first:SGPSector(13,3,0);
                auto* a=FindSoldierByProfileIDOnPlayerTeam(51);auto* b=FindSoldierByProfileIDOnPlayerTeam(52);
                if(!a||!b||a->sSector!=origin||b->sSector!=origin||GetCurrentBalance()!=39000||PauseStateLocked()){
                    file("error","invalid encounter fixture base\n");requestGameExit();return true;
                }
                std::array<GROUP*,2> groups{GetSoldierGroup(*a),GetSoldierGroup(*b)};
                if(!groups[0]||!groups[1]||groups[0]->ubGroupID>=groups[1]->ubGroupID){file("error","encounter group order\n");requestGameExit();return true;}
                for(const auto& sector:{first,second}){
                    auto& si=SectorInfo[sector.AsByte()];
                    si.ubNumAdmins=2;si.ubNumTroops=si.ubNumElites=si.ubNumCreatures=0;
                    si.ubAdminsInBattle=si.ubTroopsInBattle=si.ubElitesInBattle=si.ubCreaturesInBattle=0;
                    StrategicMap[sector.AsStrategicIndex()].fEnemyControlled=TRUE;
                }
                if(garrison&&NumStationaryEnemiesInSector(first)==0){file("error","original sector not classified as stationary garrison\n");requestGameExit();return true;}
                for(int i=0;i<2;++i){
                    auto* actor=i?b:a;const auto dest=i?second:first;
                    PlotPathForCharacter(*actor,dest,false);
                    if(GetLengthOfMercPath(actor)<2){file("error","encounter original route failed\n");requestGameExit();return true;}
                    RebuildWayPointsForGroupPath(actor->pMercPath,*groups[i]);
                    if(!groups[i]->fBetweenSectors||groups[i]->ubNext!=dest){file("error","encounter original route not travelling\n");requestGameExit();return true;}
                }
                const auto eta=std::max(groups[0]->uiArrivalTime,groups[1]->uiArrivalTime);
                for(auto* g:groups){DeleteStrategicEvent(EVENT_GROUP_ARRIVAL,g->ubGroupID);DeleteStrategicEvent(EVENT_GROUP_ABOUT_TO_ARRIVE,g->ubGroupID);g->setArrivalTime(eta);}
                for(int i=1;i>=0;--i){
                    auto* g=groups[i];
                    if(!AddStrategicEvent(EVENT_GROUP_ARRIVAL,eta,g->ubGroupID)){file("error","encounter actual event schedule failed\n");requestGameExit();return true;}
                    if(eta>GetWorldTotalMin()+5)AddStrategicEvent(EVENT_GROUP_ABOUT_TO_ARRIVE,eta-5,g->ubGroupID);
                }
                PauseGame();StopTimeCompression();guiPreviousOptionScreen=MAP_SCREEN;
                if(!SaveGame("M2EncounterFixture","Private test of simultaneous original encounter events")){file("error","encounter fixture save failed\n");requestGameExit();return true;}
                std::ostringstream result;result<<int(groups[0]->ubGroupID)<<' '<<int(groups[1]->ubGroupID)<<' '<<eta*60<<'\n';
                file("encounter-fixture",result.str());requestGameExit();return true;
            }
            if(std::getenv("SC13_M2_MINE_FIXTURE")){
                // Explicit isolated QA of genuine scheduled mine production.
                // This simulates the prior conquest and agreement ONLY in
                // the test fixture, never in the original campaign.
                if(GetCurrentBalance()!=39000||PlayerControlsMine(MINE_DRASSEN)||GetWorldTotalSeconds()>=118800){
                    file("error","invalid synthetic mine fixture base\n");requestGameExit();return true;
                }
                const SGPSector entrance=SGPSector::FromStrategicIndex(GetMineSectorForTown(DRASSEN));
                if(!entrance.IsValid()||entrance.z!=0){file("error","invalid original mine location\n");requestGameExit();return true;}
                auto& si=SectorInfo[entrance.AsByte()];
                si.ubNumAdmins=si.ubNumTroops=si.ubNumElites=si.ubNumCreatures=0;
                si.ubAdminsInBattle=si.ubTroopsInBattle=si.ubElitesInBattle=si.ubCreaturesInBattle=0;
                StrategicMap[entrance.AsStrategicIndex()].fEnemyControlled=FALSE;
                SetTownLoyalty(DRASSEN,60);
                auto* first=FindSoldierByProfileIDOnPlayerTeam(51);auto* second=FindSoldierByProfileIDOnPlayerTeam(52);
                if(!first||!second||!first->ubGroupID||!second->ubGroupID){file("error","mine fixture groups missing\n");requestGameExit();return true;}
                SetGroupSectorValue(entrance,*GetGroup(first->ubGroupID));
                SetGroupSectorValue(entrance,*GetGroup(second->ubGroupID));
                // Original entry initializes the actual first head miner
                // placement. No invented bTown or NPC profile.
                SetCurrentWorldSector(entrance);stage=6;frames=0;return false;
            }
            if(std::getenv("SC13_M2_SECTOR_FIXTURE")){
                auto* a=FindSoldierByProfileIDOnPlayerTeam(51);auto* b=FindSoldierByProfileIDOnPlayerTeam(52);
                const bool vertical=std::getenv("SC13_M2_EXIT_GRID_FIXTURE")!=nullptr;
                const SGPSector sector=vertical?SGPSector(13,4,0):SGPSector(13,2,0);
                if(vertical&&a&&b&&a->sSector==SGPSector(13,2,0)&&b->sSector==a->sSector&&GetCurrentBalance()==39000){
                    for(auto* s:{a,b}){auto* g=GetSoldierGroup(*s);if(!g){file("error","QA original group missing\n");requestGameExit();return true;}ClearMercPathsAndWaypointsForAllInGroup(*g);SetGroupSectorValue(sector,*g);s->ubStrategicInsertionCode=INSERTION_CODE_CENTER;}
                }
                if(!a||!b||a->sSector!=sector||b->sSector!=sector||NumHostilesInSector(sector)!=0||
                   GetCurrentBalance()!=39000||!CanGoToTacticalInSector(sector)){
                    file("error","invalid synthetic sector fixture base\n");requestGameExit();return true;
                }
                SetCurrentWorldSector(sector);stage=5;frames=0;return false;
            }
            if(std::getenv("SC13_M2_MERC_MAP_FIXTURE")){
                if(NumberOfMercsOnPlayerTeam()!=2||GetCurrentBalance()!=39000||
                    !FindSoldierByProfileIDOnPlayerTeam(51)||!FindSoldierByProfileIDOnPlayerTeam(52)){
                    file("error","invalid MERC map QA fixture\n");requestGameExit();return true;
                }
                SetBookMark(MERC_BOOKMARK);
                if(!CoopMercOpenAccount()||!CoopMercHire(40)||!CoopMercHire(41)||GetCurrentBalance()!=39000||
                   CoopMercBill(40)!=200||CoopMercBill(41)!=150){
                    file("error","original MERC map recruitment failed\n");requestGameExit();return true;
                }
                if(std::getenv("SC13_M2_PARALLEL_TEAM_FIXTURE")){
                    // Explicit isolated QA only. The source is the verified
                    // B13/C13 split-sector map; place the original MERC hires
                    // into their own IMP squads with original squad routines.
                    // Synthetic placement, NOT a natural arrival or travel proof.
                    for(int i=0;i<2;++i){
                        auto* imp=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(51+i));
                        auto* merc=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(40+i));
                        const SGPSector sector(13,2+i,0);
                        if(!imp||!merc||imp->sSector!=sector||imp->fBetweenSectors||imp->bAssignment<0||imp->bAssignment>=ON_DUTY||
                           merc->bAssignment!=IN_TRANSIT||NumHostilesInSector(sector)!=0||PauseStateLocked()||(gTacticalStatus.uiFlags&INCOMBAT)){
                            file("error","invalid parallel team fixture preconditions\n");requestGameExit();return true;
                        }
                        DeleteStrategicEvent(EVENT_DELAYED_HIRING_OF_MERC,merc->ubID);
                        merc->sSector=sector;merc->ubStrategicInsertionCode=INSERTION_CODE_CENTER;
                        if(!AddCharacterToSquad(merc,imp->bAssignment)||merc->sSector!=sector||merc->fBetweenSectors||merc->bAssignment!=imp->bAssignment||merc->ubGroupID!=imp->ubGroupID||
                           GetCurrentBalance()!=39000||CoopMercBill(40)!=200||CoopMercBill(41)!=150){
                            file("error","parallel team fixture original squad placement failed\n");requestGameExit();return true;
                        }
                    }
                    PauseGame();StopTimeCompression();guiPreviousOptionScreen=MAP_SCREEN;
                    if(!SaveGame("M2ParallelTeamFixture","Private M2 QA original MERC hires in separate squads")){
                        file("error","parallel team fixture save failed\n");requestGameExit();return true;
                    }
                    file("parallel-team-fixture","40 51 B13 41 52 C13 39000 200 150\n");requestGameExit();return true;
                }
                guiPreviousOptionScreen=MAP_SCREEN;
                if(!SaveGame("M2MercMapFixture","Private M2 QA MERC credit on strategic map")){
                    file("error","MERC map fixture save failed\n");requestGameExit();return true;
                }
                file("merc-map-fixture","40 200 41 150 39000\n");requestGameExit();return true;
            }
            if(std::getenv("SC13_M2_DEATH_FIXTURE")){
                // Explicit isolated QA only. The cause of death is synthetic;
                // all original strategic death effects and save code are real.
                auto* p=FindSoldierByProfileIDOnPlayerTeam(51);
                auto* other=FindSoldierByProfileIDOnPlayerTeam(52);
                if(!p||!other||p->bLife<=0||other->bLife<=0||GetCurrentBalance()!=39000||NumberOfMercsOnPlayerTeam()!=2){
                    file("error","observer fixture preconditions failed\n");requestGameExit();return true;
                }
                const bool hireSurvivor=std::string(std::getenv("SC13_M2_DEATH_FIXTURE"))=="aim";
                int total=0;SOLDIERTYPE* hired=nullptr;
                if(hireSurvivor){
                    total=AimContractPrice(1,1,true);
                    if(total<=0||!AimCoopAvailable(1)||!CoopFinanceJournal::begin(GetCurrentBalance())||
                        AimHireContract(1,1,true,total)!=MERC_HIRE_OK||
                        !(hired=FindSoldierByProfileIDOnPlayerTeam(1))||hired->bLife<=0||
                        GetCurrentBalance()!=39000-total||!CoopFinanceJournal::publish(dir/"observer-hire.finance",GetCurrentBalance())){
                        file("error","observer AIM hire failed\n");requestGameExit();return true;
                    }
                    std::ostringstream result;
                    result<<int(hired->ubProfile)<<' '<<total<<' '<<int(hired->usMedicalDeposit)<<' '<<hired->iEndofContractTime<<' '<<GetCurrentBalance()<<'\n';
                    file("observer-hire",result.str());
                }
                p->bLife=0;
                StrategicHandlePlayerTeamMercDeath(*p);
                if(GetProfile(51).bMercStatus!=MERC_IS_DEAD||p->bAssignment!=ASSIGNMENT_DEAD||other->bLife<=0||GetCurrentBalance()!=39000-total){
                    file("error","original strategic death failed\n");requestGameExit();return true;
                }
                guiPreviousOptionScreen=MAP_SCREEN;
                if(!SaveGame(hireSurvivor?"M2ImpDeadAimAlive":"M2ObserverFixture","Private synthetic M2 QA original strategic death")){
                    file("error","observer fixture save failed\n");requestGameExit();return true;
                }
                file("observer-fixture",hireSurvivor?"51 dead 52 alive AIM alive\n":"51 dead 52 alive 39000\n");requestGameExit();return true;
            }
            bool create = std::getenv("SC13_M0_CREATE_IMP") != nullptr;
            bool reload = std::getenv("SC13_M0_RELOAD") != nullptr;
            if(create || reload) {
                if(create && !M0CreateIMPsForProof(participants)) {file("error","IMP creation failed\n");requestGameExit();return true;}
                std::ostringstream result; result<<"count="<<int(GetNumberOfIMPCharactersCreated())<<" balance="<<GetCurrentBalance()<<'\n';
                CFOR_EACH_IN_TEAM(merc,OUR_TEAM) {
                    const auto& p=gMercProfiles[merc->ubProfile];
                    result<<int(merc->ubID)<<','<<int(merc->ubProfile)<<','<<p.zNickname.c_str()<<','<<int(merc->bAgility)<<','<<int(merc->bAssignment)<<'\n';
                }
                if(create) guiPreviousOptionScreen=MAP_SCREEN; // SaveGame records the screen before the save dialog.
                if(create && !SaveGame("M0WithIMP","M0 isolated proof")) {file("error","save failed\n");requestGameExit();return true;}
                file("imp-result",result.str());requestGameExit();return true;
            }
            if(!gfWorldLoaded) SetCurrentWorldSector(SGPSector(9,1));
            EnterTacticalScreen();
            stage=2; frames=0; return false;
        }
        // A separate, explicitly synthetic QA save to exercise a REAL
        // militia payment without first playing a whole campaign. Never
        // enabled by the cooperative service or the final campaign run.
        if(stage==6&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded){
            if(++frames<30||!CanGameBeSaved())return false;
            ProfileID head=NO_PROFILE;
            for(auto id:{FRED,MATT,OSWALD,CALVIN,CARL})if(GetProfile(id).bTown==DRASSEN){head=static_cast<ProfileID>(id);break;}
            if(head==NO_PROFILE){file("error","original mine head miner not placed\n");requestGameExit();return true;}
            PlayerSpokeToHeadMiner(head);
            if(!PlayerControlsMine(MINE_DRASSEN)||PredictDailyIncomeFromAMine(MINE_DRASSEN)==0||GetCurrentBalance()!=39000){
                file("error","mine fixture no original production after entry\n");requestGameExit();return true;
            }
            LeaveTacticalScreen(MAP_SCREEN);stage=7;frames=0;return false;
        }
        if(stage==7&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen){
            if(++frames<20||PauseStateLocked()||!CanGameBeSaved())return false;
            PauseGame();StopTimeCompression();guiPreviousOptionScreen=MAP_SCREEN;
            if(!SaveGame("M2MineFixture","Private original scheduled mine income QA")){
                file("error","mine fixture save failed\n");requestGameExit();return true;
            }
            file("mine-fixture",std::to_string(PredictDailyIncomeFromAMine(MINE_DRASSEN))+"\n");requestGameExit();return true;
        }
        if(stage==5&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded){
            if(++frames<30)return false;
            auto* a=FindSoldierByProfileIDOnPlayerTeam(51);auto* b=FindSoldierByProfileIDOnPlayerTeam(52);
            const bool vertical=std::getenv("SC13_M2_EXIT_GRID_FIXTURE")!=nullptr;
            const SGPSector target=vertical?SGPSector(13,4,0):SGPSector(13,2,0);
            if(!a||!b||!a->bInSector||!b->bInSector||gWorldSector!=target||GetCurrentBalance()!=39000){
                file("error","original loaded sector fixture invalid\n");requestGameExit();return true;
            }
            guiPreviousOptionScreen=GAME_SCREEN;
            if(vertical){
                // Confirm a real authored connection into the original Drassen mine.
                bool found=false;for(int grid=0;grid<WORLD_MAX;++grid){EXITGRID e{};if(GetExitGrid(grid,&e)&&e.ubGotoSector==SGPSector(13,4,1)&&NumHostilesInSector(e.ubGotoSector)==0){found=true;break;}}
                if(!found){file("error","original D13 mine exit not found\n");requestGameExit();return true;}
            }
            if(!SaveGame(vertical?"M2ExitGridFixture":"M2SectorFixture",vertical?"Private original D13 mine exit-grid QA":"Private original B13 map QA")){
                file("error","sector fixture save failed\n");requestGameExit();return true;
            }
            file("sector-fixture",vertical?"D13 51 52 39000\n":"B13 51 52 39000\n");requestGameExit();return true;
        }
        if(stage==4&&guiCurrentScreen==MAP_SCREEN){
            if(++frames<20)return false;
            auto* p=FindSoldierByProfileIDOnPlayerTeam(51);
            if(!p||!CoopMilitiaTrainingEligible(*p,p->sSector)){file("error","militia fixture ineligible\n");requestGameExit();return true;}
            guiPreviousOptionScreen=MAP_SCREEN;
            if(std::getenv("SC13_M2_MOVE_FIXTURE")){
                // Explicit isolated strategic travel QA only: adjacent
                // destinations controlled and free of initial occupants.
                for(const auto& sector:{SGPSector(14,2,0),SGPSector(13,3,0)}){
                    auto& si=SectorInfo[sector.AsByte()];
                    si.ubNumAdmins=si.ubNumTroops=si.ubNumElites=si.ubNumCreatures=0;
                    si.ubAdminsInBattle=si.ubTroopsInBattle=si.ubElitesInBattle=si.ubCreaturesInBattle=0;
                    StrategicMap[sector.AsStrategicIndex()].fEnemyControlled=FALSE;
                }
                // M0 tactical fixture was constructed before the original
                // opening UI completed. For this deliberately synthetic map
                // starting point only, normalize an orphaned tactical/heli
                // lock. Never unlock a real cooperative campaign or dialogue.
                const auto lockReason=PauseStateLocked()?guiLockPauseStateLastReasonId:0;
                if(lockReason!=0){
                    if(lockReason!=LOCK_PAUSE_LOCKUI_MODE&&lockReason!=LOCK_PAUSE_LOCKOURTURN_UI_MODE&&lockReason!=LOCK_PAUSE_START_HELI){
                        file("error","unexpected QA map pause lock "+std::to_string(lockReason)+"\n");requestGameExit();return true;
                    }
                    UnLockPauseState();
                }
                PauseGame();StopTimeCompression();
                file("move-fixture-lock",std::to_string(lockReason)+"\n");
                if(!SaveGame("M2MoveFixture","Private synthetic M2 safe travel QA")){
                    file("error","move fixture save failed\n");requestGameExit();return true;
                }
                file("move-fixture","B13 B14 C13 39000\n");requestGameExit();return true;
            }
            if(!SaveGame("M2MilitiaFixture","Private synthetic M2 militia QA before payment")){
                file("error","militia fixture save failed\n");requestGameExit();return true;
            }
            const auto before=GetCurrentBalance();const auto sector=p->sSector;
            if(!CoopFinanceJournal::begin(before)){file("error","militia finance capture failed\n");requestGameExit();return true;}
            const bool applied=CoopStartMilitiaTraining(*p,sector,MILITIA_TRAINING_COST);
            if(!applied||p->bAssignment!=TRAIN_TOWN||!SectorInfo[sector.AsByte()].fMilitiaTrainingPaid||
                GetCurrentBalance()!=before-MILITIA_TRAINING_COST||CoopStartMilitiaTraining(*p,sector,MILITIA_TRAINING_COST)||
                GetCurrentBalance()!=before-MILITIA_TRAINING_COST){
                file("error","original militia payment invariant failed\n");requestGameExit();return true;
            }
            if(!SaveGame("M2MilitiaPaid","Private synthetic M2 militia QA after original payment")){
                file("error","militia paid save failed\n");requestGameExit();return true;
            }
            if(!CoopFinanceJournal::publish(dir/"militia-finance.journal",GetCurrentBalance())){
                file("error","militia receipt failed\n");requestGameExit();return true;
            }
            std::ostringstream result;result<<int(p->ubProfile)<<' '<<int(sector.x)<<' '<<int(sector.y)<<' '<<before<<' '<<GetCurrentBalance()<<' '<<MILITIA_TRAINING_COST<<'\n';
            file("militia-result",result.str());requestGameExit();return true;
        }
        if((stage==1 || stage==2) && guiCurrentScreen==GAME_SCREEN && gfWorldLoaded) {
            if(++frames<20) return false;
            if(std::getenv("SC13_M2_MULTI_FIXTURE")){
                // Explicit isolated presentation fixture: use real contract
                // hires, then synthetic tactical placement using original
                // squad and insertion routines (not natural arrival).
                if(NumberOfMercsOnPlayerTeam()!=2||GetCurrentBalance()!=39000||gWorldSector!=SGPSector(9,1,0)||
                   !FindSoldierByProfileIDOnPlayerTeam(51)||!FindSoldierByProfileIDOnPlayerTeam(52)){
                    file("error","invalid multi tactical fixture base\n");requestGameExit();return true;
                }
                SetBookMark(MERC_BOOKMARK);
                if(!CoopMercOpenAccount()||!CoopMercHire(40)||!CoopMercHire(41)||GetCurrentBalance()!=39000||
                   CoopMercBill(40)!=200||CoopMercBill(41)!=150){
                    file("error","multi tactical original hires failed\n");requestGameExit();return true;
                }
                for(int i=0;i<2;++i){
                    auto* s=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(40+i));
                    if(!s||s->bAssignment!=IN_TRANSIT){file("error","multi fixture arrival state\n");requestGameExit();return true;}
                    DeleteStrategicEvent(EVENT_DELAYED_HIRING_OF_MERC,s->ubID);
                    s->sSector=gWorldSector;s->ubStrategicInsertionCode=INSERTION_CODE_CENTER;
                    if(!AddCharacterToSquad(s,i)){file("error","multi fixture squad insertion\n");requestGameExit();return true;}
                    if(!s->bInSector)UpdateMercInSector(*s,gWorldSector);
                    if(!s->bInSector||s->sGridNo<0||s->sGridNo>=WORLD_MAX){file("error","multi fixture tactical insertion\n");requestGameExit();return true;}
                }
                if(std::getenv("SC13_M2_MULTI_SAFE_FIXTURE")){
                    // Designated synthetic noncombat QA ONLY: the original
                    // A9 starting campaign is not considered safe by this.
                    auto& si=SectorInfo[gWorldSector.AsByte()];
                    si.ubNumAdmins=si.ubNumTroops=si.ubNumElites=si.ubNumCreatures=0;
                    si.ubAdminsInBattle=si.ubTroopsInBattle=si.ubElitesInBattle=si.ubCreaturesInBattle=0;
                    StrategicMap[gWorldSector.AsStrategicIndex()].fEnemyControlled=FALSE;
                    // Remove orphan mobile enemy groups only in this test
                    // fixture. No campaign session enables SC13_M0_DIR.
                    FOR_EACH_GROUP_SAFE(i){
                        GROUP& g=*i;
                        if(!g.fPlayer&&!g.fVehicle&&g.ubSector==gWorldSector){RemoveGroupFromStrategicAILists(g);RemoveGroup(g);}
                    }
                    // Explicit synthetic QA scene, not a played conquest:
                    // remove loaded opposing actors via original teardown.
                    std::vector<SOLDIERTYPE*> opponents;
                    FOR_EACH_SOLDIER(s)if(s->bActive&&s->bInSector&&(s->bTeam==ENEMY_TEAM||s->bTeam==CREATURE_TEAM))opponents.push_back(s);
                    for(auto* s:opponents)TacticalRemoveSoldier(*s);
                    if(NumHostilesInSector(gWorldSector)!=0){
                        file("error","safe fixture still has strategic hostiles\n");requestGameExit();return true;
                    }
                    // Old M0 scene can retain an orphan tactical status even
                    // with no opponents. Normalize only this synthetic scene.
                    gTacticalStatus.fEnemyInSector=FALSE;
                    if(gTacticalStatus.uiFlags&INCOMBAT)ExitCombatMode();

                }
                if(std::getenv("SC13_M2_MONEY_FIXTURE")){
                    // Synthetic physical cash pile only, no wallet deposit or time changes.
                    if(!std::getenv("SC13_M2_MULTI_SAFE_FIXTURE")){file("error","money fixture must be safe QA\n");requestGameExit();return true;}
                    auto* b=FindSoldierByProfileIDOnPlayerTeam(52);OBJECTTYPE cash{};CreateMoney(12000,&cash);
                    if(!b||AddItemToPool(b->sGridNo,&cash,VISIBLE,b->bLevel,0,-1)<0){file("error","money fixture placement failed\n");requestGameExit();return true;}
                }
                guiPreviousOptionScreen=GAME_SCREEN;
                if(!SaveGame("M2MultiFixture","Private synthetic M2 four actor tactical QA")){
                    file("error","multi fixture save failed\n");requestGameExit();return true;
                }
                file("multi-fixture","40 51 41 52 39000\n");requestGameExit();return true;
            }
            if(std::getenv("SC13_M2_MERC_FIXTURE")){
                // Explicit isolated QA of original credit business rules.
                // Simulate the intro email having been read; no bookmark or
                // account is pre-opened in actual cooperative campaigns.
                if(NumberOfMercsOnPlayerTeam()!=2||GetCurrentBalance()!=39000||gWorldSector!=SGPSector(9,1,0)||
                   !FindSoldierByProfileIDOnPlayerTeam(51)||!FindSoldierByProfileIDOnPlayerTeam(52)){
                    file("error","not designated M0 tactical QA fixture\n");requestGameExit();return true;
                }
                SetBookMark(MERC_BOOKMARK);guiPreviousOptionScreen=GAME_SCREEN;
                if(!SaveGame("M2MercSiteFixture","Private M2 QA MERC intro read")||!CoopFinanceJournal::begin(GetCurrentBalance())||
                   !CoopMercOpenAccount()||CoopMercOpenAccount()){
                    file("error","MERC original account proof failed\n");requestGameExit();return true;
                }
                std::vector<ProfileID> hired;
                for(auto listing:GCM->getMERCListings()){
                    auto pid=GetProfileIDFromMERCListing(listing);
                    if(CoopMercHireAvailable(pid)&&CoopMercHire(pid)){
                        hired.push_back(pid);
                        if(hired.size()==2)break;
                    }
                }
                if(hired.size()!=2||GetCurrentBalance()!=39000||CoopMercHire(hired[0])||CoopMercHire(hired[1])||
                   GetProfile(hired[0]).iMercMercContractLength!=1||GetProfile(hired[1]).iMercMercContractLength!=1||
                   !CoopFinanceJournal::publish(dir/"merc-hire.journal",GetCurrentBalance())){
                    file("error","MERC original credit hire proof failed\n");requestGameExit();return true;
                }
                if(!SaveGame("M2MercCreditFixture","Private M2 QA two initial MERC bills")){
                    file("error","MERC credit fixture save failed\n");requestGameExit();return true;
                }
                // Synthetic-only next day without triggering other events, to
                // exercise the unmodified original daily invoice accrual. The
                // before-accrual fixture above remains valid for session QA.
                if(GetWorldDay()==1)WarpGameTime(86400,WARPTIME_NO_PROCESSING_OF_EVENTS);
                DailyUpdateOfMercSite();
                const int amount=CoopMercBill(hired[0]),other=CoopMercBill(hired[1]);
                if(amount<=0||other<=0||GetProfile(hired[0]).iMercMercContractLength!=2||
                   GetProfile(hired[1]).iMercMercContractLength!=2||GetCurrentBalance()!=39000||
                   !SaveGame("M2MercAccruedFixture","Private M2 QA daily accrued bills")||
                   !CoopMercPayBill(hired[0],amount)||CoopMercPayBill(hired[0],amount)||
                   CoopMercBill(hired[0])!=0||CoopMercBill(hired[1])!=other||GetCurrentBalance()!=39000-amount||
                   !CoopFinanceJournal::publish(dir/"merc-pay.journal",GetCurrentBalance())||
                   !SaveGame("M2MercCreditPaid","Private M2 QA individual MERC payment")){
                    file("error","MERC original individual debt proof failed\n");requestGameExit();return true;
                }
                std::ostringstream result;result<<int(hired[0])<<' '<<int(hired[1])<<' '<<amount<<' '<<other<<' '<<GetCurrentBalance()<<'\n';
                file("merc-result",result.str());requestGameExit();return true;
            }
            if(std::getenv("SC13_M2_MILITIA_FIXTURE")){
                auto* a=FindSoldierByProfileIDOnPlayerTeam(51);auto* b=FindSoldierByProfileIDOnPlayerTeam(52);
                if(!a||!b||NumberOfMercsOnPlayerTeam()!=2||GetCurrentBalance()!=39000||gWorldSector!=SGPSector(9,1,0)||
                   a->ubGroupID==0||b->ubGroupID==0){
                    file("error","not designated M0 tactical QA fixture\n");requestGameExit();return true;
                }
                std::optional<SGPSector> target;
                for(int y=2;y<=4;++y){
                    SGPSector candidate(13,y,0);
                    const auto& si=SectorInfo[candidate.AsByte()];
                    if(MilitiaTrainingAllowedInSector(candidate)&&NumHostilesInSector(candidate)==Hostiles(si)){target=candidate;break;}
                }
                if(!target){file("error","no suitable synthetic QA town sector\n");requestGameExit();return true;}
                auto& si=SectorInfo[target->AsByte()];
                si.ubNumAdmins=si.ubNumTroops=si.ubNumElites=si.ubNumCreatures=0;
                si.ubAdminsInBattle=si.ubTroopsInBattle=si.ubElitesInBattle=si.ubCreaturesInBattle=0;
                si.fMilitiaTrainingPaid=FALSE;
                for(auto& n:si.ubNumberOfCivsAtLevel)n=0;
                StrategicMap[target->AsStrategicIndex()].fEnemyControlled=FALSE;
                SetTownLoyalty(GetTownIdForSector(*target),60);
                const auto groupA=a->ubGroupID,groupB=b->ubGroupID;
                SetGroupSectorValue(*target,*GetGroup(groupA));
                if(groupA!=groupB)SetGroupSectorValue(*target,*GetGroup(groupB));
                SetPendingNewScreen(MAP_SCREEN);
                stage=4;frames=0;return false;
            }
            if(m1 && !setupM1()) {file("error","M1 fixture insertion failed\n" );requestGameExit();return true;}
            if(m1 && std::getenv("SC13_M0_SAVE_TACTICAL")) {
                guiPreviousOptionScreen=GAME_SCREEN;
                if(!SaveGame("M0Tactical","M1b disposable tactical projection QA"))file("error","tactical save failed\n");
                else file("tactical-ready","ok\n");
                requestGameExit();return true;
            }
            stage=3; centerX=gsRenderCenterX; centerY=gsRenderCenterY;
            if(m1) file("control-state",controlState());
            std::ostringstream status;status<<centerX<<' '<<centerY<<'\n'<<fingerprint()<<'\n';
            file("ready",status.str());
        }
        if(stage!=3) return false;
        publishReplica();
        publishV2();
        // Freeze the game loop at a single simulated state; only the real
        // renderer is called below. Renderer globals are still a known risk.
        if(std::filesystem::exists(dir/"stop")) {requestGameExit();return true;}
        // Explicit single-step gate for proof that render count is not game-loop count.
        if(std::filesystem::exists(dir/"step")) {std::filesystem::remove(dir/"step");return false;}
        if(m1 && movingId) {
            auto* p=player(movingSession);
            if(p && p->sGridNo==movingGrid) {++revision;finishCommand(movingId,"moved");movingId=0;return true;}
            if(++movingTicks>400 || !p || guiCurrentScreen!=GAME_SCREEN) {finishCommand(movingId,"move-timeout");movingId=0;return true;}
            SDL_Delay(8);return false;
        }
        if(m1 && std::filesystem::exists(dir/"command")) {command();return true;}
        if(!std::filesystem::exists(dir/"request")) {SDL_Delay(2);return true;}
        int x=0,y=0,session=0; unsigned id=0;
        {std::ifstream input(dir/"request"); if(!(input>>id>>x>>y)) {SDL_Delay(10);return true;} if(m1) input>>session;}
        std::filesystem::remove(dir/"request");
        if(id<=seq || x<100 || x>1500 || y<100 || y>1500) {file("error","invalid request\n");return true;}
        seq=id;
        auto before=fingerprint();
        auto* originalSelection=GetSelectedMan();
        if(m1 && session>=1 && session<=participants && selection[session-1]!=NO_PROFILE) SetSelectedMan(player(session));
        const auto start=std::chrono::steady_clock::now();
        // Camera presentation must not depend on the shared input lock (e.g.
        // no controllable merc on screen). Force renderer-only coordinates;
        // RenderWorld applies the actual world boundaries for a full render.
        gsRenderCenterX=static_cast<INT16>(x);gsRenderCenterY=static_cast<INT16>(y);
        SetRenderFlags(RENDER_FLAG_FULL);
        RenderWorld();
        const auto actualX=gsRenderCenterX, actualY=gsRenderCenterY;
        SDL_Surface* surface=const_cast<SDL_Surface*>(&FRAME_BUFFER->GetSDLSurface());
        SDL_Rect rect{0,0,surface->w,gsVIEWPORT_WINDOW_END_Y};
        SurfaceUniquePtr crop(SDL_CreateSurface(rect.w,rect.h,surface->format));
        if(!crop || !SDL_BlitSurface(surface,&rect,crop.get(),nullptr) || !SDL_SaveBMP(crop.get(),(dir/"view.bmp.tmp").c_str())) {
            file("error",SDL_GetError());return true;
        }
        std::filesystem::rename(dir/"view.bmp.tmp",dir/"view.bmp");
        SetSelectedMan(originalSelection); gsRenderCenterX=centerX;gsRenderCenterY=centerY; SetRenderFlags(RENDER_FLAG_FULL); RenderWorld();
        auto after=fingerprint();
        auto elapsed=std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-start).count();
        std::ostringstream result; result << id<<' '<<actualX<<' '<<actualY<<' '<<elapsed<<' '<<gsRenderCenterX<<' '<<gsRenderCenterY<<'\n'<<before<<'\n'<<after<<'\n';
        file("response",result.str());
        return true;
    }
};
M0Probe& m0Probe() {static M0Probe probe(std::getenv("SC13_M0_DIR"));return probe;}
}
