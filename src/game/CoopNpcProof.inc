    // One original conversation at a time; the authenticated initiating
    // owner retains control until the original UI closes. The durable
    // command intent remains dirty, so a process crash restores prior bytes.
    bool npcTracking=false,npcStoryTracking=false,realtimeNpcTracking=false;
    struct NpcAction {
        uint64_t seq;int slot,profile,target,pocket;uint32_t world;int balance;
        int beforeDelivered,beforeRead,beforeQuest;std::string kind,priorOthers,token;
        Clock::time_point started;Clock::time_point waitUntil=Clock::time_point::min();unsigned idle=0;uint64_t choiceSeq=0;bool choiceApplied=false;int salaryDecision=0;bool realtimeHostile=false;
        int walkGrid=-1;std::string walkOthers;

    };
    std::optional<NpcAction> npcAction;
    uint64_t npcRevision=0;
    std::string lastNpcView;
    static std::string npcHex(const std::string& value){
        if(value.empty())return "-";
        static constexpr char hex[]="0123456789abcdef";std::string out;
        for(unsigned char c:value){out+=hex[c>>4];out+=hex[c&15];}return out;
    }
    bool canSeeNearbyNpc(const SOLDIERTYPE& viewer,const SOLDIERTYPE& target) const {
        if(!npcTracking||viewer.bTeam!=OUR_TEAM||target.bTeam!=CIV_TEAM||!target.bNeutral||target.ubProfile>=NUM_PROFILES||
           !viewer.bActive||!viewer.bInSector||viewer.bLife<OKLIFE||!target.bActive||!target.bInSector||target.bLife<OKLIFE||
           viewer.bLevel!=0||target.bLevel!=0||viewer.sGridNo<0||target.sGridNo<0||viewer.sGridNo>=WORLD_MAX||target.sGridNo>=WORLD_MAX||(!npcStoryTracking&&PythSpacesAway(viewer.sGridNo,target.sGridNo)>2))return false;
        const auto originalLimit=DistanceVisible(&viewer,DIRECTION_IRRELEVANT,0,target.sGridNo,0);
        const auto limit=npcStoryTracking?int(originalLimit):std::min<int>(2,originalLimit);
        return limit>0&&SoldierToSoldierLineOfSightTest(&viewer,&target,limit,TRUE)!=0;
    }
    bool canChooseNpcSource(const NpcAction& a,int source) const {
        if(source==a.profile)return true;
        if(!npcStoryTracking||!CoopNpcStory::scope.active||source<0||source>=NUM_PROFILES||ownerSlot(source)!=a.slot)return false;
        const auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(source));
        return actor&&actor->bActive&&actor->bInSector&&actor->ubGroupID==CoopNpcStory::scope.group;
    }
    void publishNpc(){
        if(!npcTracking)return;
        std::ostringstream data;
        if(!npcAction)data<<"none\n";
        else{
            auto& a=*npcAction;const auto view=CoopReadNpcDialogue();
            // Never project a different mercenary's private conversation.
            const bool choosable=canChooseNpcSource(a,view.source);
            const bool own=view.active&&(choosable||(npcStoryTracking&&CoopNpcStory::scope.triggered&&ownerSlot(view.source)==0));
            const std::string text=own&&view.subtitle.size()<=4096?npcHex(view.subtitle):"-";
            data<<a.seq<<' '<<a.slot<<' '<<a.profile<<' '<<(own?view.target:-1)<<' '<<int(own)<<' '<<int(own&&view.ready&&choosable)<<' '<<int(own&&view.talking)<<' '<<a.choiceSeq<<' '<<int(a.choiceApplied)<<' '<<(own?view.salary:0)<<' '<<text<<'\n';
        }
        if(data.str()==lastNpcView)return;
        auto tmp=dir/"npc-view.tmp";std::ofstream out(tmp);out<<"npc-view-2 "<<++npcRevision<<' '<<GetWorldTotalSeconds()<<' '<<saveSeq<<'\n'<<data.str();out.close();
        if(!out)throw std::runtime_error("NPC view write failed");
        std::filesystem::rename(tmp,dir/"npc-view");lastNpcView=data.str();
    }
    bool startNpc(uint64_t seq,int slot,int profile,uint64_t rev,const std::string& kind,int grid,int contact,int pocket,uint64_t invRev,const std::string& token){
        // Waiting in a peaceful sector is an original realtime action, not
        // an interaction with an NPC that may have left the player's sight.
        // The server selects this internal command only for the durable
        // original letter owner's group while the first A10 guide sequence
        // is pending. A normal original walk can itself raise the scripted
        // basement callback, so preserve the same scope through the path.
        const bool walking=kind=="npc-walk"&&npcStoryTracking&&gWorldSector==SGPSector(10,1,0)&&contact==-1;
        const bool idle=walking||(kind=="npc-wait"&&grid==-1&&contact==-1&&npcStoryTracking);
        // The original talk cursor is available in real time even if
        // hostiles remain elsewhere in the sector. Never allow this in
        // an active combat round or during a transition.
        const bool realTimeContact=realtimeNpcTracking&&(kind=="npc-talk"||kind=="npc-letter")&&
            guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&supportedSessionSector()&&
            !(gTacticalStatus.uiFlags&INCOMBAT)&&!INTERRUPT_QUEUED&&!CoopRounds::state.active()&&
            !ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun;
        const bool hostileContact=realTimeContact&&!safeTacticalMotion();
        if(!npcTracking||slot<1||slot>2||profile<0||profile>=NUM_PROFILES||ownerSlot(profile)!=slot||(!safeTacticalMotion()&&!hostileContact)||!GamePaused()||gfInTalkPanel||
           !DialogueQueueIsEmptyAndNobodyIsTalking()||rev!=tacticalRevision[slot-1]||tacticalSave[slot-1]!=saveSeq||tacticalRoster[slot-1]!=rosterRevision||(!idle&&(grid<0||grid>=WORLD_MAX||contact<1000||contact>1200)))return false;
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));auto* target=idle?nullptr:WhoIsThere2(grid,0);
        if(!actor||!actor->bActive||!actor->bInSector||actor->bLife<OKLIFE||actor->bCollapsed||!(gAnimControl[actor->usAnimState].uiFlags&ANIM_STATIONARY)||
           (!idle&&(!target||1000+target->ubID!=contact||!canSeeNearbyNpc(*actor,*target)||(target->ubProfile!=FATIMA&&target->ubProfile!=MIGUEL&&(!npcStoryTracking||(target->ubProfile!=DIMITRI&&target->ubProfile!=CARLOS&&target->ubProfile!=PACOS&&target->ubProfile!=IRA&&
                  !(CoopRpcOwner::enabled&&CoopRpcOwner::allowed(target->ubProfile))))))))return false;
        UINT8 direction;INT16 adjusted;if(!walking&&kind!="npc-wait"&&(FindAdjacentGridEx(actor,grid,&direction,&adjusted,TRUE,FALSE)!=actor->sGridNo||adjusted!=grid))return false;
        if(walking&&(actor->bLevel!=0||actor->sFinalDestination!=actor->sGridNo||grid<0||grid>=WORLD_MAX||grid==actor->sGridNo||
           !NewOKDestination(actor,grid,TRUE,actor->bLevel)||FindBestPath(actor,grid,actor->bLevel,WALKING,NO_COPYROUTE,0)<=0))return false;
        if(kind=="npc-letter"){
            if((target->ubProfile!=FATIMA&&target->ubProfile!=MIGUEL)||pocket<0||pocket>=NUM_INV_SLOTS||invRev!=inventoryRevision||lastInventorySave!=saveSeq||lastInventoryRoster!=rosterRevision||
               actor->inv[pocket].usItem!=LETTER||actor->inv[pocket].ubNumberOfObjects!=1||inventoryFingerprint(actor->inv[pocket])!=token)return false;
        }else if((!walking&&kind!="npc-talk"&&(kind!="npc-wait"||!npcStoryTracking))||pocket!=-1)return false;
        if(hostileContact&&(!target||!target->bNeutral||!EnoughPoints(actor,AP_TALK,0,FALSE)))return false;
        if(CoopRpcOwner::enabled)CoopRpcOwner::added.clear();
        npcAction=NpcAction{seq,slot,profile,target?int(target->ubProfile):-1,pocket,GetWorldTotalSeconds(),GetCurrentBalance(),int(CheckFact(FACT_LETTER_DELIVERED,0)),int(CheckFact(FACT_MIGUEL_READ_LETTER,0)),int(gubQuest[QUEST_DELIVER_LETTER]),walking?"walk":kind,inventoryRows(profile,pocket),token,Clock::now()};
        npcAction->realtimeHostile=hostileContact;
        if(npcStoryTracking){if(!actor->ubGroupID){npcAction.reset();return false;}CoopNpcStory::begin(slot,profile,actor->ubGroupID,gWorldSector);}
        SetSelectedMan(actor);
        if(walking){
            npcAction->walkGrid=grid;npcAction->walkOthers=otherTacticalState(profile);
            EVENT_GetNewSoldierPath(actor,grid,WALKING);
            if(actor->sFinalDestination!=grid){std::ofstream(dir/"error")<<"original guided tactical path failed\n";requestGameExit();}
        }
        else if(kind=="npc-letter")SoldierGiveItem(actor,target,&actor->inv[pocket],pocket);
        else if(kind=="npc-talk"){
            if(hostileContact)PlayerSoldierStartTalking(actor,target->ubID,FALSE);
            else InitiateConversation(target,actor,NPC_INITIAL_QUOTE);
        }
        else npcAction->waitUntil=Clock::now()+std::chrono::seconds(3);
        return true;
    }
    int tickNpc(bool fresh){
        auto& a=*npcAction;PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){requestGameExit();return 1;}
            a.started=Clock::now();if(a.waitUntil!=Clock::time_point::min())a.waitUntil=Clock::now()+std::chrono::seconds(3);publish("checkpoint-pending");publishNpc();UpdateClock();SDL_Delay(8);return 1;
        }
        const bool story=npcStoryTracking&&CoopNpcStory::scope.triggered;
        const bool switching=story&&(guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||ARE_IN_FADE_IN()||gfFadeOut||gfFadeIn||gFadeInDoneCallback||gFadeOutDoneCallback||gWorldSector!=CoopNpcStory::scope.destination);
        const auto view=CoopReadNpcDialogue();
        const bool salaryOffer=view.salary>0&&canChooseNpcSource(a,view.source)&&view.target==a.target;
        const bool finishingSalary=a.salaryDecision&&CoopRpcSalaryModalHandling(a.target,a.salaryDecision==11);
        if(CoopNpcStory::scope.invalid||GetWorldTotalSeconds()!=a.world||GetCurrentBalance()!=a.balance||
           (!switching&&((guiCurrentScreen!=GAME_SCREEN&&!salaryOffer&&!finishingSalary)||!gfWorldLoaded||
            (!a.realtimeHostile&&gTacticalStatus.fEnemyInSector)||(a.realtimeHostile&&((gTacticalStatus.uiFlags&INCOMBAT)||INTERRUPT_QUEUED))))){
            std::ofstream(dir/"error")<<"unsupported original NPC transition (screen "<<int(guiCurrentScreen)<<", salary "<<view.salary<<", source "<<view.source<<", target "<<view.target<<", modal "<<CoopNpcModalDiagnostic()<<")\n";requestGameExit();return 1;
        }
        // The first native message box frame may only initialize it. The
        // explicitly chosen original button remains handled until the real
        // screen loop invokes the exact original callback on a later frame.
        if(finishingSalary){publish("checkpoint-pending");publishNpc();UpdateClock();SDL_Delay(8);return 0;}
        a.salaryDecision=0;
        // An original NPC-to-NPC scene has no player-selectable approach.
        // Once its speech/queue finishes, dismiss its original talk panel
        // normally, rather than leaving a non-interactive panel stuck.
        if(story&&view.active&&view.ready&&ownerSlot(view.source)==0){
            if(CoopChooseNpcDialogue(view.source,view.target,7))a.idle=0;
        }
        else if(view.active&&(canChooseNpcSource(a,view.source)||(story&&ownerSlot(view.source)==0))&&(view.ready||view.talking)){
            std::ifstream in(dir/"npc-choice");uint64_t seq,serial,revision;int choice;std::string extra;
            if((in>>seq>>serial>>revision>>choice)&&!(in>>extra)&&seq==a.seq&&serial>a.choiceSeq&&revision==npcRevision){
                // No replay of a choice, including after a lost response.
                a.choiceSeq=serial;a.choiceApplied=(canChooseNpcSource(a,view.source)||choice==8)&&CoopChooseNpcDialogue(view.source,view.target,choice);a.idle=0;a.started=Clock::now();
                if(view.salary>0&&a.choiceApplied&&(choice==11||choice==12))a.salaryDecision=choice;
            }else if(view.ready&&canChooseNpcSource(a,view.source)){
                // User choice has no time limit; don't run other actors while
                // the original menu waits. Keep the saved boundary dirty.
                a.started=Clock::now();publish("checkpoint-pending");publishNpc();UpdateClock();SDL_Delay(8);return 1;
            }
        }
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(a.profile));
        if(!actor||ownerSlot(a.profile)!=a.slot||!actor->bActive||(!actor->bInSector&&!switching)||actor->bLife<OKLIFE||Clock::now()-a.started>std::chrono::seconds(110)){
            std::ofstream(dir/"error")<<"original NPC dialogue did not finish safely\n";requestGameExit();return 1;
        }
        if(a.walkGrid>=0&&!story){
            if(otherTacticalState(a.profile)!=a.walkOthers||actor->sFinalDestination!=a.walkGrid){
                std::ofstream(dir/"error")<<"original scoped walk changed another actor or was interrupted\n";requestGameExit();return 1;
            }
        }
        const bool walkSettled=a.walkGrid<0||story||actor->sGridNo==a.walkGrid;
        // The original basement introduction also starts scripted walks
        // whose arrival raises the next NPC record. Saving between them
        // can lose the unsaved original callback even when the dialogue
        // queue looks empty. Keep the original story scope until these
        // specific scripted movements and pending original item handoffs
        // have settled; do not infer facts.
        bool introductionMovementPending=false;
        if(story&&!switching&&CoopNpcStory::scope.destination==SGPSector(10,1,1)){
            CFOR_EACH_IN_TEAM(s,CIV_TEAM)if(s->bActive&&s->bInSector&&s->bLife>0&&
                (s->ubProfile==FATIMA||s->ubProfile==DIMITRI||s->ubProfile==CARLOS||s->ubProfile==MIGUEL||s->ubProfile==IRA||s->ubProfile==PACOS)&&
                ((s->ubQuoteRecord!=0&&s->sAbsoluteFinalDestination!=NOWHERE)||s->ubPendingAction==MERC_GIVEITEM||s->pTempObject||(s->uiStatusFlags&SOLDIER_ENGAGEDINACTION)))introductionMovementPending=true;
        }
        // Original RPC introduction can issue a walking/path callback on
        // the newly recruited mercenary. Saving while that path is active
        // leaves an otherwise owned NPC unable to act after the restart.
        bool recruitMovementPending=false;
        for(const auto& r:CoopRpcOwner::added){
            const auto* s=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(r.profile));
            if(!s||!s->bActive||!s->bInSector||s->bLife<OKLIFE||
               s->sFinalDestination!=s->sGridNo||!(gAnimControl[s->usAnimState].uiFlags&ANIM_STATIONARY)||
               (s->uiStatusFlags&SOLDIER_ENGAGEDINACTION)||s->pTempObject)recruitMovementPending=true;
        }
        if(walkSettled&&Clock::now()>=a.waitUntil&&!switching&&!introductionMovementPending&&!recruitMovementPending&&!view.active&&!gfWaitingForTriggerTimer&&!gpCustomizableTimerCallback&&DialogueQueueIsEmptyAndNobodyIsTalking()&&!(actor->uiStatusFlags&SOLDIER_ENGAGEDINACTION)&&
           (gAnimControl[actor->usAnimState].uiFlags&ANIM_STATIONARY)&&CanGameBeSaved())++a.idle;else a.idle=0;
        if(a.idle>=12){
            const int delivered=CheckFact(FACT_LETTER_DELIVERED,0),read=CheckFact(FACT_MIGUEL_READ_LETTER,0),quest=gubQuest[QUEST_DELIVER_LETTER];
            const bool given=a.pocket>=0&&actor->inv[a.pocket].usItem!=LETTER;
            const auto* target=a.target>=0?FindSoldierByProfileID(static_cast<ProfileID>(a.target)):nullptr;
            const bool targetHasLetter=target&&FindObj(target,LETTER)!=NO_SLOT;
            // A missing quest item is never silently accepted unless the
            // original script now owns it or records its delivery.
            // A new native RPC brings their original inventory; existing
            // owners' pockets still reconcile exactly with the prior command.
            auto existingInventory=inventoryRows(a.profile,a.pocket);
            if(!CoopRpcOwner::added.empty()){
                std::istringstream rows(existingInventory);std::ostringstream filtered;std::string line;
                while(std::getline(rows,line)){
                    std::istringstream row(line);int profile;if(!(row>>profile))throw std::runtime_error("RPC inventory row");
                    if(std::none_of(CoopRpcOwner::added.begin(),CoopRpcOwner::added.end(),[&](const auto& r){return r.profile==profile;}))filtered<<line<<'\n';
                }
                existingInventory=filtered.str();
            }
            if(existingInventory!=a.priorOthers||(given&&!delivered&&!read&&!targetHasLetter)){
                std::ofstream(dir/"error")<<"unreconciled original NPC inventory outcome\n";requestGameExit();return 1;
            }
            if(story&&(actor->sSector!=CoopNpcStory::scope.destination||actor->ubGroupID!=CoopNpcStory::scope.group)){std::ofstream(dir/"error")<<"original NPC group transition mismatch\n";requestGameExit();return 1;}
            for(const auto& r:CoopRpcOwner::added){
                const auto* recruited=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(r.profile));
                if(!recruited||r.slot!=a.slot||recruited->sSector!=actor->sSector||recruited->bAssignment<0||recruited->bAssignment>=ON_DUTY||
                   !recruited->ubGroupID||CoopGroupOwner::owner(r.profile)!=a.slot||(!CoopRpcOwner::validSalary(r.profile,r.salary)||GetProfile(static_cast<ProfileID>(r.profile)).sSalary!=r.salary)||
                   (story&&recruited->ubGroupID!=actor->ubGroupID)){
                    std::ofstream(dir/"error")<<"original RPC ownership divergence (profile "<<r.profile<<", story "<<story
                        <<", slot "<<r.slot<<", actual owner "<<CoopGroupOwner::owner(r.profile)<<", group "<<(recruited?int(recruited->ubGroupID):-1)
                        <<", actor group "<<int(actor->ubGroupID)<<", assignment "<<(recruited?int(recruited->bAssignment):-1)<<")\n";requestGameExit();return 1;
                }
            }
            if(!checkpoint()){std::ofstream(dir/"error")<<"original NPC checkpoint failed\n";requestGameExit();return 1;}
            auto path=dir/("checkpoint-"+std::to_string(saveSeq)+".npc");auto tmp=path;tmp+=".tmp";std::ofstream out(tmp);
            out<<"npc-action-1 "<<a.seq<<' '<<a.profile<<' '<<a.target<<' '<<a.kind<<' '<<a.pocket<<' '<<a.beforeDelivered<<' '<<delivered<<' '<<a.beforeRead<<' '<<read<<' '<<a.beforeQuest<<' '<<quest<<' '<<int(given)<<' '<<int(targetHasLetter)<<' '<<a.world<<'\n';out.close();
            if(!out){requestGameExit();return 1;}std::filesystem::rename(tmp,path);
            if(story){const auto& c=CoopNpcStory::scope;auto f=dir/("checkpoint-"+std::to_string(saveSeq)+".npc-story");auto t=f;t+=".tmp";std::ofstream outStory(t);
                outStory<<"npc-story-1 "<<a.seq<<' '<<c.profile<<' '<<c.group<<' '<<c.source.x<<' '<<c.source.y<<' '<<int(c.source.z)<<' '<<c.destination.x<<' '<<c.destination.y<<' '<<int(c.destination.z)<<' '<<a.world<<'\n';outStory.close();if(!outStory){requestGameExit();return 1;}std::filesystem::rename(t,f);}
            if(!CoopRpcOwner::added.empty()){
                auto f=dir/("checkpoint-"+std::to_string(saveSeq)+".rpc");auto t=f;t+=".tmp";std::ofstream rpc(t);
                rpc<<"rpc-2 "<<a.seq<<' '<<a.world<<' '<<CoopRpcOwner::added.size()<<'\n';
                for(const auto& r:CoopRpcOwner::added){const auto* recruited=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(r.profile));
                    rpc<<r.profile<<' '<<r.slot<<' '<<int(recruited->ubGroupID)<<' '<<int(recruited->bAssignment)<<' '<<int(recruited->sSector.x)<<' '<<int(recruited->sSector.y)<<' '<<int(recruited->sSector.z)<<' '<<r.salary<<'\n';}
                rpc.close();if(!rpc){requestGameExit();return 1;}std::filesystem::rename(t,f);CoopRpcOwner::added.clear();
            }
            CoopNpcStory::end();const auto seq=a.seq;npcAction.reset();pendingSave=false;publishNpc();commandResult(seq,"applied");publish("paused");return 1;
        }
        publish("checkpoint-pending");publishNpc();UpdateClock();SDL_Delay(8);return 0;
    }

    bool startQANpc(bool fresh){
        // Explicit disposable opening-quest scene only; original Fatima and
        // original letter must already exist. Do not edit quest/facts/items.
        if(!npcTracking||!std::getenv("SC13_SESSION_QA_INITIATIVE")||!fresh||!allPresent||permitted||pendingSave||!safeTacticalMotion()||
           !std::filesystem::exists(dir/"qa-npc"))return false;
        std::filesystem::remove(dir/"qa-npc");auto* target=FindSoldierByProfileID(FATIMA);auto* actor=FindSoldierByProfileIDOnPlayerTeam(51);
        if(!target||!actor||!target->bInSector||!actor->bInSector||FindObj(actor,LETTER)==NO_SLOT){std::ofstream(dir/"error")<<"QA original Fatima/letter missing\n";requestGameExit();return false;}
        GridNo spot=NOWHERE;
        for(int grid=0;grid<WORLD_MAX&&spot==NOWHERE;++grid){
            if(grid==target->sGridNo||PythSpacesAway(grid,target->sGridNo)!=1||!NewOKDestination(actor,grid,TRUE,0)||!LocationToLocationLineOfSightTest(grid,0,target->sGridNo,0,2,TRUE))continue;
            if(!TeleportSoldier(*actor,grid,false))continue;
            UINT8 direction;INT16 adjusted;if(canSeeNearbyNpc(*actor,*target)&&FindAdjacentGridEx(actor,target->sGridNo,&direction,&adjusted,TRUE,FALSE)==actor->sGridNo&&adjusted==target->sGridNo)spot=grid;
        }
        if(spot==NOWHERE){std::ofstream(dir/"error")<<"QA original NPC adjacency missing\n";requestGameExit();return false;}
        turnAction=TurnAction{0,GetWorldTotalSeconds(),Clock::now()};std::ofstream(dir/"qa-npc-confirmed")<<int(actor->ubProfile)<<' '<<int(target->ubProfile)<<' '<<1000+target->ubID<<' '<<spot<<' '<<int(FindObj(actor,LETTER))<<'\n';return true;
    }
