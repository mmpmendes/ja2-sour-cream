// Original tactical shell and full save/reload in an explicitly synthetic
// fixture. Compiled only in QA native build. It can never load any other
// sector: DefaultContentManager verifies the fixture VFS override first.
#include "GameScreen.h"
#include "Game_Init.h"
#include "Game_Event_Hook.h"
#include "Merc_Hiring.h"
#include "Squads.h"
#include "SaveLoadGame.h"
#include "Interface_Items.h"
#include "LoadSaveObjectType.h"
#include "LoadSaveData.h"

bool coopContainerShellFixtureTick(){
    const auto* path=std::getenv("SC13_CONTAINER_SHELL_FIXTURE_DIR");if(!path)return false;
    static int stage=0,frames=0;
    static std::array<ProfileID,2> profiles{NO_PROFILE,NO_PROFILE};
    static UINT32 world=0;static int ap=0,group1=0,group2=0;
    static int itemId=-1;static OBJECTTYPE picked{};static std::array<OBJECTTYPE,NUM_INV_SLOTS> inv1{},inv2{};
    const std::filesystem::path dir(path);const auto* modeFlag=std::getenv("SC13_CONTAINER_SHELL_MODE");
    const std::string mode=modeFlag?modeFlag:"";
    const SGPSector sector(16,16,0);const GridNo target=qaAssetGrid(100,100),other=qaAssetGrid(115,115);
    const bool race=std::getenv("SC13_CONTAINER_QA_RACE")!=nullptr;
    const GridNo grid1=qaAssetGrid(99,100),grid2=race?qaAssetGrid(101,100):qaAssetGrid(114,115);
    const auto finish=[&](const std::string& result){std::ofstream f(dir/"shell-result.txt");f<<result<<'\n';f.close();requestGameExit();stage=99;return true;};
    if(stage==99)return true;
    if(!dir.is_absolute()||!std::filesystem::is_directory(dir)||!std::getenv("SC13_CONTAINER_VFS_FIXTURE")||std::getenv("SC13_SESSION_DIR")||std::getenv("SC13_BOOTSTRAP_PROOF_DIR")||(mode!="save"&&mode!="load"&&mode!="seed"&&mode!="pickup"&&mode!="pickup-seed"&&mode!="pickup-load"&&mode!="combat-seed"))return finish("error unsafe QA shell configuration");
    if(++frames>3000)return finish("error QA shell stage timeout "+std::to_string(stage));
    try{
        if(stage==0&&guiCurrentScreen==MAINMENU_SCREEN&&frames>=10){
            if(mode=="load"||mode=="pickup-load"){
                std::ifstream f(dir/"shell-expected.txt");int x=0,y=0;std::string extra;
                if(!(f>>x>>y>>world>>ap>>group1>>group2)||f>>extra||x<0||x>=NUM_PROFILES||y<0||y>=NUM_PROFILES||x==y)throw std::runtime_error("invalid QA expected receipt");
                profiles={static_cast<ProfileID>(x),static_cast<ProfileID>(y)};
                LoadSavedGame(mode=="pickup-load"?"ContainerPickupQa":"ContainerQa");PauseGame();StopTimeCompression();SetPendingNewScreen(guiScreenToGotoAfterLoadingSavedGame);stage=5;frames=0;return false;
            }
            const_cast<GamePolicy*>(GCM->getGamePolicy())->imp_max_characters=2;
            gGameOptions.ubDifficultyLevel=DIF_LEVEL_EASY;InitNewGame();stage=1;frames=0;return false;
        }
        if(stage==1&&guiCurrentScreen==LAPTOP_SCREEN&&frames>=15){
            if(GetNumberOfIMPCharactersCreated()!=0)throw std::runtime_error("not a fresh QA game");
            g_merc_arrive_sector=sector;
            for(int i=0;i<2;++i){
                CoopDraft d{};d.slot=i+1;d.male=(i==0);d.portrait=0;d.voice=0;d.full=i==0?"QA One":"QA Two";d.nick=i==0?"QAOne":"QATwo";d.stats.fill(55);d.answers.fill(0);
                if(!validateDraft(d,i+1)||!createDraft(d,profiles[i]))throw std::runtime_error("original QA IMP creation failed");
                auto* s=FindSoldierByProfileIDOnPlayerTeam(profiles[i]);
                if(!s||s->bAssignment!=IN_TRANSIT)throw std::runtime_error("QA IMP not in transit");
                // ONLY fixture setup: consume the scheduled arrival for this
                // synthetic actor, invoke actual arrival handler, and use
                // ordinary squad assignment/insertion into the known map.
                s->sSector=sector;s->fUseLandingZoneForArrival=FALSE;
                DeleteStrategicEvent(EVENT_DELAYED_HIRING_OF_MERC,s->ubID);
                MercArrivesCallback(*s);
                if(s->sSector!=sector||!AddCharacterToSquad(s,i))throw std::runtime_error("QA original arrival/squad failed");
                s->ubStrategicInsertionCode=INSERTION_CODE_GRIDNO;s->usStrategicInsertionData=i==0?grid1:grid2;s->ubInsertionDirection=i==1&&race?WEST:EAST;
            }
            SetPendingNewScreen(MAP_SCREEN);stage=2;frames=0;return false;
        }
        if(stage==2&&guiCurrentScreen==MAP_SCREEN&&frames>=8){
            // P16 is outside the ordinary campaign's useful traversable
            // terrain. Our explicit synthetic fixture is a flat plains map;
            // give the fixture's strategic metadata the matching terrain
            // so original SaveGame/GetLoadScreenID need no bypass.
            SectorInfo[sector.AsByte()].ubTraversability[THROUGH_STRATEGIC_MOVE]=PLAINS;
            PauseGame();StopTimeCompression();SetCurrentWorldSector(sector);EnterTacticalScreen();stage=3;frames=0;return false;
        }
        if((stage==3||stage==4||stage==5||stage==6)&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&frames>=16){
            PauseGame();StopTimeCompression();
            if(gWorldSector!=sector)throw std::runtime_error("QA wrong sector");
            auto* one=FindSoldierByProfileIDOnPlayerTeam(profiles[0]);auto* two=FindSoldierByProfileIDOnPlayerTeam(profiles[1]);
            if(!one||!two||!one->bInSector||!two->bInSector||one->sGridNo!=grid1||two->sGridNo!=grid2||one->ubGroupID==two->ubGroupID)throw std::runtime_error("QA original actor grid/group mismatch");
            const auto* box=CoopOrdinaryContainerAt(target);if(!box)throw std::runtime_error("QA closed base absent");
            if(stage==5){
                if(mode=="pickup-load"){
                    const bool collected=std::count_if(std::begin(one->inv),std::end(one->inv),[](const auto& o){return o.usItem==WIRECUTTERS&&o.ubNumberOfObjects==1&&o.bStatus[0]==73;})==1;
                    const bool otherHas=std::any_of(std::begin(two->inv),std::end(two->inv),[](const auto& o){return o.usItem==WIRECUTTERS;});
                    const bool ok=(box->fFlags&STRUCTURE_OPEN)&&CoopQAAssetOpenCallbacks()==0&&GetWorldTotalSeconds()==world&&one->bActionPoints==ap&&one->ubGroupID==group1&&two->ubGroupID==group2&&collected&&!otherHas&&!GetItemPool(target,0);
                    return finish(ok?"pickup-full-save-reload 1 0":"pickup-full-save-reload 0");
                }

                const bool ok=(box->fFlags&STRUCTURE_OPEN)&&CoopQAAssetOpenCallbacks()==0&&GetWorldTotalSeconds()==world&&one->bActionPoints==ap&&one->ubGroupID==group1&&two->ubGroupID==group2;
                return finish(ok?"full-save-reload 1 0":"full-save-reload 0");
            }
            if(stage==3){
                if(!DialogueQueueIsEmptyAndNobodyIsTalking()||gfInTalkPanel||gfInMsgBox||ARE_IN_FADE_IN()||gfFadeOut)return false;
                // This is fixture setup, not a gameplay movement command.
                // Position is original insertion; face the known crate.
                EVENT_SetSoldierDirection(one,EAST);EVENT_SetSoldierDesiredDirection(one,EAST);
                EVENT_SetSoldierDirection(two,race?WEST:EAST);EVENT_SetSoldierDesiredDirection(two,race?WEST:EAST);
                const auto v1=CoopQueryObservedVisibility(one),v2=CoopQueryObservedVisibility(two);
                const auto b1=CoopObservedContainerStates(v1.groundTiles,v1.rooms),b2=CoopObservedContainerStates(v2.groundTiles,v2.rooms);
                const bool view=qaAssetHas(b1,target,false)&&(race?qaAssetHas(b2,target,false):!qaAssetHas(b2,target,false)&&qaAssetHas(b2,other,true));
                UINT8 direction=0;const auto adj=FindAdjacentGridEx(one,target,&direction,nullptr,FALSE,TRUE);
                const auto adj2=race?FindAdjacentGridEx(two,target,nullptr,nullptr,FALSE,TRUE):two->sGridNo;
                const bool ready=view&&adj==one->sGridNo&&adj2==two->sGridNo&&EnoughPoints(one,doorAPs[HANDLE_DOOR_OPEN],BP_OPEN_DOOR,FALSE)&&!(box->fFlags&STRUCTURE_OPEN)&&!(gTacticalStatus.uiFlags&INCOMBAT);
                if(!ready)throw std::runtime_error("QA shell B/adjacency/phase not ready");
                world=GetWorldTotalSeconds();ap=one->bActionPoints;group1=one->ubGroupID;group2=two->ubGroupID;
                if(mode=="pickup"||mode=="pickup-seed"||mode=="combat-seed"){
                    const auto* pool=GetItemPool(target,0);
                    if(!pool||pool->pNext)throw std::runtime_error("QA explicit item pool missing/ambiguous");
                    itemId=pool->iItemIndex;const auto& item=GetWorldItem(itemId);
                    if(item.o.usItem!=WIRECUTTERS||item.o.ubNumberOfObjects!=1||item.o.bStatus[0]!=73||item.bVisible!=HIDDEN_IN_OBJECT||!(item.usFlags&WORLD_ITEM_DONTRENDER))throw std::runtime_error("QA item not hidden within original closed box");
                    std::ofstream(dir/"shell-item-hidden.txt")<<"original-hidden-before-open 1\n";
                }
                if(mode=="seed"||mode=="pickup-seed"||mode=="combat-seed"){
                    if(!CanGameBeSaved()||CoopQAAssetOpenCallbacks()!=0)return false;
                    if(mode=="combat-seed"){
                        // Explicit synthetic hostile participant on this QA
                        // map. The original game creates/inserts the actor;
                        // synthetic strategic count agrees with the actor.
                        SOLDIERCREATE_STRUCT enemy{};enemy.ubProfile=NO_PROFILE;enemy.sSector=sector;enemy.bDirection=WEST;enemy.sInsertionGridNo=qaAssetGrid(130,115);enemy.bTeam=ENEMY_TEAM;enemy.bBodyType=REGMALE;enemy.ubSoldierClass=SOLDIER_CLASS_ARMY;
                        enemy.bLife=enemy.bLifeMax=80;enemy.bAgility=enemy.bDexterity=enemy.bMarksmanship=25;enemy.bStrength=enemy.bWisdom=35;enemy.bExpLevel=1;enemy.bMorale=enemy.bAIMorale=40;enemy.name="QA hostile";
                        auto* hostile=TacticalCreateSoldier(enemy);if(!hostile)throw std::runtime_error("QA hostile creation failed");
                        hostile->ubStrategicInsertionCode=INSERTION_CODE_GRIDNO;hostile->usStrategicInsertionData=enemy.sInsertionGridNo;AddSoldierToSectorNoCalculateDirection(hostile);
                        if(!hostile->bInSector||hostile->bNeutral||NumCapableEnemyInSector()!=1)throw std::runtime_error("QA hostile insertion failed");
                        auto& si=SectorInfo[sector.AsByte()];si.ubNumTroops=si.ubTroopsInBattle=1;gTacticalStatus.fVirginSector=TRUE;SetEnemyPresence();
                        if(!gTacticalStatus.fEnemyInSector||(gTacticalStatus.uiFlags&INCOMBAT))throw std::runtime_error("QA enemy realtime seed unavailable");
                        std::ofstream(dir/"shell-combat.txt")<<"qa-original-hostile 1\n";
                    }

                    guiPreviousOptionScreen=GAME_SCREEN;
                    if(!SaveGame(mode=="combat-seed"?"ContainerCombatSeed":mode=="pickup-seed"?"ContainerPickupSeed":"ContainerQaSeed","Isolated synthetic closed container baseline"))throw std::runtime_error("QA closed seed save failed");
                    std::ofstream seed(dir/"shell-seed.txt");seed<<"container-seed-1 "<<int(profiles[0])<<' '<<int(profiles[1])<<' '<<world<<' '<<ap<<' '<<group1<<' '<<group2<<' '<<GetCurrentBalance()<<' '<<grid1<<' '<<grid2<<' '<<target<<'\n';seed.close();
                    return finish("full-save-closed-seed 1 0");
                }

                SetSelectedMan(one);SetUIBusy(one);StartInteractiveObject(target,*box,*one,direction);InteractWithOpenableStruct(*one,*const_cast<STRUCTURE*>(box),direction);
                if(CoopQAAssetOpenCallbacks()!=0||one->ubPendingAction!=MERC_OPENSTRUCT)throw std::runtime_error("QA shell callback not pending");
                std::ofstream(dir/"shell-pending.txt")<<"original-animation-pending 1\n";stage=4;frames=0;return false;
            }
            if(stage==4){
                const bool stable=one->usAnimState==STANDING&&one->ubPendingAction!=MERC_OPENSTRUCT&&one->usPendingAnimation==NO_PENDING_ANIMATION;
                if(!stable||!CanGameBeSaved()||gfInTalkPanel||gfInMsgBox||!DialogueQueueIsEmptyAndNobodyIsTalking())return false;
                if(!(box->fFlags&STRUCTURE_OPEN)||CoopQAAssetOpenCallbacks()!=1||GetWorldTotalSeconds()!=world||one->bActionPoints!=ap||one->ubGroupID!=group1||two->ubGroupID!=group2)throw std::runtime_error("QA original opening result mismatch");
                std::ofstream(dir/"shell-stable.txt")<<"original-callback-stable 1\n";
                if(mode=="pickup"){
                    const auto* pool=GetItemPool(target,0);
                    if(!pool||pool->pNext||pool->iItemIndex!=itemId)throw std::runtime_error("QA item pool changed during open");
                    const auto& item=GetWorldItem(itemId);
                    if(item.bVisible!=VISIBLE||!(item.usFlags&WORLD_ITEM_DONTRENDER)||item.o.usItem!=WIRECUTTERS||item.o.bStatus[0]!=73)throw std::runtime_error("original opening did not reveal exact QA item");
                    std::ofstream(dir/"shell-item-visible.txt")<<"original-visible-after-open 1\n";
                    picked=item.o;std::copy(std::begin(one->inv),std::end(one->inv),inv1.begin());std::copy(std::begin(two->inv),std::end(two->inv),inv2.begin());
                    if(std::any_of(inv1.begin(),inv1.end(),[](const auto& o){return o.usItem==WIRECUTTERS;})||std::any_of(inv2.begin(),inv2.end(),[](const auto& o){return o.usItem==WIRECUTTERS;}))throw std::runtime_error("QA pickup identity not unique");
                    // Conservative capacity for one ordinary tool. Never call
                    // original auto-place merely to predict, since it mutates.
                    const auto capacity=[&](){for(int slot=BIGPOCK1POS;slot<=SMALLPOCK8POS;++slot)if(!one->inv[slot].usItem&&CanItemFitInPosition(one,&picked,slot,FALSE))return true;return false;};
                    if(!capacity())throw std::runtime_error("QA pickup no empty usable pocket");
                    // Explicit full-inventory negative on synthetic state
                    // only; restore every original slot before actual pickup.
                    for(int slot=BIGPOCK1POS;slot<=SMALLPOCK8POS;++slot)if(!one->inv[slot].usItem)CreateItem(CANTEEN,100,&one->inv[slot]);
                    const bool fullDenied=!capacity()&&GetWorldItem(itemId).fExists;
                    std::copy(inv1.begin(),inv1.end(),std::begin(one->inv));
                    const auto oldFlags=gTacticalStatus.uiFlags;const auto oldAP=one->bActionPoints;
                    gTacticalStatus.uiFlags|=INCOMBAT;one->bActionPoints=AP_PICKUP_ITEM-1;const bool apDenied=!EnoughPoints(one,AP_PICKUP_ITEM,0,FALSE);one->bActionPoints=oldAP;gTacticalStatus.uiFlags=oldFlags;
                    if(!fullDenied||!apDenied||AdjustGridNoForItemPlacement(one,target)!=one->sGridNo||!EnoughPoints(one,GetAPsToPickupItem(one,target),0,FALSE)||gpItemPointer)throw std::runtime_error("QA pickup preconditions failed");
                    std::ofstream(dir/"shell-pickup-guards.txt")<<"full-inventory 1 insufficient-ap 1 adjacent 1\n";
                    SetSelectedMan(one);SoldierPickupItem(one,itemId,target,item.bRenderZHeightAboveLevel);
                    if(one->ubPendingAction!=MERC_PICKUPITEM||!GetWorldItem(itemId).fExists)throw std::runtime_error("QA pickup not pending");
                    stage=6;frames=0;return false;
                }

                guiPreviousOptionScreen=GAME_SCREEN;
                if(!SaveGame("ContainerQa","Isolated synthetic container fixture"))throw std::runtime_error("QA full save failed");
                std::ofstream expected(dir/"shell-expected.txt");expected<<int(profiles[0])<<' '<<int(profiles[1])<<' '<<world<<' '<<ap<<' '<<group1<<' '<<group2<<'\n';expected.close();
                return finish("full-save-original-shell 1 1");
            }
            if(stage==6){
                const bool stable=one->usAnimState==STANDING&&one->ubPendingAction!=MERC_PICKUPITEM&&one->usPendingAnimation==NO_PENDING_ANIMATION;
                if(!stable||!CanGameBeSaved()||gfInTalkPanel||gfInMsgBox||gfInItemPickupMenu||gpCustomizableTimerCallback||!DialogueQueueIsEmptyAndNobodyIsTalking())return false;
                auto bytes=[](const OBJECTTYPE& obj){std::array<uint8_t,sizeof(OBJECTTYPE)> out{};DataWriter w(out.data());InjectObject(w,&obj);return out;};
                int changed=0;
                for(int i=0;i<NUM_INV_SLOTS;++i){
                    if(bytes(two->inv[i])!=bytes(inv2[i]))throw std::runtime_error("QA pickup changed other actor");
                    if(bytes(one->inv[i])!=bytes(inv1[i])){++changed;if(inv1[i].usItem||bytes(one->inv[i])!=bytes(picked))throw std::runtime_error("QA pickup inventory mismatch");}
                }
                if(changed!=1||GetItemPool(target,0)||gpItemPointer||GetWorldTotalSeconds()!=world||one->bActionPoints!=ap||one->ubGroupID!=group1||two->ubGroupID!=group2)throw std::runtime_error("QA original pickup conservation failed");
                guiPreviousOptionScreen=GAME_SCREEN;if(!SaveGame("ContainerPickupQa","Isolated synthetic container pickup"))throw std::runtime_error("QA pickup save failed");
                std::ofstream expected(dir/"shell-expected.txt");expected<<int(profiles[0])<<' '<<int(profiles[1])<<' '<<world<<' '<<ap<<' '<<group1<<' '<<group2<<'\n';expected.close();
                return finish("pickup-original-shell 1 1");
            }

        }
    }catch(const std::exception& e){return finish(std::string("error ")+e.what());}
    return false;
}
