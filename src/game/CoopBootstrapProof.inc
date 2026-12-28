// Isolated local proof, never a production network command surface.
// A fresh original game, no seed save; validate the entire private draft batch
// before invoking the same original IMP questionnaire and confirmation pipeline.
#include "CharProfile.h"
#include "CoopFinanceJournal.h"
#include "Mercs_No_Account.h"
#include "Game_Init.h"
#include "IMP_Confirm.h"
#include "IMP_Personality_Quiz.h"
#include "IMP_Portraits.h"
#include "IMP_Text_System.h"
#include "VObject.h"
#include "HImage.h"
#include "SGPFile.h"
#include <cstring>
#include "LaptopSave.h"
#include "GamePolicy.h"
#include "ContentManager.h"
#include <iomanip>
#include <array>
#include <cctype>

namespace {
struct CoopDraft {
    int slot{}, male{}, portrait{}, voice{};
    std::string full,nick;
    std::array<int,10> stats{};
    std::array<INT32,16> answers{};
};
bool safeProofName(const std::string& value,size_t max) {
    if(value.empty()||value.front()==' '||value.back()==' ') return false;
    try {
        const auto cp=ST::string(value.c_str()).to_utf32();
        if(cp.size()==0||cp.size()>max)return false;
        for(size_t i=0;i<cp.size();++i) {
            const auto c=cp[i];
            if(!((c>='A'&&c<='Z')||(c>='a'&&c<='z')||(c>='0'&&c<='9')||c==' '||c=='-'||
                (c>=0x00c0&&c<=0x00d6)||(c>=0x00d8&&c<=0x00f6)||(c>=0x00f8&&c<=0x017f)))return false;
        }
        return true;
    } catch(...) {return false;}
}
bool readDraft(std::istream& in,CoopDraft& d) {
    if(!(in>>d.slot>>std::quoted(d.full)>>std::quoted(d.nick)>>d.male>>d.portrait>>d.voice)) return false;
    for(auto& stat:d.stats) if(!(in>>stat)) return false;
    for(auto& answer:d.answers) if(!(in>>answer)) return false;
    return true;
}
bool validateDraft(const CoopDraft& d,int expected) {
    if(d.slot!=expected || !safeProofName(d.full,29)||!safeProofName(d.nick,8)||(d.male!=0&&d.male!=1) ||
       d.portrait<0||d.portrait>=GetNumberOfIMPPortraits(d.male)||d.voice<0||d.voice>=GetNumberOfIMPVoices(d.male)) return false;
    const auto* policy=GCM->getGamePolicy();
    if(policy->imp_pick_skills_directly) return false; // this proof uses the vanilla quiz
    const int low=policy->imp_attribute_min, high=policy->imp_attribute_max;
    int total=0;
    for(size_t i=0;i<d.stats.size();++i) {
        const int stat=d.stats[i];
        if(i>=6 && stat==0) total+=low-policy->imp_attribute_zero_bonus;
        else if(stat>=low&&stat<=high) total+=stat;
        else return false;
    }
    if(total>550+policy->imp_attribute_bonus) return false;
    static constexpr int limits[]={6,4,4,5,4,5,4,4,4,4,5,8,4,4,4,4};
    for(size_t i=0;i<d.answers.size();++i) if(d.answers[i]<0||d.answers[i]>=limits[i]) return false;
    return true;
}
bool createDraft(const CoopDraft& d,ProfileID& profile) {
    if(!CanCreateAnotherIMPCharacter()||GetCurrentBalance()<COST_OF_PROFILE) return false;
    fLoadingCharacterForPreviousImpProfile=FALSE;
    pFullName=ST::string(d.full.c_str());pNickName=ST::string(d.nick.c_str());
    fCharacterIsMale=d.male;
    iPortraitNumber=GetIMPPortraitIndex(d.male,d.portrait);
    LaptopSaveInfo.iVoiceId=GetIMPVoiceIndex(d.male,d.voice);
    iHealth=d.stats[0];iAgility=d.stats[1];iDexterity=d.stats[2];iStrength=d.stats[3];iWisdom=d.stats[4];iLeadership=d.stats[5];
    iMarksmanship=d.stats[6];iMedical=d.stats[7];iMechanical=d.stats[8];iExplosives=d.stats[9];
    if(!CompileIMPQuizChoices(d.answers.data(),d.answers.size())) return false;
    CreateACharacterFromPlayerEnteredStats();
    profile=ConfirmCompiledIMPCharacter();
    return profile!=NO_PROFILE;
}
// Export only the private, local data set's IMP creation material. The same
// selector and original text offset logic are used by the game. No assets
// are embedded in source, and nothing here serves files over the network.
std::string schemaHex(const ST::string& value) {
    static constexpr char hex[]="0123456789abcdef";
    std::string result;
    for(size_t i=0;i<value.size();++i) {
        const auto c=static_cast<unsigned char>(value[i]);
        result+=hex[c>>4];result+=hex[c&15];
    }
    return result;
}
// The original samples are usually IMA ADPCM in WAV containers. Decode with
// the same SDL library the engine uses, producing browser-compatible PCM.
bool saveVoicePCM(const std::vector<uint8_t>& data,const std::filesystem::path& path) {
    SDL_AudioSpec spec{};
    Uint8* decoded=nullptr;Uint32 size=0;
    auto* io=SDL_IOFromConstMem(data.data(),data.size());
    if(!io||!SDL_LoadWAV_IO(io,true,&spec,&decoded,&size))return false;
    std::unique_ptr<Uint8,decltype(&SDL_free)> input(decoded,SDL_free);
    if(spec.channels<1||spec.channels>2||spec.freq<8000||spec.freq>48000||size>4*1024*1024)return false;
    SDL_AudioSpec target{SDL_AUDIO_S16LE,spec.channels,spec.freq};
    Uint8* converted=nullptr;int length=0;
    if(!SDL_ConvertAudioSamples(&spec,decoded,size,&target,&converted,&length))return false;
    std::unique_ptr<Uint8,decltype(&SDL_free)> pcm(converted,SDL_free);
    if(length<=0||length>2*1024*1024||length%(spec.channels*2))return false;
    std::ofstream out(path,std::ios::binary);
    auto little=[&](uint32_t n,int bytes){for(int i=0;i<bytes;++i)out.put(char((n>>(8*i))&255));};
    out.write("RIFF",4);little(36+length,4);out.write("WAVEfmt ",8);little(16,4);
    little(1,2);little(spec.channels,2);little(spec.freq,4);little(spec.freq*spec.channels*2,4);
    little(spec.channels*2,2);little(16,2);out.write("data",4);little(length,4);
    out.write(reinterpret_cast<const char*>(pcm.get()),length);
    return bool(out);
}
bool exportIMPSchema(const std::filesystem::path& dir) {
    try {
        const auto* policy=GCM->getGamePolicy();
        if(policy->imp_pick_skills_directly)return false;
        std::ofstream out(dir/"schema");
        out<<"POLICY "<<int(policy->imp_attribute_min)<<' '<<int(policy->imp_attribute_max)<<' '
           <<int(policy->imp_attribute_zero_bonus)<<' '<<int(policy->imp_attribute_bonus)<<' '<<int(COST_OF_PROFILE)<<'\n';
        for(int male=0;male<=1;++male) {
            const int np=GetNumberOfIMPPortraits(male),nv=GetNumberOfIMPVoices(male);
            if(np<1||np>16||nv<1||nv>16)return false;
            out<<"OPTIONS "<<male<<' '<<np<<' '<<nv<<'\n';
            for(int q=0;q<16;++q) {
                const auto records=ReadIMPQuestionRecords(q,male);
                if(records.empty())return false;
                out<<"QUESTION "<<male<<' '<<q<<' '<<records.size();
                for(const auto& record:records)out<<' '<<schemaHex(record);
                out<<'\n';
            }
            for(int n=0;n<np;++n) {
                const auto i=GetIMPPortraitIndex(male,n);
                const auto name=ST::format(FACESDIR "/bigfaces/{}.sti",GetIMPPortraits()[i].face);
                CAutoSGPVObject obj(AddVideoObjectFromFile(name.c_str()));
                const auto& r=obj->SubregionProperties(0);
                if(!r.usWidth||!r.usHeight||r.usWidth>256||r.usHeight>256)return false;
                SGPVSurface image(r.usWidth,r.usHeight,16);
                image.Fill(0);
                BltVideoObject(&image,obj.get(),0,-r.sOffsetX,-r.sOffsetY);
                const auto path=dir/ST::format("portrait-{}-{}.bmp",male,n).to_std_string();
                if(!SDL_SaveBMP(const_cast<SDL_Surface*>(&image.GetSDLSurface()),path.c_str()))return false;
            }
            for(int n=0;n<nv;++n) {
                const auto i=GetIMPVoiceIndex(male,n);
                const auto name=ST::format(SPEECHDIR "/{03d}_001.wav",GetIMPVoices()[i].profile);
                std::unique_ptr<SGPFile> file(GCM->openGameResForReading(name));
                if(file->size()<12||file->size()>2*1024*1024)return false;
                auto data=file->readToEnd();
                if(std::memcmp(data.data(),"RIFF",4)!=0||std::memcmp(data.data()+8,"WAVE",4)!=0)return false;
                const auto path=dir/ST::format("voice-{}-{}.wav",male,n).to_std_string();
                if(!saveVoicePCM(data,path))return false;
            }
        }
        out.close();return bool(out);
    } catch(...) {return false;}
}
bool coopBootstrapTick() {
    const auto* root=std::getenv("SC13_BOOTSTRAP_PROOF_DIR");
    if(!root) return false;
    static int stage=0,frames=0;
    const std::filesystem::path dir(root);
    auto finish=[&](const char* name,const std::string& output){
        std::ofstream out(dir/name);out<<output;out.close();requestGameExit();return true;
    };
    const bool reload=std::getenv("SC13_BOOTSTRAP_RELOAD")!=nullptr;
    if(stage==0 && guiCurrentScreen==MAINMENU_SCREEN) {
        if(++frames<10)return false;
        if(std::getenv("SC13_BOOTSTRAP_SCHEMA")) {
            const bool ok=exportIMPSchema(dir);
            return finish(ok?"schema-ready":"error",ok?"ok\n":"schema export failed\n");
        }
        if(reload) {
            LoadSavedGame("CoopInitial");
            SetPendingNewScreen(guiScreenToGotoAfterLoadingSavedGame);
        } else {
            auto* policy=const_cast<GamePolicy*>(GCM->getGamePolicy());
            policy->imp_max_characters=2;
            InitNewGame();
        }
        stage=1;frames=0;return false;
    }
    if(stage!=1||(!reload&&guiCurrentScreen!=LAPTOP_SCREEN)||(reload&&guiCurrentScreen!=MAP_SCREEN)) return false;
    if(++frames<15)return false;
    std::array<CoopDraft,2> drafts;
    std::ifstream in(dir/"drafts");
    for(size_t i=0;i<drafts.size();++i)
        if(!readDraft(in,drafts[i])||!validateDraft(drafts[i],i+1)) return finish("rejected","invalid draft batch\n");
    std::string extra;
    if(in>>extra || drafts[0].nick==drafts[1].nick) return finish("rejected","invalid draft batch\n");
    std::ostringstream result;
    if(!reload) {
        const bool m2Economy=std::getenv("SC13_M2_INITIAL_ECONOMY")!=nullptr;
        if(GetNumberOfIMPCharactersCreated()!=0||GetCurrentBalance()<(m2Economy?COST_OF_PROFILE:2*COST_OF_PROFILE))
            return finish("error","not fresh or insufficient balance\n");
        // M2 opt-in: fund only the additional IMP, not another campaign.
        // The ordinary IMP confirmation still performs each original debit.
        if(m2Economy) {
            const auto base=GetCurrentBalance();
            const auto extraCost=static_cast<INT32>(drafts.size()-1)*COST_OF_PROFILE;
            if(base<COST_OF_PROFILE||base>INT32_MAX-extraCost)
                return finish("error","invalid initial economy\n");
            if(!CoopFinanceJournal::begin(base))return finish("error","finance journal initialization failed\n");
            AddTransactionToPlayersBook(ANONYMOUS_DEPOSIT,0,GetWorldTotalMin(),extraCost);
            std::ofstream economy(dir/"initial-economy");
            economy<<base<<' '<<COST_OF_PROFILE<<' '<<GetCurrentBalance()<<'\n';
            economy.close();
            if(!economy)return finish("error","initial economy export failed\n");
        }
        result<<"initial_balance="<<GetCurrentBalance()<<'\n';
        for(const auto& draft:drafts) {
            ProfileID profile=NO_PROFILE;
            if(!createDraft(draft,profile))return finish("error","creation failed\n");
            result<<"slot="<<draft.slot<<" profile="<<int(profile)<<'\n';
        }
        guiPreviousOptionScreen=MAP_SCREEN;
        if(!SaveGame("CoopInitial","Private cooperative bootstrap QA"))return finish("error","save failed\n");
        if(m2Economy&&!CoopFinanceJournal::publish(dir/"initial-finance.journal",GetCurrentBalance()))
            return finish("error","finance journal export failed\n");
        if(m2Economy&&std::getenv("SC13_BOOTSTRAP_MERC_STATE")){
            std::ofstream out(dir/"credit-start");
            out<<int(LaptopSaveInfo.gubPlayersMercAccountStatus)<<' '<<int(CoopMercSiteAvailable())<<'\n';out.close();
            if(!out)return finish("error","credit bootstrap export failed\n");
        }
    }
    result<<"count="<<int(GetNumberOfIMPCharactersCreated())<<" balance="<<GetCurrentBalance()<<" daymin="<<GetWorldTotalMin()<<'\n';
    CFOR_EACH_IN_TEAM(s,OUR_TEAM) {
        const auto& p=gMercProfiles[s->ubProfile];
        result<<int(s->ubProfile)<<' '<<p.zNickname.c_str()<<' '<<int(p.bAgility)<<' '<<int(s->bAssignment)<<' '<<int(p.ubFaceIndex)<<' '<<int(p.ubVoiceId)<<' '<<int(p.bPersonalityTrait)<<' '<<int(p.bAttitude)<<'\n';
    }
    if(std::getenv("SC13_BOOTSTRAP_QA_TRAITS")){
        // Read-only QA record of the result of original IMP creation, never
        // changes an attribute or trait and never reaches the normal client.
        std::ofstream traits(dir/"qa-imp-traits");
        CFOR_EACH_IN_TEAM(s,OUR_TEAM){
            const auto& p=GetProfile(s->ubProfile);
            traits<<int(s->ubProfile)<<' '<<int(p.bLifeMax)<<' '<<int(p.bAgility)<<' '<<int(p.bDexterity)<<' '<<int(p.bStrength)<<' '
                <<int(p.bWisdom)<<' '<<int(p.bLeadership)<<' '<<int(p.bMarksmanship)<<' '<<int(p.bMedical)<<' '<<int(p.bMechanical)<<' '<<int(p.bExplosive)<<' '
                <<int(p.bSkillTrait==STEALTHY&&p.bSkillTrait2==STEALTHY)<<' '<<int(p.bSkillTrait==NIGHTOPS&&p.bSkillTrait2==NIGHTOPS)<<'\n';
        }
        traits.close();if(!traits)return finish("error","QA original IMP traits export failed\n");
    }
    return finish("result",result.str());
}
}
