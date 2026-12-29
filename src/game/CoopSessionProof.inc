// Isolated local proof of one live authoritative strategic worker.
// Never a public command interface. A controller grants a short-lived permit
// only while all required accounts are connected. Native engine owns the clock.
#include "Game_Clock.h"
#include "Game_Event_Hook.h"
#include "Game_Events.h"
#include "PreBattle_Interface.h"
#include "Auto_Resolve.h"
#include "Tactical_Placement_GUI.h"
#include "CoopFinanceJournal.h"
#include "CoopDepartureJournal.h"
#include "CoopGroupOwner.h"
#include "CoopRpcOwner.h"
#include "CoopRpcBudget.h"
#include "CoopRoundState.h"
#include "CoopRealtimeProneLook.h"
#include "CoopAidJournal.h"
#include "CoopNpcDialogue.h"
#include "Civ_Quotes.h"
#include "CoopNarrativeJournal.h"
#include "CoopNoiseJournal.h"
#include "CoopNpcStoryScope.h"
#include "Exit_Grids.h"
#include "Soldier_Macros.h"
#include "Render_Fun.h"
#include "FOV.h"
#include "NPC.h"
#include "Quests.h"
#include "History.h"
#include "Facts.h"
#include "Dialogue_Control.h"
#include "Items.h"
#include "StrategicMap.h"
#include "TeamTurns.h"
#include "Vehicles.h"
#include "VehicleModel.h"
#include "Map_Screen_Helicopter.h"
#include "Handle_UI.h"
#include "Keys.h"
#include "Handle_Doors.h"
#include "Interactive_Tiles.h"
#include "Structure.h"
#include "Points.h"
#include "DirFs.h"
#include "LoadSaveMercProfile.h"
extern bool CoopChooseNormalDoorOpen(SOLDIERTYPE&);
extern void CoopBeginRealtimeAiProbe();
extern unsigned CoopEndRealtimeAiProbe();
extern void CoopBeginSightQa();
extern unsigned CoopEndSightQa();
extern bool CoopPrepareAdjacentDoorQa(SOLDIERTYPE&,std::vector<const SOLDIERTYPE*> const&,int&,bool&);
extern bool CoopPrepareDoorViewQa(std::vector<const SOLDIERTYPE*> const&,std::vector<const SOLDIERTYPE*> const&,int&,bool&);
#include "Turn_Based_Input.h"
#include "Handle_Items.h"
#include "Interface_Items.h"
#include "Interface.h"
#include "Interface_Panels.h"
#include "WorldMan.h"
#include "Interface_Dialogue.h"
#include "Soldier_Tile.h"
#include "Soldier.h"
#include "LOS.h"
#include "DisplayCover.h"
#include "Isometric_Utils.h"
#include "OppList.h"
#include "AIMMembers.h"
#include "Merc_Hiring.h"
#include "Merc_Contract.h"
#include "Town_Militia.h"
#include "Mercs_No_Account.h"
#include "Mercs_Files.h"
#include "Mercs_Account.h"
#include "Mercs.h"
#include "MERCListingModel.h"
#include <set>
#include "AIMListingModel.h"
#include "Soldier_Functions.h"
#include "GameSettings.h"
#include "Fade_Screen.h"
#if defined(__linux__)
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif
#include "Map_Screen_Interface_Bottom.h"
#include "Map_Screen_Interface.h"
#include "Map_Screen_Interface_Map.h"
#include "Strategic_Pathing.h"
#include "Strategic_Movement_Costs.h"
#include "LoadSaveObjectType.h"
#include "Items.h"
#include "ItemModel.h"
#include "Strategic_Turns.h"
#include "Queen_Command.h"
#include "Tactical_Save.h"
#include "Soldier_Create.h"
#include "Meanwhile.h"
#include "LoadSaveData.h"
#include <iomanip>

extern BOOLEAN gfTacticalDoHeliRun, gfFirstHeliRun, gfFadeOut;

namespace {
struct CoopSessionProof {
    using Clock=std::chrono::steady_clock;
    const std::filesystem::path dir;
    int stage=0,frames=0;
    bool lockAttempted=false,financeTracking=false,recruitTracking=false,militiaTracking=false,creditTracking=false,rosterTracking=false,lifecycleTracking=false,groupsTracking=false,moveTracking=false,vehicleTracking=false,clockTracking=false,inventoryTracking=false,tradeTracking=false,squadTracking=false,multiTracking=false,doorViewTracking=false,roomViewTracking=false,groundViewTracking=false,containerViewTracking=false,containerActionTracking=false,containerPickupTracking=false,containerCombatPickupTracking=false,doorActionTracking=false,motionTracking=false,lootTracking=false,moneyTracking=false,sectorTracking=false,sectorEntryTracking=false,encounterTracking=false,battleEntryTracking=false,multiBattleTracking=false,autoResolveTracking=false,dueTracking=false,initiativeTracking=false,combatActionsTracking=false,roofTracking=false,realtimeWaitTracking=false,gameAimTracking=false,aidTracking=false,pathStopTracking=false,stealthTracking=false,realtimeAidTracking=false,withdrawalTracking=false,finalWithdrawalTracking=false;
    Clock::time_point created=Clock::now();
    int leaseFd=-1;
    uint64_t permitSeq=0,saveSeq=0,commandSeq=0,hireSeq=0,contractSeq=0,militiaSeq=0,creditSeq=0,aimRevision=0,militiaRevision=0,mercRevision=0;
    bool permitted=false,allPresent=false,wasAllowed=false,pendingSave=false;
    Clock::time_point lastPermit=Clock::time_point::min(),lastPublish=Clock::time_point::min();
    int64_t permitDeadline=0;
    int requestedCompression=TIME_COMPRESS_5MINS,appliedCompression=TIME_COMPRESS_X0;
    ~CoopSessionProof() {
#if defined(__linux__)
        if(leaseFd>=0)close(leaseFd);
#endif
    }
    static int64_t utcMillis() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    }
    bool acquireLease() {
#if defined(__linux__)
        auto path=std::getenv("SC13_SESSION_LOCK");
        auto lockPath=path?std::filesystem::path(path):dir/"worker.lock";
        leaseFd=open(lockPath.c_str(),O_CREAT|O_RDWR|O_CLOEXEC|O_NOFOLLOW,0600);
        return leaseFd>=0&&flock(leaseFd,LOCK_EX|LOCK_NB)==0;
#else
        return false; // Linux-only local supervisor proof.
#endif
    }
    std::string lastState;
    std::array<int,2> ownProfiles{-1,-1};
    std::array<std::string,2> lastViews{};
    std::array<std::string,2> lastTactical{};
    std::array<uint64_t,2> tacticalRevision{},tacticalSave{},tacticalRoster{};
    std::array<uint64_t,2> sightRequestProcessed{};
    bool loadProfiles() {
        auto path=dir/"profiles";if(!std::filesystem::exists(path))return true; // standalone native QA
        std::ifstream in(path);int slot,profile;
        for(int i=0;i<2;++i){
            if(!(in>>slot>>profile)||slot!=i+1||profile<0||profile>=200)return false;
            ownProfiles[i]=profile;
        }
        std::string extra;return !(in>>extra)&&ownProfiles[0]!=ownProfiles[1];
    }
    struct OwnedRecruit {int profile,slot,days;uint32_t end;};
    std::vector<OwnedRecruit> recruits;
    struct CreditOwner {int profile,slot;bool controlled=true;};
    std::vector<CreditOwner> creditOwners;
    std::string lastMerc;
    Clock::time_point lastMercPublish=Clock::time_point::min();

    std::string lastAim;
    Clock::time_point lastAimPublish=Clock::time_point::min();
    struct OwnedDeparture { CoopDepartureJournal::Entry event;int slot; };
    std::vector<OwnedDeparture> departed;
    bool prepareDepartures() {
        if(!lifecycleTracking)return true;
        if(CoopDepartureJournal::invalid||departed.size()>CoopDepartureJournal::rows.size())return false;
        for(size_t n=departed.size();n<CoopDepartureJournal::rows.size();++n){
            const auto& e=CoopDepartureJournal::rows[n];
            if(e.profile<0||e.profile>=NUM_PROFILES||
               (e.status!=MERC_RETURNING_HOME&&e.status!=MERC_FIRED_AS_A_POW)||e.life<=0||e.life>e.maxLife||
               FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(e.profile)))return false;
            if(e.kind==MERC_TYPE__AIM_MERC){
                auto it=std::find_if(recruits.begin(),recruits.end(),[&](const auto& r){return r.profile==e.profile;});
                if(it==recruits.end())return false;
                departed.push_back({e,it->slot});recruits.erase(it);CoopGroupOwner::assign(e.profile,0);
            }else if(e.kind==MERC_TYPE__MERC&&creditTracking){
                auto it=std::find_if(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.profile==e.profile&&r.controlled;});
                if(it==creditOwners.end()||e.deposit||e.refund||e.refundOrdinal!=-1)return false;
                departed.push_back({e,it->slot});it->controlled=false;CoopGroupOwner::assign(e.profile,0);
            }else if(e.kind==MERC_TYPE__NPC&&CoopRpcOwner::enabled){
                auto it=std::find_if(CoopRpcOwner::owners.begin(),CoopRpcOwner::owners.end(),[&](const auto& r){return r.profile==e.profile;});
                if(it==CoopRpcOwner::owners.end()||e.deposit||e.refund||e.refundOrdinal!=-1)return false;
                departed.push_back({e,it->slot});CoopRpcOwner::owners.erase(it);CoopGroupOwner::assign(e.profile,0);
            }else return false;
        }
        return true;
    }
    bool writeDepartures(const std::filesystem::path& path) const {
        if(!lifecycleTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);out<<"departures-2 "<<departed.size()<<'\n';
            for(const auto& d:departed){
                const auto& e=d.event;
                out<<e.profile<<' '<<d.slot<<' '<<(e.kind==MERC_TYPE__AIM_MERC?"aim":e.kind==MERC_TYPE__NPC?"rpc":"merc")<<' '<<e.reason<<' '<<e.status<<' '<<e.life<<' '<<e.maxLife<<' '
                    <<e.deposit<<' '<<e.refundOrdinal<<' '<<e.refund<<'\n';
            }
            out.close();if(!out)return false;
            std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    size_t preparedArrivals=0;
    bool arrivalHold=false;
    uint64_t permitAckSave=0;
    bool prepareArrivals() {
        if(!groupsTracking)return true;
        if(CoopGroupOwner::invalid||preparedArrivals>CoopGroupOwner::arrivals.size())return false;
        for(;preparedArrivals<CoopGroupOwner::arrivals.size();++preparedArrivals){
            const auto& a=CoopGroupOwner::arrivals[preparedArrivals];
            const auto* soldier=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(a.profile));
            if(!soldier||ownerSlot(a.profile)!=a.slot||soldier->iTotalContractLength!=a.days||
               soldier->iEndofContractTime!=a.newEnd||soldier->ubGroupID!=a.group||soldier->bAssignment!=a.assignment)return false;
            auto r=std::find_if(recruits.begin(),recruits.end(),[&](const auto& x){return x.profile==a.profile;});
            if(r!=recruits.end()){
                if(r->days!=a.days||a.oldEnd<=0||a.newEnd<=0||(r->end!=static_cast<uint32_t>(a.oldEnd)&&r->end!=static_cast<uint32_t>(a.newEnd)))return false;
                r->end=static_cast<uint32_t>(a.newEnd);
            }
        }
        return true;
    }
    bool writeArrivals(const std::filesystem::path& path) const {
        if(!groupsTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);out<<"arrivals-1 "<<CoopGroupOwner::arrivals.size()<<'\n';
            for(const auto& a:CoopGroupOwner::arrivals)out<<a.profile<<' '<<a.slot<<' '<<a.days<<' '<<a.oldEnd<<' '<<a.newEnd<<' '<<a.group<<' '<<a.assignment<<'\n';
            out.close();if(!out)return false;
        std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    bool verifyGroups() const {
        if(!groupsTracking)return true;
        std::array<int,256> groups{};
        CFOR_EACH_IN_TEAM(s,OUR_TEAM){
            if(s->bLife<=0||s->bAssignment>=ON_DUTY||s->ubGroupID==0)continue;
            const auto slot=ownerSlot(s->ubProfile);
            if(!slot)continue;
            if(groups[s->ubGroupID]&&groups[s->ubGroupID]!=slot)return false;
            groups[s->ubGroupID]=slot;
        }
        return true;
    }
    bool loadRpcOwners(){
        if(!CoopRpcOwner::enabled)return true;
        std::ifstream in(dir/"rpc-owners");if(!in)return false;
        int profile,slot,salary;std::string line;
        while(std::getline(in,line)){
            std::istringstream row(line);std::string extra;
            if(!(row>>profile>>slot>>salary)||row>>extra||!CoopRpcOwner::validSalary(profile,salary)||slot<1||slot>2||
               CoopRpcOwner::owner(profile)||std::find(ownProfiles.begin(),ownProfiles.end(),profile)!=ownProfiles.end()||
               std::any_of(recruits.begin(),recruits.end(),[&](const auto& r){return r.profile==profile;})||
               std::any_of(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.profile==profile;}))return false;
            CoopRpcOwner::owners.push_back({profile,slot,salary});
        }
        return true;
    }
    bool verifyRecruits() {
        for(const auto& r:recruits) {
            const auto* soldier=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(r.profile));
            if(lifecycleTracking&&GetProfile(static_cast<ProfileID>(r.profile)).bMercStatus==MERC_IS_DEAD&&(!soldier||soldier->bLife==0))continue;
            if(!soldier||!soldier->bActive||soldier->ubWhatKindOfMercAmI!=MERC_TYPE__AIM_MERC||
                soldier->iTotalContractLength!=r.days||soldier->iEndofContractTime<0||static_cast<uint32_t>(soldier->iEndofContractTime)!=r.end)return false;
        }
        for(const auto& r:creditOwners){
            const auto* soldier=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(r.profile));
            if(!r.controlled){if(soldier||CoopMercBill(static_cast<ProfileID>(r.profile))<0)return false;continue;}
            if(lifecycleTracking&&GetProfile(static_cast<ProfileID>(r.profile)).bMercStatus==MERC_IS_DEAD&&(!soldier||soldier->bLife==0)&&CoopMercBill(static_cast<ProfileID>(r.profile))>=0)continue;
            if(!soldier||!soldier->bActive||soldier->ubWhatKindOfMercAmI!=MERC_TYPE__MERC||CoopMercBill(soldier->ubProfile)<0)return false;
        }
        for(const auto& r:CoopRpcOwner::owners){
            const auto pid=static_cast<ProfileID>(r.profile);
            const auto* soldier=FindSoldierByProfileIDOnPlayerTeam(pid);
            if(lifecycleTracking&&GetProfile(pid).bMercStatus==MERC_IS_DEAD&&(!soldier||soldier->bLife==0))continue;
            if(!soldier||!soldier->bActive||soldier->ubWhatKindOfMercAmI!=MERC_TYPE__NPC||GetProfile(pid).sSalary!=r.salary||!CoopRpcOwner::validSalary(r.profile,r.salary))return false;
        }
        CFOR_EACH_IN_TEAM(s,OUR_TEAM) {
            if(std::find(ownProfiles.begin(),ownProfiles.end(),int(s->ubProfile))!=ownProfiles.end())continue;
            if(std::none_of(recruits.begin(),recruits.end(),[&](const auto& r){return r.profile==s->ubProfile;})&&
               std::none_of(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.controlled&&r.profile==s->ubProfile;})&&!CoopRpcOwner::owner(s->ubProfile))return false;
        }
        return true;
    }
    bool loadRecruits() {
        std::ifstream in(dir/"recruits");if(!in)return false;
        std::string line;
        while(std::getline(in,line)){
            std::istringstream row(line);OwnedRecruit r{};std::string extra;
            if(!(row>>r.profile>>r.slot>>r.days>>r.end)||row>>extra||r.profile<0||r.profile>=NUM_PROFILES||
                r.slot<1||r.slot>2||r.days<=0||r.end==0||recruits.size()>=(lifecycleTracking?NUM_PROFILES:18)||
                std::find(ownProfiles.begin(),ownProfiles.end(),r.profile)!=ownProfiles.end()||
                std::any_of(recruits.begin(),recruits.end(),[&](const auto& p){return p.profile==r.profile;}))return false;
            recruits.push_back(r);
        }
        return true;
    }
    void publishAim() {
        if(!recruitTracking)return;
        auto now=Clock::now();
        if(lastAimPublish!=Clock::time_point::min()&&now-lastAimPublish<std::chrono::milliseconds(250))return;
        lastAimPublish=now;
        std::ostringstream data;
        for(auto listing:*GCM->aimListings()){
            const auto pid=listing->profileID;
            const auto& p=GetProfile(pid);
            const int one=AimContractPrice(pid,1,false),week=AimContractPrice(pid,7,false),fortnight=AimContractPrice(pid,14,false);
            const int deposit=p.bMedicalDeposit?p.sMedicalDepositAmount:0;
            const int gear=p.usOptionalGearCost;
            const bool valid=one>0&&week>0&&fortnight>0&&deposit>=0&&p.sMedicalDepositAmount==deposit&&gear>=0;
            const bool available=valid&&AimCoopAvailable(pid);
            data<<int(pid)<<' '<<int(available)<<' '<<std::max(0,one)<<' '<<std::max(0,week)<<' '<<std::max(0,fortnight)
                <<' '<<int(p.bMedicalDeposit!=0)<<' '<<std::max(0,deposit)<<' '<<std::max(0,gear)<<' '<<M0Probe::hex(p.zNickname);
            // Public AIM profile attributes useful when choosing a contract.
            // Never project an already hired player's evolving private stats.
            const std::array<int,13> stats={p.bLifeMax,p.bAgility,p.bDexterity,p.bStrength,p.bWisdom,p.bLeadership,p.bMarksmanship,p.bMedical,
                p.bMechanical,p.bExplosive,p.bExpLevel,p.bSkillTrait,p.bSkillTrait2};
            for(auto x:stats)data<<' '<<(available?x:-1);
            data<<'\n';
        }
        auto value=data.str();if(value==lastAim)return;
        const auto temp=dir/"aim-catalogue.tmp";
        std::ofstream out(temp);out<<"aim-2 "<<++aimRevision<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("AIM catalogue write failed");
        std::filesystem::rename(temp,dir/"aim-catalogue");lastAim=value;
    }
    bool hire(bool fresh) {
        if(!recruitTracking)return true;
        std::ifstream in(dir/"hire");
        uint64_t seq,rev;int slot,profile,days,gear,total,budget;std::string extra;
        if(!(in>>seq>>slot>>profile>>rev>>days>>gear>>total>>budget)||in>>extra||seq<=hireSeq)return true;
        hireSeq=seq;std::string result="rejected";uint32_t end=0;
        const bool safeScreen=guiCurrentScreen==GAME_SCREEN||(guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen);
        if(fresh&&allPresent&&!permitted&&!pendingSave&&safeScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&(days==1||days==7||days==14)&&(gear==0||gear==1)&&total>0&&budget>=0){
            const auto pid=static_cast<ProfileID>(profile);
            const auto& p=GetProfile(pid);
            if(rev!=aimRevision)result="stale-catalogue";
            else if(!AimCoopAvailable(pid))result="unavailable";
            else if((gear&&p.usOptionalGearCost==0)||p.sMedicalDepositAmount!=(p.bMedicalDeposit?p.sMedicalDepositAmount:0)||
                AimContractPrice(pid,days,gear!=0)!=total)result="stale-catalogue";
            else if(budget<total||GetCurrentBalance()<total)result="insufficient";
            else{
                const auto before=GetCurrentBalance();
                CoopGroupOwner::assign(profile,slot);
                const auto ret=AimHireContract(pid,days,gear!=0,total);
                auto* hired=FindSoldierByProfileIDOnPlayerTeam(pid);
                if(ret==MERC_HIRE_OK&&hired&&hired->bActive&&hired->ubWhatKindOfMercAmI==MERC_TYPE__AIM_MERC&&
                    hired->iTotalContractLength==days&&hired->iEndofContractTime>0&&GetCurrentBalance()==before-total){
                    end=hired->iEndofContractTime;
                    recruits.push_back({profile,slot,days,end});
                    if(!checkpoint()){
                        std::ofstream(dir/"error")<<"hire checkpoint failed\n";requestGameExit();return false;
                    }
                    result="applied";lastAimPublish=Clock::time_point::min();
                }else if(hired||GetCurrentBalance()!=before||ret==MERC_HIRE_OK){
                    std::ofstream(dir/"error")<<"hire mutation inconsistent\n";requestGameExit();return false;
                }else {CoopGroupOwner::assign(profile,0);result="unavailable";}
            }
        }
        auto temp=dir/"hire-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<' '<<end<<'\n';out.close();
        if(!out)throw std::runtime_error("hire result write failed");
        std::filesystem::rename(temp,dir/"hire-result");
        return true;
    }
    bool contract(bool fresh) {
        if(!recruitTracking)return true;
        std::ifstream in(dir/"contract");
        uint64_t seq;int from,to,profile,oldDays,days,total,budget;uint32_t oldEnd;std::string extra;
        if(!(in>>seq>>from>>to>>profile>>oldDays>>oldEnd>>days>>total>>budget)||in>>extra||seq<=contractSeq)return true;
        contractSeq=seq;std::string result="rejected";int newDays=0;uint32_t end=0;
        const bool safeScreen=guiCurrentScreen==GAME_SCREEN||(guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen);
        if(fresh&&allPresent&&!permitted&&!pendingSave&&safeScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           from>=1&&from<=2&&to>=1&&to<=2&&profile>=0&&profile<NUM_PROFILES&&(days==1||days==7||days==14)&&total>0&&budget>=0){
            auto it=std::find_if(recruits.begin(),recruits.end(),[&](const auto& r){return r.profile==profile&&r.slot==from&&r.days==oldDays&&r.end==oldEnd;});
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            if(it==recruits.end()||!p||!verifyRecruits()||(groupsTracking&&from!=to&&(p->fBetweenSectors||p->bAssignment==VEHICLE)))result="unavailable";
            else if(AimRenewalPrice(p->ubProfile,days)!=total)result="stale-catalogue";
            else if(budget<total||GetCurrentBalance()<total)result="insufficient";
            else{
                const auto before=GetCurrentBalance();
                std::array<unsigned char,sizeof(p->inv)> inventoryBefore{};
                std::memcpy(inventoryBefore.data(),p->inv,sizeof(p->inv));
                const auto life=p->bLife,lifeMax=p->bLifeMax,assignment=p->bAssignment;
                const auto soldierId=p->ubID;const auto sector=p->sSector;const auto arrival=p->uiTimeSoldierWillArrive;
                const bool applied=CoopAimRenewContract(*p,days,total,from!=to);
                if(applied&&(p->ubID!=soldierId||p->bLife!=life||p->bLifeMax!=lifeMax||p->bAssignment!=assignment||
                    p->sSector!=sector||p->uiTimeSoldierWillArrive!=arrival||std::memcmp(inventoryBefore.data(),p->inv,sizeof(p->inv))!=0)){
                    std::ofstream(dir/"error")<<"contract changed soldier identity, health, sector or inventory\n";requestGameExit();return false;
                }
                if(applied&&GetCurrentBalance()==before-total){
                    newDays=p->iTotalContractLength;end=static_cast<uint32_t>(p->iEndofContractTime);
                    it->slot=to;it->days=newDays;it->end=end;
                    CoopGroupOwner::assign(profile,to);
                    if(groupsTracking&&from!=to&&assignment<ON_DUTY){
                        AddCharacterToAnySquad(p);
                        if(p->sSector!=sector||p->bLife!=life||std::memcmp(inventoryBefore.data(),p->inv,sizeof(p->inv))!=0){
                            std::ofstream(dir/"error")<<"invalid original squad reassignment\n";requestGameExit();return false;
                        }
                    }
                    if(!checkpoint()){
                        std::ofstream(dir/"error")<<"contract checkpoint failed\n";requestGameExit();return false;
                    }
                    result="applied";lastAimPublish=Clock::time_point::min();
                }else if(GetCurrentBalance()!=before||p->iTotalContractLength!=oldDays||p->iEndofContractTime<0||static_cast<uint32_t>(p->iEndofContractTime)!=oldEnd){
                    std::ofstream(dir/"error")<<"contract mutation inconsistent\n";requestGameExit();return false;
                }else result="unavailable";
            }
        }
        auto temp=dir/"contract-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<' '<<newDays<<' '<<end<<'\n';out.close();
        if(!out)throw std::runtime_error("contract result write failed");
        std::filesystem::rename(temp,dir/"contract-result");return true;
    }
    std::string lastMilitia;
    Clock::time_point lastMilitiaPublish=Clock::time_point::min();
    int ownerSlot(int profile) const {
        auto it=std::find(ownProfiles.begin(),ownProfiles.end(),profile);
        if(it!=ownProfiles.end())return int(it-ownProfiles.begin())+1;
        auto found=std::find_if(recruits.begin(),recruits.end(),[&](const auto& r){return r.profile==profile;});
        if(found!=recruits.end())return found->slot;
        const auto credit=std::find_if(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.controlled&&r.profile==profile;});
        return credit==creditOwners.end()?CoopRpcOwner::owner(profile):credit->slot;
    }
    void publishMilitia() {
        if(!militiaTracking)return;
        auto now=Clock::now();
        if(lastMilitiaPublish!=Clock::time_point::min()&&now-lastMilitiaPublish<std::chrono::milliseconds(250))return;
        lastMilitiaPublish=now;
        std::ostringstream data;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM){
            const auto slot=ownerSlot(s->ubProfile);
            if(!slot||!CoopMilitiaTrainingEligible(*s,s->sSector))continue;
            data<<int(s->ubProfile)<<' '<<slot<<' '<<int(s->sSector.x)<<' '<<int(s->sSector.y)<<' '<<MILITIA_TRAINING_COST<<'\n';
        }
        auto value=data.str();if(militiaRevision&&value==lastMilitia)return;
        auto temp=dir/"militia-catalogue.tmp";
        std::ofstream out(temp);out<<"militia-1 "<<++militiaRevision<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("militia catalogue write failed");
        std::filesystem::rename(temp,dir/"militia-catalogue");lastMilitia=value;
    }
    bool militia(bool fresh) {
        if(!militiaTracking)return true;
        std::ifstream in(dir/"militia");
        uint64_t seq,rev;int slot,profile,x,y,cost,budget;std::string extra;
        if(!(in>>seq>>slot>>profile>>rev>>x>>y>>cost>>budget)||in>>extra||seq<=militiaSeq)return true;
        militiaSeq=seq;std::string result="rejected";
        const bool safeScreen=guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen;
        if(fresh&&allPresent&&!permitted&&!pendingSave&&safeScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&x>=1&&x<=16&&y>=1&&y<=16&&cost==MILITIA_TRAINING_COST&&budget>=0){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            const SGPSector sector(x,y,0);
            if(rev!=militiaRevision)result="stale-catalogue";
            else if(!p||ownerSlot(profile)!=slot||!CoopMilitiaTrainingEligible(*p,sector))result="unavailable";
            else if(budget<cost||GetCurrentBalance()<cost)result="insufficient";
            else{
                const auto before=GetCurrentBalance();const auto assignment=p->bAssignment;
                if(CoopStartMilitiaTraining(*p,sector,cost)&&GetCurrentBalance()==before-cost&&p->bAssignment==TRAIN_TOWN&&
                    SectorInfo[sector.AsByte()].fMilitiaTrainingPaid){
                    if(!checkpoint()){
                        std::ofstream(dir/"error")<<"militia checkpoint failed\n";requestGameExit();return false;
                    }
                    result="applied";lastMilitiaPublish=Clock::time_point::min();
                }else if(GetCurrentBalance()!=before||p->bAssignment!=assignment||SectorInfo[sector.AsByte()].fMilitiaTrainingPaid){
                    std::ofstream(dir/"error")<<"militia mutation inconsistent\n";requestGameExit();return false;
                }else result="unavailable";
            }
        }
        auto temp=dir/"militia-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<'\n';out.close();
        if(!out)throw std::runtime_error("militia result write failed");
        std::filesystem::rename(temp,dir/"militia-result");return true;
    }
    bool loadCredit() {
        std::ifstream start(dir/"credit-account-start");int status,site;std::string extra;
        if(!(start>>status>>site)||start>>extra||status!=LaptopSaveInfo.gubPlayersMercAccountStatus||site!=int(CoopMercSiteAvailable()))return false;
        std::ifstream in(dir/"credit-recruits");if(!in)return false;
        std::string line;
        while(std::getline(in,line)){
            std::istringstream row(line);CreditOwner r{};int days,rate,controlled=1;
            if(!(row>>r.profile>>r.slot>>days>>rate)||(lifecycleTracking&&(!(row>>controlled)||(controlled!=0&&controlled!=1)))||
                row>>extra||r.profile<0||r.profile>=NUM_PROFILES||r.slot<1||r.slot>2||
                days<0||rate<=0||creditOwners.size()>=18||ownerSlot(r.profile)!=0||
                std::any_of(creditOwners.begin(),creditOwners.end(),[&](const auto& x){return x.profile==r.profile;}))return false;
            r.controlled=controlled==1;
            const auto& p=GetProfile(static_cast<ProfileID>(r.profile));
            if(p.iMercMercContractLength!=days||p.sSalary!=rate)return false;
            creditOwners.push_back(r);
        }
        return true;
    }
    bool writeCreditSnapshot(const std::filesystem::path& path) {
        if(!creditTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);
            out<<(lifecycleTracking?"merc-credit-2 ":"merc-credit-1 ")<<int(LaptopSaveInfo.gubPlayersMercAccountStatus)<<' '<<int(CoopMercSiteAvailable())<<' '<<creditOwners.size()<<'\n';
            for(const auto& r:creditOwners){
                const auto& p=GetProfile(static_cast<ProfileID>(r.profile));
                if(p.sSalary<=0||p.iMercMercContractLength<0||CoopMercBill(static_cast<ProfileID>(r.profile))<0)return false;
                out<<r.profile<<' '<<r.slot<<' '<<p.iMercMercContractLength<<' '<<p.sSalary;
                if(lifecycleTracking)out<<' '<<int(r.controlled);
                out<<'\n';
            }
            out.close();if(!out)return false;
            std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    void publishMerc() {
        if(!creditTracking)return;
        auto now=Clock::now();
        if(lastMercPublish!=Clock::time_point::min()&&now-lastMercPublish<std::chrono::milliseconds(250))return;
        lastMercPublish=now;
        std::ostringstream data;
        const int site=CoopMercSiteAvailable(),status=LaptopSaveInfo.gubPlayersMercAccountStatus;
        data<<site<<' '<<status<<'\n';std::set<int> seen;
        if(site)for(auto listing:GCM->getMERCListings()){
            if(listing->index>LaptopSaveInfo.gubLastMercIndex)continue;
            const auto pid=GetProfileIDFromMERCListing(listing);
            if(!seen.insert(pid).second)continue;
            const auto& p=GetProfile(pid);
            data<<int(pid)<<' '<<int(CoopMercHireAvailable(pid))<<' '<<std::max(0,int(p.sSalary))<<' '<<M0Probe::hex(p.zNickname)<<'\n';
        }
        auto value=data.str();if(mercRevision&&value==lastMerc)return;
        auto temp=dir/"merc-catalogue.tmp";
        std::ofstream out(temp);out<<"merc-1 "<<++mercRevision<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("MERC catalogue write failed");
        std::filesystem::rename(temp,dir/"merc-catalogue");lastMerc=value;
    }
    bool credit(bool fresh) {
        if(!creditTracking)return true;
        std::ifstream in(dir/"credit");
        uint64_t seq,rev;int slot,profile,total,budget;std::string action,extra;
        if(!(in>>seq>>slot>>profile>>rev>>action>>total>>budget)||in>>extra||seq<=creditSeq)return true;
        creditSeq=seq;std::string result="rejected";
        const bool safeScreen=guiCurrentScreen==GAME_SCREEN||(guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen);
        if(fresh&&allPresent&&!permitted&&!pendingSave&&safeScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           slot>=1&&slot<=2&&budget>=0&&rev==mercRevision){
            const int before=GetCurrentBalance();bool applied=false;
            if(action=="open"&&profile==-1&&total==0){
                applied=CoopMercOpenAccount();if(!applied)result="unavailable";
            }else if(action=="hire"&&profile>=0&&profile<NUM_PROFILES&&total==0){
                const auto pid=static_cast<ProfileID>(profile);
                if(ownerSlot(profile)!=0||!CoopMercHireAvailable(pid))result="unavailable";
                else if((CoopGroupOwner::assign(profile,slot),CoopMercHire(pid))){
                    auto* hired=FindSoldierByProfileIDOnPlayerTeam(pid);
                    if(!hired||hired->ubWhatKindOfMercAmI!=MERC_TYPE__MERC||GetProfile(pid).iMercMercContractLength!=1){
                        std::ofstream(dir/"error")<<"invalid original MERC credit hire\n";requestGameExit();return false;
                    }
                    auto prior=std::find_if(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.profile==profile;});
                    if(prior!=creditOwners.end()){
                        if(prior->controlled){std::ofstream(dir/"error")<<"MERC duplicate ownership\n";requestGameExit();return false;}
                        prior->slot=slot;prior->controlled=true;
                    }else creditOwners.push_back({profile,slot,true});
                    applied=true;
                }else if(FindSoldierByProfileIDOnPlayerTeam(pid)){
                    std::ofstream(dir/"error")<<"MERC hire changed soldier on rejection\n";requestGameExit();return false;
                }else {CoopGroupOwner::assign(profile,0);result="unavailable";}
            }else if(action=="pay"&&profile>=0&&profile<NUM_PROFILES&&total>0){
                const auto pid=static_cast<ProfileID>(profile);
                auto found=std::find_if(creditOwners.begin(),creditOwners.end(),[&](const auto& r){return r.profile==profile&&r.slot==slot;});
                if(found==creditOwners.end())result="unavailable";
                else if(CoopMercBill(pid)!=total)result="stale-catalogue";
                else if(budget<total||before<total)result="insufficient";
                else{
                    std::vector<int> otherDays;for(const auto& r:creditOwners)otherDays.push_back(GetProfile(static_cast<ProfileID>(r.profile)).iMercMercContractLength);
                    applied=CoopMercPayBill(pid,total);
                    if(applied)for(size_t i=0;i<creditOwners.size();++i)
                        if(GetProfile(static_cast<ProfileID>(creditOwners[i].profile)).iMercMercContractLength!=(creditOwners[i].profile==profile?0:otherDays[i])){
                            std::ofstream(dir/"error")<<"MERC payment changed unrelated debt\n";requestGameExit();return false;
                        }
                    if(!applied)result="unavailable";
                }
            }
            if(applied){
                if(GetCurrentBalance()!=before-(action=="pay"?total:0)||!checkpoint()){
                    std::ofstream(dir/"error")<<"MERC credit checkpoint failed\n";requestGameExit();return false;
                }
                result="applied";lastMercPublish=Clock::time_point::min();
            }else if(GetCurrentBalance()!=before){
                std::ofstream(dir/"error")<<"MERC changed money on rejection\n";requestGameExit();return false;
            }
        }else if(rev!=mercRevision)result="stale-catalogue";
        auto temp=dir/"credit-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<'\n';out.close();
        if(!out)throw std::runtime_error("MERC result write failed");
        std::filesystem::rename(temp,dir/"credit-result");return true;
    }
    void publishOwnViews() {
        for(size_t i=0;i<ownProfiles.size();++i){
            const auto profile=ownProfiles[i];if(profile<0)continue;
            const auto* soldier=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            std::ostringstream data;data<<profile;
            if(soldier)data<<" 1 "<<int(soldier->bLife)<<' '<<int(soldier->bLifeMax)<<' '<<int(soldier->bAgility)<<' '<<int(soldier->bAssignment);
            else data<<" 0 0 0 0 -1";
            data<<'\n';const auto value=data.str();if(value==lastViews[i])continue;
            const auto name="view-"+std::to_string(i+1);
            const auto temp=dir/(name+".tmp");
            std::ofstream out(temp);out<<value;out.close();
            if(!out)throw std::runtime_error("session view write failed");
            std::filesystem::rename(temp,dir/name);lastViews[i]=value;
        }
    }

    std::set<int> lastConfirmedDeaths;
    std::set<int> confirmedDeaths() const {
        std::set<int> result;
        const auto add=[&](int profile){
            if(profile>=0&&GetProfile(static_cast<ProfileID>(profile)).bMercStatus==MERC_IS_DEAD)result.insert(profile);
        };
        for(auto profile:ownProfiles)add(profile);
        for(const auto& r:recruits)add(r.profile);
        for(const auto& r:creditOwners)if(r.controlled)add(r.profile);
        for(const auto& r:CoopRpcOwner::owners)add(r.profile);
        return result;
    }
    uint64_t rosterRevision=0,lastRosterSave=UINT64_MAX;
    std::string lastRoster;
    static int originalTrainingGain(const MERCPROFILESTRUCT& p,int stat){
        switch(stat){
            case STRENGTH:return p.sStrengthGain;case DEXTERITY:return p.sDexterityGain;
            case AGILITY:return p.sAgilityGain;case HEALTH:return p.sLifeGain;
            case MARKSMANSHIP:return p.sMarksmanshipGain;case MEDICAL:return p.sMedicalGain;
            case MECHANICAL:return p.sMechanicGain;case LEADERSHIP:return p.sLeadershipGain;
            case EXPLOSIVE_ASSIGN:return p.sExplosivesGain;
            default:throw std::runtime_error("invalid original training stat");
        }
    }
    std::string rosterRows(bool strictDeath) const {
        std::ostringstream data;
        auto emit=[&](int profile,int slot,const char* type){
            const auto pid=static_cast<ProfileID>(profile);
            const auto* s=FindSoldierByProfileIDOnPlayerTeam(pid);
            const bool dead=GetProfile(pid).bMercStatus==MERC_IS_DEAD||(!strictDeath&&s&&s->bLife==0);
            data<<profile<<' '<<slot<<' '<<type<<' ';
            if(s&&s->bActive&&(dead||s->bLife>0)){
                data<<(dead?"dead":"active")<<' '<<int(s->bLife)<<' '<<int(s->bLifeMax)<<' '<<int(s->bAgility)<<' '
                    <<int(s->sSector.x)<<' '<<int(s->sSector.y)<<' '<<int(s->sSector.z)<<' '<<int(s->bAssignment)<<' '
                    <<int(s->ubGroupID)<<' '<<int(s->fBetweenSectors);
            }else data<<(dead?"dead":"missing")<<" 0 0 0 -1 -1 -1 -1 0 0";
            if(moveTracking){
                int dx=0,dy=0,nx=0,ny=0;uint32_t eta=0;
                if(s&&s->bActive&&!dead&&s->bLife>0&&s->bAssignment>=0&&s->bAssignment<ON_DUTY&&s->ubGroupID&&s->sSector.z==0){
                    if(GetLengthOfMercPath(s)>0){
                        const auto dest=SGPSector::FromStrategicIndex(GetLastSectorIdInCharactersPath(s));
                        if(dest.IsValid()){dx=dest.x;dy=dest.y;}
                    }
                    const auto* g=GetSoldierGroup(*s);
                    if(g&&g->fBetweenSectors&&g->ubNext.IsValid()){nx=g->ubNext.x;ny=g->ubNext.y;eta=g->uiArrivalTime;}
                }
                data<<' '<<dx<<' '<<dy<<' '<<nx<<' '<<ny<<' '<<eta;
                if(s&&s->bActive&&!dead&&s->bLife>0&&(s->bAssignment==TRAIN_SELF||s->bAssignment==TRAIN_TEAMMATE||s->bAssignment==TRAIN_BY_OTHER))data<<' '<<int(s->bTrainStat)<<' '<<originalTrainingGain(GetProfile(pid),s->bTrainStat);
            }
            data<<'\n';
        };
        for(size_t i=0;i<ownProfiles.size();++i)if(ownProfiles[i]>=0)emit(ownProfiles[i],int(i+1),"imp");
        for(const auto& r:recruits)emit(r.profile,r.slot,"aim");
        for(const auto& r:creditOwners)if(r.controlled)emit(r.profile,r.slot,"merc");
        for(const auto& r:CoopRpcOwner::owners)emit(r.profile,r.slot,"rpc");
        return data.str();
    }
    bool writeLifecycle(const std::filesystem::path& path,uint64_t serial) const {
        if(!lifecycleTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);out<<(moveTracking?"roster-2 1 ":"roster-1 1 ")<<serial<<'\n'<<rosterRows(true);out.close();
            if(!out)return false;
            std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    void publishRoster() {
        if(!rosterTracking)return;
        const auto value=rosterRows(false);
        if(lastRosterSave==saveSeq&&lastRoster==value)return;
        auto temp=dir/"roster.tmp";
        std::ofstream out(temp);out<<(moveTracking?"roster-2 ":"roster-1 ")<<++rosterRevision<<' '<<saveSeq<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("roster write failed");
        std::filesystem::rename(temp,dir/"roster");lastRoster=value;lastRosterSave=saveSeq;
    }

    // Only acquired original common resources. Enemy vehicles and
    // undiscovered ground vehicles never enter the strategic catalogue.
    uint64_t vehicleRevision=0,lastVehicleSave=UINT64_MAX;
    std::string lastVehicleCatalogue;
    void publishVehicleCatalogue(){
        if(!vehicleTracking)return;
        std::ostringstream data;unsigned count=0;
        CFOR_EACH_VEHICLE(v){
            if(v.fDestroyed||!v.sSector.IsValid()||v.sSector.z!=0||!v.ubMovementGroup||
               (v.ubVehicleType!=HUMMER&&v.ubVehicleType!=ICE_CREAM_TRUCK&&v.ubVehicleType!=HELICOPTER))continue;
            const bool heli=IsHelicopter(v);
            if(v.ubVehicleType==HELICOPTER&&!heli)continue;
            const auto pid=GCM->getVehicle(v.ubVehicleType)->profile;
            const bool usable=OKUseVehicle(pid);
            const bool moving=v.fBetweenSectors||(heli&&(fHelicopterIsAirBorne||fHoveringHelicopter||fHeliReturnStraightToBase));
            const auto* vehicle=heli?nullptr:FindSoldierType(v);
            unsigned eligibility=0;
            if(usable&&!moving){
                CFOR_EACH_IN_TEAM(s,OUR_TEAM){
                    const int slot=ownerSlot(s->ubProfile);
                    if(slot<1||slot>2||!s->bActive||s->bLife<OKLIFE||s->bCollapsed||s->bAssignment<0||s->bAssignment>=ON_DUTY)continue;
                    if(IsThisVehicleAccessibleToSoldier(*s,v))eligibility|=1u<<(slot-1);
                }
            }
            if(!heli&&!(vehicle&&vehicle->bTeam==OUR_TEAM)&&!eligibility)continue;
            const auto seats=GetVehicleSeats(v);const auto occupied=GetNumberInVehicle(v);
            if(seats<1||seats>MAX_PASSENGERS_IN_VEHICLE||occupied<0||occupied>seats)continue;
            data<<VEHICLE2ID(v)<<' '<<int(v.ubVehicleType)<<' '<<int(v.ubMovementGroup)<<' '<<int(v.sSector.x)<<' '<<int(v.sSector.y)<<' '
                <<int(moving)<<' '<<int(usable&&!moving)<<' '<<int(seats)<<' '<<occupied<<' '<<eligibility<<'\n';
            ++count;
        }
        const auto value=data.str();if(lastVehicleSave==saveSeq&&lastVehicleCatalogue==value)return;
        const auto temp=dir/"vehicle-catalogue.tmp";std::ofstream out(temp);
        out<<"vehicle-1 "<<++vehicleRevision<<' '<<saveSeq<<' '<<count<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("Original vehicle catalogue write failed");
        std::filesystem::rename(temp,dir/"vehicle-catalogue");lastVehicleCatalogue=value;lastVehicleSave=saveSeq;
    }

    uint64_t inventoryRevision=0,lastInventorySave=UINT64_MAX,lastInventoryRoster=0;
    std::string lastInventory;
    Clock::time_point lastInventoryPublish=Clock::time_point::min();
    // Fingerprint the canonical original save representation, not padding
    // bytes or a client-supplied item summary. This is a stale-object token,
    // NOT a capability/authorization token.
    static std::string inventoryFingerprint(const OBJECTTYPE& object) {
        if(!object.usItem||!object.ubNumberOfObjects)return "0000000000000000";
        std::array<uint8_t,sizeof(OBJECTTYPE)> bytes{};
        DataWriter writer(bytes.data());InjectObject(writer,&object);
        if(writer.getConsumed()!=bytes.size())throw std::runtime_error("inventory object serialization");
        uint64_t hash=14695981039346656037ULL;
        for(auto b:bytes){hash^=b;hash*=1099511628211ULL;}
        std::ostringstream result;result<<std::hex<<std::setfill('0')<<std::setw(16)<<hash;
        return result.str();
    }
    std::string inventoryRows(int skipProfile=-1,int skipSlot=-1,int skipOther=-1,int skipOtherSlot=-1) const {
        std::ostringstream data;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM){
            const auto owner=ownerSlot(s->ubProfile);
            if(!owner||!s->bActive||s->bLife<=0||GetProfile(s->ubProfile).bMercStatus==MERC_IS_DEAD)continue;
            for(int inv=0;inv<NUM_INV_SLOTS;++inv){
                if((s->ubProfile==skipProfile&&inv==skipSlot)||(s->ubProfile==skipOther&&inv==skipOtherSlot))continue;
                const auto& o=s->inv[inv];
                const bool present=o.usItem&&o.ubNumberOfObjects>0;
                data<<int(s->ubProfile)<<' '<<owner<<' '<<inv<<' ';
                if(present)data<<o.usItem<<' '<<int(o.ubNumberOfObjects)<<' '<<int(o.bStatus[0])<<' '<<inventoryFingerprint(o);
                else data<<"0 0 0 0000000000000000";
                if(moneyTracking)data<<' '<<(present&&o.usItem==MONEY?o.uiMoneyAmount:0);
                data<<'\n';
            }
        }
        return data.str();
    }
    bool writeInventoryCheckpoint(const std::filesystem::path& path,uint64_t serial) const {
        if(!inventoryTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);out<<(moneyTracking?"inventory-2 1 ":"inventory-1 1 ")<<serial<<" 1\n"<<inventoryRows();out.close();
            if(!out)return false;
            std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    void publishInventory() {
        if(!inventoryTracking)return;
        auto now=Clock::now();
        if(lastInventorySave==saveSeq&&lastInventoryRoster==rosterRevision&&
           lastInventoryPublish!=Clock::time_point::min()&&now-lastInventoryPublish<std::chrono::milliseconds(250))return;
        lastInventoryPublish=now;
        const auto value=inventoryRows();
        if(lastInventorySave==saveSeq&&lastInventoryRoster==rosterRevision&&lastInventory==value)return;
        const auto temp=dir/"inventory.tmp";
        std::ofstream out(temp);out<<(moneyTracking?"inventory-2 ":"inventory-1 ")<<++inventoryRevision<<' '<<saveSeq<<' '<<rosterRevision<<'\n'<<value;out.close();
        if(!out)throw std::runtime_error("private inventory write failed");
        std::filesystem::rename(temp,dir/"inventory");lastInventory=value;lastInventorySave=saveSeq;lastInventoryRoster=rosterRevision;
    }

    bool supportedSessionSector() const {
        if(!sectorTracking)return gWorldSector==SGPSector(9,1,0);
        // Base surface maps only. Do not silently substitute a different
        // alternate map or meanwhile scene on the remote renderer.
        return gWorldSector.IsValid()&&gWorldSector.z>=0&&gWorldSector.z<=3&&(gWorldSector.z==0||undergroundTracking)&&!gfUseAlternateMap&&!AreInMeanwhile()&&
               !GetSectorFlagStatus(gWorldSector,SF_USE_ALTERNATE_MAP);
    }
    bool canSeeNearbyAlly(const SOLDIERTYPE& viewer,const SOLDIERTYPE& ally) const {
        if(!aidTracking||viewer.bTeam!=OUR_TEAM||ally.bTeam!=OUR_TEAM||viewer.ubID==ally.ubID||viewer.bLife<OKLIFE||
           !viewer.bActive||!viewer.bInSector||!ally.bActive||!ally.bInSector||ally.bLife<=0||viewer.bLevel!=ally.bLevel||
           viewer.sGridNo<0||viewer.sGridNo>=WORLD_MAX||ally.sGridNo<0||ally.sGridNo>=WORLD_MAX||PythSpacesAway(viewer.sGridNo,ally.sGridNo)>2)return false;
        // The original excludes same-team actors from opponent lists. For
        // nearby allies only, check original visibility range and line of sight.
        const auto limit=std::min<int>(2,DistanceVisible(&viewer,DIRECTION_IRRELEVANT,0,ally.sGridNo,ally.bLevel));
        return limit>0&&SoldierToSoldierLineOfSightTest(&viewer,&ally,limit,TRUE)!=0;
    }
    static int originalDisplayHeight(const SOLDIERTYPE& s){
        if(s.ubDesiredHeight==NO_DESIRED_HEIGHT&&s.usAnimState<NUMANIMATIONSTATES)return gAnimControl[s.usAnimState].ubEndHeight;
        return s.ubDesiredHeight;
    }
    // Original virtual-inventory reload offer for an empty equipped game item.
    // The engine chooses its own ammunition slot and normal AP requirement.
    struct GameReloadOffer {int rounds=-1,pocket=-1,cost=0;};
    GameReloadOffer gameReloadOffer(const SOLDIERTYPE& s) const {
        const auto& hand=s.inv[HANDPOS];
        if(GCM->getItem(hand.usItem)->getItemClass()!=IC_GUN||hand.ubNumberOfObjects!=1)return {};
        GameReloadOffer result{int(hand.ubGunShotsLeft),-1,0};
        if(result.rounds!=0||s.service_partner)return result;
        const auto pocket=FindAmmoToReload(&s,HANDPOS,NO_SLOT);
        if(pocket<SECONDHANDPOS||pocket>=NUM_INV_SLOTS)return result;
        const auto& ammo=s.inv[pocket];if(!ammo.ubNumberOfObjects||!GCM->getItem(ammo.usItem)->asAmmo())return result;
        // Original cost query is read-only despite its legacy pointer signature.
        const auto cost=GetAPsToReloadGunWithAmmo(const_cast<OBJECTTYPE*>(&hand),const_cast<OBJECTTYPE*>(&ammo));
        if(cost>0){result.pocket=pocket;result.cost=cost;}return result;
    }
    static int gameAmmoPoints(const OBJECTTYPE& object){
        if(!object.usItem&&!object.ubNumberOfObjects)return 0;
        if(!GCM->getItem(object.usItem)->asAmmo()||object.ubNumberOfObjects<1||object.ubNumberOfObjects>8)return -1;
        int total=0;for(int i=0;i<object.ubNumberOfObjects;++i)total+=object.ubShotsLeft[i];return total;
    }
    // An original movement path can be suspended by the AP boundary. The
    // old client offers a way to cancel it, distinct from a busy animation.
    static bool pausedOwnMovement(const SOLDIERTYPE& s) {
        return s.bLife>=OKLIFE&&!s.bCollapsed&&!s.bMoved&&s.fNoAPToFinishMove&&
            !s.service_partner&&s.ubPathIndex<s.ubPathDataSize&&
            bool(gAnimControl[s.usAnimState].uiFlags&ANIM_MOVING);
    }
    // Discarded native QA only. This exercises the original engine's virtual
    // empty-tile LOS on the owned IMP's already-observed ground tiles. It is
    // not the final remote query: actual unknown dynamic geometry has not yet
    // been isolated, so the results must never be published by production.
    std::set<int> qaSightProved;
    void qaVirtualSightColours(int slot,const SOLDIERTYPE& viewer) {
        const auto* destination=std::getenv("SC13_SESSION_QA_VIRTUAL_SIGHT_PATH");
        if(!destination||qaSightProved.count(slot)||!roomViewTracking||
           gWorldSector.z!=0||viewer.bLevel!=0||viewer.bLife<OKLIFE||ownerSlot(viewer.ubProfile)!=slot)return;
        const auto observed=CoopQueryObservedVisibility(const_cast<SOLDIERTYPE*>(&viewer));
        std::set<int> rooms(observed.rooms.begin(),observed.rooms.end());
        const int centre=viewer.sGridNo,radius=4;
        std::map<int,std::pair<int,int>> colours;
        int parity=0,mismatch=0;
        const auto start=Clock::now();
        for(const int grid:observed.groundTiles){
            if(grid<0||grid>=WORLD_MAX||std::abs(grid%WORLD_COLS-centre%WORLD_COLS)>radius||
               std::abs(grid/WORLD_COLS-centre/WORLD_COLS)>radius||colours.count(grid))continue;
            const auto room=GetRoom(grid);
            if(room!=NO_ROOM&&!rooms.count(room))continue;
            const auto colour=CoopVirtualEmptyTileSightColour(&viewer,grid);
            if(colour!=1&&colour!=2&&colour!=3&&colour!=5)throw std::runtime_error("invalid original virtual sight colour");
            const int range=CoopEmptyTileSightRange(&viewer,grid,0);
            if(range<0||range>255)throw std::runtime_error("invalid original virtual sight range");
            colours.emplace(grid,std::make_pair(int(colour),range));
            const auto oracle=CoopOriginalEmptyTileSightColourForProof(&viewer,grid);
            if(oracle){++parity;if(oracle!=colour)++mismatch;}
        }
        if(colours.empty())return;
        const auto micros=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
        std::filesystem::path target=std::filesystem::path(destination)/("qa-sight-"+std::to_string(slot));
        auto temp=target;temp+=".tmp";
        std::ofstream out(temp);out<<"qa-sight-1 "<<slot<<' '<<int(viewer.ubProfile)<<' '<<saveSeq<<' '<<GetWorldTotalSeconds()<<' '<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<' '<<centre<<' '<<radius<<' '<<colours.size()<<' '<<parity<<' '<<mismatch<<' '<<micros<<'\n';
        for(const auto& [grid,value]:colours)out<<grid<<' '<<value.first<<' '<<value.second<<'\n';
        out.close();if(!out)throw std::runtime_error("original virtual sight QA write failed");
        std::filesystem::rename(temp,target);qaSightProved.insert(slot);
    }
    // Explicit, disposable copy only. Not a production query: geometry and
    // hidden actor counterfactuals must be isolated before exposing colours.
    std::set<int> qaCoverProved;
    void qaOriginalCoverColours(int slot,const SOLDIERTYPE& viewer,const std::vector<const SOLDIERTYPE*>& admitted) {
        const auto* destination=std::getenv("SC13_SESSION_QA_ORIGINAL_COVER_PATH");
        if(!destination||qaCoverProved.count(slot)||!roomViewTracking||
           gWorldSector.z!=0||viewer.bLevel!=0||viewer.bLife<OKLIFE||ownerSlot(viewer.ubProfile)!=slot)return;
        const auto observed=CoopQueryObservedVisibility(const_cast<SOLDIERTYPE*>(&viewer));
        const std::set<int> rooms(observed.rooms.begin(),observed.rooms.end());
        const int centre=viewer.sGridNo,radius=4;
        std::map<int,int> colours;
        const auto start=Clock::now();
        if(!admitted.empty())for(const int grid:observed.groundTiles){
            if(grid<0||grid>=WORLD_MAX||std::abs(grid%WORLD_COLS-centre%WORLD_COLS)>radius||
               std::abs(grid/WORLD_COLS-centre/WORLD_COLS)>radius||colours.count(grid))continue;
            const auto room=GetRoom(grid);
            if(room!=NO_ROOM&&!rooms.count(room))continue;
            const auto colour=CoopOriginalKnownCoverColourForProof(&viewer,grid,ANIM_STAND,admitted);
            if(colour<1||colour>5)throw std::runtime_error("invalid original cover colour");
            colours.emplace(grid,colour);
        }
        if(!admitted.empty()&&colours.empty())return;
        const auto micros=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
        std::filesystem::path target=std::filesystem::path(destination)/("qa-cover-"+std::to_string(slot));
        auto temp=target;temp+=".tmp";
        std::ofstream out(temp);out<<"qa-cover-1 "<<slot<<' '<<int(viewer.ubProfile)<<' '<<saveSeq<<' '<<GetWorldTotalSeconds()<<' '<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<' '<<centre<<' '<<radius<<' '<<admitted.size()<<' '<<colours.size()<<' '<<micros<<'\n';
        for(const auto& [grid,colour]:colours)out<<grid<<' '<<colour<<'\n';
        out.close();if(!out)throw std::runtime_error("original cover QA write failed");
        std::filesystem::rename(temp,target);qaCoverProved.insert(slot);
    }
    // Range-only query of one owned merc on its own currently observed ground.
    // No CTGT, no opponent lookup for the hypothetical target, no authority
    // mutation. The browser computes geometry against its admitted replica.
    void publishSightRange(size_t i,const std::vector<const SOLDIERTYPE*>& own) {
        if(!std::getenv("SC13_SESSION_SIGHT_VIEW")||!multiTracking||!roomViewTracking||
           gWorldSector.z!=0||!gfWorldLoaded||guiCurrentScreen!=GAME_SCREEN)return;
        const auto requestPath=dir/("sight-request-"+std::to_string(i+1));
        std::ifstream in(requestPath);
        uint64_t serial=0,rev=0,requestedSave=0,requestedRoster=0;int profile=-1;std::string extra;
        if(!(in>>serial>>profile>>rev>>requestedSave>>requestedRoster)||(in>>extra)||
            !serial||serial<=sightRequestProcessed[i])return;
        sightRequestProcessed[i]=serial;
        if(rev!=tacticalRevision[i]||requestedSave!=saveSeq||tacticalSave[i]!=saveSeq||
           requestedRoster!=rosterRevision||tacticalRoster[i]!=rosterRevision||
           profile<0||profile>=NUM_PROFILES||ownerSlot(profile)!=int(i+1))return;
        const auto found=std::find_if(own.begin(),own.end(),[&](const auto* actor){return actor->ubProfile==profile;});
        if(found==own.end())return;
        const auto* actor=*found;
        if(actor->bLevel!=0||actor->bLife<OKLIFE||actor->bCollapsed)return;
        const auto observed=CoopQueryObservedVisibility(const_cast<SOLDIERTYPE*>(actor));
        const int centre=actor->sGridNo,radius=15;
        if(centre<0||centre>=WORLD_MAX)return;
        const std::set<int> observedRooms(observed.rooms.begin(),observed.rooms.end());
        std::map<int,int> ranges;
        for(const int grid:observed.groundTiles){
            if(grid<0||grid>=WORLD_MAX||std::abs(grid%WORLD_COLS-centre%WORLD_COLS)>radius||
               std::abs(grid/WORLD_COLS-centre/WORLD_COLS)>radius)continue;
            const auto room=GetRoom(grid);
            if(room!=NO_ROOM&&!observedRooms.count(room))continue;
            const int range=CoopEmptyTileSightRange(actor,grid,0);
            if(range<0||range>255)return;
            ranges.emplace(grid,range);
        }
        const auto result=dir/("sight-result-"+std::to_string(i+1));
        auto temp=result;temp+=".tmp";
        std::ofstream out(temp);
        out<<"sight-1 "<<serial<<' '<<profile<<' '<<rev<<' '<<saveSeq<<' '<<rosterRevision<<' '<<GetWorldTotalSeconds()<<' '<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<' '<<centre<<' '<<ranges.size()<<'\n';
        for(const auto& [grid,range]:ranges)out<<grid<<' '<<range<<'\n';
        out.close();std::error_code ec;if(out)std::filesystem::rename(temp,result,ec);
        if(!out||ec){std::error_code ignored;std::filesystem::remove(temp,ignored);}
    }
    void publishTacticalViews() {
        if(guiCurrentScreen==MAP_SCREEN&&multiTracking)CoopNoiseJournal::reset();
        for(size_t i=0;i<ownProfiles.size();++i) {
            if(ownProfiles[i]<0)continue;
            const auto* imp=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(ownProfiles[i]));
            std::ostringstream data;
            // Keep the first presentation slice limited to stable A9 ground
            // humanoids. Original transitions can have unsupported fields.
            auto supported=[&](const SOLDIERTYPE& s){
                return s.bActive&&s.bInSector&&s.bLife>0&&(s.bLevel==0||(roofTracking&&gWorldSector.z==0&&s.bLevel==1&&s.ubBodyType<=REGFEMALE))&&s.sGridNo>=0&&s.sGridNo<WORLD_MAX&&
                    (s.ubBodyType<=REGFEMALE||(npcTracking&&s.bTeam==CIV_TEAM&&s.bNeutral&&IS_CIV_BODY_TYPE(&s)))&&s.bTeam>=0&&s.bTeam<=4&&
                    s.dXPos>=0&&s.dXPos<1600&&s.dYPos>=0&&s.dYPos<1600&&s.bDirection<=7&&
                    s.usAnimState<NUMANIMATIONSTATES&&s.usAniFrame<=9999&&originalDisplayHeight(s)<=15;
            };
            std::vector<const SOLDIERTYPE*> own;
            if(multiTracking){
                CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(ownerSlot(s->ubProfile)==int(i+1)&&supported(*s))own.push_back(s);
            }else if(imp&&supported(*imp))own.push_back(imp);
            const bool available=guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&supportedSessionSector()&&
                !gfTacticalDoHeliRun&&!gfFirstHeliRun&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!own.empty();
            if(available) {
                if(imp&&supported(*imp))qaVirtualSightColours(int(i+1),*imp);
                if(std::getenv("SC13_SESSION_QA_ORIGINAL_COVER_PATH")&&imp&&supported(*imp)){
                    std::vector<const SOLDIERTYPE*> contacts;
                    CFOR_EACH_SOLDIER(s)if(supported(*s)&&s->ubID<=200&&s->bTeam==ENEMY_TEAM&&s->bLife>=OKLIFE&&
                        s->bLastRenderVisibleValue!=-1&&std::any_of(own.begin(),own.end(),[&](const auto* viewer){return viewer->bOppList[s->ubID]==SEEN_CURRENTLY;}))
                        contacts.push_back(s);
                    qaOriginalCoverColours(int(i+1),*imp,contacts);
                }

                if(std::getenv("SC13_SESSION_QA_VISIBLE_CONTACTS")){
                    // Discarded QA only: compare already authorized
                    // original current contact to renderer admission.
                    // No identity, location, count, or unknown opponent
                    // data is recorded, nor any original state changed.
                    bool current=false,renderBlocked=false,unsupported=false;
                    CFOR_EACH_SOLDIER(s)if(s->bActive&&s->bInSector&&s->bLife>0&&s->bTeam==ENEMY_TEAM&&s->ubID<MAX_NUM_SOLDIERS&&
                        std::any_of(own.begin(),own.end(),[&](const auto* viewer){return viewer->bOppList[s->ubID]==SEEN_CURRENTLY;})){
                        current=true;
                        if(s->bLastRenderVisibleValue==-1)renderBlocked=true;
                        if(!supported(*s)||s->ubID>200)unsupported=true;
                    }
                    static std::array<int,2> prior{-1,-1};
                    const int bits=int(current)|int(renderBlocked)*2|int(unsupported)*4;
                    if(bits!=prior[i]){
                        prior[i]=bits;SLOGI("SC13 QA original authorised contact current={} renderBlocked={} unsupported={}",int(current),int(renderBlocked),int(unsupported));
                    }
                }
                auto emit=[&](const SOLDIERTYPE& s,int owner,int id){
                    const int face=owner?gMercProfiles[s.ubProfile].ubFaceIndex:0;
                    // The original interface identifies a named civilian on
                    // sight; expose only known rebel contacts with actual
                    // per-owner LOS, never a hidden or hostile profile.
                    const bool rebelName=npcStoryTracking&&multiTracking&&!owner&&s.bTeam==CIV_TEAM&&s.bNeutral&&
                        (s.ubProfile==FATIMA||s.ubProfile==MIGUEL||s.ubProfile==CARLOS||s.ubProfile==DIMITRI||s.ubProfile==IRA||s.ubProfile==PACOS||(CoopRpcOwner::enabled&&CoopRpcOwner::allowed(s.ubProfile)))&&
                        (s.name=="Fatima"||s.name=="Miguel"||s.name=="Carlos"||s.name=="Dimitri"||s.name=="Ira"||s.name=="Pacos"||
                         (CoopRpcOwner::payroll&&CoopRpcOwner::paidCandidate(s.ubProfile)&&
                          (s.name=="Devin"||s.name=="Hamous"||s.name=="Slay"||s.name=="Dynamo"||s.name=="Shank"||
                           s.name=="Iggy"||s.name=="Vince"||s.name=="Conrad"||s.name=="Maddog")))&&
                        std::any_of(own.begin(),own.end(),[&](const auto* viewer){return canSeeNearbyNpc(*viewer,s);});
                    data<<"A "<<id<<' '<<owner<<' '<<int(s.bTeam)<<' '<<int(s.ubBodyType)<<' '
                        <<s.sGridNo<<' '<<s.dXPos<<' '<<s.dYPos<<' '<<int(s.bDirection)<<' '
                        <<s.usAnimState<<' '<<s.usAniFrame<<' '<<originalDisplayHeight(s)<<' '
                        <<int(s.bLevel)<<' '<<s.inv[HANDPOS].usItem<<' '<<face<<' '
                        <<M0Probe::hex(owner||rebelName?s.name:ST::string("Contact"))<<' '<<M0Probe::hex(s.HeadPal)<<' '
                        <<M0Probe::hex(s.PantsPal)<<' '<<M0Probe::hex(s.VestPal)<<' '<<M0Probe::hex(s.SkinPal)<<'\n';
                };
                for(const auto* s:own)emit(*s,i+1,s->ubProfile);
                CFOR_EACH_SOLDIER(s) {
                    if(std::find(own.begin(),own.end(),s)!=own.end()||!supported(*s)||s->ubID>200||
                        (s->bLastRenderVisibleValue==-1&&!std::any_of(own.begin(),own.end(),[&](const auto* viewer){return canSeeNearbyNpc(*viewer,*s);}))||!std::any_of(own.begin(),own.end(),[&](const auto* viewer){return viewer->bOppList[s->ubID]==SEEN_CURRENTLY||canSeeNearbyAlly(*viewer,*s)||canSeeNearbyNpc(*viewer,*s);}))continue;
                    // Independent team visibility: never union the other
                    // player's knowledge. Own actors are always permitted.
                    if(s->bTeam==OUR_TEAM) {
                        if(multiTracking){const auto owner=ownerSlot(s->ubProfile);if(owner)emit(*s,owner,s->ubProfile);}
                        else {auto found=std::find(ownProfiles.begin(),ownProfiles.end(),int(s->ubProfile));
                            if(found!=ownProfiles.end())emit(*s,int(found-ownProfiles.begin())+1,s->ubProfile);}
                    } else emit(*s,0,1000+s->ubID);
                }
                for(const auto* s:own){
                    data<<"P "<<int(s->ubProfile)<<' '<<int(s->bLife)<<' '<<int(s->bActionPoints);
                    // Additional condition is strictly for the authenticated own actor.
                    // Display the original first-aid AP formula, never grant action points.
                    if(multiTracking&&aidTracking){
                        const auto& hand=s->inv[HANDPOS];
                        const bool aidKit=GCM->getItem(hand.usItem)->getItemClass()==IC_MEDKIT&&TotalPoints(&hand)>0&&!s->service_partner;
                        const bool available=s->bLife>=OKLIFE&&!s->bCollapsed&&(!s->bMoved||(roofTracking&&s->bLevel==1&&!(gTacticalStatus.uiFlags&INCOMBAT)))&&bool(gAnimControl[s->usAnimState].uiFlags&ANIM_STATIONARY);
                        data<<' '<<int(s->bBleeding)<<' '<<int(s->bBreath)<<' '<<int(bool(s->bCollapsed))<<' '
                            <<(GetAPsToChangeStance(s,ANIM_CROUCH)+AP_START_FIRST_AID)<<' '<<int(aidKit)<<' '<<int(available)<<' '<<int(s->service_partner!=nullptr);
                        const auto reload=gameReloadOffer(*s);data<<' '<<reload.rounds<<' '<<reload.pocket<<' '<<reload.cost;
                        if(pathStopTracking)data<<' '<<int(pausedOwnMovement(*s));
                        if(stealthTracking)data<<' '<<int(bool(s->bStealthMode));
                        if(roofTracking){const auto roof=originalRoofOffer(*s);data<<' '<<roof.grid<<' '<<roof.cost;}
                    }
                    data<<'\n';
                    for(int slot=0;slot<NUM_INV_SLOTS;++slot) {
                        const auto& o=s->inv[slot];
                        if(o.usItem&&o.ubNumberOfObjects>0&&o.ubNumberOfObjects<=8)data<<"I "<<slot<<' '<<o.usItem<<' '<<int(o.ubNumberOfObjects)<<' '<<int(o.bStatus[0])<<'\n';
                    }
                    if(multiTracking)if(const auto* noise=CoopNoiseJournal::read(s->ubProfile,int(i+1),gWorldSector.x,gWorldSector.y,gWorldSector.z))data<<"N "<<M0Probe::hex(*noise)<<'\n';
                }
                std::set<int> rooms,visibleGround;std::map<int,bool> visibleContainers;
                if(roomViewTracking&&gWorldSector.z==0){
                    for(const auto* viewer:own){
                        const auto observed=CoopQueryObservedVisibility(const_cast<SOLDIERTYPE*>(viewer));
                        rooms.insert(observed.rooms.begin(),observed.rooms.end());
                        if(groundViewTracking)visibleGround.insert(observed.groundTiles.begin(),observed.groundTiles.end());
                        if(containerViewTracking&&viewer->bLife>=OKLIFE&&!viewer->bCollapsed)
                            for(const auto& c:CoopObservedContainerStates(observed.groundTiles,observed.rooms))visibleContainers.emplace(c);
                    }
                }
                // Visible already-revealed original objects only; remote
                // objects require the actual own original FOV item branch.
                // Pickup authority still requires the actor at the grid.
                size_t groundEmitted=0;
                auto emitGround=[&](bool remote){
                    for(size_t j=0;j<gWorldItems.size()&&groundEmitted<64;++j){
                        const auto& wi=gWorldItems[j];
                        if(j>100000||wi.ubLevel!=0||!wi.fExists||!wi.o.usItem||!wi.o.ubNumberOfObjects||wi.o.ubNumberOfObjects>8||wi.bVisible!=VISIBLE||
                           (wi.usFlags&(WORLD_ITEM_DONTRENDER|WORLD_ITEM_ARMED_BOMB))||wi.o.bTrap>0)continue;
                        const bool ownGrid=std::any_of(own.begin(),own.end(),[&](const auto* s){return wi.sGridNo==s->sGridNo&&wi.ubLevel==s->bLevel;});
                        if(remote?(ownGrid||wi.ubLevel!=0||!visibleGround.count(wi.sGridNo)):!ownGrid)continue;
                        data<<"G "<<j<<' '<<wi.sGridNo<<' '<<int(wi.ubLevel)<<' '<<wi.o.usItem<<' '<<int(wi.o.ubNumberOfObjects)<<'\n';
                        ++groundEmitted;
                    }
                };
                emitGround(false);
                if(groundViewTracking&&gWorldSector.z==0)emitGround(true);
                if(doorViewTracking)for(const auto& [grid,open]:CoopObservedDoorStates(own))data<<"D "<<grid<<' '<<int(open)<<'\n';
                if(containerViewTracking&&gWorldSector.z==0){
                    size_t n=0;for(const auto& [grid,open]:visibleContainers){if(n++==64)break;data<<"B "<<grid<<' '<<int(open)<<'\n';}
                }
                if(containerPickupTracking&&safeContainerPickupScene()&&gWorldSector.z==0){
                    size_t n=0;for(const auto& [grid,open]:visibleContainers){
                        if(n++==64)break;
                        if(open){const auto id=originalContainerItem(grid);if(id>=0){const auto& wi=gWorldItems[id];data<<"L "<<id<<' '<<grid<<' '<<wi.o.usItem<<' '<<int(wi.o.ubNumberOfObjects)<<'\n';}}
                    }
                }
                if(roomViewTracking&&gWorldSector.z==0)
                    for(const int room:rooms)data<<"R "<<room<<'\n';
            } else data<<"none\n";
            auto value=data.str();
            if(value!=lastTactical[i]||(multiTracking&&(tacticalSave[i]!=saveSeq||tacticalRoster[i]!=rosterRevision))){
                const auto base="tactical-"+std::to_string(i+1);
                const auto temp=dir/(base+".tmp");
                std::ofstream out(temp);out<<++tacticalRevision[i]<<' ';
                if(multiTracking)out<<"v2 "<<saveSeq<<' '<<rosterRevision<<' ';
                if(available)out<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<'\n';
                out<<value;out.close();if(!out)throw std::runtime_error("tactical projection write failed");
                std::filesystem::rename(temp,dir/base);lastTactical[i]=value;tacticalSave[i]=saveSeq;tacticalRoster[i]=rosterRevision;
            }
            if(available)publishSightRange(i,own);
        }
    }
    struct BattleEntry {uint64_t seq;int slot,profile,ownersMask;uint32_t world;int32_t balance;SGPSector sector;Clock::time_point started;bool placed=false;bool autoResolve=false;int autoResult=0;bool placementOffered=false;};
    std::optional<BattleEntry> battleEntry;
    int battleOwnersMask() const {
        if(!gfPreBattleInterfaceActive||!gpBattleGroup)return 0;
        int result=0;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bLife>0&&PlayerMercInvolvedInThisCombat(*s)){
            const auto owner=ownerSlot(s->ubProfile);
            if(owner<1||owner>10)return 0;
            result|=1<<(owner-1);
        }
        return result;
    }
    int soleBattleOwner() const {
        const auto mask=battleOwnersMask();
        for(int slot=1;slot<=10;++slot)if(mask==(1<<(slot-1)))return slot;
        return 0;
    }
    int tickBattleEntry(bool fresh) {
        auto& m=*battleEntry;
        PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            // A connected host keeps publishing paused permits during a
            // player's absence; a crashed host cannot leave an orphan.
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){
                requestGameExit();return 1;
            }
            if(m.autoResolve)CoopFreezeAutoResolveClock();
            m.started=Clock::now();publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
        }
        if(GetWorldTotalSeconds()!=m.world||(!m.autoResolve&&GetCurrentBalance()!=m.balance)||Clock::now()-m.started>std::chrono::seconds(m.autoResolve?110:50)){
            std::ofstream(dir/"error")<<"battle entry transition changed time/balance or timed out\n";requestGameExit();return 1;
        }
        if(m.autoResolve){
            if(guiCurrentScreen==AUTORESOLVE_SCREEN){
                const int outcome=CoopAutoResolveStep();
                if(outcome==-2){std::ofstream(dir/"error")<<"original autoresolve requires a surrender decision; prior checkpoint preserved\n";requestGameExit();return 1;}
                if(outcome>0)m.autoResult=outcome;
            }
            if(m.autoResult>0&&!IsAutoResolveActive()&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&!gfPreBattleInterfaceActive&&
               !PauseStateLocked()&&CanGameBeSaved()){
                const auto seq=m.seq;const char* results[]={"none","victory","defeat","retreat","surrendered","captured"};
                if(m.autoResult>=6||!checkpoint()){std::ofstream(dir/"error")<<"original auto checkpoint failed\n";requestGameExit();return 1;}
                const auto target=dir/("checkpoint-"+std::to_string(saveSeq)+".auto");auto temp=target;temp+=".tmp";
                std::ofstream out(temp);out<<"auto-1 "<<seq<<' '<<results[m.autoResult]<<' '<<m.world<<' '<<m.ownersMask<<' '<<int(m.sector.x)<<' '<<int(m.sector.y)<<' '<<int(m.sector.z)<<'\n';out.close();
                if(!out){std::ofstream(dir/"error")<<"original auto result failed\n";requestGameExit();return 1;}
                std::filesystem::rename(temp,target);battleEntry.reset();pendingSave=false;commandResult(seq,"applied");publish("paused");return 1;
            }
            publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 0;
        }
        if(gfTacticalPlacementGUIActive&&!m.placed&&std::getenv("SC13_SESSION_MANUAL_PLACEMENT_PROOF")){
            // Bound, explicitly confirmed original placement. Wait for all
            // participating owners without a turn timer or strategic time.
            if(!m.placementOffered){
                std::vector<CoopPlacementOfferRow> rows;
                if(!CoopPrepareManualPlacement(m.ownersMask,rows)){std::ofstream(dir/"error")<<"original manual placement offer refused\n";requestGameExit();return 1;}
                auto tmp=dir/"placement-view.tmp";std::ofstream out(tmp);
                out<<"placement-1 "<<m.seq<<' '<<saveSeq<<' '<<m.world<<' '<<m.ownersMask<<' '<<rows.size()<<'\n';
                for(const auto& row:rows){out<<row.owner<<' '<<row.profile<<' '<<row.group<<' '<<row.side<<' '<<row.current<<' '<<row.choices.size();for(const auto grid:row.choices)out<<' '<<grid;out<<'\n';}
                out.close();if(!out){std::ofstream(dir/"error")<<"original placement offer write failed\n";requestGameExit();return 1;}
                std::filesystem::rename(tmp,dir/"placement-view");m.placementOffered=true;
            }
            m.started=Clock::now();
            std::ifstream in(dir/"placement-choice");std::string tag,extra;uint64_t seq;int count;
            if(in>>tag>>seq>>count){
                std::vector<CoopPlacementSelection> selections;
                bool valid=tag=="placement-choice-1"&&seq==m.seq&&count>=1&&count<=20;
                for(int i=0;valid&&i<count;++i){int slot,profile,grid;if(!(in>>slot>>profile>>grid)||slot<1||slot>10||profile<0||profile>=NUM_PROFILES||grid<0||grid>=WORLD_MAX){valid=false;break;}selections.push_back({slot,profile,static_cast<GridNo>(grid)});}
                if(!valid||(in>>extra)||!CoopApplyManualPlacement(m.ownersMask,selections)){std::ofstream(dir/"error")<<"original manual placement decision refused\n";requestGameExit();return 1;}
                std::filesystem::remove(dir/"placement-choice");std::filesystem::remove(dir/"placement-view");m.placed=true;
                SLOGI("SC13 original manual placement confirmed for all participating owners");
            }else{publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;}
        }
        if(gfTacticalPlacementGUIActive&&!m.placed){
            const bool groupPlacement=std::getenv("SC13_SESSION_GROUP_PLACEMENT_PROOF")!=nullptr;
            if(!(groupPlacement?CoopGroupApprovedPlacement(m.ownersMask):CoopSpreadApprovedPlacement(m.ownersMask))){std::ofstream(dir/"error")<<"original owned placement refused\n";requestGameExit();return 1;}
            if(groupPlacement)SLOGI("SC13 original approved group placement completed");
            m.placed=true;
        }
        if(guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&gWorldSector==m.sector&&
           !gfPreBattleInterfaceActive&&!gfEnterTacticalPlacementGUI&&!gfTacticalPlacementGUIActive&&
           !ARE_IN_FADE_IN()&&!gfFadeOut&&gTacticalStatus.fEnemyInSector&&CanGameBeSaved()&&(!initiativeTracking||stablePlayerTurn())){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(m.profile));
            if(!p||!p->bInSector||ownerSlot(m.profile)!=m.slot||p->sSector!=m.sector){
                std::ofstream(dir/"error")<<"original battle entry lost owner\n";requestGameExit();return 1;
            }
            const auto seq=m.seq;
            if(!checkpoint()){std::ofstream(dir/"error")<<"original battle entry checkpoint failed\n";requestGameExit();return 1;}
            battleEntry.reset();pendingSave=false;commandResult(seq,"applied");publish("paused");return 1;
        }
        publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 0;
    }
    static bool isContainerPickup(const std::string& kind){return kind=="container-pickup"||kind=="combat-container-pickup";}
    // Only a current admitted open B caller may query this exact base. Initial
    // singleton ordinary tool proof: no pool menu, ownership marker, trap,
    // hidden item or special handling. Never expose DONTRENDER as ground G.
    int originalContainerItem(int grid) const {
        if(grid<0||grid>=WORLD_MAX||gWorldSector.z!=0)return -1;
        const auto* base=CoopOrdinaryContainerAt(grid);if(!base||!(base->fFlags&STRUCTURE_OPEN))return -1;
        if(const auto* d=FindDoorInfoAtGridNo(grid);d&&(d->fLocked||d->ubTrapID!=NO_TRAP))return -1;
        const auto* pool=GetItemPool(grid,0);if(!pool||pool->pNext)return -1;
        const int id=pool->iItemIndex;if(id<0||size_t(id)>=gWorldItems.size())return -1;
        const auto& g=gWorldItems[id];if(!g.fExists||g.sGridNo!=grid||g.ubLevel!=0||g.bVisible!=VISIBLE||!(g.usFlags&WORLD_ITEM_DONTRENDER)||(g.usFlags&WORLD_ITEM_ARMED_BOMB)||
            !g.o.usItem||g.o.ubNumberOfObjects!=1||g.o.bTrap||g.o.fFlags&OBJECT_ARMED_BOMB||g.o.usItem==OWNERSHIP||g.o.usItem==SWITCH||g.o.usItem==ACTION_ITEM)return -1;
        const auto* item=GCM->getItem(g.o.usItem);if(item->getItemClass()!=IC_MISC||item->isMoney()||item->isKey()||item->getPerPocket()==0)return -1;
        return id;
    }
    struct ContainerPickupState {
        int id=-1,destination=-1,balance=0;OBJECTTYPE object{};
        std::array<OBJECTTYPE,NUM_INV_SLOTS> before{};std::array<std::string,NUM_INV_SLOTS> others;
        std::string ground,roster,otherActors;
    };
    static std::array<uint8_t,sizeof(OBJECTTYPE)> containerBytes(const OBJECTTYPE& o){std::array<uint8_t,sizeof(OBJECTTYPE)> bytes{};DataWriter w(bytes.data());InjectObject(w,&o);return bytes;}
    static bool isContainerAction(const std::string& kind) {return kind=="container-open"||kind=="battle-container-open"||kind=="combat-container-open";}
    static int originalContainerState(int grid){auto* p=CoopOrdinaryContainerAt(grid);return p?int(bool(p->fFlags&STRUCTURE_OPEN)):-1;}
    static bool isDoorAction(const std::string& kind) {return kind=="combat-door-open"||kind=="combat-door-close"||kind=="battle-door-open"||kind=="battle-door-close";}
    static bool doorDesired(const std::string& kind) {return kind=="combat-door-open"||kind=="battle-door-open";}
    static int originalDoorState(int grid) {
        if(grid<0||grid>=WORLD_MAX)return -1;
        auto* structure=FindStructure(grid,STRUCTURE_ANYDOOR);
        auto* base=structure?FindBaseStructure(structure):nullptr;
        return base&&base->sGridNo==grid?int(bool(base->fFlags&STRUCTURE_OPEN)):-1;
    }
    static bool isStealthAction(const std::string& kind) {return kind=="combat-stealth-on"||kind=="combat-stealth-off"||kind=="battle-stealth-on"||kind=="battle-stealth-off";}
    static bool isRoofClimb(const std::string& kind) {return kind=="roof-climb"||kind=="battle-roof-climb"||kind=="combat-roof-climb";}
    static bool allowedRoofActorAction(const std::string& kind) {
        return isRoofClimb(kind)||kind=="roof-walk"||kind=="combat-contact"||kind=="combat-walk"||kind=="battle-walk"||kind=="combat-look"||kind=="battle-look"||
            kind=="combat-crouch"||kind=="combat-prone"||kind=="combat-stand"||kind=="battle-crouch"||kind=="battle-prone"||kind=="battle-stand"||
            kind=="combat-equip"||kind=="battle-equip"||kind=="combat-reload"||kind=="battle-reload"||kind=="combat-stop-path"||isStealthAction(kind);
    }
    struct RoofOffer {int grid=-1,cost=0;};
    RoofOffer originalRoofOffer(const SOLDIERTYPE& s) const {
        if(!roofTracking||gWorldSector.z!=0||s.bLevel<0||s.bLevel>1||s.bLife<OKLIFE||s.bCollapsed||((s.bLevel==0||(gTacticalStatus.uiFlags&INCOMBAT))&&s.bMoved)||s.service_partner||s.fNoAPToFinishMove||s.ubPendingAction!=NO_PENDING_ACTION||
           !(gAnimControl[s.usAnimState].uiFlags&ANIM_STATIONARY)||s.usPendingAnimation!=NO_PENDING_ANIMATION)return {};
        UINT8 direction=0;const bool down=s.bLevel==1;
        if(!(down?FindLowerLevel(&s,&direction):FindHigherLevel(&s,&direction)))return {};
        const int grid=NewGridNo(s.sGridNo,DirectionInc(direction));
        const int cost=GetAPsToClimbRoof(const_cast<SOLDIERTYPE*>(&s),down);
        if(grid<0||grid>=WORLD_MAX||grid==s.sGridNo||cost<=0||!EnoughPoints(const_cast<SOLDIERTYPE*>(&s),cost,0,FALSE))return {};
        return {grid,cost};
    }
    static bool isLookAction(const std::string& kind) {return kind=="look"||kind=="combat-look"||kind=="battle-look";}
    struct PeacefulLookState {int balance;std::string items,roster,others;};
    struct CombatAction {
        int slot,profile,target,beforeGrid,beforeAP,beforeHeight;std::string kind;
        uint32_t encounter,round,index;bool turnBased,interrupt,interrupted=false;bool itemAccepted=false;int retreatGroup=0;SGPSector retreatDest{};bool retreated=false,retreatEndedTurn=false,retreatFinal=false;int reloadBeforeSource=0,reloadAfterSource=0,reloadRounds=0;bool realtimeAidWorked=false;int requestedGameAim=-1,gameAimCost=0;bool originalContactWarning=false;int doorBefore=-1;std::optional<ContainerPickupState> containerPickup{};std::optional<PeacefulLookState> peacefulLook{};int roofBefore=-1,roofCost=0;
        int originalProneLookDirection=-1;bool originalProneLookDownObserved=false;
    };
    struct TurnAction {uint64_t seq;uint32_t world;Clock::time_point started;unsigned frames=0;std::optional<CombatAction> action{};bool outcomeTransition=false;bool surrenderAccepted=false;};
    std::optional<TurnAction> turnAction;
    bool originalNoiseQaIssued=false;
    // A fatal original animation can remain unfinished even after attack
    // busy count reaches zero and a new turn is published. Loading such a
    // soldier executes its death callback while strategic data is incomplete.
    // Wait for the original callback/corpse transition; never mark it dead
    // artificially or replay the callback during checkpoint restoration.
    bool originalDeathsSettled() const {
        CFOR_EACH_SOLDIER(s)if(s->bActive&&s->bInSector&&s->bLife==0&&!(s->uiStatusFlags&SOLDIER_DEAD))return false;
        return true;
    }
    bool stablePlayerTurn() const {
        return !(gTacticalStatus.uiFlags&INCOMBAT)||
            (CoopRounds::state.active()&&gTacticalStatus.ubCurrentTeam==OUR_TEAM&&gTacticalStatus.ubAttackBusyCount==0&&
             gCurrentUIMode!=LOCKUI_MODE&&currentTurnOwner()>0);
    }
    // Genuine original action. Owner/turn/revision is checked before any
    // animation or AP use, followed by the normal engine path or stance.
    bool startCombatAction(uint64_t seq,int slot,int profile,uint64_t rev,const std::string& kind,int target,int contact,uint32_t expectedEncounter,uint32_t expectedRound,uint32_t expectedIndex,bool interrupt,int gameAim=-1) {
        const auto rejectAid=[&](const char* reason){if(kind=="combat-aid"||kind=="battle-aid")SLOGI("SC13 original first aid unavailable: {}",reason);return false;};
        if((gameAim>=0&&(!gameAimTracking||kind!="combat-contact"||gameAim>REFINE_AIM_5/2))||gameAim< -1||!combatActionsTracking||slot<1||slot>2||profile<0||profile>=NUM_PROFILES||ownerSlot(profile)!=slot||
           guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||(!gTacticalStatus.fEnemyInSector)!=(kind=="container-open"||kind=="container-pickup"||kind=="look"||kind=="roof-climb"||kind=="roof-walk")||!GamePaused()||
           ARE_IN_FADE_IN()||gfFadeOut||gfInTalkPanel||gTacticalStatus.ubAttackBusyCount>0||
           rev!=tacticalRevision[slot-1]||tacticalSave[slot-1]!=saveSeq||tacticalRoster[slot-1]!=rosterRevision)return rejectAid("scene or projection not ready");
        const bool combat=gTacticalStatus.uiFlags&INCOMBAT;
        const bool requestedCombat=kind.rfind("combat-",0)==0;
        const auto& schedule=CoopRounds::state;
        if(combat!=requestedCombat)return rejectAid("action phase mismatch");
        if(combat&&(!stablePlayerTurn()||currentTurnOwner()!=slot||bool(INTERRUPT_QUEUED)!=interrupt||!schedule.active()||
           schedule.encounter!=expectedEncounter||schedule.round!=expectedRound||schedule.index!=expectedIndex))return rejectAid("original turn not ready");
        if(!combat&&schedule.active())return rejectAid("original round active");
        auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
        if(!p||!p->bActive||!p->bInSector||p->bLife<OKLIFE||p->bCollapsed||(p->bLevel!=0&&(!roofTracking||p->bLevel!=1||gWorldSector.z!=0||!allowedRoofActorAction(kind)))||
           p->ubBodyType>REGFEMALE||p->sGridNo<0||p->sGridNo>=WORLD_MAX)return rejectAid("original actor unavailable or collapsed");
        if(kind=="combat-stop-path"){
            if(!pathStopTracking||!combat||interrupt||!pausedOwnMovement(*p))return false;
            const int height=originalDisplayHeight(*p);
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,0,p->sGridNo,p->bActionPoints,height,kind,expectedEncounter,expectedRound,expectedIndex,true,interrupt}};
            // Cancel only the existing original stopped path using the same
            // engine operation as ordinary movement cancellation. No AP or
            // location is granted, and a fresh user action is still needed.
            SetSelectedMan(p);EVENT_StopMerc(p);AdjustNoAPToFinishMove(p,FALSE);
            p->sFinalDestination=p->sGridNo;
            turnAction->action->itemAccepted=true;return true;
        }
        if(combat&&kind!="combat-aid-cancel"&&(p->bMoved||p->bActionPoints<=0))return rejectAid("original actor already moved or no AP");
        if(!(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY))return rejectAid("original animation still active");
        const bool walk=kind=="combat-walk"||kind=="battle-walk"||kind=="roof-walk";
        if(kind=="roof-walk"&&(!roofTracking||p->bLevel!=1||!safeTacticalMotion()||p->service_partner))return false;
        const int beforeHeight=originalDisplayHeight(*p);
        if(isRoofClimb(kind)){
            if(!roofTracking||interrupt||INTERRUPT_QUEUED||p->service_partner||p->fNoAPToFinishMove||gWorldSector.z!=0||(kind=="roof-climb"&&!safeTacticalMotion()))return false;
            const auto offer=originalRoofOffer(*p);if(offer.grid<0||offer.grid!=target)return false;
            const int priorLevel=p->bLevel;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            auto& climb=*turnAction->action;climb.roofBefore=priorLevel;climb.roofCost=offer.cost;
            SetSelectedMan(p);
            if(priorLevel==0)BeginSoldierClimbUpRoof(p);else BeginSoldierClimbDownRoof(p);
            // Never synthesise a level or position change. The original climbing animation owns the transition.
            PauseGame();StopTimeCompression();return true;
        }
        if(isLookAction(kind)){
            if(target<0||target>=WORLD_MAX||target==p->sGridNo||p->service_partner||
               GetDirectionFromGridNo(target,p)==p->bDirection||!EnoughPoints(p,GetAPsToLook(p),0,FALSE))return false;
            const bool peaceful=kind=="look";
            if(peaceful&&(!safeTacticalMotion()||gWorldSector.z!=0||interrupt||INTERRUPT_QUEUED||p->fNoAPToFinishMove||
               std::max(std::abs(target%WORLD_COLS-p->sGridNo%WORLD_COLS),std::abs(target/WORLD_COLS-p->sGridNo/WORLD_COLS))!=1))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            if(peaceful)turnAction->action->peacefulLook=PeacefulLookState{GetCurrentBalance(),inventoryRows(),rosterRows(false),otherTacticalState(profile)};
            // Only a new, stationary original realtime prone look may later
            // normalize its own stale UI-turn flag. Never adopt a pre-existing flag.
            if(kind=="battle-look"&&!combat&&!interrupt&&!INTERRUPT_QUEUED&&!schedule.active()&&
               p->usAnimState==PRONE&&beforeHeight==ANIM_PRONE&&!p->bTurningFromUI&&
               !p->fTurningFromPronePosition&&p->bDirection==p->bDesiredDirection&&
               CoopRealtimeProneLook::originalProneHeightReached(beforeHeight,p->ubDesiredHeight,ANIM_PRONE,NO_DESIRED_HEIGHT)&&
               p->bLevel==0&&!p->fTurningToShoot&&!p->fTurningUntilDone&&p->ubPendingStanceChange==NO_PENDING_STANCE&&
               p->usPendingAnimation==NO_PENDING_ANIMATION&&p->ubPendingAction==NO_PENDING_ACTION&&!p->fContinueMoveAfterStanceChange&&!p->service_partner&&
               !p->fNoAPToFinishMove&&p->sDestination==p->sGridNo&&p->sFinalDestination==p->sGridNo&&p->ubPathIndex==0&&p->ubPathDataSize==0&&!p->fDelayedMovement)
                turnAction->action->originalProneLookDirection=p->bDirection;
            SetSelectedMan(p);
            if(!CoopOriginalLookAt(p,target)){turnAction.reset();return false;}
            return true;
        }
        if(isContainerPickup(kind)){
            if(!containerPickupTracking||(combat&&!containerCombatPickupTracking)||!safeContainerPickupScene()||interrupt||p->service_partner||gpItemPointer||gfInItemPickupMenu||gpCustomizableTimerCallback||target<0||target>=WORLD_MAX)return false;
            const auto observed=CoopQueryObservedVisibility(p);
            const auto admitted=CoopObservedContainerStates(observed.groundTiles,observed.rooms);
            if(std::find(admitted.begin(),admitted.end(),std::pair<int,bool>{target,true})==admitted.end())return false;
            if(std::abs(target%WORLD_COLS-p->sGridNo%WORLD_COLS)>1||std::abs(target/WORLD_COLS-p->sGridNo/WORLD_COLS)>1||AdjustGridNoForItemPlacement(p,target)!=p->sGridNo)return false;
            const int id=originalContainerItem(target);if(id<0||id!=contact)return false;
            auto& wi=gWorldItems[id];
            if(!EnoughPoints(p,GetAPsToPickupItem(p,target),0,FALSE)||std::any_of(std::begin(p->inv),std::end(p->inv),[&](const auto& o){return o.usItem==wi.o.usItem;}))return false;
            // Original small-object autoplace first seeks empty small pockets.
            // Only allow this conservative class; no stack/swap or cursor.
            bool capacity=false;OBJECTTYPE probe=wi.o;
            for(int i=SMALLPOCK1POS;i<=SMALLPOCK8POS;++i)if(!p->inv[i].usItem&&CanItemFitInPosition(p,&probe,i,FALSE)){capacity=true;break;}
            if(!capacity)return false;
            ContainerPickupState prior;prior.id=id;prior.object=wi.o;prior.balance=GetCurrentBalance();prior.ground=groundRows(id);prior.roster=rosterRows(false);prior.otherActors=otherTacticalState(profile);
            std::copy(std::begin(p->inv),std::end(p->inv),prior.before.begin());for(int i=0;i<NUM_INV_SLOTS;++i)prior.others[i]=inventoryRows(profile,i);
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            auto& planned=*turnAction->action;planned.containerPickup=std::move(prior);
            SetSelectedMan(p);SoldierPickupItem(p,id,target,wi.bRenderZHeightAboveLevel);PauseGame();StopTimeCompression();return true;
        }
        if(isContainerAction(kind)){
            if(!containerActionTracking||p->service_partner||gfInOpenDoorMenu||gWorldSector.z!=0||target<0||target>=WORLD_MAX)return false;
            const int x=target%WORLD_COLS,y=target/WORLD_COLS;
            if(x<2||y<2||x>=WORLD_COLS-2||y>=WORLD_ROWS-2||std::abs(x-p->sGridNo%WORLD_COLS)>1||std::abs(y-p->sGridNo/WORLD_COLS)>1)return false;
            // Keep the conservative item-ground FOV B gate. This is the
            // acting merc's view; a visible box from another teammate is not enough.
            const auto observed=CoopQueryObservedVisibility(p);
            const auto view=CoopObservedContainerStates(observed.groundTiles,observed.rooms);
            auto* base=CoopOrdinaryContainerAt(target);
            if(!base||(base->fFlags&STRUCTURE_OPEN)||std::find(view.begin(),view.end(),std::pair<int,bool>{target,false})==view.end())return false;
            // Non-ordinary locked/trapped interactions require separate original UI commands.
            if(const auto* d=FindDoorInfoAtGridNo(target);d&&(d->fLocked||d->ubTrapID!=NO_TRAP))return false;
            uint8_t direction=0;
            if(FindAdjacentGridEx(p,target,&direction,nullptr,FALSE,TRUE)!=p->sGridNo||!EnoughPoints(p,doorAPs[HANDLE_DOOR_OPEN],BP_OPEN_DOOR,FALSE))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            SetSelectedMan(p);SetUIBusy(p);StartInteractiveObject(target,*base,*p,direction);InteractWithOpenableStruct(*p,*base,direction);
            PauseGame();StopTimeCompression();return true;
        }
        if(isDoorAction(kind)){
            if(!doorActionTracking||p->service_partner||gfInOpenDoorMenu||target<0||target>=WORLD_MAX)return false;
            const int x=target%WORLD_COLS,y=target/WORLD_COLS;
            if(x<2||y<2||x>=WORLD_COLS-2||y>=WORLD_ROWS-2||
               std::abs(x-p->sGridNo%WORLD_COLS)>2||std::abs(y-p->sGridNo/WORLD_COLS)>2)return false;
            const auto view=CoopObservedDoorStates({p});
            const int before=originalDoorState(target);
            if(before<0||before==int(doorDesired(kind))||
               std::find(view.begin(),view.end(),std::pair<int,bool>{target,bool(before)})==view.end())return false;
            auto* structure=FindStructure(target,STRUCTURE_ANYDOOR);if(!structure)return false;
            auto* base=FindBaseStructure(structure);if(!base||base->sGridNo!=target)return false;
            if(const auto* status=GetDoorStatus(target);status&&(status->ubFlags&DOOR_BUSY))return false;
            const auto oldCode=p->ubDoorHandleCode;uint8_t direction=0;
            const auto adjacent=FindAdjacentGridExAdvanced(p,*base,target,&direction);
            if(adjacent!=p->sGridNo||p->ubDoorHandleCode<=HANDLE_DOOR_DENIED||p->ubDoorHandleCode>HANDLE_DOOR_OPEN_DIAG_LONG||
               !EnoughPoints(p,doorAPs[p->ubDoorHandleCode],BP_OPEN_DOOR,FALSE)){
                p->ubDoorHandleCode=oldCode;return false;
            }
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            turnAction->action->doorBefore=before;
            SetSelectedMan(p);SetUIBusy(p);StartInteractiveObject(target,*base,*p,direction);InteractWithOpenableStruct(*p,*base,direction);
            // The request is an explicit ordinary Open or Close, never a
            // bypass of a locked door. If the original menu appears, use
            // its ordinary Open button; original trap/lock refusal is kept.
            if(gfInOpenDoorMenu&&!CoopChooseNormalDoorOpen(*p)){
                std::ofstream(dir/"error")<<"original door menu actor changed\n";requestGameExit();
            }
            // Original trap notice may decline to begin any interaction
            // animation. Its normal pending action must not survive as
            // a latent door operation after the rejected attempt.
            const auto now=p->usAnimState;
            if(p->ubPendingAction==MERC_OPENDOOR&&p->usPendingAnimation==NO_PENDING_ANIMATION&&
               now!=OPEN_DOOR&&now!=CLOSE_DOOR&&now!=OPEN_DOOR_CROUCHED&&now!=CLOSE_DOOR_CROUCHED)
                Soldier{p}.removePendingAction();
            PauseGame();StopTimeCompression();
            return true;
        }
        if(kind=="battle-wait"){
            // A bounded original realtime observation, never a turn pass
            // or strategic compression command. All participants must be
            // present and no combat schedule may be active at admission.
            if(!realtimeWaitTracking||combat||interrupt||p->service_partner)return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,0,p->sGridNo,p->bActionPoints,beforeHeight,kind,0,0,0,false,false}};
            // The original tactical heartbeat handles breath, bleeding and
            // ongoing services. The strategic clock remains paused.
            CoopStartRealtimeWaitTick();
            if(std::getenv("SC13_SESSION_QA_AI_ACTIVITY"))CoopBeginRealtimeAiProbe();
            // Discarded exact QA fixture only: use a benign original sound
            // near the authorized actor and let the normal hearing routine
            // choose and format the notice. Absolutely no campaign export.
            if(std::getenv("SC13_SESSION_QA_ORIGINAL_NOISE")&&!originalNoiseQaIssued&&slot==1&&profile==38&&gWorldSector==SGPSector(9,1,0)){
                originalNoiseQaIssued=true;
                const auto grid=p->sGridNo+(p->sGridNo%WORLD_COLS<WORLD_COLS-1?1:-1);
                MakeNoise(nullptr,grid,p->bLevel,8,NOISE_CREAKING);
            }
            return true;
        }
        if(isStealthAction(kind)){
            const bool desired=kind=="combat-stealth-on"||kind=="battle-stealth-on";
            if(!stealthTracking||p->service_partner||bool(p->bStealthMode)==desired)return false;
            SetSelectedMan(p);
            if(!CoopSetStealthMode(*p,desired))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,int(desired),p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            turnAction->action->itemAccepted=true;return true;
        }
        if(kind=="combat-retreat"||kind=="battle-retreat"){
            if(!withdrawalTracking||(!combat&&!finalWithdrawalTracking)||interrupt||target<0||target>3||p->service_partner)return false;
            const SGPSector offsets[]={SGPSector(0,-1),SGPSector(1,0),SGPSector(0,1),SGPSector(-1,0)};
            const auto group=p->ubGroupID;const auto dest=gWorldSector+offsets[target];
            CombatAction action{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt};
            action.retreatGroup=group;action.retreatDest=dest;
            if(!CoopStartOwnedWithdrawal(p,slot,target,finalWithdrawalTracking,action.retreatFinal))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,action};return true;
        }
        if(kind=="combat-equip"||kind=="battle-equip") {
            // Same mercenary, two single objects, no stack/merge/key/coin
            // behavior or hidden cursor state. Original same-merc inventory
            // placement does not charge AP; original slot/equipment rules apply.
            if(target<SECONDHANDPOS||target>=NUM_INV_SLOTS)return false;
            auto& hand=p->inv[HANDPOS];auto& source=p->inv[target];
            auto valid=[](const OBJECTTYPE& o){return o.usItem&&o.ubNumberOfObjects==1&&!GCM->getItem(o.usItem)->isTwoHanded()&&!GCM->getItem(o.usItem)->isMoney()&&!GCM->getItem(o.usItem)->isKey()&&o.bTrap==0&&!(o.fFlags&OBJECT_ARMED_BOMB);};
            const bool emptyHand=hand.usItem==NOTHING&&hand.ubNumberOfObjects==0;
            const bool emptySource=source.usItem==NOTHING&&source.ubNumberOfObjects==0;
            if(p->service_partner||(!emptyHand&&!valid(hand))||(!emptySource&&!valid(source))||hand.usItem==source.usItem||(!emptySource&&!CanItemFitInPosition(p,&source,HANDPOS,FALSE))||(!emptyHand&&(!CanItemFitInPosition(p,&hand,target,FALSE)||(ItemSlotLimit(hand.usItem,target)<1&&target>=SMALLPOCK1POS))))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            const auto prior=hand.usItem,next=source.usItem;
            SwapObjs(&hand,&source);HandleTacticalEffectsOfEquipmentChange(p,HANDPOS,prior,next);
            if(target==SECONDHANDPOS)HandleTacticalEffectsOfEquipmentChange(p,target,next,prior);
            turnAction->action->itemAccepted=true;return true;
        }
        if(kind=="combat-reload"||kind=="battle-reload"){
            const auto offer=gameReloadOffer(*p);if(offer.rounds!=0||offer.pocket<0||target!=offer.pocket||offer.cost<=0||
               (combat&&!EnoughPoints(p,offer.cost,0,FALSE)))return false;
            const auto beforeItems=inventoryRows();const auto others=inventoryRows(profile,HANDPOS,profile,target);
            auto& hand=p->inv[HANDPOS];auto& ammo=p->inv[target];const auto priorItem=ammo.usItem;const auto beforeAmmo=gameAmmoPoints(ammo);
            const int beforeAP=p->bActionPoints;const auto beforeGrid=p->sGridNo;if(beforeAmmo<=0)return false;
            const auto result=ReloadGun(p,&hand,&ammo);
            if(!result){if(beforeItems!=inventoryRows()||beforeAP!=p->bActionPoints){std::ofstream(dir/"error")<<"Original game reload rejected after mutation\n";requestGameExit();}return false;}
            const int afterAmmo=gameAmmoPoints(ammo),rounds=hand.ubGunShotsLeft;
            if(afterAmmo<0||rounds<=0||beforeAmmo!=afterAmmo+rounds||(!ammo.usItem?afterAmmo!=0:ammo.usItem!=priorItem)||others!=inventoryRows(profile,HANDPOS,profile,target)||p->sGridNo!=beforeGrid||p->bActionPoints!=(combat?beforeAP-offer.cost:beforeAP)){
                std::ofstream(dir/"error")<<"Original game reload conservation mismatch\n";requestGameExit();return false;
            }
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,beforeGrid,beforeAP,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            auto& a=*turnAction->action;a.itemAccepted=true;a.reloadBeforeSource=beforeAmmo;a.reloadAfterSource=afterAmmo;a.reloadRounds=rounds;return true;
        }
        if(kind=="combat-aid-cancel"){
            if(!aidTracking||!combat||!p->service_partner)return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,0,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,true,interrupt}};
            GivingSoldierCancelServices(p);turnAction->action->itemAccepted=!p->service_partner;return true;
        }
        if(kind=="combat-aid"||kind=="battle-aid"){
            // Local authoritative diagnostic: no private target details are sent to clients.
            const auto aidRejected=[](const char* reason){SLOGI("SC13 original first aid unavailable: {}",reason);return false;};
            if(!aidTracking||(!combat&&!realtimeAidTracking)||target<0||target>=WORLD_MAX||contact<0||contact>=NUM_PROFILES)return aidRejected("invalid action scope");
            if(p->service_partner||GCM->getItem(p->inv[HANDPOS].usItem)->getItemClass()!=IC_MEDKIT||TotalPoints(&p->inv[HANDPOS])==0)return aidRejected("helper or kit unavailable");
            auto* patient=WhoIsThere2(target,p->bLevel);
            if(!patient||patient->ubProfile!=contact||patient->bTeam!=OUR_TEAM||!ownerSlot(contact)||(patient!=p&&!canSeeNearbyAlly(*p,*patient)))return aidRejected("patient not reachable in own view");
            if(patient->ubServiceCount>0||(patient->bBleeding<=0&&patient->bLife>=OKLIFE))return aidRejected("original service not required or already active");
            UINT8 direction;INT16 adjusted;
            if(FindAdjacentGridEx(p,target,&direction,&adjusted,TRUE,FALSE)!=p->sGridNo||adjusted!=target)return aidRejected("original adjacent grid unavailable");
            if(combat&&!EnoughPoints(p,GetAPsToBeginFirstAid(p),0,FALSE))return aidRejected("original action points insufficient");
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,contact,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            SetSelectedMan(p);const auto result=HandleItem(p,target,p->bLevel,p->inv[HANDPOS].usItem,TRUE);
            turnAction->action->itemAccepted=result==ITEM_HANDLE_OK;
            if(!combat&&result==ITEM_HANDLE_OK){CoopAidJournal::realtime=true;SyncStrategicTurnTimes();}
            return true;
        }
        if(kind=="combat-contact") {
            // Explicit existing projected game contact only. Never accept a
            // grid-only action against an unknown/hidden or allied actor.
            if(!combat||target<0||target>=WORLD_MAX||contact<1000||contact>1200||(!roofTracking&&gsInterfaceLevel!=0))return false;
            const auto* t=WhoIsThere2(target,0);
            if(!t||!t->bActive||!t->bInSector||t->bLife<=0||1000+t->ubID!=contact||t->bTeam==OUR_TEAM||
               t->bTeam==MILITIA_TEAM||t->bNeutral||t->bSide==p->bSide||t->bLastRenderVisibleValue==-1||t->ubBodyType>REGFEMALE)return false;
            bool visible=false;
            CFOR_EACH_IN_TEAM(v,OUR_TEAM)if(v->bActive&&v->bInSector&&v->bLife>0&&ownerSlot(v->ubProfile)==slot&&v->bOppList[t->ubID]==SEEN_CURRENTLY){visible=true;break;}
            if(!visible||!GCM->getItem(p->inv[HANDPOS].usItem)->isGun()||p->bWeaponMode!=WM_NORMAL)return false;
            // Optional original game UI refinement. The original points
            // calculation and HandleItem remain the sole game authority.
            int gameCost=0;
            if(gameAim>=0){
                gameCost=CalcTotalAPsToAttack(p,target,TRUE,static_cast<INT8>(gameAim));
                if(gameCost<=0||!EnoughPoints(p,gameCost,0,FALSE))return false;
            }
            // Use the ordinary original game item action with normal UI
            // checks; no changes to its simulation, hit chance, or outcome.
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,contact,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,true,interrupt}};
            SetSelectedMan(p);if(roofTracking&&p->bLevel==1)ChangeInterfaceLevel(0);p->fDontChargeTurningAPs=FALSE;
            if(gameAim>=0){p->bShownAimTime=static_cast<INT8>(gameAim*2);turnAction->action->requestedGameAim=gameAim;turnAction->action->gameAimCost=gameCost;}
            p->bAimTime=p->bShownAimTime/2;
            p->sFinalDestination=p->sGridNo;p->bGoodContPath=FALSE;
            // The original UI can issue an informational warning and
            // consume the first click without an action; preserve the
            // warning as a receipt, never bypass it or auto-confirm.
            const auto warned=[&]{return gTacticalStatus.fCantGetThrough&&
                gTacticalStatus.cant_get_through==p&&gTacticalStatus.sCantGetThroughSoldierGridNo==p->sGridNo&&
                gTacticalStatus.sCantGetThroughGridNo==target;};
            const bool beforeWarning=warned();
            const auto result=HandleItem(p,target,0,p->inv[HANDPOS].usItem,TRUE);
            turnAction->action->itemAccepted=result==ITEM_HANDLE_OK;
            turnAction->action->originalContactWarning=gameAimTracking&&result==ITEM_HANDLE_OK&&!beforeWarning&&warned();
            return true;
        }
        if(walk){
            if(target<0||target>=WORLD_MAX||target==p->sGridNo||!NewOKDestination(p,target,TRUE,p->bLevel))return false;
            const auto mode=GetMoveStateBasedOnStance(p,gAnimControl[p->usAnimState].ubEndHeight);
            if(FindBestPath(p,target,p->bLevel,mode,NO_COPYROUTE,0)<=0)return false;
            if(combat&&!EnoughPoints(p,PtsToMoveDirection(p,guiPathingData[0])+GetAPsToChangeStance(p,gAnimControl[mode].ubHeight),0,FALSE))return false;
            turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,target,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
            if(roofTracking&&p->bLevel==1)turnAction->action->roofBefore=1;
            if(kind=="battle-walk"&&std::getenv("SC13_SESSION_QA_SIGHT_ACTIVITY"))CoopBeginSightQa();
            SetSelectedMan(p);p->usUIMovementMode=mode;AdjustNoAPToFinishMove(p,FALSE);Soldier{p}.removePendingAction();
            if(!EVENT_InternalGetNewSoldierPath(p,target,mode,TRUE,FALSE)){
                std::ofstream(dir/"error")<<"original combat path refused after validation\n";requestGameExit();
            }
            return true;
        }
        const int height=(kind=="combat-prone"||kind=="battle-prone")?ANIM_PRONE:(kind=="combat-crouch"||kind=="battle-crouch")?ANIM_CROUCH:ANIM_STAND;
        if(height==beforeHeight||!IsValidStance(p,height)||(combat&&!SoldierCanAffordNewStance(p,height)))return false;
        turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now(),0,CombatAction{slot,profile,height,p->sGridNo,p->bActionPoints,beforeHeight,kind,expectedEncounter,expectedRound,expectedIndex,combat,interrupt}};
        SetSelectedMan(p);UIHandleSoldierStanceChange(p,height);
        if(p->ubDesiredHeight!=height){std::ofstream(dir/"error")<<"original combat stance refused after validation\n";requestGameExit();}
        return true;
    }
    bool combatActionReady(CombatAction& a) const {
        auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(a.profile));
        const auto& schedule=CoopRounds::state;
        const bool combat=gTacticalStatus.uiFlags&INCOMBAT;
        if(combat!=a.turnBased||(combat&&(bool(INTERRUPT_QUEUED)!=a.interrupt||!schedule.active()||
           schedule.encounter!=a.encounter||schedule.round!=a.round||schedule.index!=a.index||currentTurnOwner()!=a.slot)))a.interrupted=true;
        if(a.kind=="combat-retreat"||a.kind=="battle-retreat"){
            const auto* group=GetGroup(a.retreatGroup);
            if(!p||!p->bActive||p->bLife<=0||ownerSlot(a.profile)!=a.slot||!group||!group->fPlayer||!group->pPlayerList)return false;
            if(p->bInSector)return false;
            if(!(group->fBetweenSectors?group->ubNext==a.retreatDest:group->ubSector==a.retreatDest))return false;
            CFOR_EACH_PLAYER_IN_GROUP(member,group){const auto* s=member->pSoldier;if(!s||s->bInSector||ownerSlot(s->ubProfile)!=a.slot)return false;}
            if(a.retreatFinal){
                // Original final exit runs its own map transition. Do not
                // commit until the original tactical encounter has ended.
                if(guiCurrentScreen!=MAP_SCREEN||!fInMapMode||fLeavingMapScreen||gTacticalStatus.fEnemyInSector||combat||PauseStateLocked())return false;
                if(CoopRounds::state.active())CoopRounds::state.stop();
                a.retreated=true;return true;
            }
            a.retreated=true;
            // No other owned squad in this encounter: end only this player's
            // original turn, without changing the order of the other owners.
            if(!a.retreatEndedTurn&&stablePlayerTurn()&&combat&&currentTurnOwner()==a.slot&&!INTERRUPT_QUEUED){
                bool ownedRemains=false;
                CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&!s->bCollapsed&&ownerSlot(s->ubProfile)==a.slot){ownedRemains=true;break;}
                if(!ownedRemains){a.retreatEndedTurn=true;EndTurn(ENEMY_TEAM);return false;}
            }
            return true;
        }
        if(isContainerPickup(a.kind)){
            if(!p||!p->bActive||p->bLife<=0||!a.containerPickup){std::ofstream(dir/"error")<<"container pickup actor or plan failed\n";requestGameExit();return false;}
            if(p->ubPendingAction==MERC_PICKUPITEM||p->usPendingAnimation!=NO_PENDING_ANIMATION||p->usAnimState==PICKUP_ITEM||p->usAnimState==ADJACENT_GET_ITEM||gpCustomizableTimerCallback||gfInItemPickupMenu||!DialogueQueueIsEmptyAndNobodyIsTalking())return false;
            if(!bool(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)||gCurrentUIMode==LOCKUI_MODE)return false;
            auto& prior=*a.containerPickup;int changed=-1;bool valid=!a.interrupted&&!gpItemPointer&&safeContainerPickupScene()&&p->bActionPoints==(a.beforeAP-(a.turnBased?AP_PICKUP_ITEM:0))&&p->sGridNo==a.beforeGrid&&originalDisplayHeight(*p)==a.beforeHeight&&GetCurrentBalance()==prior.balance&&rosterRows(false)==prior.roster&&otherTacticalState(a.profile)==prior.otherActors;
            for(int i=0;i<NUM_INV_SLOTS;++i)if(containerBytes(p->inv[i])!=containerBytes(prior.before[i])){
                if(changed!=-1||prior.before[i].usItem||containerBytes(p->inv[i])!=containerBytes(prior.object))valid=false;
                changed=i;
            }
            if(changed<SMALLPOCK1POS||changed>SMALLPOCK8POS||prior.id<0||size_t(prior.id)>=gWorldItems.size()||gWorldItems[prior.id].fExists||GetItemPool(a.target,0)||groundRows()!=prior.ground||!valid||inventoryRows(a.profile,changed)!=prior.others[changed]){
                std::ofstream(dir/"error")<<"container original pickup conservation failed (uncommitted)\n";requestGameExit();return false;
            }
            prior.destination=changed;a.itemAccepted=true;return true;
        }
        if(a.kind=="look"){
            const auto failLook=[&]{std::ofstream(dir/"error")<<"peaceful original look conservation failed (uncommitted)\n";requestGameExit();return false;};
            if(!a.peacefulLook||!p||!p->bActive||!p->bInSector||p->bLife<OKLIFE||ownerSlot(a.profile)!=a.slot||a.interrupted||!safeTacticalMotion()||INTERRUPT_QUEUED)return failLook();
            if(p->bTurningFromUI||p->bDirection!=GetDirectionFromGridNo(a.target,p)||!(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)||gTacticalStatus.ubAttackBusyCount>0)return false;
            const auto& prior=*a.peacefulLook;
            if(p->sGridNo!=a.beforeGrid||p->bActionPoints!=a.beforeAP||originalDisplayHeight(*p)!=a.beforeHeight||GetCurrentBalance()!=prior.balance||inventoryRows()!=prior.items||rosterRows(false)!=prior.roster||otherTacticalState(a.profile)!=prior.others)return failLook();
            return true;
        }
        if(!p||!p->bActive||p->bLife<=0)return true;
        if(!p->bInSector||ownerSlot(a.profile)!=a.slot)return false;
        if(a.kind=="battle-aid")a.realtimeAidWorked=std::any_of(CoopAidJournal::rows.begin(),CoopAidJournal::rows.end(),[&](const auto& r){return r.giver==a.profile&&r.target==a.target;});
        if(isRoofClimb(a.kind)){
            // Wait even through an interrupt until the original climbing animation is genuinely stable.
            if(p->usPendingAnimation!=NO_PENDING_ANIMATION||p->usAnimState==CLIMBUPROOF||p->usAnimState==CLIMBDOWNROOF||
               !(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)||gCurrentUIMode==LOCKUI_MODE||gTacticalStatus.ubAttackBusyCount>0)return false;
            const bool arrived=p->sGridNo==a.target&&p->bLevel==1-a.roofBefore;
            const bool untouched=p->sGridNo==a.beforeGrid&&p->bLevel==a.roofBefore;
            if((!arrived&&!untouched)||p->bActionPoints>a.beforeAP||(arrived&&a.turnBased&&p->bActionPoints!=a.beforeAP-a.roofCost)){
                std::ofstream(dir/"error")<<"original roof transition mismatch (uncommitted)\n";requestGameExit();return false;
            }
            return true;
        }
        if((a.kind=="roof-walk"||a.kind=="combat-walk"||a.kind=="battle-walk")&&a.roofBefore==1&&p->bLevel!=1){
            // Same-level original roof walking cannot silently become climbing or ground walking.
            std::ofstream(dir/"error")<<"original roof path changed level (uncommitted)\n";requestGameExit();return false;
        }
        if(a.interrupted&&!isContainerAction(a.kind))return true; // original interrupt owns continuation
        if(a.kind=="battle-wait")return gTacticalStatus.ubAttackBusyCount==0;
        if(isLookAction(a.kind)){
            // TurnSoldier first skips clearing bTurningFromUI while its original
            // prone recovery flag is ON, then requests PRONE_DOWN and clears
            // that recovery flag. PRONE_DOWN and PRONE have no ANIM_TURNING,
            // so TurnSoldier is not called again. Soldier_Ani's original
            // stance-completion callback clears ubDesiredHeight and invokes
            // UnSetUIBusy (a no-op outside INCOMBAT). Observe this entire
            // recovery boundary before normalizing only this bridge-owned UI
            // flag. No animation, movement, AP or original callback is forced.
            if(a.kind=="battle-look"&&a.originalProneLookDirection>=0&&p->bTurningFromUI){
                const int desired=GetDirectionFromGridNo(a.target,p);
                const bool originalDirectionReached=p->bDirection==desired&&p->bDesiredDirection==desired&&
                    p->bDirection!=a.originalProneLookDirection;
                const bool sameRealtimePhaseAndClock=!a.turnBased&&!a.interrupt&&!a.interrupted&&!combat&&
                    !schedule.active()&&!INTERRUPT_QUEUED&&gTacticalStatus.fEnemyInSector&&turnAction&&
                    GetWorldTotalSeconds()==turnAction->world&&GamePaused();
                const bool conserved=p->sGridNo==a.beforeGrid&&p->bLevel==0&&p->bActionPoints==a.beforeAP;
                if(sameRealtimePhaseAndClock&&conserved&&originalDirectionReached&&
                   p->usAnimState==PRONE_DOWN&&p->ubDesiredHeight==ANIM_PRONE&&!p->fTurningFromPronePosition)
                    a.originalProneLookDownObserved=true;
                const auto flags=gAnimControl[p->usAnimState].uiFlags;
                if(CoopRealtimeProneLook::canNormalize({
                    a.originalProneLookDirection>=0&&a.beforeHeight==ANIM_PRONE,
                    a.originalProneLookDownObserved,
                    p->bActive&&p->bInSector&&p->bLife>=OKLIFE&&!p->bCollapsed&&ownerSlot(a.profile)==a.slot&&p==GetSelectedMan(),
                    sameRealtimePhaseAndClock,
                    turnAction&&Clock::now()-turnAction->started<=std::chrono::seconds(110),
                    bool(p->bTurningFromUI),
                    originalDirectionReached,
                    p->usAnimState==PRONE&&originalDisplayHeight(*p)==a.beforeHeight&&bool(flags&ANIM_STATIONARY)&&!(flags&ANIM_STANCECHANGEANIM),
                    CoopRealtimeProneLook::originalProneHeightReached(originalDisplayHeight(*p),p->ubDesiredHeight,ANIM_PRONE,NO_DESIRED_HEIGHT)&&
                        !p->fTurningFromPronePosition&&!p->fTurningToShoot&&!p->fTurningUntilDone&&
                        p->ubPendingStanceChange==NO_PENDING_STANCE&&p->usPendingAnimation==NO_PENDING_ANIMATION&&p->ubPendingAction==NO_PENDING_ACTION&&
                        !p->fContinueMoveAfterStanceChange&&!p->service_partner,
                    !p->fNoAPToFinishMove&&p->sDestination==p->sGridNo&&p->sFinalDestination==p->sGridNo,
                    // Original arrival/StopMerc clears both path counters; a
                    // pending tile wait is not a completed stationary path.
                    p->ubPathIndex==0,p->ubPathDataSize==0,!p->fDelayedMovement,
                    conserved,
                    guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&gTacticalStatus.ubAttackBusyCount==0&&
                        !ARE_IN_FADE_IN()&&!gfFadeOut&&!gfInTalkPanel&&!gfInMsgBox&&guiPendingScreen==NO_PENDING_SCREEN&&
                        !gpCustomizableTimerCallback&&gCurrentUIMode!=LOCKUI_MODE&&!PauseStateLocked()
                })){
                    p->bTurningFromUI=FALSE;
                    SLOGI("SC13 completed original realtime prone look: stale UI-turn flag normalized");
                }
            }
            return !p->bTurningFromUI&&p->bDirection==GetDirectionFromGridNo(a.target,p)&&
                bool(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)&&gTacticalStatus.ubAttackBusyCount==0;
        }
        if(isContainerAction(a.kind)){
            if(p->ubPendingAction==MERC_OPENSTRUCT||p->usPendingAnimation!=NO_PENDING_ANIMATION)return false;
            const auto anim=p->usAnimState;
            if(anim==OPEN_STRUCT||anim==BEGIN_OPENSTRUCT||anim==END_OPENSTRUCT||anim==END_OPENSTRUCT_LOCKED||
               anim==OPEN_STRUCT_CROUCHED||anim==BEGIN_OPENSTRUCT_CROUCHED||anim==END_OPENSTRUCT_CROUCHED||anim==END_OPENSTRUCT_LOCKED_CROUCHED)return false;
            return !gfInOpenDoorMenu&&gTacticalStatus.ubAttackBusyCount==0&&bool(gAnimControl[anim].uiFlags&ANIM_STATIONARY)&&gCurrentUIMode!=LOCKUI_MODE&&!gfInMsgBox&&DialogueQueueIsEmptyAndNobodyIsTalking()&&!gpCustomizableTimerCallback;
        }
        if(isDoorAction(a.kind)){
            // Door animations have ANIM_STATIONARY even before the original
            // interaction callback (#495). Do not checkpoint while that
            // original pending action or its animation is outstanding.
            if(p->ubPendingAction==MERC_OPENDOOR||p->usPendingAnimation!=NO_PENDING_ANIMATION)return false;
            const auto anim=p->usAnimState;
            if(anim==OPEN_DOOR||anim==CLOSE_DOOR||anim==END_OPEN_DOOR||anim==END_OPEN_LOCKED_DOOR||
               anim==OPEN_DOOR_CROUCHED||anim==CLOSE_DOOR_CROUCHED||anim==END_OPEN_DOOR_CROUCHED||anim==END_OPEN_LOCKED_DOOR_CROUCHED)return false;
            return !gfInOpenDoorMenu&&gTacticalStatus.ubAttackBusyCount==0&&bool(gAnimControl[anim].uiFlags&ANIM_STATIONARY)&&gCurrentUIMode!=LOCKUI_MODE&&!gfInMsgBox;
        }
        const bool walk=a.kind=="combat-walk"||a.kind=="battle-walk"||a.kind=="roof-walk";
        // The original engine may stop a path short of the requested tile
        // when AP runs out or the original route is exhausted. A stationary
        // actor with an unaffordable next original step is a stopped action,
        // not an indefinitely pending move. Do not advance it or grant AP.
        if(walk&&p->fNoAPToFinishMove)return true;
        if(!(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY))return false;
        if(isStealthAction(a.kind)||a.kind=="combat-contact"||a.kind=="combat-equip"||a.kind=="battle-equip"||a.kind=="combat-reload"||a.kind=="battle-reload")return gTacticalStatus.ubAttackBusyCount==0;
        if(a.kind=="combat-stop-path")return gTacticalStatus.ubAttackBusyCount==0&&!p->fNoAPToFinishMove&&p->ubPathDataSize==0&&p->sFinalDestination==p->sGridNo;
        if(a.kind=="combat-aid-cancel")return gTacticalStatus.ubAttackBusyCount==0&&!p->service_partner;
        if(a.kind=="combat-aid")return gTacticalStatus.ubAttackBusyCount==0&&p->usAnimState!=START_AID&&(!p->service_partner||p->usAnimState==GIVING_AID);
        if(a.kind=="battle-aid")return gTacticalStatus.ubAttackBusyCount==0&&p->usAnimState!=START_AID&&!p->service_partner;

        if(walk){
            if(p->sGridNo==a.target||p->sFinalDestination==p->sGridNo||p->bCollapsed)return true;
            const bool pathExhausted=p->ubPathIndex>=p->ubPathDataSize;
            const bool noPoints=combat&&p->ubPathIndex<p->ubPathDataSize&&p->ubPathingData[p->ubPathIndex]<8&&
                !EnoughPoints(p,PtsToMoveDirection(p,p->ubPathingData[p->ubPathIndex])+GetAPsToChangeStance(p,gAnimControl[p->usUIMovementMode].ubHeight),0,FALSE);
            if(pathExhausted||noPoints){
                // Standard original stop at the current tile; the receipt
                // records the actual partial route and remaining resources.
                EVENT_StopMerc(p);return true;
            }
            return false;
        }
        return originalDisplayHeight(*p)==a.target&&gAnimControl[p->usAnimState].ubEndHeight==a.target;
    }
    bool writeCombatOutcome(const TurnAction& m) const {
        if(!m.action)return true;
        const auto& a=*m.action;
        const auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(a.profile));
        const bool lost=!p||!p->bActive||p->bLife<=0;
        if(!lost&&((!p->bInSector&&!a.retreated)||ownerSlot(a.profile)!=a.slot))return false;
        const int afterGrid=lost||a.retreated?-1:p->sGridNo,afterAP=lost||a.retreated?-1:p->bActionPoints,afterHeight=lost||a.retreated?-1:originalDisplayHeight(*p);
        const bool walk=a.kind=="combat-walk"||a.kind=="battle-walk"||a.kind=="roof-walk";
        const std::string outcome=a.retreated?(a.retreatFinal?"withdrawn-final":"withdrawn"):lost?"lost":a.interrupted?"interrupted":(isRoofClimb(a.kind)?p->bLevel==1-a.roofBefore&&afterGrid==a.target:a.kind=="battle-wait"?true:isLookAction(a.kind)?p->bDirection==GetDirectionFromGridNo(a.target,p)&&afterGrid==a.beforeGrid&&afterHeight==a.beforeHeight:isContainerPickup(a.kind)?a.itemAccepted:isContainerAction(a.kind)?originalContainerState(a.target)==1&&afterGrid==a.beforeGrid:isDoorAction(a.kind)?originalDoorState(a.target)==int(doorDesired(a.kind))&&afterGrid==a.beforeGrid:(isStealthAction(a.kind))?a.itemAccepted&&int(bool(p->bStealthMode))==a.target&&afterGrid==a.beforeGrid&&afterAP==a.beforeAP&&afterHeight==a.beforeHeight:(a.kind=="combat-reload"||a.kind=="battle-reload")?a.itemAccepted:a.kind=="combat-stop-path"?a.itemAccepted&&!p->fNoAPToFinishMove&&p->ubPathDataSize==0&&afterGrid==a.beforeGrid&&afterAP==a.beforeAP&&afterHeight==a.beforeHeight:a.kind=="combat-aid-cancel"?a.itemAccepted&&!p->service_partner:a.kind=="battle-aid"?a.itemAccepted&&a.realtimeAidWorked:a.kind=="combat-aid"?a.itemAccepted&&p->service_partner&&p->service_partner->ubProfile==a.target:(a.kind=="combat-equip"||a.kind=="battle-equip")?a.itemAccepted&&afterAP==a.beforeAP:a.kind=="combat-contact"?a.itemAccepted&&afterAP<a.beforeAP:walk?afterGrid==a.target:afterHeight==a.target)?"complete":(a.kind=="combat-contact"&&a.originalContactWarning&&afterGrid==a.beforeGrid&&afterAP==a.beforeAP)?"confirmation-required":"stopped";
        const auto target=dir/("checkpoint-"+std::to_string(saveSeq)+".action");auto temp=target;temp+=".tmp";
        std::ofstream out(temp);out<<"combat-action-1 "<<m.seq<<' '<<a.profile<<' '<<a.kind<<' '<<a.target<<' '<<a.beforeGrid<<' '<<a.beforeAP<<' '<<a.beforeHeight<<' '<<afterGrid<<' '<<afterAP<<' '<<afterHeight<<' '<<outcome<<' '<<m.world<<'\n';out.close();
        if(!out)return false;
        std::filesystem::rename(temp,target);
        if(isRoofClimb(a.kind)){
            const auto receipt=dir/("checkpoint-"+std::to_string(saveSeq)+".roof-action");auto tmp=receipt;tmp+=".tmp";
            std::ofstream rr(tmp);rr<<"roof-action-1 "<<m.seq<<' '<<a.profile<<' '<<a.beforeGrid<<' '<<a.roofBefore<<' '<<afterGrid<<' '<<(lost?-1:int(p->bLevel))<<' '<<a.roofCost<<' '<<m.world<<'\n';rr.close();if(!rr)return false;
            std::filesystem::rename(tmp,receipt);
        }
        if(isContainerPickup(a.kind)){
            if(!a.containerPickup||!a.itemAccepted||a.containerPickup->destination<0||lost)return false;
            const auto& pickup=*a.containerPickup;const auto receipt=dir/("checkpoint-"+std::to_string(saveSeq)+".container-pickup");auto tmp=receipt;tmp+=".tmp";
            std::ofstream rr(tmp);rr<<"container-pickup-1 "<<m.seq<<' '<<a.profile<<' '<<a.target<<' '<<pickup.id<<' '<<pickup.destination<<' '<<inventoryFingerprint(pickup.object)<<' '<<m.world<<'\n';rr.close();if(!rr)return false;std::filesystem::rename(tmp,receipt);
        }
        if(isContainerAction(a.kind)){
            const auto receipt=dir/("checkpoint-"+std::to_string(saveSeq)+".container-action");auto temp2=receipt;temp2+=".tmp";
            std::ofstream rr(temp2);rr<<"container-action-1 "<<m.seq<<' '<<a.profile<<' '<<a.target<<" 0 "<<originalContainerState(a.target)<<' '<<m.world<<'\n';rr.close();
            if(!rr)return false;
            std::filesystem::rename(temp2,receipt);
        }
        if(isDoorAction(a.kind)){
            const auto door=dir/("checkpoint-"+std::to_string(saveSeq)+".door-action");auto pending=door;pending+=".tmp";
            std::ofstream rr(pending);rr<<"door-action-1 "<<m.seq<<' '<<a.profile<<' '<<a.target<<' '<<a.doorBefore<<' '<<originalDoorState(a.target)<<' '<<m.world<<'\n';rr.close();
            if(!rr)return false;
            std::filesystem::rename(pending,door);
        }
        if(a.kind=="combat-contact"&&a.requestedGameAim>=0){
            const auto aim=dir/("checkpoint-"+std::to_string(saveSeq)+".game-aim");auto pending=aim;pending+=".tmp";std::ofstream rr(pending);
            rr<<"game-aim-1 "<<m.seq<<' '<<a.profile<<' '<<a.target<<' '<<a.requestedGameAim<<' '<<a.gameAimCost<<' '<<m.world<<'\n';rr.close();
            if(!rr)return false;
            std::filesystem::rename(pending,aim);
        }
        if(a.kind=="combat-reload"||a.kind=="battle-reload"){
            const auto reload=dir/("checkpoint-"+std::to_string(saveSeq)+".reload");auto pending=reload;pending+=".tmp";std::ofstream rr(pending);
            rr<<"reload-1 "<<m.seq<<' '<<a.profile<<' '<<a.target<<' '<<a.reloadRounds<<' '<<a.reloadBeforeSource<<' '<<a.reloadAfterSource<<' '<<m.world<<'\n';rr.close();if(!rr)return false;std::filesystem::rename(pending,reload);
        }
        return true;
    }
    bool qaInjectOriginalInterrupt() {
        // Explicit synthetic resolved-duel fixture only. In normal
        // sessions the original sight and InterruptDuel populate this
        // list, never a controller. Here we exercise the original
        // queue/restore with two separate owners and real existing APs.
        if(!std::getenv("SC13_SESSION_QA_INTERRUPT")||!std::filesystem::exists(dir/"qa-interrupt"))return true;
        if(!initiativeTracking||!CoopRounds::state.active()||!(gTacticalStatus.uiFlags&INCOMBAT)||
           INTERRUPT_QUEUED||gTacticalStatus.ubCurrentTeam==OUR_TEAM||
           CoopRounds::state.current().kind!=CoopInitiative::Kind::EnemyFaction)return true;
        SOLDIERTYPE* interrupted=nullptr;
        FOR_EACH_IN_TEAM(s,gTacticalStatus.ubCurrentTeam)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&(s->uiStatusFlags&SOLDIER_UNDERAICONTROL)){interrupted=s;break;}
        if(!interrupted)return true;
        std::array<SOLDIERTYPE*,2> earned{};
        FOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&s->bBreath>=OKBREATH&&
            s->bActionPoints>=4&&!s->bCollapsed&&!s->bNeutral&&!(s->uiStatusFlags&SOLDIER_GASSED)){
            const int slot=ownerSlot(s->ubProfile);if(slot>=1&&slot<=2&&!earned[slot-1])earned[slot-1]=s;
        }
        if(!earned[0]||!earned[1]){std::ofstream(dir/"error")<<"QA original interrupt participants not eligible\n";requestGameExit();return false;}
        std::filesystem::remove(dir/"qa-interrupt");
        AddToIntList(interrupted,FALSE,TRUE);
        for(auto* s:earned)AddToIntList(s,TRUE,TRUE);
        DoneAddingToIntList();
        if(!INTERRUPT_QUEUED||CoopInterruptOwner()!=2){std::ofstream(dir/"error")<<"original interrupt queue did not start\n";requestGameExit();return false;}
        std::ofstream(dir/"qa-interrupt-confirmed")<<int(earned[0]->ubProfile)<<' '<<int(earned[1]->ubProfile)<<' '<<int(interrupted->ubID)<<'\n';
        return true;
    }
    // A real surrender offer is a player decision, not an informational
    // notice. Keep the original modal and command open with the clock
    // frozen; accept only a bound supervisor choice for participating
    // owners. No arbitrary message box can be answered by this route.
    uint64_t surrenderRevision=0;
    struct SurrenderPending {uint64_t operation,revision;int owners;uint32_t world;};
    std::optional<SurrenderPending> surrenderPending;
    int tickSurrender(TurnAction& action){
        if(!CoopSurrenderOfferPending())return 0;
        int owners=0;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>0){
            const auto slot=ownerSlot(s->ubProfile);
            if(slot<1||slot>2){std::ofstream(dir/"error")<<"unowned original surrender participant\n";requestGameExit();return 1;}
            owners|=1<<(slot-1);
        }
        if(!action.seq||!owners||GetWorldTotalSeconds()!=action.world){
            std::ofstream(dir/"error")<<"invalid original surrender scope\n";requestGameExit();return 1;
        }
        if(!surrenderPending){
            surrenderPending=SurrenderPending{action.seq,++surrenderRevision,owners,action.world};
            auto temp=dir/"surrender-view.tmp";std::ofstream out(temp);
            out<<"surrender-1 "<<surrenderRevision<<' '<<action.seq<<' '<<saveSeq<<' '<<action.world<<' '<<owners<<'\n';out.close();
            if(!out)throw std::runtime_error("surrender view write failed");
            std::filesystem::rename(temp,dir/"surrender-view");
        }
        const auto& offer=*surrenderPending;
        if(offer.operation!=action.seq||offer.owners!=owners||offer.world!=action.world){
            std::ofstream(dir/"error")<<"original surrender participant scope changed\n";requestGameExit();return 1;
        }
        // A deliberating player has no turn timer.
        action.started=Clock::now();
        std::ifstream in(dir/"surrender-choice");uint64_t seq,revision;int mask,accept;std::string extra;
        if((in>>seq>>revision>>mask>>accept)&&!(in>>extra)&&seq==offer.operation&&revision==offer.revision&&mask==owners&&(accept==0||accept==1)){
            std::filesystem::remove(dir/"surrender-choice");
            if(!CoopRespondSurrenderOffer(accept==1)){std::ofstream(dir/"error")<<"original surrender decision changed\n";requestGameExit();return 1;}
            std::filesystem::remove(dir/"surrender-view");surrenderPending.reset();
            action.outcomeTransition=accept==1;action.surrenderAccepted=accept==1;
            return -1;
        }
        publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
    }
    int tickTurnAction(bool fresh) {
        auto& m=*turnAction;
        PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){requestGameExit();return 1;}
            if(m.action&&m.action->kind=="battle-wait")CoopSuspendRealtimeWaitTick();
            m.started=Clock::now();publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
        }
        const auto surrender=tickSurrender(m);if(surrender!=0)return surrender>0;
        if(GetWorldTotalSeconds()!=m.world||Clock::now()-m.started>std::chrono::seconds(110)){
            std::ofstream(dir/"error")<<"original combat turn time changed or engine transition timed out\n";requestGameExit();return 1;
        }
        if(!qaInjectOriginalInterrupt())return 1;
        const bool resolved=!(gTacticalStatus.uiFlags&INCOMBAT)&&!gTacticalStatus.fEnemyInSector;
        if(resolved&&(!m.action||(m.action->kind!="container-open"&&!isContainerPickup(m.action->kind)))&&(gpCustomizableTimerCallback||gfInMsgBox||guiPendingScreen==MSG_BOX_SCREEN||guiCurrentScreen==MAP_SCREEN||guiCurrentScreen==MSG_BOX_SCREEN||PauseStateLocked()))m.outcomeTransition=true;
        if(m.outcomeTransition&&CoopAcknowledgeResolvedBattleNotice(m.surrenderAccepted))SLOGI("SC13 original resolved battle notice acknowledged (informational OK only)");
        bool actionReady=!m.action||combatActionReady(*m.action);
        if(m.action&&m.action->kind=="battle-wait"){
            if(m.action->interrupted||!gTacticalStatus.fEnemyInSector||(gTacticalStatus.uiFlags&INCOMBAT))CoopCancelRealtimeWaitTick();
            else if(!CoopRealtimeWaitTickDone())actionReady=false;
        }
        const bool finishedRetreat=m.action&&m.action->retreatFinal&&m.action->retreated&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen;
        const bool finishedBattle=m.outcomeTransition&&resolved&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&!PauseStateLocked()&&!gfInMsgBox&&guiPendingScreen==NO_PENDING_SCREEN;
        const bool settledTactical=guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&(!m.outcomeTransition||(!gpCustomizableTimerCallback&&!gfInMsgBox&&guiPendingScreen==NO_PENDING_SCREEN&&!PauseStateLocked()));
        if(++m.frames>=4&&actionReady&&(finishedRetreat||finishedBattle||settledTactical)&&stablePlayerTurn()&&originalDeathsSettled()&&
           !ARE_IN_FADE_IN()&&!gfFadeOut&&!gfInTalkPanel&&CanGameBeSaved()){
            const auto seq=m.seq;
            if(m.action&&m.action->kind=="battle-wait"&&std::getenv("SC13_SESSION_QA_AI_ACTIVITY")){
                const auto f=CoopEndRealtimeAiProbe();
                SLOGI("SC13 QA realtime AI original entry={} eligible={} decision={} executed={}",int(bool(f&1)),int(bool(f&2)),int(bool(f&4)),int(bool(f&8)));
            }
            if(m.action&&m.action->kind=="battle-walk"&&std::getenv("SC13_SESSION_QA_SIGHT_ACTIVITY")){
                const auto f=CoopEndSightQa();
                SLOGI("SC13 QA own original sight scan={} comparison={} seen={}",int(bool(f&1)),int(bool(f&2)),int(bool(f&4)));
            }
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
            // Controlled crash QA only, after actual callback and all normal
            // guards passed, BEFORE any save/receipt or new projection.
            // Only the verified synthetic fixture VFS may use this marker.
            if(m.action&&isContainerPickup(m.action->kind)&&std::getenv("SC13_CONTAINER_VFS_FIXTURE")&&std::getenv("SC13_SESSION_QA_CONTAINER_HOLD")&&std::filesystem::exists(dir/"qa-container-hold-before-checkpoint")){
                std::ofstream(dir/"qa-container-stable-hold")<<m.seq<<' '<<m.world<<'\n';
                publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
            }
#endif
            if(!checkpoint()||!writeCombatOutcome(m)){std::ofstream(dir/"error")<<"turn/action checkpoint failed\n";requestGameExit();return 1;}
            if(m.action&&m.action->kind=="battle-wait")CoopCancelRealtimeWaitTick();
            CoopAidJournal::realtime=false;turnAction.reset();pendingSave=false;
            if(seq)commandResult(seq,"applied");
            publish("paused");return 1;
        }
        publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 0;
    }
    bool startQAInitiative(bool fresh) {
        // Explicit local test hook: original EnterCombatMode only, on a
        // real hostile battle map. The final campaign never enables it.
        if(!initiativeTracking||!std::getenv("SC13_SESSION_QA_INITIATIVE")||!fresh||!allPresent||permitted||pendingSave||
           guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||!gTacticalStatus.fEnemyInSector||CoopRounds::state.active()||
           (gTacticalStatus.uiFlags&INCOMBAT)||!std::filesystem::exists(dir/"qa-initiative"))return false;
        int testOwner=0;{std::ifstream marker(dir/"qa-initiative");marker>>testOwner;}
        if(testOwner<0||testOwner>2)testOwner=0;
        std::filesystem::remove(dir/"qa-initiative");
        turnAction=TurnAction{0,GetWorldTotalSeconds(),Clock::now()};
        // The first QA attempt entered combat with no original contact;
        // the engine correctly returned to realtime. Construct a genuine
        // visible contact for THIS disposable scenario only, with the
        // original map collision/LOS and original placement/sight routines.
        SOLDIERTYPE* actor=nullptr;SOLDIERTYPE* enemy=nullptr;
        FOR_EACH_IN_TEAM(s,OUR_TEAM)if(!actor&&s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&ownerSlot(s->ubProfile)&&(!testOwner||ownerSlot(s->ubProfile)==testOwner))actor=s;
        FOR_EACH_IN_TEAM(s,ENEMY_TEAM)if(!enemy&&s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&!s->bNeutral&&s->bLevel==0)enemy=s;
        if(!actor||!enemy){std::ofstream(dir/"error")<<"QA original contact actors missing\n";requestGameExit();return true;}
        if(actor->bOppList[enemy->ubID]!=SEEN_CURRENTLY){
            const auto limit=static_cast<UINT8>(MaxDistanceVisible());GridNo spot=NOWHERE;
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
            // Explicit P16 synthetic fixture only: place the hostile actor,
            // never move either player out of the already-valid adjacency.
            if(std::getenv("SC13_CONTAINER_VFS_FIXTURE")&&std::getenv("SC13_SESSION_QA_CONTAINER_COMBAT")){
                for(const auto candidate:{qaAssetGrid(106,100),qaAssetGrid(105,97),qaAssetGrid(105,103),qaAssetGrid(105,100)})if(GridNoOnVisibleWorldTile(candidate)&&NewOKDestination(enemy,candidate,TRUE,0)&&LocationToLocationLineOfSightTest(actor->sGridNo,0,candidate,0,limit,TRUE)){spot=candidate;break;}
                if(spot==NOWHERE||!TeleportSoldier(*enemy,spot,false)){std::ofstream(dir/"error")<<"QA container hostile fixture placement failed\n";requestGameExit();return true;}
                HandleSight(*actor,SIGHT_LOOK|SIGHT_RADIO);
            }else
#endif
            {
            // Keep the fixture as far apart as the actual visible map permits.
            for(int radius=std::min<int>(8,limit-2);radius>=4&&spot==NOWHERE;--radius)
                for(int grid=0;grid<WORLD_MAX&&spot==NOWHERE;++grid)
                    if(PythSpacesAway(grid,enemy->sGridNo)==radius&&grid!=enemy->sGridNo&&
                       NewOKDestination(actor,grid,TRUE,0)&&
                       LocationToLocationLineOfSightTest(grid,0,enemy->sGridNo,enemy->bLevel,limit,TRUE))spot=grid;
            if(spot==NOWHERE||!TeleportSoldier(*actor,spot,false)){std::ofstream(dir/"error")<<"QA actual map contact placement failed\n";requestGameExit();return true;}
            const auto direction=GetDirectionFromGridNo(enemy->sGridNo,actor);
            EVENT_SetSoldierDesiredDirection(actor,direction);
            EVENT_SetSoldierDirection(actor,direction);
            HandleSight(*actor,SIGHT_LOOK|SIGHT_RADIO);
            }
        }
        bool contact=false;
        FOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bOppCnt>0)contact=true;
        FOR_EACH_IN_TEAM(s,ENEMY_TEAM)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE&&!s->bNeutral&&
            (s->bOppCnt>0||s->bAlertStatus>=STATUS_RED))contact=true;
        if(!contact){std::ofstream(dir/"error")<<"QA original sight/alert did not establish combat contact\n";requestGameExit();return true;}
        if(!(gTacticalStatus.uiFlags&INCOMBAT))EnterCombatMode(OUR_TEAM);
        if(!CoopRounds::state.active()){std::ofstream(dir/"error")<<"original QA initiative did not start\n";requestGameExit();}
        return true;
    }
    bool startQAAid(bool fresh){
        // Explicit disposable test baseline only (not the final campaign).
        // Original placement and collision determine adjacent allies; the
        // initial wound is synthetic, all subsequent care is original.
        if(!aidTracking||!std::getenv("SC13_SESSION_QA_INITIATIVE")||!fresh||!allPresent||permitted||pendingSave||
           guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||!(gTacticalStatus.uiFlags&INCOMBAT)||!stablePlayerTurn()||
           !std::filesystem::exists(dir/"qa-aid"))return false;
        std::filesystem::remove(dir/"qa-aid");
        const int helperOwner=currentTurnOwner();SOLDIERTYPE* helper=nullptr;SOLDIERTYPE* patient=nullptr;
        FOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>OKLIFE+10&&s->bLevel==0){const int owner=ownerSlot(s->ubProfile);if(owner==helperOwner&&!helper)helper=s;else if(owner>0&&owner!=helperOwner&&!patient)patient=s;}
        if(!helper||!patient){std::ofstream(dir/"error")<<"QA aid original participants missing\n";requestGameExit();return false;}
        GridNo spot=NOWHERE;for(int grid=0;grid<WORLD_MAX&&spot==NOWHERE;++grid){
            if(grid==helper->sGridNo||PythSpacesAway(grid,helper->sGridNo)!=1||!NewOKDestination(patient,grid,TRUE,0)||
               !LocationToLocationLineOfSightTest(helper->sGridNo,0,grid,0,2,TRUE))continue;
            if(!TeleportSoldier(*patient,grid,false))continue;
            UINT8 direction;INT16 adjusted;
            if(canSeeNearbyAlly(*helper,*patient)&&FindAdjacentGridEx(helper,grid,&direction,&adjusted,TRUE,FALSE)==helper->sGridNo&&adjusted==grid)spot=grid;
        }
        if(spot==NOWHERE){std::ofstream(dir/"error")<<"QA aid original adjacent placement failed\n";requestGameExit();return false;}
        patient->bLife-=10;patient->bBleeding=10;
        turnAction=TurnAction{0,GetWorldTotalSeconds(),Clock::now()};
        std::ofstream(dir/"qa-aid-confirmed")<<int(helper->ubProfile)<<' '<<int(patient->ubProfile)<<' '<<int(patient->bLife)<<' '<<int(patient->bBleeding)<<'\n';
        return true;
    }
    bool startQAFinalWithdrawal(bool fresh){
        // Explicit disposable scene setup: move the last squad's single IMP
        // to an original reachable western edge. No AP or route mutations;
        // the real withdrawal still must pass every original validation.
        if(!finalWithdrawalTracking||!std::getenv("SC13_SESSION_QA_INITIATIVE")||!fresh||!allPresent||permitted||pendingSave||
           guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||!gTacticalStatus.fEnemyInSector||!stablePlayerTurn()||
           !std::filesystem::exists(dir/"qa-final-withdrawal"))return false;
        std::filesystem::remove(dir/"qa-final-withdrawal");
        SOLDIERTYPE* actor=nullptr;int count=0;
        FOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE){++count;if(ownerSlot(s->ubProfile)>0&&(!currentTurnOwner()||ownerSlot(s->ubProfile)==currentTurnOwner()))actor=s;}
        if(!actor||count!=1){std::ofstream(dir/"error")<<"QA final withdrawal original actor missing\n";requestGameExit();return false;}
        auto* group=GetGroup(actor->ubGroupID);
        if(!group||GetSectorMvtTimeForGroup(gWorldSector.AsByte(),WEST_STRATEGIC_MOVE,group)<=5){std::ofstream(dir/"error")<<"QA original long western route missing\n";requestGameExit();return false;}
        GridNo spot=NOWHERE;int best=WORLD_MAX;
        for(int grid=0;grid<WORLD_MAX;++grid){
            INT16 x,y;GetAbsoluteScreenXYFromMapPos(grid,&x,&y);
            if(x<20||x>CHECK_DIR_X_DELTA||!GridNoOnVisibleWorldTile(grid)||!NewOKDestination(actor,grid,TRUE,0))continue;
            const int d=PythSpacesAway(actor->sGridNo,grid);if(d<best){best=d;spot=grid;}
        }
        if(spot==NOWHERE||!TeleportSoldier(*actor,spot,false)||!SetCurrentSquad(actor->bAssignment,TRUE)){std::ofstream(dir/"error")<<"QA original edge placement failed\n";requestGameExit();return false;}
        SetSelectedMan(actor);UINT32 traverse=0;
        if(OKForSectorExit(WEST_STRATEGIC_MOVE,0,&traverse)!=2||traverse<=5||traverse==TRAVERSE_TIME_IMPOSSIBLE){std::ofstream(dir/"error")<<"QA original edge not eligible\n";requestGameExit();return false;}
        turnAction=TurnAction{0,GetWorldTotalSeconds(),Clock::now()};
        std::ofstream(dir/"qa-final-withdrawal-confirmed")<<int(actor->ubProfile)<<' '<<spot<<' '<<traverse<<'\n';return true;
    }
    std::string lastTurns;
    int currentTurnOwner() const {
        if(!(gTacticalStatus.uiFlags&INCOMBAT)||gTacticalStatus.ubCurrentTeam!=OUR_TEAM)return 0;
        if(INTERRUPT_QUEUED)return CoopInterruptOwner();
        if(!CoopRounds::state.active()||CoopRounds::state.current().kind!=CoopInitiative::Kind::Player)return 0;
        return CoopRounds::state.current().id;
    }
    void publishTurns() {
        if(!initiativeTracking)return;
        std::ostringstream data;
        data<<"turn-view-1 "<<GetWorldTotalSeconds()<<' '<<saveSeq<<' '<<int(gTacticalStatus.ubCurrentTeam)<<' '<<int(INTERRUPT_QUEUED)<<' '<<currentTurnOwner()<<'\n'<<CoopRounds::state.encode();
        const auto text=data.str();if(text==lastTurns)return;
        auto temp=dir/"turns.tmp";std::ofstream out(temp);out<<text;out.close();
        if(!out)throw std::runtime_error("turn view failed");
        std::filesystem::rename(temp,dir/"turns");lastTurns=text;
    }
    bool writeTurns(const std::filesystem::path& path) const {
        auto temp=path;temp+=".tmp";
        std::ofstream out(temp);out<<CoopRounds::state.encode();out.close();
        if(!out)return false;
        std::filesystem::rename(temp,path);return true;
    }
    bool loadTurns() {
        if(!initiativeTracking)return true;
        try{
            std::ifstream in(dir/"initiative-start");std::ifstream seedFile(dir/"initiative-seed");
            uint64_t seed;std::string extra;
            if(!(seedFile>>seed)||(seedFile>>extra)||!in)return false;
            const std::string text((std::istreambuf_iterator<char>(in)),{});
            CoopRounds::state=CoopRounds::State::decode(text,seed);
            if(CoopRounds::state.active()!=bool(gTacticalStatus.uiFlags&INCOMBAT))return false;
            gGameOptions.fTurnTimeLimit=FALSE;
            return true;
        }catch(...){return false;}
    }
    std::string dueGroupFingerprint() const {
        std::ostringstream data;
        if(dueTracking)for(auto* e=gpEventList;e&&e->uiTimeStamp<=GetWorldTotalSeconds();e=e->next){
            if(e->ubCallbackID!=EVENT_GROUP_ARRIVAL||(e->ubFlags&SEF_DELETION_PENDING))continue;
            const auto* group=GetGroup(static_cast<UINT8>(e->uiParam));
            if(group&&group->fBetweenSectors)data<<e->uiParam<<':'<<e->uiTimeStamp<<';';
        }
        return data.str();
    }
    bool hasDueGroupArrival() const {return !dueGroupFingerprint().empty();}
    bool dueReady() const {
        return dueTracking&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&!gfPreBattleInterfaceActive&&
            !fDisableMapInterfaceDueToBattle&&!PauseStateLocked()&&!IsAutoResolveActive()&&!(gTacticalStatus.uiFlags&INCOMBAT)&&
            !gTacticalStatus.fEnemyInSector&&GamePaused()&&CanGameBeSaved()&&hasDueGroupArrival();
    }
    struct DueTransition {uint64_t beforeSave;uint32_t world;Clock::time_point started;std::string beforeEvents;unsigned frames=0;};
    std::optional<DueTransition> dueTransition;
    bool startDueTransition(bool fresh){
        if(!dueTracking||!fresh||!allPresent||permitted||pendingSave||!dueReady()||!std::filesystem::exists(dir/"advance-due"))return false;
        std::ifstream in(dir/"advance-due");uint64_t before;uint32_t world;std::string extra;
        if(!(in>>before>>world)||in>>extra||before!=saveSeq||world!=GetWorldTotalSeconds()){
            std::ofstream(dir/"error")<<"invalid committed due-event marker\n";requestGameExit();return false;
        }
        std::filesystem::remove(dir/"advance-due");
        dueTransition=DueTransition{saveSeq,world,Clock::now(),dueGroupFingerprint()};
        // Run only the existing original due event list at the current
        // timestamp. Original PBI interrupts the list; no clock advance.
        ProcessPendingGameEvents(0,WARPTIME_PROCESS_EVENTS_NORMALLY);
        return true;
    }
    int tickDueTransition(bool fresh){
        auto& m=*dueTransition;PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){requestGameExit();return 1;}
            m.started=Clock::now();publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 1;
        }
        if(GetWorldTotalSeconds()!=m.world||Clock::now()-m.started>std::chrono::seconds(50)){
            std::ofstream(dir/"error")<<"due encounter changed original clock or did not settle\n";requestGameExit();return 1;
        }
        ++m.frames;
        const bool pbi=gfPreBattleInterfaceActive&&gpBattleGroup&&gubPBSector.IsValid()&&CoopPreBattleReady();
        const bool safe=m.frames>=4&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&!PauseStateLocked()&&CanGameBeSaved();
        if(!pbi&&safe&&dueGroupFingerprint()==m.beforeEvents){
            std::ofstream(dir/"error")<<"original due events made no progress; prior checkpoint preserved\n";requestGameExit();return 1;
        }
        if(pbi||(safe&&checkpoint())){
            auto temp=dir/"due-result.tmp";std::ofstream out(temp);out<<m.beforeSave<<' '<<saveSeq<<' '<<m.world<<' '<<(pbi?"prebattle":"checkpoint")<<'\n';out.close();
            if(!out){std::ofstream(dir/"error")<<"due result write failed\n";requestGameExit();return 1;}
            std::filesystem::rename(temp,dir/"due-result");dueTransition.reset();pendingSave=false;publish("paused");return 1;
        }
        publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return 0;
    }
    std::string lastEncounter;
    void publishEncounter() {
        if(!encounterTracking)return;
        // Report original prebattle state and due OWN-team arrivals only.
        // Enemy strategic events are not disclosed to either client.
        std::ostringstream data;
        const bool active=gfPreBattleInterfaceActive&&gpBattleGroup&&gubPBSector.IsValid();
        const auto* tacticalGroup=battleEntryTracking&&gfWorldLoaded&&gTacticalStatus.fEnemyInSector&&gWorldSector.IsValid()?FindPlayerMovementGroupInSector(gWorldSector):nullptr;
        data<<(dueTracking?"encounter-5 ":autoResolveTracking?"encounter-4 ":multiBattleTracking?"encounter-3 ":battleEntryTracking?"encounter-2 ":"encounter-1 ")<<GetWorldTotalSeconds()<<' '<<saveSeq<<' '<<(active?1:tacticalGroup?2:0);
        if(active)data<<' '<<int(gpBattleGroup->ubGroupID)<<' '<<int(gubPBSector.x)<<' '<<int(gubPBSector.y)<<' '<<int(gubPBSector.z);
        else if(tacticalGroup)data<<' '<<int(tacticalGroup->ubGroupID)<<' '<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z);
        if(battleEntryTracking)data<<' '<<(active&&CoopPreBattleEnterAvailable()?soleBattleOwner():0);
        if(multiBattleTracking)data<<' '<<(active&&CoopPreBattleEnterAvailable()?battleOwnersMask():0);
        if(autoResolveTracking)data<<' '<<(active&&CoopPreBattleAutoResolveAvailable()?battleOwnersMask():0);
        if(dueTracking)data<<' '<<int(dueReady());
        data<<'\n';
        for(auto* e=gpEventList;e&&e->uiTimeStamp<=GetWorldTotalSeconds();e=e->next){
            if(e->ubCallbackID!=EVENT_GROUP_ARRIVAL||(e->ubFlags&SEF_DELETION_PENDING))continue;
            auto* g=GetGroup(static_cast<UINT8>(e->uiParam));
            if(!g||!g->fPlayer||!g->fBetweenSectors||!g->pPlayerList||!g->ubNext.IsValid())continue;
            const auto slot=ownerSlot(g->pPlayerList->pSoldier->ubProfile);
            if(!slot)continue;
            data<<int(g->ubGroupID)<<' '<<slot<<' '<<int(g->ubNext.x)<<' '<<int(g->ubNext.y)<<' '<<int(g->ubNext.z)<<' '<<e->uiTimeStamp<<'\n';
        }
        const auto text=data.str();if(text==lastEncounter)return;
        const auto temp=dir/"encounter.tmp";
        std::ofstream out(temp);out<<text;out.close();if(!out)throw std::runtime_error("encounter snapshot failed");
        std::filesystem::rename(temp,dir/"encounter");lastEncounter=text;
    }
    uint64_t questHistoryRevision=0,lastQuestHistorySave=UINT64_MAX;
    void publishQuestHistory(const std::string& phase){
        // Only the original known quest records of a committed paused save.
        if(!npcStoryTracking||phase!="paused"||pendingSave||lastQuestHistorySave==saveSeq)return;
        const auto entries=CoopReadQuestHistory();
        const auto temp=dir/"quest-history.tmp";std::ofstream out(temp);
        out<<"quest-history-1 "<<++questHistoryRevision<<' '<<saveSeq<<' '<<entries.size()<<'\n';
        for(const auto& e:entries)out<<e.sequence<<' '<<e.minute<<' '<<int(e.completed)<<' '<<int(e.active)<<' '<<M0Probe::hex(e.location)<<' '<<M0Probe::hex(e.text)<<'\n';
        out.close();if(!out)throw std::runtime_error("Original quest history write failed");
        std::filesystem::rename(temp,dir/"quest-history");lastQuestHistorySave=saveSeq;
    }
    void publish(const std::string& phase) {
        // Original climb animations can change bLevel before updating the
        // actor grid (or the reverse on descent). That intermediate pair
        // is not a valid projected location. Keep each owner's last
        // admitted frame/roster until the original animation has settled,
        // checkpoint and receipt are complete, and turnAction is cleared.
        const bool roofClimbPending=turnAction&&turnAction->action&&isRoofClimb(turnAction->action->kind);
        if(!roofClimbPending){publishOwnViews();publishRoster();}
        publishVehicleCatalogue();
        // Do not transmit uncommitted opening/pickup/peaceful-look/roof-climb
        // state. No synthetic position, level, or inventory is published.
        const bool containerPending=turnAction&&turnAction->action&&(isContainerAction(turnAction->action->kind)||isContainerPickup(turnAction->action->kind)||turnAction->action->kind=="look");
        if(!containerPending&&!roofClimbPending){publishInventory();publishGround();publishTacticalViews();}
        publishExitOffers();
        publishAim();
        publishMilitia();
        publishMerc();
        publishEncounter();
        publishTurns();
        publishNpc();
        publishQuestHistory(phase);
        publishNarrative();
        std::ostringstream s;
        s<<phase<<' '<<permitSeq<<' '<<GetWorldTotalSeconds()<<' '<<saveSeq<<' '<<int(GamePaused());
        if(clockTracking)s<<' '<<(GamePaused()?0:std::max(0,std::min(4,giTimeCompressMode)))<<' '<<(PauseStateLocked()?guiLockPauseStateLastReasonId:0);
        if(sectorEntryTracking)s<<' '<<sceneMode();
        if(clockTracking)s<<' '<<lastStrategicNotice;
        s<<'\n';
        const auto text=s.str();
        if(text==lastState)return;
        // Limit IPC writes during live time progression, but publish state
        // changes immediately (a stopped worker must be visible to the host).
        auto now=Clock::now();
        if(phase=="running"&&lastState.rfind("running",0)==0&&now-lastPublish<std::chrono::milliseconds(100))return;
        auto temp=dir/"status.tmp";
        std::ofstream out(temp);out<<text;out.close();
        if(!out)throw std::runtime_error("session status write failed");
        std::filesystem::rename(temp,dir/"status");
        lastState=text;lastPublish=now;
    }
    void readPermit() {
        std::ifstream in(dir/"permit");
        uint64_t seq;int run,joined=0;int64_t deadline,third;std::string rest;
        auto now=utcMillis();
        if(!(in>>seq>>run>>third))return;
        if(in>>deadline){if(third!=0&&third!=1)return;joined=int(third);}
        else {in.clear();deadline=third;} // Legacy presence-only proof never grants commands.
        int compression=run?TIME_COMPRESS_5MINS:TIME_COMPRESS_X0;
        if(clockTracking&&(!(in>>compression)||(run?(compression<2||compression>4):compression!=0)))return;
        uint64_t ackSave=0;if(clockTracking&&encounterTracking&&(!(in>>ackSave)||ackSave>saveSeq))return;
        uint64_t walletRevision=0;CoopRpcBudget::Wallet wallet;
        unsigned activeMask=0;
        if(CoopRpcBudget::session.enabled){
            wallet.count=2;
            if(!(in>>walletRevision>>wallet.aggregate>>wallet.treasury>>wallet.percent>>activeMask>>wallet.personal[0]>>wallet.personal[1])||activeMask>3)return;
            wallet.active[0]=(activeMask&1)!=0;wallet.active[1]=(activeMask&2)!=0;
        }
        if(!(in>>rest) && seq>permitSeq && (run==0||run==1)&&deadline>now&&deadline<=now+2000) {
            if(CoopRpcBudget::session.enabled&&ackSave==saveSeq){
                CoopRpcBudget::Ownership owners;
                for(unsigned p=0;p<CoopRpcBudget::MaxProfiles;++p)owners.refunds[p]=CoopGroupOwner::owner(p);
                for(const auto& r:CoopRpcOwner::owners)if(r.salary>0)owners.salaries[r.profile]=r.slot;
                CoopRpcBudget::session.accept(saveSeq,walletRevision,wallet,owners,GetCurrentBalance(),CoopFinanceJournal::rows.empty());
            }
            permitSeq=seq;permitted=run==1;allPresent=joined==1;lastPermit=Clock::now();permitDeadline=deadline;requestedCompression=compression;permitAckSave=ackSave;
        }
    }

    bool qaGlobalScope(std::ostream& out) const {
        const auto mix=[](uint64_t& h,const void* bytes,size_t size){
            const auto* p=static_cast<const uint8_t*>(bytes);
            for(size_t i=0;i<size;++i){h^=p[i];h*=1099511628211ULL;}
        };
        const auto number=[&](uint64_t& h,uint64_t v){
            for(unsigned i=0;i<8;++i){const auto b=uint8_t(v>>(i*8));mix(h,&b,1);}
        };
        uint64_t quests=14695981039346656037ULL,events=quests,profiles=quests;
        mix(quests,gubQuest,sizeof(gubQuest));mix(quests,gubFact,sizeof(gubFact));
        std::ostringstream details;size_t eventCount=0;
        for(const auto* e=gpEventList;e;e=e->next){
            if(++eventCount>100000)return false;
            uint64_t digest=14695981039346656037ULL;
            for(uint64_t v:{uint64_t(e->uiTimeStamp),uint64_t(e->uiParam),uint64_t(e->uiTimeOffset),
                   uint64_t(e->ubEventType),uint64_t(e->ubCallbackID),uint64_t(e->ubFlags)}){
                number(events,v);number(digest,v);
            }
            // Only a private event digest and callback category, no parameters.
            details<<"E "<<(e->ubCallbackID==EVENT_PROCESS_TACTICAL_SCHEDULE?"local-schedule":"other")<<' '<<std::hex<<digest<<std::dec<<'\n';
        }
        for(unsigned id=0;id<NUM_PROFILES;++id){
            const auto& p=gMercProfiles[id];
            std::array<BYTE,MERC_PROFILE_SIZE> bytes{};InjectMercProfile(bytes.data(),p);mix(profiles,bytes.data(),bytes.size());
            uint64_t digest=14695981039346656037ULL;mix(digest,bytes.data(),bytes.size());
            number(profiles,p.ubVoiceId);number(profiles,static_cast<BYTE>(p.impSlotState));
            number(digest,p.ubVoiceId);number(digest,static_cast<BYTE>(p.impSlotState));
            const auto* soldier=FindSoldierByProfileID(static_cast<ProfileID>(id));
            const bool local=soldier&&soldier->bActive&&soldier->bInSector;
            const auto classification=ownerSlot(id)?(local?"owned-local":"owned-remote"):(local?"npc-local":(sceneMode()==2&&p.sSector==gWorldSector?"npc-sector":"other"));
            // Per-profile hashes exist only in the temporary QA manifest.
            details<<"P "<<id<<' '<<classification<<' '<<std::hex<<digest<<std::dec<<'\n';
        }
        out<<"S "<<std::hex<<quests<<' '<<events<<' '<<profiles<<std::dec<<'\n'<<details.str();
        return bool(out);
    }

    // Explicit discarded proof: replay ONLY an original local NPC placement/
    // quote delta against exactly matching authoritative preimage. Never an
    // exposed command and never a general profile import or save merge.
    uint64_t qaProfileSeq=0;
    bool qaReplayLocalProfile(bool fresh) {
        if(!std::getenv("SC13_SESSION_QA_PROFILE_APPLY"))return false;
        uint64_t seq;int profile,x,y,z;std::string extra;
        std::ifstream in(dir/"qa-profile-apply");
        if(!(in>>seq>>profile>>x>>y>>z)||in>>extra||seq<=qaProfileSeq)return false;
        qaProfileSeq=seq;
        const auto result=[&](const char* code){
            const auto temp=dir/"qa-profile-result.tmp";
            std::ofstream out(temp);out<<seq<<' '<<code<<' '<<saveSeq<<'\n';out.close();
            if(!out)throw std::runtime_error("QA profile receipt failed");
            std::filesystem::rename(temp,dir/"qa-profile-result");return true;
        };
        if(!fresh||!allPresent||permitted||pendingSave||sceneMode()!=1||!CanGameBeSaved()||
           profile<0||profile>=NUM_PROFILES||ownerSlot(profile)||x<1||x>16||y<1||y>16||z!=0)return result("rejected-scope");
        const SGPSector sector(x,y,z);
        const auto* active=FindSoldierByProfileID(static_cast<ProfileID>(profile));
        if((active&&active->bActive&&active->bInSector)||gWorldSector==sector)return result("rejected-scope");
        auto& current=GetProfile(static_cast<ProfileID>(profile));
        if(current.sSector!=sector)return result("rejected-sector");
        using Bytes=std::array<BYTE,MERC_PROFILE_SIZE+2>;
        const auto serialize=[](const MERCPROFILESTRUCT& p){
            Bytes bytes{};InjectMercProfile(bytes.data(),p);bytes[MERC_PROFILE_SIZE]=p.ubVoiceId;bytes[MERC_PROFILE_SIZE+1]=static_cast<BYTE>(p.impSlotState);
            return bytes;
        };
        const auto read=[&](const char* name,Bytes& bytes){
            auto path=dir/name;
            if(!std::filesystem::is_regular_file(path)||std::filesystem::is_symlink(path)||std::filesystem::file_size(path)!=bytes.size())return false;
            std::ifstream f(path,std::ios::binary);return bool(f.read(reinterpret_cast<char*>(bytes.data()),bytes.size()));
        };
        Bytes before{},after{};
        if(!read("qa-profile-before.bin",before)||!read("qa-profile-after.bin",after)||before==after)return result("rejected-input");
        if(const auto actual=serialize(current);actual!=before){
            // QA-only, report byte offsets but no profile values or ids.
            std::ofstream mismatch(dir/"qa-profile-mismatch");
            mismatch<<(actual==after?'1':'0')<<'\n';
            for(size_t i=0;i<actual.size();++i)if(actual[i]!=before[i])mismatch<<i<<' ';
            mismatch<<'\n';
            return result("rejected-preimage");
        }
        auto decoded=current;UINT32 checksum=0;
        ExtractMercProfile(after.data(),decoded,false,&checksum,true);
        decoded.ubVoiceId=after[MERC_PROFILE_SIZE];
        // An NPC profile is never promoted into an IMP slot by this proof.
        if(after[MERC_PROFILE_SIZE+1]!=static_cast<BYTE>(current.impSlotState)||checksum!=SoldierProfileChecksum(decoded)||serialize(decoded)!=after)return result("rejected-serialization");
        // Original SaveNPCInformationToProfileStruct updates these fields
        // from the active NPC. No other fields are allowed through this slice.
        auto proposed=current;
        proposed.ubQuoteActionID=decoded.ubQuoteActionID;
        proposed.ubQuoteRecord=decoded.ubQuoteRecord;
        proposed.fUseProfileInsertionInfo=decoded.fUseProfileInsertionInfo;
        proposed.ubStrategicInsertionCode=decoded.ubStrategicInsertionCode;
        proposed.usStrategicInsertionData=decoded.usStrategicInsertionData;
        if(serialize(proposed)!=after)return result("rejected-unsupported");
        const bool unloadedProjection=std::getenv("SC13_SESSION_QA_PROFILE_UNLOADED")!=nullptr;
        if(proposed.ubStrategicInsertionCode!=INSERTION_CODE_GRIDNO||proposed.usStrategicInsertionData>=WORLD_MAX||
           (!unloadedProjection&&!proposed.fUseProfileInsertionInfo)||
           (unloadedProjection&&(current.fUseProfileInsertionInfo!=proposed.fUseProfileInsertionInfo||
             current.ubQuoteActionID!=proposed.ubQuoteActionID||current.ubQuoteRecord!=proposed.ubQuoteRecord)))
            return result("rejected-placement");
        const auto world=GetWorldTotalSeconds();const auto balance=GetCurrentBalance();
        const auto roster=rosterRows(false),inventory=inventoryRows();
        {std::ofstream scope(dir/"qa-profile-scope-before");if(!qaGlobalScope(scope))return result("rejected-scope");}
        current=proposed;
        const bool staged=std::getenv("SC13_SESSION_QA_DEFER_RECONCILIATION")!=nullptr;
        if((!staged&&!checkpoint())||serialize(current)!=after||world!=GetWorldTotalSeconds()||balance!=GetCurrentBalance()||roster!=rosterRows(false)||inventory!=inventoryRows()){
            std::ofstream(dir/"error")<<"discarded profile reconciliation failed\n";requestGameExit();return true;
        }
        {std::ofstream scope(dir/"qa-profile-scope-after");if(!qaGlobalScope(scope)){std::ofstream(dir/"error")<<"discarded profile scope failed\n";requestGameExit();return true;}}
        publish("paused");return result(staged?"staged":"applied");
    }

    // Discarded-only map snapshot after original sector unload. Snapshot
    // reads the game's private temp store; it cannot change the campaign.
    uint64_t qaMapSnapshotSeq=0;
    bool qaMapSnapshot(bool fresh) {
        if(!std::getenv("SC13_SESSION_QA_MAP_SNAPSHOT"))return false;
        uint64_t seq;int x,y,z;std::string extra;
        std::ifstream in(dir/"qa-map-snapshot");
        if(!(in>>seq>>x>>y>>z)||in>>extra||seq<=qaMapSnapshotSeq)return false;
        qaMapSnapshotSeq=seq;
        const auto result=[&](const char* code){
            const auto temp=dir/"qa-map-result.tmp";
            std::ofstream out(temp);out<<seq<<' '<<code<<' '<<saveSeq<<'\n';out.close();
            if(!out)throw std::runtime_error("QA map snapshot receipt failed");
            std::filesystem::rename(temp,dir/"qa-map-result");return true;
        };
        if(!fresh||!allPresent||permitted||pendingSave||sceneMode()!=1||
           x<1||x>16||y<1||y>16||z!=0)return result("rejected-scope");
        const SGPSector sector(x,y,z);
        if(gWorldSector==sector)return result("rejected-loaded");
        const SectorFlags types[]={SF_ITEM_TEMP_FILE_EXISTS,SF_ROTTING_CORPSE_TEMP_FILE_EXISTS,
            SF_MAP_MODIFICATIONS_TEMP_FILE_EXISTS,SF_DOOR_TABLE_TEMP_FILES_EXISTS,SF_REVEALED_STATUS_TEMP_FILE_EXISTS,
            SF_DOOR_STATUS_TEMP_FILE_EXISTS,SF_ENEMY_PRESERVED_TEMP_FILE_EXISTS,SF_CIV_PRESERVED_TEMP_FILE_EXISTS,
            SF_SMOKE_EFFECTS_TEMP_FILE_EXISTS,SF_LIGHTING_EFFECTS_TEMP_FILE_EXISTS};
        try{
            const auto temp=dir/("unloaded-"+std::to_string(seq)+".tmp");
            const auto target=dir/("unloaded-"+std::to_string(seq));
            if(!std::filesystem::create_directory(temp)||std::filesystem::exists(target))return result("rejected-path");
            std::ofstream out(temp/"manifest");
            out<<"unloaded-snapshot-1 "<<seq<<' '<<x<<' '<<y<<' '<<z<<' '<<GetWorldTotalSeconds()<<'\n';
            if(!qaGlobalScope(out))return result("rejected-scope");
            // Only owned actors in the unloaded sector; private QA snapshot
            // of original placement and vitals, not a client projection.
            CFOR_EACH_IN_TEAM(actor,OUR_TEAM)if(actor->bActive&&actor->sSector==sector&&ownerSlot(actor->ubProfile)){
                if(actor->bInSector||actor->fBetweenSectors)return result("rejected-actor");
                out<<"A "<<int(actor->ubProfile)<<' '<<ownerSlot(actor->ubProfile)<<' '
                   <<int(actor->sGridNo)<<' '<<int(actor->sFinalDestination)<<' '<<int(actor->ubStrategicInsertionCode)<<' '
                   <<actor->usStrategicInsertionData<<' '<<int(actor->bDirection)<<' '<<int(actor->bLife)<<' '
                   <<int(actor->bLifeMax)<<' '<<int(actor->bBleeding)<<' '<<int(actor->bBreath)<<' '
                   <<int(actor->bBreathMax)<<' '<<actor->sBreathRed<<' '<<int(actor->bActionPoints)<<' '<<int(actor->bDesiredDirection)<<'\n';
            }
            // The unloaded sector's original NPC profile representation.
            // Private fixture only, no global profile archive or client data.
            for(unsigned id=0;id<NUM_PROFILES;++id){
                if(ownerSlot(id))continue;
                const auto& p=GetProfile(static_cast<ProfileID>(id));
                if(p.sSector!=sector)continue;
                const auto* actor=FindSoldierByProfileID(static_cast<ProfileID>(id));
                if(actor&&actor->bActive&&actor->bInSector)return result("rejected-npc");
                std::array<BYTE,MERC_PROFILE_SIZE+2> bytes{};
                InjectMercProfile(bytes.data(),p);bytes[MERC_PROFILE_SIZE]=p.ubVoiceId;bytes[MERC_PROFILE_SIZE+1]=static_cast<BYTE>(p.impSlotState);
                const auto name="profile-"+std::to_string(id)+".bin";
                std::ofstream blob(temp/name,std::ios::binary);
                blob.write(reinterpret_cast<const char*>(bytes.data()),static_cast<std::streamsize>(bytes.size()));blob.close();
                if(!blob)return result("rejected-write");
                out<<"L "<<id<<' '<<bytes.size()<<' '<<name<<'\n';
            }
            const auto& info=SectorInfo[sector.AsByte()];
            out<<"T "<<info.uiTimeCurrentSectorWasLastLoaded<<' '<<info.uiNumberOfWorldItemsInTempFileThatCanBeSeenByPlayer<<'\n';
            uint64_t total=0;uint32_t flagMask=0;
            for(size_t i=0;i<std::size(types);++i){
                const auto type=types[i];
                if(!GetSectorFlagStatus(sector,type))continue;
                const auto name=GetMapTempFileName(type,sector);
                if(!GCM->tempFiles()->exists(name))return result("rejected-missing");
                AutoSGPFile f(GCM->tempFiles()->openForReading(name));
                const auto size=f->size();total+=size;
                if(size>8*1024*1024||total>32*1024*1024)return result("rejected-size");
                std::vector<uint8_t> bytes(size);if(size)f->read(bytes.data(),bytes.size());
                const auto file="map-"+std::to_string(i)+".bin";
                std::ofstream blob(temp/file,std::ios::binary);
                if(size)blob.write(reinterpret_cast<const char*>(bytes.data()),static_cast<std::streamsize>(size));
                blob.close();if(!blob)return result("rejected-write");
                out<<"F "<<i<<' '<<static_cast<uint32_t>(type)<<' '<<size<<' '<<file<<'\n';
                flagMask|=static_cast<uint32_t>(type);
            }
            out<<"B "<<flagMask<<'\n';out.close();if(!out)return result("rejected-write");
            std::filesystem::rename(temp,target);
            return result("captured");
        }catch(...){return result("rejected-io");}
    }

    // Discarded proof: atomically compare every original temp file against
    // the unloaded preimage before writing selected same-flag local files.
    // No product API, no save merge, no actor/profile import.
    uint64_t qaMapPatchSeq=0;
    bool qaReplayMapFiles(bool fresh) {
        if(!std::getenv("SC13_SESSION_QA_MAP_PATCH"))return false;
        uint64_t seq;int x,y,z;std::string extra;
        std::ifstream in(dir/"qa-map-patch");
        if(!(in>>seq>>x>>y>>z)||in>>extra||seq<=qaMapPatchSeq)return false;
        qaMapPatchSeq=seq;
        const auto result=[&](const char* code){
            auto tmp=dir/"qa-map-patch-result.tmp";
            std::ofstream out(tmp);out<<seq<<' '<<code<<' '<<saveSeq<<'\n';out.close();
            if(!out)throw std::runtime_error("QA map patch receipt failed");
            std::filesystem::rename(tmp,dir/"qa-map-patch-result");return true;
        };
        if(!fresh||!allPresent||permitted||pendingSave||sceneMode()!=1||!CanGameBeSaved()||
           x<1||x>16||y<1||y>16||z!=0)return result("rejected-scope");
        const SGPSector sector(x,y,z);
        if(gWorldSector==sector)return result("rejected-loaded");
        const SectorFlags types[]={SF_ITEM_TEMP_FILE_EXISTS,SF_ROTTING_CORPSE_TEMP_FILE_EXISTS,
            SF_MAP_MODIFICATIONS_TEMP_FILE_EXISTS,SF_DOOR_TABLE_TEMP_FILES_EXISTS,SF_REVEALED_STATUS_TEMP_FILE_EXISTS,
            SF_DOOR_STATUS_TEMP_FILE_EXISTS,SF_ENEMY_PRESERVED_TEMP_FILE_EXISTS,SF_CIV_PRESERVED_TEMP_FILE_EXISTS,
            SF_SMOKE_EFFECTS_TEMP_FILE_EXISTS,SF_LIGHTING_EFFECTS_TEMP_FILE_EXISTS};
        using Bytes=std::vector<uint8_t>;
        std::vector<std::pair<SectorFlags,Bytes>> changes;
        constexpr uint64_t maxFile=8*1024*1024,maxTotal=32*1024*1024;
        auto readBlob=[&](const std::filesystem::path& path,Bytes& bytes){
            if(!std::filesystem::is_regular_file(path)||std::filesystem::is_symlink(path))return false;
            const auto size=std::filesystem::file_size(path);
            if(size>maxFile)return false;
            bytes.resize(size);std::ifstream f(path,std::ios::binary);
            return bool(f)&&(!size||bool(f.read(reinterpret_cast<char*>(bytes.data()),static_cast<std::streamsize>(size))));
        };
        const auto beforeDir=dir/"qa-map-before",afterDir=dir/"qa-map-after";
        if(!std::filesystem::is_directory(beforeDir)||!std::filesystem::is_directory(afterDir)||
           std::filesystem::is_symlink(beforeDir)||std::filesystem::is_symlink(afterDir))return result("rejected-input");
        try{
            uint64_t total=0;uint32_t count=0;
            for(size_t i=0;i<std::size(types);++i){
                const auto type=types[i];const auto name="map-"+std::to_string(i)+".bin";
                const bool present=GetSectorFlagStatus(sector,type);
                if(std::filesystem::exists(beforeDir/name)!=present||
                   std::filesystem::exists(afterDir/name)!=present)return result("rejected-flags");
                if(!present)continue;
                ++count;
                Bytes before,after;
                if(!readBlob(beforeDir/name,before)||!readBlob(afterDir/name,after))return result("rejected-input");
                total+=before.size()+after.size();if(total>maxTotal)return result("rejected-size");
                const auto nativeName=GetMapTempFileName(type,sector);
                if(!GCM->tempFiles()->exists(nativeName))return result("rejected-preimage");
                AutoSGPFile f(GCM->tempFiles()->openForReading(nativeName));
                if(f->size()!=before.size())return result("rejected-preimage");
                Bytes actual(before.size());if(!actual.empty())f->read(actual.data(),actual.size());
                if(actual!=before)return result("rejected-preimage");
                if(before!=after){
                    // Current proof only covers original local scenery,
                    // visibility and civilian preservation. Other fields must
                    // go through dedicated domain validation.
                    if(type!=SF_MAP_MODIFICATIONS_TEMP_FILE_EXISTS&&type!=SF_REVEALED_STATUS_TEMP_FILE_EXISTS&&
                       type!=SF_CIV_PRESERVED_TEMP_FILE_EXISTS)return result("rejected-unsupported");
                    changes.emplace_back(type,std::move(after));
                }
            }
            if(std::distance(std::filesystem::directory_iterator(beforeDir),{})!=count||
               std::distance(std::filesystem::directory_iterator(afterDir),{})!=count||changes.empty())return result("rejected-input");
            const auto world=GetWorldTotalSeconds();const auto balance=GetCurrentBalance();
            const auto roster=rosterRows(false),inventory=inventoryRows();
            std::ostringstream beforeScope;if(!qaGlobalScope(beforeScope))return result("rejected-scope");
            // All preimages accepted; no partial apply allowed in this
            // discarded process. If write/checkpoint fails, terminate it and
            // retain the previous immutable checkpoint.
            for(const auto& [type,bytes]:changes){
                AutoSGPFile f(GCM->tempFiles()->openForWriting(GetMapTempFileName(type,sector),true));
                if(!bytes.empty())f->write(bytes.data(),bytes.size());
            }
            std::ostringstream afterScope;
            const bool staged=std::getenv("SC13_SESSION_QA_DEFER_RECONCILIATION")!=nullptr;
            if(!qaGlobalScope(afterScope)||beforeScope.str()!=afterScope.str()||
               world!=GetWorldTotalSeconds()||balance!=GetCurrentBalance()||roster!=rosterRows(false)||inventory!=inventoryRows()||
               (!staged&&!checkpoint())){
                std::ofstream(dir/"error")<<"discarded map patch failed\n";requestGameExit();return true;
            }
            // Validate original temp store after its checkpoint procedure.
            for(const auto& [type,bytes]:changes){
                AutoSGPFile f(GCM->tempFiles()->openForReading(GetMapTempFileName(type,sector)));
                Bytes got(bytes.size());if(!got.empty())f->read(got.data(),got.size());
                if(f->size()!=bytes.size()||got!=bytes){std::ofstream(dir/"error")<<"discarded map patch checkpoint changed bytes\n";requestGameExit();return true;}
            }
            publish("paused");return result(staged?"staged":"applied");
        }catch(...){std::ofstream(dir/"error")<<"discarded map patch IO failed\n";requestGameExit();return true;}
    }

    // Discarded-only owned actor projection from an actual local walk.
    // The strategic authority retains the soldier, assignment and inventory;
    // original re-entry consumes the exact insertion grid. No teleportation
    // of a loaded soldier, no remote owner or arbitrary profile mutation.
    uint64_t qaActorPatchSeq=0;
    bool qaReplayActorPlacement(bool fresh) {
        if(!std::getenv("SC13_SESSION_QA_ACTOR_PATCH"))return false;
        uint64_t seq;int x,y,z;std::string extra;std::array<int,15> before{},after{};
        std::ifstream in(dir/"qa-actor-patch");
        if(!(in>>seq>>x>>y>>z)||seq<=qaActorPatchSeq)return false;
        for(auto& v:before)if(!(in>>v))return false;
        for(auto& v:after)if(!(in>>v))return false;
        if(in>>extra)return false;
        qaActorPatchSeq=seq;
        const auto result=[&](const char* code){
            const auto temp=dir/"qa-actor-result.tmp";
            std::ofstream out(temp);out<<seq<<' '<<code<<' '<<saveSeq<<'\n';out.close();
            if(!out)throw std::runtime_error("QA actor receipt failed");
            std::filesystem::rename(temp,dir/"qa-actor-result");return true;
        };
        if(!fresh||!allPresent||permitted||pendingSave||sceneMode()!=1||!CanGameBeSaved()||
           x<1||x>16||y<1||y>16||z!=0||before[0]<0||before[0]>=NUM_PROFILES||
           before[1]<1||before[1]>2||ownerSlot(before[0])!=before[1]||after[0]!=before[0]||after[1]!=before[1])
            return result("rejected-scope");
        const SGPSector sector(x,y,z);
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(before[0]));
        if(!actor||!actor->bActive||actor->bInSector||actor->fBetweenSectors||actor->sSector!=sector||
           gWorldSector==sector||actor->bLife<OKLIFE||actor->bAssignment<0||actor->bAssignment>=ON_DUTY)return result("rejected-scope");
        const auto current=[&](){return std::array<int,15>{int(actor->ubProfile),ownerSlot(actor->ubProfile),
            int(actor->sGridNo),int(actor->sFinalDestination),int(actor->ubStrategicInsertionCode),
            int(actor->usStrategicInsertionData),int(actor->bDirection),int(actor->bLife),int(actor->bLifeMax),
            int(actor->bBleeding),int(actor->bBreath),int(actor->bBreathMax),int(actor->sBreathRed),int(actor->bActionPoints),int(actor->bDesiredDirection)};};
        if(current()!=before)return result("rejected-preimage");
        // Exactly the observed one-grid walk domain. Vitals may only carry
        // the original movement's breath cost, never gain life/resources.
        auto proposed=before;
        for(auto i:{3,5,6,10,12,14})proposed[i]=after[i];
        if(proposed!=after||before==after||before[2]!=NOWHERE||after[2]!=NOWHERE||
           before[4]!=INSERTION_CODE_GRIDNO||after[4]!=INSERTION_CODE_GRIDNO||
           before[3]!=before[5]||after[3]!=after[5]||before[5]<0||before[5]>=WORLD_MAX||after[5]<0||after[5]>=WORLD_MAX||
           before[5]==after[5]||std::abs(before[5]%WORLD_COLS-after[5]%WORLD_COLS)>1||
           std::abs(before[5]/WORLD_COLS-after[5]/WORLD_COLS)>1||
           after[10]<0||after[10]>before[10]||after[10]>after[11]||after[12]<before[12]||after[12]>10000)
            return result("rejected-unsupported");
        const int dx=after[5]%WORLD_COLS-before[5]%WORLD_COLS,dy=after[5]/WORLD_COLS-before[5]/WORLD_COLS;
        constexpr int directions[3][3]={{NORTHWEST,NORTH,NORTHEAST},{WEST,NORTH,EAST},{SOUTHWEST,SOUTH,SOUTHEAST}};
        if(after[6]!=directions[dy+1][dx+1]||after[14]!=after[6])return result("rejected-direction");
        const auto world=GetWorldTotalSeconds();const auto balance=GetCurrentBalance();
        const auto roster=rosterRows(false),inventory=inventoryRows();
        std::ostringstream beforeScope;if(!qaGlobalScope(beforeScope))return result("rejected-scope");
        actor->sFinalDestination=after[3];
        actor->usStrategicInsertionData=after[5];
        actor->bDirection=after[6];actor->bDesiredDirection=after[14];
        actor->bBreath=after[10];actor->sBreathRed=after[12];
        std::ostringstream afterScope;
        const bool staged=std::getenv("SC13_SESSION_QA_DEFER_RECONCILIATION")!=nullptr;
        if(current()!=after||!qaGlobalScope(afterScope)||beforeScope.str()!=afterScope.str()||
           world!=GetWorldTotalSeconds()||balance!=GetCurrentBalance()||roster!=rosterRows(false)||inventory!=inventoryRows()||
           (!staged&&!checkpoint())||current()!=after){
            std::ofstream(dir/"error")<<"discarded actor patch failed\n";requestGameExit();return true;
        }
        publish("paused");return result(staged?"staged":"applied");
    }

    // Explicit disposable multi-sector QA. Only the original current surface
    // sector's own temporary files are copied after SaveGame has serialized
    // them. No import, no gameplay authorization, no global save patch.
    // Diagnostic digests are NOT security signatures or client projections.
    bool qaSectorCapsule(uint64_t serial) const {
        if(!std::getenv("SC13_SESSION_QA_SECTOR_CAPSULE"))return true;
        if(sceneMode()!=2)return true;
        if(gWorldSector.z!=0||!safeTacticalMotion()||!groupsTracking||!inventoryTracking)return false;
        try{
            const auto temp=dir/("checkpoint-"+std::to_string(serial)+".capsule.tmp");
            const auto target=dir/("checkpoint-"+std::to_string(serial)+".capsule");
            if(!std::filesystem::create_directory(temp)||std::filesystem::exists(target))return false;
            const SectorFlags types[]={SF_ITEM_TEMP_FILE_EXISTS,SF_ROTTING_CORPSE_TEMP_FILE_EXISTS,
                SF_MAP_MODIFICATIONS_TEMP_FILE_EXISTS,SF_DOOR_TABLE_TEMP_FILES_EXISTS,SF_REVEALED_STATUS_TEMP_FILE_EXISTS,
                SF_DOOR_STATUS_TEMP_FILE_EXISTS,SF_ENEMY_PRESERVED_TEMP_FILE_EXISTS,SF_CIV_PRESERVED_TEMP_FILE_EXISTS,
                SF_SMOKE_EFFECTS_TEMP_FILE_EXISTS,SF_LIGHTING_EFFECTS_TEMP_FILE_EXISTS};
            const auto& info=SectorInfo[gWorldSector.AsByte()];
            std::ofstream out(temp/"manifest");
            out<<"sector-capsule-1 "<<serial<<' '<<int(gWorldSector.x)<<' '<<int(gWorldSector.y)<<' '<<int(gWorldSector.z)<<' '<<GetWorldTotalSeconds()<<'\n';
            if(!qaGlobalScope(out))return false;
            out<<"T "<<info.uiTimeCurrentSectorWasLastLoaded<<' '<<info.uiNumberOfWorldItemsInTempFileThatCanBeSeenByPlayer<<'\n';
            uint64_t total=0;uint32_t flagMask=0;
            for(size_t i=0;i<std::size(types);++i){
                const auto type=types[i];
                if(!GetSectorFlagStatus(gWorldSector,type))continue;
                const auto name=GetMapTempFileName(type,gWorldSector);
                if(!GCM->tempFiles()->exists(name))return false;
                AutoSGPFile f(GCM->tempFiles()->openForReading(name));
                const auto size=f->size();total+=size;
                if(size>8*1024*1024||total>32*1024*1024)return false;
                std::vector<uint8_t> bytes(size);if(size)f->read(bytes.data(),bytes.size());
                const auto file="map-"+std::to_string(i)+".bin";
                std::ofstream blob(temp/file,std::ios::binary);
                if(size)blob.write(reinterpret_cast<const char*>(bytes.data()),static_cast<std::streamsize>(size));
                blob.close();if(!blob)return false;
                flagMask|=static_cast<uint32_t>(type);
                out<<"F "<<i<<' '<<static_cast<uint32_t>(type)<<' '<<size<<' '<<file<<'\n';
            }
            out<<"B "<<flagMask<<'\n';
            // Only profiles attached to the currently loaded original sector.
            // No names, hidden profiles or raw global profile array in capsule.
            std::set<int> localProfiles;
            CFOR_EACH_SOLDIER(s)if(s->bActive&&s->bInSector&&s->ubProfile<NUM_PROFILES){
                if(!localProfiles.insert(s->ubProfile).second)return false;
                const auto& p=GetProfile(s->ubProfile);
                std::array<BYTE,MERC_PROFILE_SIZE+2> bytes{};
                InjectMercProfile(bytes.data(),p);
                bytes[MERC_PROFILE_SIZE]=p.ubVoiceId;bytes[MERC_PROFILE_SIZE+1]=static_cast<BYTE>(p.impSlotState);
                const auto name="profile-"+std::to_string(s->ubProfile)+".bin";
                std::ofstream profile(temp/name,std::ios::binary);
                profile.write(reinterpret_cast<const char*>(bytes.data()),static_cast<std::streamsize>(bytes.size()));
                profile.close();if(!profile)return false;
                out<<"L "<<int(s->ubProfile)<<' '<<bytes.size()<<' '<<name<<'\n';
            }

            CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&ownerSlot(s->ubProfile)){
                if(s->sSector!=gWorldSector||s->bLevel!=0||s->sGridNo<0||s->sGridNo>=WORLD_MAX||s->sFinalDestination!=s->sGridNo)return false;
                out<<"M "<<int(s->ubProfile)<<' '<<ownerSlot(s->ubProfile)<<' '<<s->sGridNo<<' '<<int(s->bLevel)<<' '<<int(s->bDirection)
                   <<' '<<originalDisplayHeight(*s)<<' '<<int(s->bLife)<<' '<<int(s->bLifeMax)<<' '<<int(s->bBleeding)<<' '<<int(s->bBreath)
                   <<' '<<int(s->bBreathMax)<<' '<<s->sBreathRed<<' '<<int(s->bActionPoints)<<'\n';
            }
            out.close();if(!out)return false;
            std::filesystem::rename(temp,target);return true;
        }catch(...){return false;}
    }

    bool checkpoint() {
        if(CoopRpcBudget::session.enabled&&CoopRpcBudget::session.invalid){
            std::ofstream(dir/"error")<<"invalid original RPC payroll budget\n";requestGameExit();return false;
        }
        // Do not save an incomplete opening animation or transition. If
        // disconnected there, retain the previous checkpoint and freeze.
        if((initiativeTracking&&(!stablePlayerTurn()||!originalDeathsSettled()))||(battleEntryTracking&&(gfEnterTacticalPlacementGUI||gfTacticalPlacementGUIActive))||
           (encounterTracking&&(gfPreBattleInterfaceActive||fDisableMapInterfaceDueToBattle||(PauseStateLocked()&&(guiLockPauseStateLastReasonId==LOCK_PAUSE_PREBATTLE||guiLockPauseStateLastReasonId==LOCK_PAUSE_PREBATTLE_CURRENT_SQUAD||guiLockPauseStateLastReasonId==LOCK_PAUSE_SIMULTANEOUS_ARRIVAL))))||
           (sectorEntryTracking&&PauseStateLocked()&&guiLockPauseStateLastReasonId==LOCK_PAUSE_MERC_TALKING)||
           (clockTracking&&fShowUpdateBox)||gfInMeanwhile||gfMeanwhileTryingToStart||AreReloadingFromMeanwhile()||CoopMeanwhileNoticeActive()||
           ARE_IN_FADE_IN()||gfFadeOut||gfTacticalDoHeliRun||gfFirstHeliRun||!CanGameBeSaved()||
           (guiCurrentScreen!=GAME_SCREEN&&(guiCurrentScreen!=MAP_SCREEN||!fInMapMode||fLeavingMapScreen)))return false;
        const bool commitArrival=groupsTracking&&!CoopGroupOwner::arrivals.empty();
        if(commitArrival){PauseGame();StopTimeCompression();}
        if(groupsTracking&&(!prepareArrivals()||!verifyGroups())){
            std::ofstream(dir/"error")<<"unreconciled arrival or mixed group\n";requestGameExit();return false;
        }
        if(lifecycleTracking&&!prepareDepartures()){
            std::ofstream(dir/"error")<<"unsupported original departure\n";requestGameExit();return false;
        }
        if(recruitTracking&&!verifyRecruits()){
            std::ofstream(dir/"error")<<"unreconciled recruit ownership\n";requestGameExit();return false;
        }
        guiPreviousOptionScreen=guiCurrentScreen;
        if(!SaveGame("CoopSessionAuto","Private cooperative pause checkpoint"))return false;
        // Publish an immutable generation, not an engine save still being
        // overwritten. The host can hash and transactionally commit this copy.
        const auto* home=std::getenv("HOME");if(!home)return false;
        auto source=std::filesystem::path(home)/".ja2/SavedGames/CoopSessionAuto.sav";
        auto temp=dir/"checkpoint.tmp";
        auto target=dir/("checkpoint-"+std::to_string(saveSeq+1)+".sav");
        try{
            std::filesystem::copy_file(source,temp,std::filesystem::copy_options::overwrite_existing);
            std::filesystem::rename(temp,target);
            const auto metaTemp=dir/"checkpoint-world.tmp";
            const auto meta=dir/("checkpoint-"+std::to_string(saveSeq+1)+".world");
            std::ofstream stamp(metaTemp);stamp<<GetWorldTotalSeconds()<<'\n';stamp.close();
            if(!stamp)return false;
            std::filesystem::rename(metaTemp,meta);
            if(groupsTracking&&!writeArrivals(dir/("checkpoint-"+std::to_string(saveSeq+1)+".arrivals"))){
                std::ofstream(dir/"error")<<"arrival snapshot failed\n";requestGameExit();return false;
            }
            if(lifecycleTracking&&!writeDepartures(dir/("checkpoint-"+std::to_string(saveSeq+1)+".departures"))){
                std::ofstream(dir/"error")<<"departure snapshot failed\n";requestGameExit();return false;
            }
            if(lifecycleTracking&&!writeLifecycle(dir/("checkpoint-"+std::to_string(saveSeq+1)+".lifecycle"),saveSeq+1)){
                std::ofstream(dir/"error")<<"life checkpoint snapshot failed\n";requestGameExit();return false;
            }
            if(initiativeTracking&&!writeTurns(dir/("checkpoint-"+std::to_string(saveSeq+1)+".turns"))){
                std::ofstream(dir/"error")<<"turn checkpoint snapshot failed\n";requestGameExit();return false;
            }
            if(inventoryTracking&&!writeInventoryCheckpoint(dir/("checkpoint-"+std::to_string(saveSeq+1)+".inventory"),saveSeq+1)){
                std::ofstream(dir/"error")<<"inventory checkpoint snapshot failed\n";requestGameExit();return false;
            }
            if(lootTracking&&!writeGroundCheckpoint(dir/("checkpoint-"+std::to_string(saveSeq+1)+".ground"),saveSeq+1)){
                std::ofstream(dir/"error")<<"ground checkpoint snapshot failed\n";requestGameExit();return false;
            }
            if(creditTracking&&!writeCreditSnapshot(dir/("checkpoint-"+std::to_string(saveSeq+1)+".credit"))){
                std::ofstream(dir/"error")<<"MERC debt checkpoint snapshot failed\n";requestGameExit();return false;
            }
            if(aidTracking&&!CoopAidJournal::publish(dir/("checkpoint-"+std::to_string(saveSeq+1)+".aid"))){
                std::ofstream(dir/"error")<<"original aid journal failed\n";requestGameExit();return false;
            }
            if(std::getenv("SC13_SESSION_QA_PAYROLL")&&std::filesystem::exists(dir/"qa-payroll-npc.used")){
                // Read-only diagnostic in the disposable fixture, not a
                // client-visible command, save modification or game input.
                const auto* rpc=FindSoldierByProfileIDOnPlayerTeam(70);
                const auto& p=GetProfile(70);
                std::ofstream qa(dir/("checkpoint-"+std::to_string(saveSeq+1)+".qa-payroll"));
                qa<<GetWorldTotalSeconds()<<' '<<ownerSlot(70)<<' '<<p.sSalary<<' '<<p.iBalance<<' '<<(rpc?rpc->iTotalContractLength:-1)<<'\n';
                qa.close();if(!qa)return false;
            }
            if(!qaSectorCapsule(saveSeq+1)){std::ofstream(dir/"error")<<"discarded sector capsule QA failed\n";requestGameExit();return false;}
            if(financeTracking&&!CoopFinanceJournal::publish(dir/("checkpoint-"+std::to_string(saveSeq+1)+".finance"),GetCurrentBalance())){
                std::ofstream(dir/"error")<<"finance checkpoint receipt failed\n";requestGameExit();return false;
            }
        }catch(...){return false;}
        if(groupsTracking){CoopGroupOwner::arrivals.clear();preparedArrivals=0;}
        if(aidTracking)CoopAidJournal::rows.clear();
        if(commitArrival)arrivalHold=true;
        if(lifecycleTracking){departed.clear();CoopDepartureJournal::rows.clear();lastConfirmedDeaths=confirmedDeaths();}
        ++saveSeq;return true;
    }
    // One restricted real action, only on the stable non-combat ground-level
    // renderer slice. A failed save stops this worker before any new view can
    // escape; the supervisor will recover the prior committed checkpoint.
    struct Motion {uint64_t seq;int slot,profile,grid;uint32_t world;int balance;std::string items,others;Clock::time_point started,progress;int lastGrid;double lastX,lastY;};
    std::optional<Motion> motion;
    std::string otherTacticalState(int profile) const {
        std::ostringstream data;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->ubProfile!=profile&&ownerSlot(s->ubProfile)&&s->bActive&&s->bInSector)
            data<<int(s->ubProfile)<<' '<<s->sGridNo<<' '<<int(s->bLife)<<' '<<int(s->bLevel)<<'\n';
        return data.str();
    }
    bool safeContainerPickupScene() const {
        if(safeTacticalMotion())return true;
        return containerCombatPickupTracking&&guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&supportedSessionSector()&&gWorldSector.z==0&&
            bool(gTacticalStatus.uiFlags&INCOMBAT)&&gTacticalStatus.fEnemyInSector&&stablePlayerTurn()&&!INTERRUPT_QUEUED&&
            !ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun;
    }
    bool safeTacticalMotion() const {
        return guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&supportedSessionSector()&&
            !(gTacticalStatus.uiFlags&INCOMBAT)&&!gTacticalStatus.fEnemyInSector&&NumHostilesInSector(gWorldSector)==0&&
            !ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun;
    }
#include "CoopGroundProof.inc"
#include "CoopNpcProof.inc"
#include "CoopExitGridProof.inc"
    bool commandResult(uint64_t seq,const std::string& result) {
        auto temp=dir/"command-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<'\n';out.close();
        if(!out)throw std::runtime_error("command result write failed");
        std::filesystem::rename(temp,dir/"command-result");return true;
    }
    // Return true to suppress the normal loop, false to permit the next
    // original animation frame. A pending action never releases strategic
    // time or permits another action. No teleport or client motor.
    bool tickMotion(bool fresh) {
        auto& m=*motion;
        auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(m.profile));
        const auto failMotion=[&](const char* reason){std::ofstream(dir/"error")<<"tactical motion diverged: "<<reason<<'\n';requestGameExit();return true;};
        if(!p||!p->bActive||!p->bInSector||ownerSlot(m.profile)!=m.slot||p->bLife<OKLIFE)return failMotion("owned actor unavailable");
        if(!safeTacticalMotion())return failMotion("original scene or combat changed");
        if(GetWorldTotalSeconds()!=m.world)return failMotion("strategic clock changed");
        if(GetCurrentBalance()!=m.balance)return failMotion("original balance changed");
        if(inventoryRows()!=m.items)return failMotion("inventory changed");
        if(otherTacticalState(m.profile)!=m.others)return failMotion("other owned actors changed");
        PauseGame();StopTimeCompression();UpdateClock();
        const auto now=Clock::now();
        // A genuine long path can take more than the old fixed 15-second
        // deadline. Permit only native movement with a bounded total and
        // a separate no-progress watchdog. Disconnection does not use up
        // the budget while the original motor is held by the session.
        if(!fresh||!allPresent||permitted){m.started=m.progress=now;SDL_Delay(8);return true;}
        if(p->sGridNo!=m.lastGrid||p->dXPos!=m.lastX||p->dYPos!=m.lastY){m.lastGrid=p->sGridNo;m.lastX=p->dXPos;m.lastY=p->dYPos;m.progress=now;}
        if(now-m.started>std::chrono::seconds(90))return failMotion("bounded original route exceeded");
        if(now-m.progress>std::chrono::seconds(15))return failMotion("original route made no progress");
        if(p->sGridNo==m.grid&&p->sFinalDestination==m.grid&&(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)){
            if(!checkpoint()){std::ofstream(dir/"error")<<"tactical motion checkpoint failed\n";requestGameExit();return true;}
            const auto seq=m.seq;motion.reset();commandResult(seq,"applied");publish("paused");return true;
        }
        if(p->sFinalDestination!=m.grid){std::ofstream(dir/"error")<<"original route interrupted\n";requestGameExit();return true;}
        // Publish original visual frames while the durable walk is pending.
        // Ownership, inventory and the frozen clock are checked above; the
        // host still rejects every new ordinary input until the checkpoint.
        if(multiTracking)publish("checkpoint-pending");
        SDL_Delay(8);return false;
    }
    bool command(bool fresh) {
        std::ifstream in(dir/"command");
        uint64_t seq,rev;int slot,profile,dest=-1,pocket=-1,id=-1,approvedOwners=0,gameAim=-1;uint32_t turnEncounter=0,turnRound=0,turnIndex=0;int interrupt=0;uint64_t invRev=0,grdRev=0;std::string action,extra,token;
        if(!(in>>seq>>slot>>profile>>rev>>action)||seq<=commandSeq)return true;
        if(action=="walk"&&(!(in>>dest)||!motionTracking))return true;
        if(action=="exit-grid"&&(!undergroundTracking||!(in>>dest)))return true;
        if(action=="npc-talk"||action=="npc-letter"||action=="npc-wait"||action=="npc-walk"){
            if(!npcTracking||!(in>>dest>>id)||(action=="npc-letter"&&!(in>>pocket>>invRev>>token)))return true;
        }
        if(action=="end-turn"&&(!(in>>turnEncounter>>turnRound>>turnIndex>>interrupt)||(interrupt!=0&&interrupt!=1)||!initiativeTracking))return true;
        if(action=="roof-walk"||isRoofClimb(action)||isLookAction(action)||isDoorAction(action)||isContainerAction(action)||isContainerPickup(action)||isStealthAction(action)||action=="combat-walk"||action=="combat-crouch"||action=="combat-prone"||action=="combat-stand"||action=="battle-walk"||action=="battle-crouch"||action=="battle-prone"||action=="battle-stand"||action=="battle-wait"||action=="combat-contact"||action=="combat-equip"||action=="battle-equip"||action=="combat-reload"||action=="battle-reload"||action=="combat-aid"||action=="battle-aid"||action=="combat-aid-cancel"||action=="combat-stop-path"||action=="combat-retreat"||action=="battle-retreat"){
            if(!combatActionsTracking)return true;
            if((action=="roof-walk"||isRoofClimb(action)||isLookAction(action)||isDoorAction(action)||isContainerAction(action)||isContainerPickup(action)||action=="combat-walk"||action=="battle-walk"||action=="combat-contact"||action=="combat-equip"||action=="battle-equip"||action=="combat-reload"||action=="battle-reload"||action=="combat-aid"||action=="battle-aid"||action=="combat-retreat"||action=="battle-retreat")&&!(in>>dest))return true;
            if((action=="combat-contact"||action=="combat-aid"||action=="battle-aid"||isContainerPickup(action))&&!(in>>id))return true;
            if(action.rfind("combat-",0)==0&&(!(in>>turnEncounter>>turnRound>>turnIndex>>interrupt)||(interrupt!=0&&interrupt!=1)))return true;
            if(action=="combat-contact"&&gameAimTracking&&(!(in>>gameAim)||gameAim< -1||gameAim>REFINE_AIM_5/2))return true;
        }
        if(action=="battle-enter"||action=="battle-auto"){if(!(in>>dest)||!battleEntryTracking||(action=="battle-auto"&&!autoResolveTracking))return true;if(multiBattleTracking&&(!(in>>approvedOwners)||approvedOwners<1||approvedOwners>1023))return true;}
        if((action=="drop"||action=="pickup"||action=="deposit")&&(!(in>>pocket>>id>>invRev>>grdRev>>token)||!lootTracking||(action=="deposit"&&!moneyTracking)))return true;
        if(in>>extra)return true;
        commandSeq=seq;
        std::string result="rejected";
        if(action=="exit-grid"){
            if(fresh&&allPresent&&!permitted&&!pendingSave&&startExitGrid(seq,slot,profile,rev,dest))return true;
            return commandResult(seq,result);
        }
        if(action=="npc-talk"||action=="npc-letter"||action=="npc-wait"||action=="npc-walk"){
            if(fresh&&allPresent&&!permitted&&!pendingSave&&startNpc(seq,slot,profile,rev,action,dest,id,pocket,invRev,token))return true;
            return commandResult(seq,result);
        }
        if(action=="roof-walk"||isRoofClimb(action)||isLookAction(action)||isDoorAction(action)||isContainerAction(action)||isContainerPickup(action)||isStealthAction(action)||action=="combat-walk"||action=="combat-crouch"||action=="combat-prone"||action=="combat-stand"||action=="battle-walk"||action=="battle-crouch"||action=="battle-prone"||action=="battle-stand"||action=="battle-wait"||action=="combat-contact"||action=="combat-equip"||action=="battle-equip"||action=="combat-reload"||action=="battle-reload"||action=="combat-aid"||action=="battle-aid"||action=="combat-aid-cancel"||action=="combat-stop-path"||action=="combat-retreat"||action=="battle-retreat"){
            if(fresh&&allPresent&&!permitted&&!pendingSave&&startCombatAction(seq,slot,profile,rev,action,dest,id,turnEncounter,turnRound,turnIndex,interrupt!=0,gameAim))return true;
            return commandResult(seq,result);
        }
        if(action=="end-turn"){
            const auto& schedule=CoopRounds::state;
            if(fresh&&allPresent&&!permitted&&!pendingSave&&initiativeTracking&&guiCurrentScreen==GAME_SCREEN&&
               gfWorldLoaded&&GamePaused()&&(gTacticalStatus.uiFlags&INCOMBAT)&&bool(INTERRUPT_QUEUED)==bool(interrupt)&&stablePlayerTurn()&&
               slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&ownerSlot(profile)==slot&&currentTurnOwner()==slot&&
               rev==GetWorldTotalSeconds()&&schedule.active()&&schedule.encounter==turnEncounter&&schedule.round==turnRound&&schedule.index==turnIndex){
                auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
                // Ending the turn belongs to the authenticated player, not
                // to the selected mercenary. An owned, living incapacitated
                // member is a valid identity for this team-wide command;
                // the original scheduler has already authenticated its owner.
                if(actor&&actor->bActive&&actor->bInSector&&actor->bLife>0){
                    turnAction=TurnAction{seq,GetWorldTotalSeconds(),Clock::now()};
                    if(interrupt){
                        if(!CoopFinishOwnedInterrupt(slot)){turnAction.reset();return commandResult(seq,result);}
                    }else EndTurn(ENEMY_TEAM);
                    return true;
                }
            }
            return commandResult(seq,result);
        }
        if(action=="battle-enter"||action=="battle-auto"){
            const bool autoResolve=action=="battle-auto";
            if(!multiBattleTracking&&slot>=1&&slot<=10)approvedOwners=1<<(slot-1);
            if(fresh&&allPresent&&!permitted&&GamePaused()&&battleEntryTracking&&
               slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&ownerSlot(profile)==slot&&
               rev==GetWorldTotalSeconds()&&gfPreBattleInterfaceActive&&gpBattleGroup&&
               dest==gpBattleGroup->ubGroupID&&(approvedOwners&(1<<(slot-1)))&&battleOwnersMask()==approvedOwners&&(autoResolve?CoopPreBattleAutoResolveAvailable():CoopPreBattleEnterAvailable())){
                auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
                if(actor&&actor->bActive&&actor->bLife>=OKLIFE&&PlayerMercInvolvedInThisCombat(*actor)){
                    battleEntry=BattleEntry{seq,slot,profile,approvedOwners,GetWorldTotalSeconds(),GetCurrentBalance(),gubPBSector,Clock::now()};
                    if(autoResolve){battleEntry->autoResolve=true;CoopPrepareAutoResolve();ActivatePreBattleAutoresolveAction();}
                    else ActivatePreBattleEnterSectorAction();
                    return true;
                }
            }
            return commandResult(seq,result);
        }

        if(fresh&&allPresent&&!permitted&&!pendingSave&&
           slot>=1&&slot<=2&&(multiTracking?ownerSlot(profile)==slot:profile==ownProfiles[slot-1])&&rev==tacticalRevision[slot-1]&&
           (!multiTracking||(tacticalSave[slot-1]==saveSeq&&tacticalRoster[slot-1]==rosterRevision))&&
           guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&supportedSessionSector()&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&(!battleEntryTracking||!gTacticalStatus.fEnemyInSector)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&
           !gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           (action=="crouch"||action=="prone"||action=="stand"||action=="walk"||action=="drop"||action=="pickup"||action=="deposit")) {
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            const auto height=action=="prone"?ANIM_PRONE:action=="crouch"?ANIM_CROUCH:ANIM_STAND;
            if(p&&p->bActive&&p->bInSector&&p->bLife>=OKLIFE&&p->bLevel==0&&
               p->ubBodyType<=REGFEMALE&&p->sGridNo>=0&&p->sGridNo<WORLD_MAX&&
               p->sFinalDestination==p->sGridNo&&(gAnimControl[p->usAnimState].uiFlags&ANIM_STATIONARY)) {
                if(action=="drop"||action=="pickup"||action=="deposit"){
                    const auto applied=groundCommand(*p,action,pocket,id,invRev,grdRev,token);
                    if(applied<0){std::ofstream(dir/"error")<<"ground object checkpoint failed\n";requestGameExit();return false;}
                    if(applied>0)result="applied";
                }else if(action=="walk"){
                    if(safeTacticalMotion()&&dest>=0&&dest<WORLD_MAX&&dest!=p->sGridNo&&
                       NewOKDestination(p,dest,TRUE,p->bLevel)&&FindBestPath(p,dest,p->bLevel,WALKING,NO_COPYROUTE,0)>0){
                        const auto now=Clock::now();const auto snapshot=Motion{seq,slot,profile,dest,GetWorldTotalSeconds(),GetCurrentBalance(),inventoryRows(),otherTacticalState(profile),now,now,p->sGridNo,p->dXPos,p->dYPos};
                        auto* original=GetSelectedMan();SetSelectedMan(p);EVENT_GetNewSoldierPath(p,dest,WALKING);SetSelectedMan(original);
                        if(p->sFinalDestination!=dest){std::ofstream(dir/"error")<<"original tactical path failed\n";requestGameExit();return false;}
                        motion=snapshot;return true;
                    }
                }else if(IsValidStance(p,height)){
                    if(p->ubDesiredHeight==height)result="unchanged";
                    else{
                        auto* original=GetSelectedMan();SetSelectedMan(p);UIHandleSoldierStanceChange(p,height);SetSelectedMan(original);
                        if(p->ubDesiredHeight!=height||!checkpoint()){
                            std::ofstream(dir/"error")<<"command checkpoint failed\n";requestGameExit();return false;
                        }
                        result="applied";
                    }
                }
            }
        }
        return commandResult(seq,result);
    }
#include "CoopSectorProof.inc"
    uint64_t moveSeq=0;
    bool moveGroup(bool fresh) {
        if(!moveTracking)return true;
        std::ifstream in(dir/"move");
        uint64_t seq,rev;int slot,actor,group,x,y;std::string extra;
        if(!(in>>seq>>slot>>actor>>rev>>group>>x>>y)||in>>extra||seq<=moveSeq)return true;
        moveSeq=seq;std::string result="rejected";int nx=0,ny=0;uint32_t eta=0;
        if(fresh&&allPresent&&!permitted&&!pendingSave&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           slot>=1&&slot<=2&&actor>=0&&actor<NUM_PROFILES&&group>0&&group<256&&x>=1&&x<=16&&y>=1&&y<=16){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(actor));
            if(rev!=rosterRevision)result="stale-view";
            else if(!p||ownerSlot(actor)!=slot||p->ubGroupID!=group)result="forbidden";
            else if(CoopCanOwnedFootGroupMove(*p,slot)!=ME_OK||p->sSector.z!=0||GetLengthOfMercPath(p)>0)result="unavailable";
            else{
                auto* g=GetSoldierGroup(*p);const SGPSector destination(x,y,0);
                if(!g||g->ubSector!=p->sSector||destination==p->sSector||!IsTheCursorAllowedToHighLightThisSector(destination)||
                    !SectorIsPassable(destination.AsByte()))result="unavailable";
                else{
                    // Same route preview and final path functions as original
                    // strategic map UI; no teleport or AI movement shortcut.
                    PathSt* path=BuildAStrategicPath(p->sSector.AsStrategicIndex(),destination.AsStrategicIndex(),*g,FALSE);
                    bool possible=GetLengthOfPath(path)>1;
                    ClearStrategicPathList(path,-1);
                    if(!possible)result="unavailable";
                    else{
                        const auto before=GetCurrentBalance();
                        PlotPathForCharacter(*p,destination,false);
                        if(GetLengthOfMercPath(p)<2||GetLastSectorIdInCharactersPath(p)!=destination.AsStrategicIndex()){
                            std::ofstream(dir/"error")<<"invalid original group path\n";requestGameExit();return false;
                        }
                        RebuildWayPointsForGroupPath(p->pMercPath,*g);
                        if(!g->fBetweenSectors||!g->ubNext.IsValid()||g->uiArrivalTime<=GetWorldTotalMin()||GetCurrentBalance()!=before){
                            std::ofstream(dir/"error")<<"group path did not start original movement\n";requestGameExit();return false;
                        }
                        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->ubGroupID==group&&
                           (ownerSlot(s->ubProfile)!=slot||GetLastSectorIdInCharactersPath(s)!=destination.AsStrategicIndex())){
                            std::ofstream(dir/"error")<<"inconsistent original group path\n";requestGameExit();return false;
                        }
                        nx=g->ubNext.x;ny=g->ubNext.y;eta=g->uiArrivalTime;
                        if(!checkpoint()){std::ofstream(dir/"error")<<"move checkpoint failed\n";requestGameExit();return false;}
                        result="applied";
                    }
                }
            }
        }
        auto temp=dir/"move-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<' '<<nx<<' '<<ny<<' '<<eta<<'\n';out.close();
        if(!out)throw std::runtime_error("move result write failed");
        std::filesystem::rename(temp,dir/"move-result");return true;
    }
    uint64_t tradeSeq=0;
    bool tradeItem(bool fresh) {
        if(!tradeTracking)return true;
        std::ifstream in(dir/"item-trade");
        uint64_t seq,rev;int from,to,src,srcInv,dst,dstInv;std::string token,extra;
        if(!(in>>seq>>from>>to>>src>>srcInv>>dst>>dstInv>>rev>>token)||in>>extra||seq<=tradeSeq)return true;
        tradeSeq=seq;std::string result="rejected";
        if(fresh&&allPresent&&!permitted&&!pendingSave&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!gTacticalStatus.fEnemyInSector&&!ARE_IN_FADE_IN()&&!gfFadeOut&&
           !gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&
           from>=1&&from<=2&&to>=1&&to<=2&&from!=to&&src>=0&&src<NUM_PROFILES&&dst>=0&&dst<NUM_PROFILES&&
           srcInv>=BIGPOCK1POS&&srcInv<=SMALLPOCK8POS&&dstInv>=BIGPOCK1POS&&dstInv<=SMALLPOCK8POS){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(src));
            auto* q=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(dst));
            auto eligible=[](const SOLDIERTYPE* s){
                return s&&s->bActive&&s->bLife>=OKLIFE&&GetProfile(s->ubProfile).bMercStatus!=MERC_IS_DEAD&&
                    s->bAssignment>=0&&s->bAssignment<ON_DUTY&&!s->fBetweenSectors&&s->sSector.z==0&&s->sSector.IsValid()&&
                    s->ubBodyType<=REGFEMALE;
            };
            if(rev!=inventoryRevision||lastInventorySave!=saveSeq||lastInventoryRoster!=rosterRevision)result="stale-view";
            else if(!p||!q||ownerSlot(src)!=from||ownerSlot(dst)!=to)result="forbidden";
            else if(!eligible(p)||!eligible(q)||p->sSector!=q->sSector||NumHostilesInSector(p->sSector)>0)result="unavailable";
            else{
                auto& source=p->inv[srcInv];auto& dest=q->inv[dstInv];
                if(!source.usItem||!source.ubNumberOfObjects||inventoryFingerprint(source)!=token)result="stale-view";
                else if(dest.usItem||dest.ubNumberOfObjects||GCM->getItem(source.usItem)->isMoney()||
                        GCM->getItem(source.usItem)->isKey()||source.bTrap!=0||(source.fFlags&OBJECT_ARMED_BOMB)||
                        !CanItemFitInPosition(q,&source,dstInv,FALSE)||
                        source.ubNumberOfObjects>std::max<int>(1,ItemSlotLimit(source.usItem,dstInv)))result="unavailable";
                else{
                    // Entire object, using original pocket removal and placement.
                    // No shared cursor or local selection is ever exposed.
                    const auto beforeBalance=GetCurrentBalance();
                    const auto beforeRoster=rosterRows(false);
                    const auto otherItems=inventoryRows(src,srcInv,dst,dstInv);
                    std::array<uint8_t,sizeof(OBJECTTYPE)> before{},after{};
                    DataWriter writer(before.data());InjectObject(writer,&source);
                    OBJECTTYPE carried{};
                    bool moved=RemoveObjectFromSlot(p,srcInv,&carried)&&PlaceObject(q,dstInv,&carried);
                    DataWriter check(after.data());InjectObject(check,&dest);
                    if(!moved||carried.ubNumberOfObjects||source.usItem||source.ubNumberOfObjects||before!=after||
                        inventoryRows(src,srcInv,dst,dstInv)!=otherItems||rosterRows(false)!=beforeRoster||
                        GetCurrentBalance()!=beforeBalance||!checkpoint()){
                        std::ofstream(dir/"error")<<"item transfer checkpoint failed\n";requestGameExit();return false;
                    }
                    result="applied";
                }
            }
        }
        auto temp=dir/"item-trade-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<'\n';out.close();
        if(!out)throw std::runtime_error("item transfer result write failed");
        std::filesystem::rename(temp,dir/"item-trade-result");return true;
    }
    uint64_t squadSeq=0;
    // Original doctor assignment may move the medical kit into the hand.
    // Preserve all object fingerprints and other owners' exact slots.
    std::vector<std::string> assignmentInventorySignature(int actor,bool allowReorder) const {
        std::istringstream rows(inventoryRows());std::string line;std::vector<std::string> signature;
        while(std::getline(rows,line)){
            std::istringstream row(line);int profile,owner,slot;std::string objects;
            if(!(row>>profile>>owner>>slot))throw std::runtime_error("invalid inventory signature");
            std::getline(row,objects);
            signature.push_back(std::to_string(profile)+" "+std::to_string(owner)+" "+std::to_string(allowReorder&&profile==actor?-1:slot)+objects);
        }
        std::sort(signature.begin(),signature.end());return signature;
    }
    bool assignSquad(bool fresh) {
        if(!squadTracking)return true;
        std::ifstream in(dir/"squad");
        uint64_t seq,rev;int slot,actor,oldGroup,target;std::string action,extra;
        if(!(in>>seq>>slot>>actor>>oldGroup>>rev>>action>>target)||in>>extra||seq<=squadSeq)return true;
        squadSeq=seq;std::string result="rejected";int assignment=-1,group=0;
        const bool training=action=="train-self"||action=="train-teach"||action=="train-learn";
        if(fresh&&allPresent&&!permitted&&!pendingSave&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen&&
           !(gTacticalStatus.uiFlags&INCOMBAT)&&!gTacticalStatus.fEnemyInSector&&!ARE_IN_FADE_IN()&&!gfFadeOut&&
           !gfTacticalDoHeliRun&&!gfFirstHeliRun&&CanGameBeSaved()&&slot>=1&&slot<=2&&actor>=0&&actor<NUM_PROFILES&&
           oldGroup>0&&oldGroup<256&&(((action=="split"||action=="doctor"||action=="patient"||action=="repair")&&target==-1)||(training&&target>=0&&target<NUM_TRAINABLE_STATS)||(action=="join"&&target>=0&&target<NUM_PROFILES))){
            auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(actor));
            auto* q=action=="join"&&target>=0?FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(target)):nullptr;
            if(rev!=rosterRevision)result="stale-view";
            else if(!p||ownerSlot(actor)!=slot||p->ubGroupID!=oldGroup||(action=="join"&&(!q||ownerSlot(target)!=slot)))result="forbidden";
            else if(p->bAssignment<0||(p->bAssignment>=ON_DUTY&&p->bAssignment!=DOCTOR&&p->bAssignment!=PATIENT&&p->bAssignment!=REPAIR&&p->bAssignment!=TRAIN_SELF&&p->bAssignment!=TRAIN_TEAMMATE&&p->bAssignment!=TRAIN_BY_OTHER)||p->sSector.z!=0||p->fBetweenSectors||
                    NumHostilesInSector(p->sSector)>0||GetLengthOfMercPath(p)>0||
                    (p->bAssignment<ON_DUTY&&action!="patient"&&action!="doctor"&&action!="repair"&&!training&&CoopCanOwnedFootGroupMove(*p,slot)!=ME_OK))result="unavailable";
            else if(action=="doctor"||action=="patient"||action=="repair"||training){
                const int destination=action=="doctor"?DOCTOR:action=="patient"?PATIENT:action=="repair"?REPAIR:action=="train-teach"?TRAIN_TEAMMATE:action=="train-learn"?TRAIN_BY_OTHER:TRAIN_SELF;
                if(p->bAssignment>=ON_DUTY||p->bLife<=0)result="unavailable";
                else{
                    const auto sector=p->sSector;const auto before=GetCurrentBalance();const auto life=p->bLife;
                    const auto items=assignmentInventorySignature(actor,action=="doctor"||action=="repair");
                    const auto trainGain=training?originalTrainingGain(GetProfile(static_cast<ProfileID>(actor)),target):0;
                    if(!(action=="repair"?CoopSetEquipmentRepairAssignment(*p):training?CoopSetTrainingAssignment(*p,destination,target):CoopSetMedicalAssignment(*p,destination))){result="unavailable";}
                    else{
                        const auto* g=GetSoldierGroup(*p);
                        if(!g||g->ubGroupID==oldGroup||p->bAssignment!=destination||(training&&(p->bTrainStat!=target||originalTrainingGain(GetProfile(static_cast<ProfileID>(actor)),target)!=trainGain))||p->sSector!=sector||p->bLife!=life||g->fBetweenSectors||
                           GetLengthOfMercPath(p)>0||GetCurrentBalance()!=before||assignmentInventorySignature(actor,action=="doctor"||action=="repair")!=items||!verifyGroups()||!checkpoint()){
                            std::ofstream(dir/"error")<<"service assignment checkpoint failed\n";requestGameExit();return false;
                        }
                        assignment=p->bAssignment;group=p->ubGroupID;result="applied";
                    }
                }
            }else{
                int destination=-1;
                if(action=="split"){
                    if(p->bAssignment==DOCTOR||p->bAssignment==PATIENT||p->bAssignment==REPAIR||p->bAssignment==TRAIN_SELF||p->bAssignment==TRAIN_TEAMMATE||p->bAssignment==TRAIN_BY_OTHER||NumberOfPeopleInSquad(p->bAssignment)>1){
                        for(int i=0;i<NUMBER_OF_SQUADS;++i)if(SquadIsEmpty(i)){destination=i;break;}
                    }
                }else if(q&&q!=p&&q->ubGroupID!=oldGroup&&q->sSector==p->sSector&&q->bAssignment>=0&&q->bAssignment<ON_DUTY&&
                         !q->fBetweenSectors&&GetLengthOfMercPath(q)==0&&CoopCanOwnedFootGroupMove(*q,slot)==ME_OK){
                    destination=q->bAssignment;
                }
                if(destination<0||!CoopCanJoinSquad(*p,destination))result="unavailable";
                else{
                    const auto sector=p->sSector;const auto before=GetCurrentBalance();const auto items=inventoryRows();
                    const auto life=p->bLife;
                    // Original squad API removes old group membership, copies
                    // the target squad path and attaches to original group.
                    if(!AddCharacterToSquad(p,destination)){
                        std::ofstream(dir/"error")<<"original squad assignment failed\n";requestGameExit();return false;
                    }
                    MakeSoldiersTacticalAnimationReflectAssignment(p);
                    const auto* g=GetSoldierGroup(*p);
                    if(!g||g->ubGroupID==oldGroup||p->bAssignment!=destination||p->sSector!=sector||p->bLife!=life||g->fBetweenSectors||
                       GetLengthOfMercPath(p)>0||GetCurrentBalance()!=before||inventoryRows()!=items||!verifyGroups()||
                       (action=="join"&&p->ubGroupID!=q->ubGroupID)||!checkpoint()){
                        std::ofstream(dir/"error")<<"squad assignment checkpoint failed\n";requestGameExit();return false;
                    }
                    assignment=p->bAssignment;group=p->ubGroupID;result="applied";
                }
            }
        }
        auto temp=dir/"squad-result.tmp";
        std::ofstream out(temp);out<<seq<<' '<<result<<' '<<saveSeq<<' '<<assignment<<' '<<group<<'\n';out.close();
        if(!out)throw std::runtime_error("squad result write failed");
        std::filesystem::rename(temp,dir/"squad-result");return true;
    }
    // Explicit, private, disposable QA diagnostic. A caller supplies only
    // selected original-view pixel grids. Never inspect a structure unless
    // that exact ground grid is already admitted by the owner's fresh FOV.
    // No item pools, hidden object/lock/trap data, actions or checkpoint.
    bool qaContainerGrid(bool fresh){
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
        const auto* flag=std::getenv("SC13_SESSION_QA_CONTAINER_GRID");
        if(!flag||std::string(flag)!="1"||!containerViewTracking||!fresh||!allPresent||permitted||pendingSave||
           !safeTacticalMotion()||!GamePaused()||gWorldSector!=SGPSector(9,1,0)||GetWorldTotalSeconds()!=111600)return false;
        const auto marker=dir/"qa-container-grid";
        if(!std::filesystem::exists(marker))return false;
        if(!std::filesystem::is_regular_file(std::filesystem::symlink_status(marker))||std::filesystem::file_size(marker)>256)return false;
        std::ifstream in(marker);
        int slot=-1,profile=-1,count=0,grid=-1;uint64_t rev=0;
        std::vector<int> grids;std::string extra;bool sprite=false;
        bool valid=bool(in>>slot>>profile>>rev>>count)&&slot>=1&&slot<=2&&profile>=0&&profile<NUM_PROFILES&&count>=1&&count<=6;
        if(valid)for(int i=0;i<count;++i){
            if(!(in>>grid)||grid<0||grid>=WORLD_MAX||std::find(grids.begin(),grids.end(),grid)!=grids.end()){valid=false;break;}
            grids.push_back(grid);
        }
        if(in>>extra){if(extra=="sprite"){sprite=true;if(in>>extra)valid=false;}else valid=false;}
        in.close();std::filesystem::rename(marker,dir/"qa-container-grid.used");
        std::ostringstream result;
        if(!valid||ownerSlot(profile)!=slot||rev!=tacticalRevision[slot-1]||tacticalSave[slot-1]!=saveSeq||tacticalRoster[slot-1]!=rosterRevision){
            result<<"refused\n";
        }else{
            auto* selected=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
            if(!selected||!selected->bActive||!selected->bInSector||selected->bLife<OKLIFE||selected->bCollapsed||selected->bLevel!=0){
                result<<"refused\n";
            }else{
                const auto own=CoopQueryObservedVisibility(selected,sprite);
                std::set<int> unionGround,unionStructures;std::map<int,bool> admitted;
                CFOR_EACH_IN_TEAM(viewer,OUR_TEAM)if(ownerSlot(viewer->ubProfile)==slot&&viewer->bActive&&viewer->bInSector&&viewer->bLife>=OKLIFE&&!viewer->bCollapsed&&viewer->bLevel==0){
                    const auto visible=CoopQueryObservedVisibility(const_cast<SOLDIERTYPE*>(viewer),sprite);
                    unionGround.insert(visible.groundTiles.begin(),visible.groundTiles.end());
                    unionStructures.insert(visible.structureTiles.begin(),visible.structureTiles.end());
                    for(const auto& c:CoopObservedContainerStates(visible.groundTiles,visible.rooms))admitted.emplace(c);
                }
                while(admitted.size()>64)admitted.erase(std::prev(admitted.end()));
                result<<(sprite?"qa-container-sprite-1 ":"qa-container-grid-1 ")<<slot<<' '<<profile<<' '<<rev<<' '<<saveSeq<<'\n';
                for(const int g:grids){
                    const bool personallyVisible=std::binary_search(own.groundTiles.begin(),own.groundTiles.end(),g),ownerVisible=unionGround.count(g)!=0;
                    const bool personallyStructural=sprite&&std::binary_search(own.structureTiles.begin(),own.structureTiles.end(),g),ownerStructural=sprite&&unionStructures.count(g)!=0;
                    result<<g<<' '<<int(personallyVisible)<<' '<<int(ownerVisible)<<' ';
                    if(sprite)result<<int(personallyStructural)<<' '<<int(ownerStructural)<<' ';
                    if(!ownerVisible&&!ownerStructural){result<<"not-observed 0\n";continue;}
                    // Only this authorized visible grid: no map enumeration,
                    // no lookup of a different (potentially invisible) base.
                    const auto* structure=FindStructure(g,STRUCTURE_OPENABLE);
                    const bool projected=std::any_of(admitted.begin(),admitted.end(),[&](const auto& c){return c.first==g;});
                    const char* reason="eligible";
                    if(!structure)reason="no-openable";
                    else if(FindNextStructure(structure,STRUCTURE_OPENABLE))reason="ambiguous";
                    else if((structure->fFlags&STRUCTURE_ANYDOOR)||FindStructure(g,STRUCTURE_ANYDOOR))reason="door";
                    else if(structure->fFlags&STRUCTURE_SWITCH)reason="switch";
                    else if(structure->sCubeOffset!=STRUCTURE_ON_GROUND)reason="other-level";
                    else if(!(structure->fFlags&STRUCTURE_BASE_TILE)||structure->sGridNo!=g)reason="not-base";
                    else if(!structure->pDBStructureRef||!structure->pDBStructureRef->pDBStructure||
                            structure->pDBStructureRef->pDBStructure->bPartnerDelta==NO_PARTNER_STRUCTURE)reason="no-partner";
                    else if(!CoopOrdinaryContainerAt(g))reason="other-guard";
                    else if(!projected)reason=ownerStructural&&!ownerVisible?"eligible-structural-only":"not-projected";
                    result<<reason<<' '<<int(projected)<<'\n';
                }
            }
        }
        const auto temp=dir/"qa-container-grid-result.tmp";
        std::ofstream out(temp);out<<result.str();out.close();
        if(!out)throw std::runtime_error("QA container grid result write failed");
        std::filesystem::rename(temp,dir/"qa-container-grid-result");return true;
#else
        (void)fresh; return false;
#endif
    }
    bool startQADoorView(bool fresh){
        if(!doorViewTracking||!std::getenv("SC13_SESSION_QA_DOOR_VIEW")||!fresh||!allPresent||permitted||pendingSave||
           guiCurrentScreen!=GAME_SCREEN||!gfWorldLoaded||!GamePaused()||(gTacticalStatus.uiFlags&INCOMBAT)||INTERRUPT_QUEUED||CoopRounds::state.active())return false;
        const bool adjacent=doorActionTracking&&std::filesystem::exists(dir/"qa-door-adjacent");
        const auto marker=dir/(adjacent?"qa-door-adjacent":"qa-door-view");if(!std::filesystem::exists(marker))return false;
        if(GetWorldTotalSeconds()!=111600||gWorldSector!=SGPSector(9,1,0)){std::ofstream(dir/"error")<<"invalid QA door baseline\n";requestGameExit();return true;}
        std::filesystem::rename(marker,dir/(adjacent?"qa-door-adjacent.used":"qa-door-view.used"));
        std::vector<const SOLDIERTYPE*> a,b;
        CFOR_EACH_IN_TEAM(s,OUR_TEAM)if(s->bActive&&s->bInSector&&s->bLife>=OKLIFE){
            const auto slot=ownerSlot(s->ubProfile);if(slot==1)a.push_back(s);else if(slot==2)b.push_back(s);
        }
        if(a.size()!=2||b.size()!=3){std::ofstream(dir/"error")<<"invalid QA five-character door baseline\n";requestGameExit();return true;}
        int grid=-1;bool open=false;
        if(adjacent){
            auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(a.front()->ubProfile));
            if(!actor||!CoopPrepareAdjacentDoorQa(*actor,b,grid,open)){
                std::ofstream(dir/"qa-door-adjacent-unavailable")<<"No exclusive nearby original static door in this discarded baseline\n";requestGameExit();return true;
            }
            std::ofstream(dir/"qa-door-adjacent-confirmed")<<grid<<' '<<int(open)<<' '<<int(actor->ubProfile)<<'\n';
            pendingSave=true;publish("checkpoint-pending");return true;
        }
        if(!CoopPrepareDoorViewQa(a,b,grid,open)){
            std::ofstream(dir/"qa-door-view-unavailable")<<"No exclusive observed original door in this discarded baseline\n";
            requestGameExit();return true;
        }
        std::ofstream(dir/"qa-door-view-confirmed")<<grid<<' '<<int(open)<<'\n';
        pendingSave=true;publish("checkpoint-pending");return true;
    }
    bool startQAVehicle(bool fresh){
        // Isolated fixture only: create a common empty transport through the
        // actual original vehicle list. This does not model its acquisition
        // story, and this campaign copy must never be exported.
        if(!vehicleTracking||!std::getenv("SC13_SESSION_QA_VEHICLE")||!fresh||!allPresent||permitted||pendingSave||
           guiCurrentScreen!=MAP_SCREEN||!fInMapMode||gTacticalStatus.fEnemyInSector)return false;
        const auto marker=dir/"qa-vehicle";if(!std::filesystem::exists(marker))return false;
        auto fail=[&](){std::ofstream(dir/"error")<<"invalid QA original vehicle baseline\n";requestGameExit();return true;};
        if(GetWorldTotalSeconds()!=156600)return fail();
        auto* a=FindSoldierByProfileIDOnPlayerTeam(38);auto* b=FindSoldierByProfileIDOnPlayerTeam(14);
        if(!a||!b||!a->bActive||!b->bActive||a->sSector!=SGPSector(9,1,0)||b->sSector!=a->sSector||ownerSlot(38)!=1||ownerSlot(14)!=2||a->fBetweenSectors||b->fBetweenSectors)return fail();
        CFOR_EACH_VEHICLE(v)if(v.ubVehicleType==HUMMER)return fail();
        std::filesystem::rename(marker,dir/"qa-vehicle.used");
        const auto vehicleId=AddVehicleToList(a->sSector,0,HUMMER);
        SetFactTrue(FACT_OK_USE_HUMMER);
        const auto& v=GetVehicle(vehicleId);
        if(!IsThisVehicleAccessibleToSoldier(*a,v)||!IsThisVehicleAccessibleToSoldier(*b,v)||GetNumberInVehicle(v)!=0)return fail();
        std::ofstream(dir/"qa-vehicle-confirmed")<<vehicleId<<' '<<int(v.ubMovementGroup)<<'\n';
        pendingSave=true;publish("checkpoint-pending");return true;
    }
    bool startQAPayroll(bool fresh) {
        // Explicit disposable QA baseline. The normal host never sets this
        // environment variable, and no browser or network request can create
        // the private marker. Only the original paid profile is relocated;
        // authentic recruitment, salaries and time advance are still normal.
        if(!CoopRpcOwner::payroll||!std::getenv("SC13_SESSION_QA_PAYROLL")||!fresh||!allPresent||permitted||pendingSave||!safeTacticalMotion())return false;
        const auto marker=dir/"qa-payroll-npc";if(!std::filesystem::exists(marker))return false;
        int actorProfile;std::string extra;std::ifstream in(marker);
        auto fail=[&](){std::ofstream(dir/"error")<<"invalid QA payroll NPC baseline\n";requestGameExit();return true;};
        if(!(in>>actorProfile)||in>>extra||(actorProfile!=38&&actorProfile!=14)||GetWorldTotalSeconds()!=156600||
           gWorldSector!=SGPSector(9,1,0)||FindSoldierByProfileID(70)||ownerSlot(70))return fail();
        auto* actor=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(actorProfile));
        auto& p=GetProfile(70);
        if(!actor||!actor->bActive||!actor->bInSector||actor->bLife<OKLIFE||actor->sSector!=gWorldSector||
           ownerSlot(actorProfile)!=(actorProfile==38?1:2)||p.bLife==0||p.sSalary<=0||p.iBalance!=0||
           (p.ubMiscFlags&PROFILE_MISC_FLAG_RECRUITED))return fail();
        GridNo where=NOWHERE;
        for(int g=0;g<WORLD_MAX&&where==NOWHERE;++g)
            if(std::abs(actor->sGridNo%160-g%160)+std::abs(actor->sGridNo/160-g/160)==1&&!WhoIsThere2(g,0)&&NewOKDestination(actor,g,TRUE,0)&&
               LocationToLocationLineOfSightTest(actor->sGridNo,0,g,0,2,TRUE))where=g;
        if(where==NOWHERE)return fail();
        std::filesystem::rename(marker,dir/"qa-payroll-npc.used");
        // Supplemental salary fixture: use the maximum original IMP
        // leadership as an artificial test baseline, not a campaign build.
        // Original NPC approach reads the profile stat, as well as actor data.
        GetProfile(static_cast<ProfileID>(actorProfile)).bLeadership=85;actor->bLeadership=85;
        ChangeNpcToDifferentSector(p,gWorldSector);
        p.fUseProfileInsertionInfo=TRUE;p.ubStrategicInsertionCode=INSERTION_CODE_GRIDNO;p.usStrategicInsertionData=where;
        SOLDIERCREATE_STRUCT c{};c.bTeam=CIV_TEAM;c.ubProfile=70;c.sSector=gWorldSector;
        auto* npc=TacticalCreateSoldier(c);if(!npc)return fail();
        npc->ubStrategicInsertionCode=INSERTION_CODE_GRIDNO;npc->usStrategicInsertionData=where;
        UpdateMercInSector(*npc,gWorldSector);
        if(!npc->bInSector||!npc->bNeutral||npc->sGridNo!=where)return fail();
        std::ofstream(dir/"qa-payroll-npc-confirmed")<<actorProfile<<' '<<int(npc->ubProfile)<<' '<<p.sSalary<<'\n';
        pendingSave=true;publish("checkpoint-pending");return true;
    }
    bool fixtureDeparture() {
        // Isolated QA only; never exposed or enabled by the cooperative host.
        // Test harness supplies a private marker and launch environment. It
        // invokes the real final departure routine (after equipment choice).
        if(!lifecycleTracking||!std::getenv("SC13_SESSION_QA_DEPARTURE"))return true;
        const auto marker=dir/"qa-departure";
        if(!std::filesystem::exists(marker))return true;
        std::ifstream in(marker);std::string mode,extra;
        if(!(in>>mode)||in>>extra||(mode!="full"&&mode!="partial"&&mode!="merc"&&mode!="arrival-aim"&&mode!="arrival-merc"&&mode!="medical-qa"&&mode!="repair-qa"))return false;
        if(mode=="repair-qa"){
            // Explicit discarded fixture: original item creation, original
            // repair assignment and hourly processing from this test baseline.
            auto* worker=FindSoldierByProfileIDOnPlayerTeam(38);
            auto* peer=FindSoldierByProfileIDOnPlayerTeam(14);
            if(!worker||!peer||ownerSlot(38)!=1||ownerSlot(14)!=2||worker->sSector!=peer->sSector||
               worker->sSector.z!=0||worker->fBetweenSectors||peer->fBetweenSectors||
               worker->bLife!=worker->bLifeMax||peer->bLife!=peer->bLifeMax||
               guiCurrentScreen!=MAP_SCREEN||!fInMapMode||gTacticalStatus.fEnemyInSector)return false;
            std::filesystem::rename(marker,dir/"qa-departure.used");
            // Do not replace existing objects; all additions belong only
            // to this explicitly isolated QA source.
            if(FindObj(worker,TOOLKIT)!=NO_SLOT)return false;
            UINT16 testItem=NOTHING;
            for(const auto item:{KEVLAR_HELMET,STEEL_HELMET,FLAK_JACKET})if(FindObj(worker,item)==NO_SLOT&&FindObj(peer,item)==NO_SLOT){testItem=item;break;}
            if(testItem==NOTHING)return false;
            OBJECTTYPE kit{},a{},b{};
            CreateItem(TOOLKIT,100,&kit);CreateItem(testItem,95,&a);CreateItem(testItem,40,&b);
            if(!AutoPlaceObject(worker,&kit,FALSE)||!AutoPlaceObject(worker,&a,FALSE)||!AutoPlaceObject(peer,&b,FALSE))return false;
            worker->bMechanical=85;worker->bDexterity=85;
            std::ofstream(dir/"qa-repair-items")<<TOOLKIT<<' '<<testItem<<'\n';
            pendingSave=true;return true;
        }
        if(mode=="medical-qa"){
            // Explicit disposable QA baseline only. The real campaign
            // never creates this marker or supplies the QA launcher flag.
            // Wound a healthy original hired medic solely to prove the
            // other player's original doctor/patient strategic treatment.
            auto* doc=FindSoldierByProfileIDOnPlayerTeam(38);
            auto* patient=FindSoldierByProfileIDOnPlayerTeam(14);
            if(!doc||!patient||ownerSlot(38)!=1||ownerSlot(14)!=2||doc->sSector!=patient->sSector||
               doc->sSector.z!=0||doc->fBetweenSectors||patient->fBetweenSectors||
               doc->bLife!=doc->bLifeMax||patient->bLife!=patient->bLifeMax||patient->bLife<45||
               guiCurrentScreen!=MAP_SCREEN||!fInMapMode||gTacticalStatus.fEnemyInSector)return false;
            std::filesystem::rename(marker,dir/"qa-departure.used");
            patient->bLife-=12;patient->bBleeding=0;
            pendingSave=true;return true;
        }
        if(mode=="arrival-merc"){
            // Explicit QA-only original arrivals in controlled B13. The
            // real campaign must instead reach its own arrival events.
            auto* p=FindSoldierByProfileIDOnPlayerTeam(40);
            auto* q=FindSoldierByProfileIDOnPlayerTeam(41);
            if(!squadTracking||!creditTracking||!p||!q||p->bAssignment!=IN_TRANSIT||q->bAssignment!=IN_TRANSIT||
               ownerSlot(40)!=1||ownerSlot(41)!=2||GetCurrentBalance()!=39000||CoopMercBill(40)!=200||CoopMercBill(41)!=150||
               guiCurrentScreen!=MAP_SCREEN||!fInMapMode)return false;
            std::filesystem::rename(marker,dir/"qa-departure.used");
            g_merc_arrive_sector=SGPSector(13,2,0);
            UpdateAnyInTransitMercsWithGlobalArrivalSector();
            for(auto* merc:{p,q}){
                DeleteStrategicEvent(EVENT_DELAYED_HIRING_OF_MERC,merc->ubID);MercArrivesCallback(*merc);
            }
            pendingSave=true;return true;
        }
        if(mode=="arrival-aim"){
            // Explicit QA of the ORIGINAL arrival handler only; not a natural
            // campaign arrival. Use controlled B13 as the synthetic landing
            // sector and remove precisely this fixture's scheduled event.
            auto* p=FindSoldierByProfileIDOnPlayerTeam(1);
            if(!groupsTracking||!p||p->bAssignment!=IN_TRANSIT||ownerSlot(1)!=1||
               GetProfile(51).bMercStatus!=MERC_IS_DEAD||GetCurrentBalance()!=35335||
               guiCurrentScreen!=MAP_SCREEN||!fInMapMode)return false;
            std::filesystem::rename(marker,dir/"qa-departure.used");
            g_merc_arrive_sector=SGPSector(13,2,0);
            UpdateAnyInTransitMercsWithGlobalArrivalSector();
            DeleteStrategicEvent(EVENT_DELAYED_HIRING_OF_MERC,p->ubID);
            MercArrivesCallback(*p);
            pendingSave=true;return true;
        }
        const bool merc=mode=="merc";
        int profile=merc?40:1;
        auto* p=FindSoldierByProfileIDOnPlayerTeam(static_cast<ProfileID>(profile));
        if(!p||p->bLife<=0||p->ubWhatKindOfMercAmI!=(merc?MERC_TYPE__MERC:MERC_TYPE__AIM_MERC)||ownerSlot(profile)!=1||
           (merc?(GetProfile(51).bMercStatus==MERC_IS_DEAD||GetCurrentBalance()!=39000||CoopMercBill(40)!=200):
                 (GetProfile(51).bMercStatus!=MERC_IS_DEAD||GetCurrentBalance()!=35335))||
           guiCurrentScreen!=MAP_SCREEN||!fInMapMode)return false;
        std::filesystem::rename(marker,dir/"qa-departure.used");
        if(mode=="partial")p->bLife=p->bLifeMax/2; // synthetic injury, original refund
        StrategicRemoveMerc(*p);
        pendingSave=true;return true;
    }
    bool drainingMapQuote=false;
    uint32_t quoteWorld=0;
    Clock::time_point quoteStarted;
    // The original strategic arrival may pause on a talking merc. During a
    // cooperative pause the display loop is normally suppressed, which
    // otherwise prevents the original face/dialogue from releasing its OWN
    // lock. Permit only these original map UI frames, with clock stopped.
    // Never call UnLockPauseState or skip a modal/interactive dialogue.
    int drainOriginalMapQuote(bool fresh){
        if(!sectorEntryTracking)return 0;
        const bool quote=guiCurrentScreen==MAP_SCREEN&&fInMapMode&&PauseStateLocked()&&guiLockPauseStateLastReasonId==LOCK_PAUSE_MERC_TALKING;
        if(!quote&&!drainingMapQuote)return 0;
        if(!drainingMapQuote){drainingMapQuote=true;quoteWorld=GetWorldTotalSeconds();quoteStarted=Clock::now();}
        if(GetWorldTotalSeconds()!=quoteWorld||Clock::now()-quoteStarted>std::chrono::seconds(30)){
            std::ofstream(dir/"error")<<"original merc quote did not complete safely\n";requestGameExit();return 1;
        }
        PauseGame();StopTimeCompression();UpdateClock();
        if(!fresh||!allPresent){SDL_Delay(8);return 1;}
        if(!quote){drainingMapQuote=false;pendingSave=true;return 0;}
        pendingSave=true;publish("checkpoint-pending");
        SDL_Delay(8);return -1;
    }
    bool drainingAssignmentNotice=false;
    int lastStrategicNotice=0;
    uint32_t assignmentNoticeWorld=0;
    Clock::time_point assignmentNoticeStarted;
    // Original strategic updates use the informational Stop/Continue
    // box, including completed assignments or contract warnings. Select only Stop and
    // let the original panel release its own lock, then checkpoint and
    // require the existing cooperative clock pause/ack handshake.
    int drainOriginalAssignmentNotice(bool fresh){
        if(!clockTracking)return 0;
        const int reason=guiCurrentScreen==MAP_SCREEN&&fInMapMode?CoopStrategicUpdateNoticeReason():-1;
        const bool active=reason>=CONTRACT_FINISHED_FOR_UPDATE&&reason<=CONTRACT_EXPIRE_WARNING_REASON;
        if(!active&&!drainingAssignmentNotice)return 0;
        if(!drainingAssignmentNotice){drainingAssignmentNotice=true;assignmentNoticeWorld=GetWorldTotalSeconds();assignmentNoticeStarted=Clock::now();}
        PauseGame();StopTimeCompression();
        if(!fresh||!allPresent){
            assignmentNoticeStarted=Clock::now();publish("checkpoint-pending");UpdateClock();SDL_Delay(8);
            if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12))requestGameExit();
            return 1;
        }
        if(GetWorldTotalSeconds()!=assignmentNoticeWorld||Clock::now()-assignmentNoticeStarted>std::chrono::seconds(30)){
            std::ofstream(dir/"error")<<"original assignment notice did not complete safely\n";requestGameExit();return 1;
        }
        if(active&&CoopStopStrategicUpdateNotice()){lastStrategicNotice=reason;SLOGI("SC13 original strategic notice reason={}; Stop selected",reason);}
        PauseGame();StopTimeCompression();
        if(!fShowUpdateBox&&!PauseStateLocked()&&checkpoint()){
            // Bind the original Stop choice to the immutable checkpoint,
            // so the authority revokes strategic speed and marks it clean.
            const auto receipt=dir/("checkpoint-"+std::to_string(saveSeq)+".strategic-notice");
            auto temp=receipt;temp+=".tmp";
            std::ofstream out(temp);out<<"strategic-notice-1 "<<assignmentNoticeWorld<<' '<<lastStrategicNotice<<'\n';out.close();
            if(!out){std::ofstream(dir/"error")<<"original strategic notice receipt failed\n";requestGameExit();return 1;}
            std::filesystem::rename(temp,receipt);
            drainingAssignmentNotice=false;pendingSave=false;wasAllowed=false;arrivalHold=true;
            publish("native-hold");return 1;
        }
        pendingSave=true;publish("checkpoint-pending");UpdateClock();SDL_Delay(8);return -1;
    }
    // A natural strategic arrival can open its prebattle panel only after
    // an original map quote. Before the first original render, the panel
    // deliberately ignores input. Do not deadlock it by suppressing every
    // frame once the synchronized clock has stopped. No battle is entered
    // here: the original panel becomes ready and player consent is required.
    bool drainingPreBattle=false;
    uint32_t preBattleWorld=0;
    Clock::time_point preBattleStarted;
    int drainOriginalPreBattle(bool fresh){
        if(!battleEntryTracking)return 0;
        const bool preBattleLock=PauseStateLocked()&&(guiLockPauseStateLastReasonId==LOCK_PAUSE_PREBATTLE||guiLockPauseStateLastReasonId==LOCK_PAUSE_PREBATTLE_CURRENT_SQUAD);
        const bool awaitingOriginalPanel=gfPreBattleInterfaceActive?(!CoopPreBattleReady()&&gpBattleGroup&&gubPBSector.IsValid()):preBattleLock;
        const bool initializing=guiCurrentScreen==MAP_SCREEN&&fInMapMode&&awaitingOriginalPanel&&!IsAutoResolveActive()&&guiPendingScreen!=AUTORESOLVE_SCREEN;
        if(!initializing&&!drainingPreBattle)return 0;
        if(!drainingPreBattle){drainingPreBattle=true;preBattleWorld=GetWorldTotalSeconds();preBattleStarted=Clock::now();}
        if(GetWorldTotalSeconds()!=preBattleWorld){std::ofstream(dir/"error")<<"original prebattle preparation advanced the clock\n";requestGameExit();return 1;}
        PauseGame();StopTimeCompression();UpdateClock();pendingSave=true;
        if(!fresh||!allPresent){preBattleStarted=Clock::now();publish("checkpoint-pending");SDL_Delay(8);return 1;}
        if(!initializing){drainingPreBattle=false;return 0;}
        if(Clock::now()-preBattleStarted>std::chrono::seconds(30)){std::ofstream(dir/"error")<<"original prebattle preparation did not settle\n";requestGameExit();return 1;}
        publish("checkpoint-pending");SDL_Delay(8);return -1;
    }
    // The original first helicopter entry can announce a tactical encounter
    // before its own insertion/UI lock has completed. The host then revokes
    // strategic compression (correct), but suppressing every original frame
    // would deadlock the opening. Permit only this original transition with
    // all players present and the exact strategic world frozen; no unlock,
    // synthetic arrival, enemy movement or AP is injected by the bridge.
    bool drainingOpening=false;
    uint32_t openingWorld=0;
    Clock::time_point openingStarted;
    int drainOriginalOpening(bool fresh){
        if(!encounterTracking||!initiativeTracking)return 0;
        const bool heli=guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded&&(gfTacticalDoHeliRun||gfFirstHeliRun);
        if(!heli&&!drainingOpening)return 0;
        if(!drainingOpening){drainingOpening=true;openingWorld=GetWorldTotalSeconds();openingStarted=Clock::now();}
        if(GetWorldTotalSeconds()!=openingWorld||CoopGroupOwner::invalid){std::ofstream(dir/"error")<<"original opening transition diverged\n";requestGameExit();return 1;}
        PauseGame();StopTimeCompression();UpdateClock();pendingSave=true;
        if(!fresh||!allPresent){openingStarted=Clock::now();publish("checkpoint-pending");SDL_Delay(8);return 1;}
        if(Clock::now()-openingStarted>std::chrono::seconds(100)){std::ofstream(dir/"error")<<"original opening transition did not complete safely\n";requestGameExit();return 1;}
        if(!heli&&sceneMode()==2&&stablePlayerTurn()&&gTacticalStatus.ubAttackBusyCount==0&&!gfInTalkPanel&&!gfWaitingForTriggerTimer&&DialogueQueueIsEmptyAndNobodyIsTalking()&&CanGameBeSaved()&&
            (!PauseStateLocked()||(guiLockPauseStateLastReasonId!=LOCK_PAUSE_START_HELI&&guiLockPauseStateLastReasonId!=LOCK_PAUSE_LOCKUI_MODE))){
            drainingOpening=false;return 0;
        }
        publish("checkpoint-pending");SDL_Delay(8);return -1;
    }
    // Original scripted global narrative, including the first-battle
    // meanwhile. Never save the temporary NPC/map state or run the strategic
    // clock during the scene. The original engine controls all story effects.
    bool drainingMeanwhile=false;
    uint32_t meanwhileWorld=0;
    unsigned meanwhileId=0,meanwhileStableFrames=0;
    uint64_t narrativeViewRevision=0;size_t lastNarrativeLines=SIZE_MAX;
    bool writeNarrative(const std::filesystem::path& destination,bool live){
        if(CoopNarrativeJournal::invalid)return false;
        auto temp=destination;temp+=".tmp";std::ofstream out(temp);
        if(live)out<<"narrative-view-1 "<<++narrativeViewRevision<<' '<<saveSeq<<' ';else out<<"narrative-1 ";
        out<<meanwhileWorld<<' '<<meanwhileId<<' '<<CoopNarrativeJournal::lines.size()<<'\n';
        for(const auto& line:CoopNarrativeJournal::lines)out<<M0Probe::hex(line.speaker)<<' '<<M0Probe::hex(line.text)<<'\n';
        out.close();if(!out)return false;std::filesystem::rename(temp,destination);return true;
    }
    void publishNarrative(){if(!npcStoryTracking||!drainingMeanwhile||lastNarrativeLines==CoopNarrativeJournal::lines.size())return;if(!writeNarrative(dir/"narrative-view",true))throw std::runtime_error("Original narrative view failed");lastNarrativeLines=CoopNarrativeJournal::lines.size();}
    int meanwhileEntryScene=0;
    Clock::time_point meanwhileStarted;
    int drainOriginalMeanwhile(bool fresh){
        if(!clockTracking||!encounterTracking)return 0;
        const bool active=gfMeanwhileTryingToStart||gfInMeanwhile||AreReloadingFromMeanwhile()||CoopMeanwhileNoticeActive();
        if(!active&&!drainingMeanwhile)return 0;
        if(!drainingMeanwhile){drainingMeanwhile=true;meanwhileWorld=GetWorldTotalSeconds();meanwhileId=gCurrentMeanwhileDef.ubMeanwhileID;meanwhileStableFrames=0;if(npcStoryTracking)CoopNarrativeJournal::begin();lastNarrativeLines=SIZE_MAX;meanwhileEntryScene=meanwhileId==INTERROGATION?2:((guiCurrentScreen==MAP_SCREEN||(CoopMeanwhileNoticeActive()&&gMsgBox.uiExitScreen==MAP_SCREEN))?1:2);meanwhileStarted=Clock::now();SLOGI("SC13 original meanwhile beginning at {} returning to scene {}",meanwhileWorld,meanwhileEntryScene);}
        if(GetWorldTotalSeconds()!=meanwhileWorld){std::ofstream(dir/"error")<<"original meanwhile changed strategic time\n";requestGameExit();return 1;}
        PauseGame();StopTimeCompression();UpdateClock();pendingSave=true;
        if(!fresh||!allPresent){meanwhileStarted=Clock::now();publish("checkpoint-pending");SDL_Delay(8);return 1;}
        if(Clock::now()-meanwhileStarted>std::chrono::seconds(180)){std::ofstream(dir/"error")<<"original meanwhile did not complete safely\n";requestGameExit();return 1;}
        if(CoopAcknowledgeMeanwhileNotice())SLOGI("SC13 original first-view meanwhile notice acknowledged");
        const bool settled=!active&&!gfInMsgBox&&guiPendingScreen==NO_PENDING_SCREEN&&!ARE_IN_FADE_IN()&&!gfFadeOut&&!gfInTalkPanel&&
            !PauseStateLocked()&&DialogueQueueIsEmptyAndNobodyIsTalking()&&sceneMode()==meanwhileEntryScene&&
            (meanwhileEntryScene==1?guiCurrentScreen==MAP_SCREEN&&fInMapMode&&!fLeavingMapScreen:guiCurrentScreen==GAME_SCREEN&&gfWorldLoaded);
        if(!settled)meanwhileStableFrames=0;
        if(settled&&++meanwhileStableFrames>=12&&checkpoint()){
            if(npcStoryTracking&&!writeNarrative(dir/("checkpoint-"+std::to_string(saveSeq)+".narrative"),false)){std::ofstream(dir/"error")<<"Original narrative transcript failed\n";requestGameExit();return 1;}
            CoopNarrativeJournal::active=false;
            // Commit the original completed scene before ever granting a new
            // strategic run. The controller revokes the old permit just as
            // after an actual arrival; both users must choose speed again.
            const auto marker=dir/("checkpoint-"+std::to_string(saveSeq)+".meanwhile");auto temp=marker;temp+=".tmp";
            std::ofstream out(temp);out<<"meanwhile-1 "<<meanwhileWorld<<' '<<meanwhileId<<'\n';out.close();
            if(!out){std::ofstream(dir/"error")<<"original meanwhile receipt failed\n";requestGameExit();return 1;}
            std::filesystem::rename(temp,marker);
            drainingMeanwhile=false;pendingSave=false;arrivalHold=true;SLOGI("SC13 original meanwhile completed at {}",meanwhileWorld);publish("native-hold");return 1;
        }
        publish("checkpoint-pending");SDL_Delay(8);return -1;
    }
    bool tick() {
        if(dir.empty())return false;
        if(!lockAttempted) {
            lockAttempted=true;
            if(!acquireLease()){std::ofstream(dir/"error")<<"lease busy\n";requestGameExit();return true;}
            if(!loadProfiles()){std::ofstream(dir/"error")<<"invalid profile map\n";requestGameExit();return true;}
        }
        if(stage==0 && guiCurrentScreen==MAINMENU_SCREEN) {
            if(++frames<10)return false;
            LoadSavedGame("CoopSession");
            PauseGame();StopTimeCompression();
            SetPendingNewScreen(guiScreenToGotoAfterLoadingSavedGame);
            stage=1;frames=0;return false;
        }
        if(stage==0)return false;
        if(stage==1) {
            PauseGame();StopTimeCompression();
            if((guiCurrentScreen!=GAME_SCREEN&&(guiCurrentScreen!=MAP_SCREEN||!fInMapMode))||++frames<15)return false;
            financeTracking=std::getenv("SC13_SESSION_FINANCE")!=nullptr;
            if(financeTracking){
                std::ifstream in(dir/"finance-start");
                int32_t expected;std::string extra;
                if(!(in>>expected)||in>>extra||expected!=GetCurrentBalance()||!CoopFinanceJournal::begin(expected)){
                    std::ofstream(dir/"error")<<"finance checkpoint balance mismatch\n";requestGameExit();return true;
                }
            }
            recruitTracking=financeTracking&&std::getenv("SC13_SESSION_RECRUIT")!=nullptr;
            rosterTracking=recruitTracking&&std::getenv("SC13_SESSION_ROSTER")!=nullptr;
            lifecycleTracking=rosterTracking&&std::getenv("SC13_SESSION_LIFECYCLE")!=nullptr;
            groupsTracking=lifecycleTracking&&std::getenv("SC13_SESSION_GROUPS")!=nullptr;
            moveTracking=groupsTracking&&std::getenv("SC13_SESSION_MOVE")!=nullptr;
            vehicleTracking=moveTracking&&std::getenv("SC13_SESSION_VEHICLE_RESERVATION")!=nullptr;
            clockTracking=groupsTracking&&std::getenv("SC13_SESSION_CLOCK")!=nullptr;
            encounterTracking=clockTracking&&std::getenv("SC13_SESSION_ENCOUNTER_QUEUE")!=nullptr;
            battleEntryTracking=encounterTracking&&std::getenv("SC13_SESSION_BATTLE_ENTRY")!=nullptr;
            multiBattleTracking=battleEntryTracking&&std::getenv("SC13_SESSION_MULTI_ENTRY")!=nullptr;
            autoResolveTracking=multiBattleTracking&&std::getenv("SC13_SESSION_AUTORESOLVE")!=nullptr;
            dueTracking=autoResolveTracking&&std::getenv("SC13_SESSION_DUE")!=nullptr;
            initiativeTracking=multiBattleTracking&&std::getenv("SC13_SESSION_INITIATIVE")!=nullptr;
            inventoryTracking=groupsTracking&&std::getenv("SC13_SESSION_INVENTORY")!=nullptr;
            tradeTracking=inventoryTracking&&std::getenv("SC13_SESSION_TRADE")!=nullptr;
            squadTracking=moveTracking&&inventoryTracking&&std::getenv("SC13_SESSION_SQUADS")!=nullptr;
            multiTracking=inventoryTracking&&std::getenv("SC13_SESSION_MULTI")!=nullptr;
            doorViewTracking=multiTracking&&std::getenv("SC13_SESSION_DOOR_VIEW_PROOF")!=nullptr;
            roomViewTracking=doorViewTracking&&std::getenv("SC13_SESSION_ROOM_VIEW_PROOF")!=nullptr;
            groundViewTracking=roomViewTracking&&std::getenv("SC13_SESSION_VISIBLE_LOOT_PROOF")!=nullptr;
            const auto* containerViewFlag=std::getenv("SC13_SESSION_CONTAINER_VIEW_PROOF");
            containerViewTracking=groundViewTracking&&containerViewFlag&&std::string(containerViewFlag)=="1";
            const auto* containerActionFlag=std::getenv("SC13_SESSION_CONTAINER_ACTION_PROOF");
            containerActionTracking=containerViewTracking&&containerActionFlag&&std::string(containerActionFlag)=="1";
            motionTracking=multiTracking&&std::getenv("SC13_SESSION_MOTION")!=nullptr;
            lootTracking=motionTracking&&std::getenv("SC13_SESSION_LOOT")!=nullptr;
            const auto* pickupFlag=std::getenv("SC13_SESSION_CONTAINER_PICKUP_PROOF");
            containerPickupTracking=containerActionTracking&&lootTracking&&financeTracking&&pickupFlag&&std::string(pickupFlag)=="1";
            const auto* combatPickupFlag=std::getenv("SC13_SESSION_CONTAINER_COMBAT_PICKUP_PROOF");
            containerCombatPickupTracking=containerPickupTracking&&initiativeTracking&&combatPickupFlag&&std::string(combatPickupFlag)=="1";
            moneyTracking=lootTracking&&financeTracking&&std::getenv("SC13_SESSION_MONEY")!=nullptr;
            sectorTracking=multiTracking&&std::getenv("SC13_SESSION_SECTOR")!=nullptr;
            combatActionsTracking=initiativeTracking&&motionTracking&&sectorTracking&&std::getenv("SC13_SESSION_COMBAT_ACTIONS")!=nullptr;
            roofTracking=false;
            doorActionTracking=combatActionsTracking&&doorViewTracking&&std::getenv("SC13_SESSION_DOOR_ACTION_PROOF")!=nullptr;
            realtimeWaitTracking=combatActionsTracking&&std::getenv("SC13_SESSION_REALTIME_WAIT_PROOF")!=nullptr;
            gameAimTracking=combatActionsTracking&&std::getenv("SC13_SESSION_GAME_AIM_PROOF")!=nullptr;
            aidTracking=combatActionsTracking&&lifecycleTracking&&std::getenv("SC13_SESSION_AID_PROOF")!=nullptr;
            roofTracking=aidTracking&&multiTracking&&std::getenv("SC13_SESSION_ROOF_PROOF")!=nullptr;
            pathStopTracking=aidTracking&&std::getenv("SC13_SESSION_PATH_STOP_PROOF")!=nullptr;
            stealthTracking=aidTracking&&std::getenv("SC13_SESSION_STEALTH_PROOF")!=nullptr;
            realtimeAidTracking=aidTracking&&std::getenv("SC13_SESSION_REALTIME_AID_PROOF")!=nullptr;
            withdrawalTracking=combatActionsTracking&&lifecycleTracking&&moveTracking&&std::getenv("SC13_SESSION_WITHDRAWAL_PROOF")!=nullptr;
            finalWithdrawalTracking=withdrawalTracking&&std::getenv("SC13_SESSION_FINAL_WITHDRAWAL_PROOF")!=nullptr;
            if(aidTracking)CoopAidJournal::begin();
            sectorEntryTracking=sectorTracking&&inventoryTracking&&std::getenv("SC13_SESSION_SECTOR_ENTRY")!=nullptr;
            npcTracking=sectorTracking&&inventoryTracking&&motionTracking&&lifecycleTracking&&std::getenv("SC13_SESSION_NPC_PROOF")!=nullptr;
            undergroundTracking=sectorEntryTracking&&motionTracking&&lifecycleTracking&&std::getenv("SC13_SESSION_UNDERGROUND_PROOF")!=nullptr;
            realtimeNpcTracking=npcTracking&&combatActionsTracking&&std::getenv("SC13_SESSION_REALTIME_NPC_PROOF")!=nullptr;
            npcStoryTracking=npcTracking&&undergroundTracking&&std::getenv("SC13_SESSION_NPC_STORY_PROOF")!=nullptr;CoopNpcStory::enabled=npcStoryTracking;
            militiaTracking=recruitTracking&&std::getenv("SC13_SESSION_MILITIA")!=nullptr;
            creditTracking=recruitTracking&&std::getenv("SC13_SESSION_CREDIT")!=nullptr;
            if(npcStoryTracking&&groupsTracking&&std::getenv("SC13_SESSION_RPC_PROOF"))CoopRpcOwner::begin();
            if(CoopRpcOwner::enabled&&financeTracking&&clockTracking&&encounterTracking&&std::getenv("SC13_SESSION_RPC_PAYROLL")){
                CoopRpcOwner::payroll=true;CoopRpcBudget::session.enabled=true;
            }
            if((recruitTracking&&!loadRecruits())||(creditTracking&&!loadCredit())||!loadRpcOwners()||(recruitTracking&&!verifyRecruits())){
                std::ofstream(dir/"error")<<"recruit checkpoint ownership mismatch\n";requestGameExit();return true;
            }
            if(lifecycleTracking){CoopDepartureJournal::begin();lastConfirmedDeaths=confirmedDeaths();}
            if(groupsTracking){
                CoopGroupOwner::begin();
                CoopNoiseJournal::reset();
                for(size_t i=0;i<ownProfiles.size();++i)CoopGroupOwner::assign(ownProfiles[i],int(i+1));
                for(const auto& r:recruits)CoopGroupOwner::assign(r.profile,r.slot);
                for(const auto& r:creditOwners)if(r.controlled)CoopGroupOwner::assign(r.profile,r.slot);
                for(const auto& r:CoopRpcOwner::owners)CoopGroupOwner::assign(r.profile,r.slot);
                if(!verifyGroups()){std::ofstream(dir/"error")<<"mixed owner group on load\n";requestGameExit();return true;}
            }
            if(!loadTurns()){std::ofstream(dir/"error")<<"initiative checkpoint mismatch\n";requestGameExit();return true;}
            if(std::getenv("SC13_SESSION_QA_SECTOR_CAPSULE")){
                std::ofstream scope(dir/"scope-initial");
                if(!qaGlobalScope(scope)){std::ofstream(dir/"error")<<"discarded initial scope QA failed\n";requestGameExit();return true;}
            }
            stage=2;
        }
        if(CoopNpcStory::scope.invalid){std::ofstream(dir/"error")<<"unowned original scripted NPC transition\n";requestGameExit();return true;}
        readPermit();
        if(CoopRpcBudget::session.enabled){
            if(CoopRpcBudget::session.invalid){std::ofstream(dir/"error")<<"invalid original RPC payroll budget\n";requestGameExit();return true;}
            // The server must acknowledge the newest native save and
            // refresh the committed private wallet before another engine tick.
            if(!CoopRpcBudget::session.synced(saveSeq)){
                wasAllowed=false;appliedCompression=TIME_COMPRESS_X0;PauseGame();StopTimeCompression();publish("native-hold");UpdateClock();SDL_Delay(8);
                if(Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12))requestGameExit();
                return true;
            }
        }
        // A real original death or departure requests a safe checkpoint even
        // if players have not changed their speed. Never force a save during
        // a native transition; checkpoint() waits for the original gate.
        if(lifecycleTracking&&(confirmedDeaths()!=lastConfirmedDeaths||!CoopDepartureJournal::rows.empty()))pendingSave=true;
        if(groupsTracking&&(!CoopGroupOwner::arrivals.empty()||CoopGroupOwner::invalid))pendingSave=true;
        const bool fresh=lastPermit!=Clock::time_point::min()&&Clock::now()-lastPermit<std::chrono::milliseconds(1500)&&utcMillis()<permitDeadline;
        const bool allowed=permitted&&fresh;
        if(exitTransition)return tickExitGrid(fresh)>0;
        if(npcAction)return tickNpc(fresh)>0;
        if(turnAction)return tickTurnAction(fresh)>0;
        const auto meanwhile=drainOriginalMeanwhile(fresh);if(meanwhile!=0)return meanwhile>0;
        const auto assignmentNotice=drainOriginalAssignmentNotice(fresh);if(assignmentNotice!=0)return assignmentNotice>0;
        if(battleEntry)return tickBattleEntry(fresh)>0;
        if(dueTransition)return tickDueTransition(fresh)>0;
        if(motion)return tickMotion(fresh);
        if(sectorTransition)return tickSectorTransition(fresh);
        // The original arrival has stopped strategic movement. Hold the
        // engine at the now durable safe checkpoint until the host revokes
        // the old permit and players expressly choose the next action.
        if(arrivalHold){
            // A transient expired permit (or a previous run=0) cannot
            // release an original transition before the host durably commits
            // its exact checkpoint and sends an explicit fresh pause receipt.
            const bool awaitingAck=clockTracking&&encounterTracking&&(!fresh||permitted||permitAckSave!=saveSeq);
            if(allowed||awaitingAck){
                if(!fresh&&Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){requestGameExit();return true;}
                PauseGame();StopTimeCompression();publish("native-hold");UpdateClock();SDL_Delay(8);return true;
            }
            arrivalHold=false;wasAllowed=false;
        }
        if(!allowed) {
            if(wasAllowed)pendingSave=true;
            wasAllowed=false;appliedCompression=TIME_COMPRESS_X0;
            PauseGame();StopTimeCompression();
            const auto opening=drainOriginalOpening(fresh);
            if(opening!=0)return opening>0;
            const auto dialogue=drainOriginalMapQuote(fresh);
            if(dialogue!=0)return dialogue>0;
            const auto prebattle=drainOriginalPreBattle(fresh);
            if(prebattle!=0)return prebattle>0;
            if(pendingSave&&checkpoint())pendingSave=false;
            if(startDueTransition(fresh))return tickDueTransition(fresh)>0;
            if(startQAInitiative(fresh))return tickTurnAction(fresh)>0;
            if(startQAAid(fresh))return tickTurnAction(fresh)>0;
            if(startQAFinalWithdrawal(fresh))return tickTurnAction(fresh)>0;
            if(startQANpc(fresh))return tickTurnAction(fresh)>0;
            if(startQAPayroll(fresh))return true;
            if(qaContainerGrid(fresh))return true;
            if(startQADoorView(fresh))return true;
            if(startQAVehicle(fresh))return true;
            if(startQAExitGrid(fresh))return tickTurnAction(fresh)>0;
            if(qaReplayLocalProfile(fresh)||qaMapSnapshot(fresh)||qaReplayMapFiles(fresh)||qaReplayActorPlacement(fresh))return true;
            if(!command(fresh))return true;
            if(exitTransition)return tickExitGrid(fresh)>0;
            if(npcAction)return tickNpc(fresh)>0;
            if(turnAction)return tickTurnAction(fresh)>0;
            if(battleEntry)return tickBattleEntry(fresh)>0;
            if(motion)return tickMotion(fresh);
            if(!sectorCommand(fresh))return true;
            if(sectorTransition)return tickSectorTransition(fresh);
            if(!hire(fresh)||!contract(fresh)||!militia(fresh)||!credit(fresh)||!moveGroup(fresh)||!tradeItem(fresh)||!assignSquad(fresh))return true;
            publish(pendingSave?"checkpoint-pending":"paused");
            // A dead parent cannot leave a permanent native process. The
            // last verified checkpoint survives; never force an unsafe save.
            if(Clock::now()-(lastPermit==Clock::time_point::min()?created:lastPermit)>std::chrono::seconds(12)){
                requestGameExit();return true;
            }
            // Refresh the native clock's wall-time baseline while paused.
            UpdateClock();
            SDL_Delay(8);
            return true;
        }
        if(!wasAllowed) {
            lastStrategicNotice=0;
            wasAllowed=true;
            if(!fixtureDeparture()){
                std::ofstream(dir/"error")<<"invalid QA departure fixture\n";requestGameExit();return true;
            }
            UnPauseGame();
            // The first strategic compression triggers original arrival and
            // can tear down the map screen. Never invoke StartTimeCompression
            // again on the now-invalid panel, or force a native pause lock.
            if(guiCurrentScreen==MAP_SCREEN&&fInMapMode&&AllowedToTimeCompress()){
                SetGameTimeCompressionLevel(requestedCompression);appliedCompression=requestedCompression;
            }
        }else if(clockTracking&&requestedCompression!=appliedCompression&&guiCurrentScreen==MAP_SCREEN&&fInMapMode&&
                 !GamePaused()&&IsTimeBeingCompressed()&&AllowedToTimeCompress()){
            // A changed minimum only adjusts an already running ORIGINAL
            // strategic clock; never force through an encounter/dialogue hold.
            SetGameTimeCompressionLevel(requestedCompression);appliedCompression=requestedCompression;
        }
        // If a disconnect occurred mid-transition, allow normal progress
        // only after the group has returned and save at the next safe point.
        if(pendingSave&&checkpoint())pendingSave=false;
        if(arrivalHold||!CoopRpcBudget::session.synced(saveSeq)){PauseGame();StopTimeCompression();publish("native-hold");UpdateClock();SDL_Delay(8);return true;}
        publish(GamePaused()?"native-hold":"running");
        return false;
    }
};
bool coopSessionTick() {
    static CoopSessionProof worker{std::getenv("SC13_SESSION_DIR")?std::getenv("SC13_SESSION_DIR"):""};
    return worker.tick();
}
}
