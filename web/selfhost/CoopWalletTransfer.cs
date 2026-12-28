using Microsoft.Data.Sqlite;

// Transfer only existing money between personal wallets or into treasury.
// No native finance record is needed because the original aggregate does not
// change. The same checkpoint bytes get a new atomic generation with the
// changed sidecar; no operation may overlap uncommitted native mutations.
sealed partial class CoopLobby
{
    internal sealed record TransferRequest(long Epoch,string? RequestId,long Generation,int DestinationSlot,int Amount);
    internal sealed record TransferReply(string? RequestId,string Result,long Generation);
    static bool ValidTransfer(TransferRequest r)=>ValidId(r.RequestId)&&r.RequestId==r.RequestId!.ToLowerInvariant()&&
        r.Epoch>0&&r.Generation>=0&&r.DestinationSlot is >=0 and <=10&&r.Amount>0;

    static TransferReply? FindTransfer(SqliteConnection c,SqliteTransaction? tx,string id,string account,TransferRequest r)
    {
        using var q=Cmd(c,tx,"SELECT epoch,expected_generation,destination_slot,amount,generation FROM coop_wallet_transfer WHERE campaign_id=$id AND account=$a AND request_id=$r",
            ("$id",id),("$a",account),("$r",r.RequestId!));
        using var row=q.ExecuteReader();if(!row.Read())return null;
        return new(r.RequestId,row.GetInt64(0)==r.Epoch&&row.GetInt64(1)==r.Generation&&row.GetInt32(2)==r.DestinationSlot&&
            row.GetInt32(3)==r.Amount?"applied":"conflict",row.GetInt64(4));
    }
    TransferReply? ReadTransfer(string id,string account,TransferRequest r)
    {
        using var c=Open();return FindTransfer(c,null,id,account,r);
    }

    // Same exact implementation is exercised against SQLite by the isolated
    // transaction tests. No HTTP client can call this method or supply actor.
    internal static TransferReply TransferMoney(SqliteConnection c,SqliteTransaction tx,string id,string account,TransferRequest r)
    {
        if(!ValidTransfer(r))return new(r.RequestId,"invalid",r.Generation);
        if(FindTransfer(c,tx,id,account,r) is { } previous)return previous;
        long epoch,generation;string hash;bool dirty;
        using(var q=Cmd(c,tx,"SELECT epoch,generation,hash,dirty FROM session_runtime WHERE campaign_id=$id",("$id",id)))
        using(var row=q.ExecuteReader()){
            if(!row.Read())return new(r.RequestId,"busy",0);
            epoch=row.GetInt64(0);generation=row.GetInt64(1);hash=row.GetString(2);dirty=row.GetInt64(3)!=0;
        }
        if(r.Epoch!=epoch)return new(r.RequestId,"stale-epoch",generation);
        if(r.Generation!=generation)return new(r.RequestId,"stale-view",generation);
        if(dirty)return new(r.RequestId,"busy",generation);
        var state=ReadWallet(c,tx,id);
        CheckWalletCheckpoint(state,generation,hash);
        var wallets=ReadWalletAccounts(c,tx,id,state);
        var from=wallets.SingleOrDefault(w=>w.Account==account);
        var to=wallets.SingleOrDefault(w=>w.Slot==r.DestinationSlot);
        if(from is null||!from.Active||r.DestinationSlot==from.Slot||
           (r.DestinationSlot!=0&&(to is null||!to.Active)))return new(r.RequestId,"forbidden",generation);
        if(from.Balance<r.Amount)return new(r.RequestId,"insufficient",generation);
        // Keep a finite proof ledger until the production retention policy is
        // specified; no deletion of accepted idempotency keys.
        if((long)Cmd(c,tx,"SELECT count(*) FROM coop_wallet_transfer WHERE campaign_id=$id",("$id",id)).ExecuteScalar()!>=4096)
            return new(r.RequestId,"limit",generation);
        if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance-$v WHERE campaign_id=$id AND account=$a AND active=1 AND balance>=$v",
            ("$v",r.Amount),("$id",id),("$a",account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        long treasury=state.Treasury;
        if(to is null)treasury=checked(treasury+r.Amount);
        else if(Cmd(c,tx,"UPDATE coop_wallet_account SET balance=balance+$v WHERE campaign_id=$id AND account=$a AND active=1",
            ("$v",r.Amount),("$id",id),("$a",to.Account)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        long next=checked(generation+1);
        if(Cmd(c,tx,"UPDATE coop_wallet SET generation=$g,treasury=$t WHERE campaign_id=$id AND generation=$old AND hash=$h",
            ("$g",next),("$t",treasury),("$id",id),("$old",generation),("$h",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        if(Cmd(c,tx,"UPDATE session_runtime SET generation=$g WHERE campaign_id=$id AND epoch=$e AND generation=$old AND hash=$h AND dirty=0",
            ("$g",next),("$id",id),("$e",epoch),("$old",generation),("$h",hash)).ExecuteNonQuery()!=1)throw new InvalidDataException();
        Cmd(c,tx,"INSERT INTO coop_wallet_transfer VALUES($id,$a,$r,$e,$old,$slot,$amount,$g)",
            ("$id",id),("$a",account),("$r",r.RequestId!),("$e",epoch),("$old",generation),("$slot",r.DestinationSlot),("$amount",r.Amount),("$g",next)).ExecuteNonQuery();
        ReadWalletAccounts(c,tx,id,ReadWallet(c,tx,id));
        return new(r.RequestId,"applied",next);
    }

    TransferReply CommitTransfer(string id,string account,TransferRequest r)
    {
        using var c=Open();using var tx=c.BeginTransaction(deferred:false);
        var result=TransferMoney(c,tx,id,account,r);
        tx.Commit();return result;
    }

    sealed partial class SessionWorker
    {
        public TransferReply SubmitTransfer(string account,TransferRequest r)
        {
            lock(gate){
                if(!ValidTransfer(r)||!financeTracking)return new(r.RequestId,"invalid",generation);
                var existing=owner.ReadTransfer(id,account,r);if(existing is not null)return existing;
                Prune();
                string? rejected=r.Epoch!=epoch?"stale-epoch":r.Generation!=generation?"stale-view":
                    !IsActive(account)?"forbidden":!AllActivePresent?"absent":
                    pendingCommand is not null||pendingHire is not null||pendingContract is not null||pendingCommon is not null||pendingCredit is not null||pendingMove is not null||pendingTrade is not null||pendingSquad is not null||pendingSector is not null||dirty||granted||failed||finished||!state.Paused||state.Phase!="paused"?"busy":null;
                if(rejected is not null)return new(r.RequestId,rejected,generation);
                var result=owner.CommitTransfer(id,account,r);
                if(result.Result=="applied")generation=result.Generation;
                return result;
            }
        }
    }
}
