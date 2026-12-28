    // First map-transition proof: one original native tactical world, only
    // safe surface sectors. This is not concurrent combat or a second motor.
    struct SectorTransition {
        uint64_t seq;int slot,profile;bool enter;SGPSector sector;
        uint32_t world;int balance;std::string roster,items;Clock::time_point started;unsigned settled=0;
    };
    uint64_t sectorSeq=0;
    std::optional<SectorTransition> sectorTransition;
    int sceneMode() const {
        if(guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen)return 1;
        if(guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun)return 2;
        return 0;
    }
    bool sectorResult(uint64_t seq,const std::string& result){
        auto temp=dir/"sector-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<'\n';out.close();
        if(!out)throw std::runtime_error("sector transition result failed");
        std::filesystem::rename(temp,dir/"sector-result");return true;
    }
    bool tickSectorTransition(bool fresh){
        auto& m=*sectorTransition;
        if(GetWorldTotalSeconds()!=m.world||GetCurrentBalance()!=m.balance||Clock::now()-m.started>std::chrono::seconds(25)){
            std::ofstream(dir/"error")<<"sector transition diverged\n";requestGameExit();return true;
        }
        PauseGame();StopTimeCompression();UpdateClock();
        if(!fresh||!allPresent||permitted){SDL_Delay(8);return true;}
        if((m.enter&&sceneMode()==2&&gWorldSector==m.sector)||(!m.enter&&sceneMode()==1)){
            // A sector can be visually loaded before original queued NPC
            // arrivals/approaches finish. Saving there loses the original
            // dialogue event queue on reload (the traversal flag may already
            // have been consumed). Do not manufacture a quote or fact: wait
            // for the original realtime frames and the original queue.
            if(m.enter&&npcStoryTracking){
                bool originalArrivalPending=false;
                CFOR_EACH_IN_TEAM(s,CIV_TEAM)if(s->bActive&&s->bInSector&&s->ubProfile<NUM_PROFILES&&
                    (GetProfile(s->ubProfile).ubMiscFlags3&PROFILE_MISC_FLAG3_HANDLE_DONE_TRAVERSAL))originalArrivalPending=true;
                if(originalArrivalPending||gfInTalkPanel||!DialogueQueueIsEmptyAndNobodyIsTalking()||!CanGameBeSaved())m.settled=0;else ++m.settled;
                if(m.settled<12){publish("checkpoint-pending");SDL_Delay(8);return false;}
            }
            const auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(m.profile));
            if(!actor||ownerSlot(m.profile)!=m.slot||actor->sSector!=m.sector||
               (m.enter&&(!actor->bInSector||!safeTacticalMotion()))||rosterRows(false)!=m.roster||
               inventoryRows()!=m.items||!checkpoint()){
                std::ofstream(dir/"error")<<"sector transition checkpoint failed\n";requestGameExit();return true;
            }
            const auto seq=m.seq;sectorTransition.reset();sectorResult(seq,"applied");publish("paused");return true;
        }
        SDL_Delay(8);return false;
    }
    bool sectorCommand(bool fresh){
        if(!sectorEntryTracking)return true;
        std::ifstream in(dir/"sector");uint64_t seq,rev;int slot,profile;std::string action,extra;
        if(!(in>>seq>>slot>>profile>>rev>>action)||in>>extra||seq<=sectorSeq)return true;
        sectorSeq=seq;std::string result="rejected";
        if(fresh&&allPresent&&!permitted&&!pendingSave&&slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&
           ownerSlot(profile)==slot&&rev==rosterRevision&&CanGameBeSaved()&&
           (action=="enter"||action=="leave")){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            if(p&&p->bActive&&p->bLife>=OKLIFE&&p->bAssignment>=0&&p->bAssignment<ON_DUTY&&!p->fBetweenSectors&&
               p->sSector.IsValid()&&p->sSector.z>=0&&p->sSector.z<=3&&(p->sSector.z==0||undergroundTracking)&&!GetSectorFlagStatus(p->sSector,SF_USE_ALTERNATE_MAP)&&!gfUseAlternateMap&&
               !AreInMeanwhile()&&NumHostilesInSector(p->sSector)==0){
                const bool enter=action=="enter";
                bool allowed=false;
                if(enter&&sceneMode()==1&&!PauseStateLocked()&&!(gTacticalStatus.uiFlags&INCOMBAT)&&!gTacticalStatus.fEnemyInSector&&CanGoToTacticalInSector(p->sSector)){
                    const auto previous=sSelMap;
                    ChangeSelectedMapSector(p->sSector);
                    if(sSelMap==p->sSector&&AllowedToExitFromMapscreenTo(MAP_EXIT_TO_TACTICAL))allowed=true;
                    else ChangeSelectedMapSector(previous);
                }else if(!enter&&sceneMode()==2&&p->bInSector&&p->sSector==gWorldSector&&safeTacticalMotion())allowed=true;
                if(allowed){
                    sectorTransition=SectorTransition{seq,slot,profile,enter,p->sSector,GetWorldTotalSeconds(),GetCurrentBalance(),rosterRows(false),inventoryRows(),Clock::now()};
                    if(enter)RequestTriggerExitFromMapscreen(MAP_EXIT_TO_TACTICAL);
                    else LeaveTacticalScreen(MAP_SCREEN);
                    return true;
                }
            }
        }
        return sectorResult(seq,result);
    }
