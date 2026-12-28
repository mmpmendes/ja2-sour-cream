    // Native exit-grid offers are scoped to a nearby original visible grid
    // for an owned actor. Destination is internal until the group arrives.
    bool undergroundTracking=false;
    struct ExitTransition {
        uint64_t seq;int slot,profile,group,grid;SGPSector from,to;bool load;
        uint32_t world;int balance;std::string inventory;Clock::time_point started;
        std::vector<int> members;
    };
    std::optional<ExitTransition> exitTransition;
    std::array<std::string,2> lastExitOffers;
    bool visibleExit(const SOLDIERTYPE& actor,int grid,EXITGRID& exit) const {
        if(actor.bTeam!=OUR_TEAM||!actor.bActive||!actor.bInSector||actor.bLife<OKLIFE||actor.bCollapsed||actor.bLevel!=0||
           grid<0||grid>=WORLD_MAX||actor.sGridNo<0||actor.sGridNo>=WORLD_MAX||PythSpacesAway(actor.sGridNo,grid)>3||!GetExitGrid(grid,&exit)||
           !exit.ubGotoSector.IsValid()||exit.ubGotoSector.z<0||exit.ubGotoSector.z>3||exit.ubGotoSector==gWorldSector)return false;
        // Only offer maps at a real visible original exit. Do not send the
        // destination to a client before the authoritative transition.
        const auto limit=std::min<int>(3,DistanceVisible(&actor,DIRECTION_IRRELEVANT,0,grid,0));
        // Original tactical UI permits an exit on a no-room tile or a
        // revealed room tile. For rooms also require this owner's own LOS.
        // Open cave passages can be dark while the original cursor is valid.
        return actor.sGridNo==grid||GetRoom(grid)==NO_ROOM||
            ((gpWorldLevelData[grid].uiFlags&MAPELEMENT_REVEALED)&&limit>0&&LocationToLocationLineOfSightTest(actor.sGridNo,0,grid,0,limit,TRUE));
    }
    void publishExitOffers(){
        if(!undergroundTracking)return;
        for(int slot=1;slot<=2;++slot){
            std::ostringstream data;data<<"exit-offers-1 "<<tacticalRevision[slot-1]<<' '<<saveSeq<<' '<<rosterRevision<<' '<<slot<<'\n';
            if(!exitTransition&&safeTacticalMotion()&&!gfInTalkPanel){
                // Search only the small neighborhood, never hidden exits
                // elsewhere in the loaded world. Original map coordinates.
                CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(ownerSlot(s->ubProfile)==slot&&s->bInSector&&s->sGridNo>=0&&s->sGridNo<WORLD_MAX){
                    const int col=s->sGridNo%WORLD_COLS,row=s->sGridNo/WORLD_COLS;
                    for(int y=std::max(0,row-3);y<=std::min(WORLD_ROWS-1,row+3);++y)for(int x=std::max(0,col-3);x<=std::min(WORLD_COLS-1,col+3);++x){
                        const int grid=y*WORLD_COLS+x;EXITGRID exit{};
                        if(visibleExit(*s,grid,exit))data<<int(s->ubProfile)<<' '<<grid<<' '<<exit.ubGotoSector.x<<' '<<exit.ubGotoSector.y<<' '<<int(exit.ubGotoSector.z)<<'\n';
                    }
                }
            }
            auto value=data.str();if(value==lastExitOffers[slot-1])continue;
            const auto base="exit-offers-"+std::to_string(slot);auto tmp=dir/(base+".tmp");std::ofstream out(tmp);out<<value;out.close();
            if(!out)throw std::runtime_error("exit offer write failed");
            std::filesystem::rename(tmp,dir/base);lastExitOffers[slot-1]=std::move(value);
        }
    }
    bool startExitGrid(uint64_t seq,int slot,int profile,uint64_t rev,int grid){
        if(!undergroundTracking||slot<1||slot>2||profile<0||profile>=NUM_PROFILES||ownerSlot(profile)!=slot||!safeTacticalMotion()||!GamePaused()||gfInTalkPanel||
           !DialogueQueueIsEmptyAndNobodyIsTalking()||rev!=tacticalRevision[slot-1]||tacticalSave[slot-1]!=saveSeq||tacticalRoster[slot-1]!=rosterRevision)return false;
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));EXITGRID exit{};
        if(!actor||!visibleExit(*actor,grid,exit)||actor->bAssignment<0||actor->bAssignment>=ON_DUTY||actor->fBetweenSectors||
           GetSectorFlagStatus(exit.ubGotoSector,SF_USE_ALTERNATE_MAP)||NumHostilesInSector(exit.ubGotoSector)!=0)return false;
        auto* group=GetSoldierGroup(*actor);if(!group||!group->fPlayer||group->fVehicle||group->fBetweenSectors||group->ubSector!=gWorldSector||!group->pPlayerList)return false;
        std::vector<int> members;
        CFOR_EACH_PLAYER_IN_GROUP(member,group){
            const auto* s=member->pSoldier;
            if(!s||ownerSlot(s->ubProfile)!=slot||s->bAssignment!=actor->bAssignment||s->bLevel!=0||!s->bInSector||s->bLife<OKLIFE||s->bCollapsed||!OK_CONTROLLABLE_MERC(s)||s->service_partner)return false;
            members.push_back(s->ubProfile);
        }
        if(std::find(members.begin(),members.end(),profile)==members.end())return false;
        bool other=false;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>0&&s->ubGroupID!=actor->ubGroupID){other=true;break;}
        const auto previousSquad=CurrentSquad();auto* previous=GetSelectedMan();
        if(!SetCurrentSquad(actor->bAssignment,TRUE))return false;
        SetSelectedMan(actor);UINT32 traverse=0;
        if(OKForSectorExit(-1,grid,&traverse)!=2){SetCurrentSquad(previousSquad,TRUE);SetSelectedMan(previous);return false;}
        exitTransition=ExitTransition{seq,slot,profile,group->ubGroupID,grid,gWorldSector,exit.ubGotoSector,!other,GetWorldTotalSeconds(),GetCurrentBalance(),inventoryRows(),Clock::now(),members};
        JumpIntoAdjacentSector(255,other?JUMP_ALL_NO_LOAD:JUMP_ALL_LOAD_NEW,grid);return true;
    }
    int tickExitGrid(bool fresh){
        auto& m=*exitTransition;PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){requestGameExit();return 1;}
            m.started=Clock::now();publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
        }
        if(GetWorldTotalSeconds()!=m.world||GetCurrentBalance()!=m.balance||Clock::now()-m.started>std::chrono::seconds(75)){
            std::ofstream(dir/"error")<<"original exit-grid transition diverged\n";requestGameExit();return 1;
        }
        auto* group=GetGroup(m.group);
        if(group&&group->ubSector==m.to&&!group->fBetweenSectors&&sceneMode()==2&&gWorldSector==(m.load?m.to:m.from)&&safeTacticalMotion()&&
           !gfInTalkPanel&&DialogueQueueIsEmptyAndNobodyIsTalking()&&gCurrentUIMode!=LOCKUI_MODE&&CanGameBeSaved()){
            bool complete=true;
            for(int profile:m.members){auto* s=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
                if(!s||ownerSlot(profile)!=m.slot||s->ubGroupID!=m.group||s->sSector!=m.to||s->fBetweenSectors||bool(s->bInSector)!=m.load){complete=false;break;}
            }
            if(complete){
                if(inventoryRows()!=m.inventory||!checkpoint()){std::ofstream(dir/"error")<<"original exit-grid checkpoint failed\n";requestGameExit();return 1;}
                auto path=dir/("checkpoint-"+std::to_string(saveSeq)+".exit");auto tmp=path;tmp+=".tmp";std::ofstream out(tmp);
                out<<"exit-grid-1 "<<m.seq<<' '<<m.profile<<' '<<m.group<<' '<<m.grid<<' '<<m.from.x<<' '<<m.from.y<<' '<<int(m.from.z)<<' '<<m.to.x<<' '<<m.to.y<<' '<<int(m.to.z)<<' '<<int(m.load)<<' '<<m.world<<'\n';out.close();
                if(!out){requestGameExit();return 1;}std::filesystem::rename(tmp,path);auto seq=m.seq;exitTransition.reset();pendingSave=false;commandResult(seq,"applied");publish("paused");return 1;
            }
        }
        publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 0;
    }
    bool startQAExitGrid(bool fresh){
        // Disposable QA only: start at a genuine existing exit, no invented
        // map, inventory, quest fact, or route. Normal sessions never teleport.
        if(!undergroundTracking||!std::getenv("SC13_SESSION_QA_INITIATIVE")||!fresh||!allPresent||permitted||pendingSave||!safeTacticalMotion()||!std::filesystem::exists(dir/"qa-exit-grid"))return false;
        int profile=0;{std::ifstream in(dir/"qa-exit-grid");in>>profile;}std::filesystem::remove(dir/"qa-exit-grid");
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));if(!actor||!actor->bInSector||!ownerSlot(profile)){std::ofstream(dir/"error")<<"QA exit actor missing\n";requestGameExit();return false;}
        int selected=-1,position=-1;EXITGRID chosen{};std::ostringstream diagnostic;int candidates=0,placed=0,visible=0,eligible=0;
        for(int grid=0;grid<WORLD_MAX&&selected<0;++grid){
            EXITGRID e{};if(!GetExitGrid(grid,&e)||!e.ubGotoSector.IsValid()||e.ubGotoSector.x!=gWorldSector.x||e.ubGotoSector.y!=gWorldSector.y||std::abs(e.ubGotoSector.z-gWorldSector.z)!=1||NumHostilesInSector(e.ubGotoSector)!=0)continue;
            diagnostic<<grid<<' '<<e.ubGotoSector.x<<' '<<e.ubGotoSector.y<<' '<<int(e.ubGotoSector.z)<<'\n';
            if(visibleExit(*actor,grid,e)&&SetCurrentSquad(actor->bAssignment,TRUE)){SetSelectedMan(actor);UINT32 t=0;if(OKForSectorExit(-1,grid,&t)==2){selected=grid;position=actor->sGridNo;chosen=e;break;}}
            const int row=grid/WORLD_COLS,col=grid%WORLD_COLS;
            for(int y=std::max(0,row-3);y<=std::min(WORLD_ROWS-1,row+3)&&selected<0;++y)for(int x=std::max(0,col-3);x<=std::min(WORLD_COLS-1,col+3)&&selected<0;++x){
                const int p=y*WORLD_COLS+x;++candidates;if(!NewOKDestination(actor,p,TRUE,0)||!GridNoOnVisibleWorldTile(p)||PythSpacesAway(p,grid)>3||!TeleportSoldier(*actor,p,false))continue;
                ++placed;if(!visibleExit(*actor,grid,e)||!SetCurrentSquad(actor->bAssignment,TRUE))continue;
                ++visible;SetSelectedMan(actor);UINT32 t=0;
                if(OKForSectorExit(-1,grid,&t)==2){++eligible;selected=grid;position=p;chosen=e;}
            }
        }
        if(selected<0){std::ofstream(dir/"qa-exit-grid-diagnostic")<<diagnostic.str()<<"candidates "<<candidates<<" placed "<<placed<<" visible "<<visible<<" eligible "<<eligible<<'\n';std::ofstream(dir/"error")<<"QA original vertical exit unavailable\n";requestGameExit();return false;}
        turnAction=TurnAction{0,GetWorldTotalSeconds(),Clock::now()};std::ofstream(dir/"qa-exit-grid-confirmed")<<profile<<' '<<selected<<' '<<position<<' '<<chosen.ubGotoSector.x<<' '<<chosen.ubGotoSector.y<<' '<<int(chosen.ubGotoSector.z)<<'\n';return true;
    }
