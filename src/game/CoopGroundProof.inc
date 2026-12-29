    // Private ground-object journal. The client never sees this whole
    // snapshot; only the existing visibility-filtered tactical projection.
    uint64_t groundRevision=0,groundSave=UINT64_MAX,groundRoster=0;
    std::string lastGround;
    std::string groundRows(int skip=-1) const {
        std::ostringstream out;
        if(!safeTacticalMotion()&&!(containerCombatPickupTracking&&safeContainerPickupScene()))return "none\n";
        for(size_t i=0;i<gWorldItems.size();++i){
            const auto& g=gWorldItems[i];
            if(!g.fExists||int(i)==skip)continue;
            out<<i<<' '<<g.sGridNo<<' '<<int(g.ubLevel)<<' '<<g.o.usItem<<' '<<int(g.o.ubNumberOfObjects)<<' '<<int(g.o.bStatus[0])<<' '
               <<int(g.bVisible)<<' '<<g.usFlags<<' '<<int(g.bRenderZHeightAboveLevel)<<' '<<int(g.ubNonExistChance)<<' '<<inventoryFingerprint(g.o);
            if(moneyTracking)out<<' '<<(g.o.usItem==MONEY?g.o.uiMoneyAmount:0);
            out<<'\n';
        }
        return out.str();
    }
    void publishGround() {
        if(!lootTracking)return;
        const auto data=groundRows();
        if(groundSave==saveSeq&&groundRoster==rosterRevision&&lastGround==data)return;
        auto temp=dir/"ground.tmp";
        std::ofstream out(temp);out<<(moneyTracking?"ground-2 ":"ground-1 ")<<++groundRevision<<' '<<saveSeq<<' '<<rosterRevision<<'\n'<<data;out.close();
        if(!out)throw std::runtime_error("ground snapshot failed");
        std::filesystem::rename(temp,dir/"ground");lastGround=data;groundSave=saveSeq;groundRoster=rosterRevision;
    }
    bool writeGroundCheckpoint(const std::filesystem::path& path,uint64_t serial) const {
        if(!lootTracking)return true;
        try{
            auto temp=path;temp+=".tmp";
            std::ofstream out(temp);out<<(moneyTracking?"ground-2 1 ":"ground-1 1 ")<<serial<<" 1\n"<<groundRows();out.close();
            if(!out)return false;
            std::filesystem::rename(temp,path);return true;
        }catch(...){return false;}
    }
    bool lootObject(const OBJECTTYPE& object){
        if(!object.usItem||!object.ubNumberOfObjects||object.bTrap!=0||(object.fFlags&OBJECT_ARMED_BOMB))return false;
        const auto* item=GCM->getItem(object.usItem);
        if(item->isMoney())return moneyTracking&&object.usItem==MONEY&&object.ubNumberOfObjects==1&&object.uiMoneyAmount>0&&object.uiMoneyAmount<=INT32_MAX;
        return !item->isKey();
    }
    // Real original item-pool and pocket operations, safe noncombat proof.
    // 0=refused without mutation, 1=completed, -1=abort uncommitted worker.
    int groundCommand(SOLDIERTYPE& s,const std::string& action,int pocket,int id,uint64_t invRev,uint64_t grdRev,const std::string& token){
        if(!lootTracking||!safeTacticalMotion()||pocket<BIGPOCK1POS||pocket>SMALLPOCK8POS||
           invRev!=inventoryRevision||grdRev!=groundRevision||groundSave!=saveSeq||groundRoster!=rosterRevision||
           lastInventorySave!=saveSeq||lastInventoryRoster!=rosterRevision)return 0;
        auto& inv=s.inv[pocket];
        const auto money=GetCurrentBalance();const auto time=GetWorldTotalSeconds();const auto roster=rosterRows(false);
        const auto others=inventoryRows(s.ubProfile,pocket);
        if(action=="deposit"){
            if(!moneyTracking||id!=-1||inv.usItem!=MONEY||!lootObject(inv)||inventoryFingerprint(inv)!=token||
               uint64_t(money)+inv.uiMoneyAmount>INT32_MAX)return 0;
            const auto priorGround=groundRows();const auto amount=inv.uiMoneyAmount;OBJECTTYPE carried{};
            if(!RemoveObjectFromSlot(&s,pocket,&carried)||carried.usItem!=MONEY||carried.uiMoneyAmount!=amount||inv.usItem||inv.ubNumberOfObjects)return -1;
            DepositMercMoney(s.ubProfile,amount);
            if(GetCurrentBalance()!=money+int32_t(amount)||GetWorldTotalSeconds()!=time||rosterRows(false)!=roster||
               inventoryRows(s.ubProfile,pocket)!=others||groundRows()!=priorGround||!checkpoint())return -1;
            return 1;
        }else if(action=="drop"){
            if(id!=-1||!lootObject(inv)||inventoryFingerprint(inv)!=token)return 0;
            const auto before=groundRows();std::array<uint8_t,sizeof(OBJECTTYPE)> bytes{},after{};
            DataWriter writer(bytes.data());InjectObject(writer,&inv);OBJECTTYPE carried{};
            if(!RemoveObjectFromSlot(&s,pocket,&carried))return -1;
            const auto index=AddItemToPool(s.sGridNo,&carried,VISIBLE,s.bLevel,0,-1);
            if(index<0||size_t(index)>=gWorldItems.size())return -1;
            const auto& actual=gWorldItems[index];DataWriter check(after.data());InjectObject(check,&actual.o);
            if(!actual.fExists||actual.sGridNo!=s.sGridNo||actual.ubLevel!=s.bLevel||actual.bVisible!=VISIBLE||
               (actual.usFlags&(WORLD_ITEM_DONTRENDER|WORLD_ITEM_ARMED_BOMB))||inv.usItem||inv.ubNumberOfObjects||bytes!=after||groundRows(index)!=before)return -1;
        }else if(action=="pickup"){
            if(id<0||size_t(id)>=gWorldItems.size()||inv.usItem||inv.ubNumberOfObjects)return 0;
            auto& g=gWorldItems[id];
            if(!g.fExists||g.sGridNo!=s.sGridNo||g.ubLevel!=s.bLevel||g.bVisible!=VISIBLE||
               (g.usFlags&(WORLD_ITEM_DONTRENDER|WORLD_ITEM_ARMED_BOMB))||!lootObject(g.o)||inventoryFingerprint(g.o)!=token||
               !CanItemFitInPosition(&s,&g.o,pocket,FALSE)||(g.o.usItem==MONEY&&g.o.uiMoneyAmount>MoneySlotLimit(pocket))||g.o.ubNumberOfObjects>std::max<int>(1,ItemSlotLimit(g.o.usItem,pocket)))return 0;
            const auto before=groundRows(id);std::array<uint8_t,sizeof(OBJECTTYPE)> bytes{},after{};
            DataWriter writer(bytes.data());InjectObject(writer,&g.o);
            OBJECTTYPE carried=g.o;
            if(!PlaceObject(&s,pocket,&carried))return -1;
            DataWriter check(after.data());InjectObject(check,&inv);
            if(carried.ubNumberOfObjects||bytes!=after)return -1;
            RemoveItemFromPool(g);
            if(gWorldItems[id].fExists||groundRows()!=before)return -1;
        }else return 0;
        if(GetCurrentBalance()!=money||GetWorldTotalSeconds()!=time||rosterRows(false)!=roster||
           inventoryRows(s.ubProfile,pocket)!=others||!checkpoint())return -1;
        return 1;
    }
