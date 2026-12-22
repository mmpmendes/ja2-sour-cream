import test from 'node:test';
import assert from 'node:assert/strict';
import {saveDigest,syncSaves} from '../launcher/sync.mjs';

const data = n => new Uint8Array(512).fill(n);
const name = 'campaign.sav';
function server() {
    const files = new Map();
    let next = 0;
    const fetcher = async (url, opts) => {
        assert.equal(opts.mode,'same-origin');
        assert.equal(opts.redirect,'error');
        assert.equal(opts.cache,'no-store');
        if (url === '/api/saves') return Response.json({saves:[...files.values()].map(x=>x.meta)});
        if (opts.method === 'PUT') {
            const name = new URL(url,'http://fixture').searchParams.get('name');
            const prior = files.get(name.toLowerCase()), rev = prior?.meta.revision;
            assert.equal(opts.headers['X-SourCream-Sync'],'1');
            assert.equal(opts.headers['X-SourCream-Save-Sha256'],await saveDigest(opts.body));
            if (prior ? opts.headers['If-Match'] !== '"' + rev + '"' : opts.headers['If-None-Match'] !== '*')
                return new Response(null,{status:412});
            const meta = {id:prior?.meta.id || (++next).toString(16),name,size:opts.body.length,
                revision:(rev||0)+1,sha256:await saveDigest(opts.body),updatedUtc:new Date().toISOString()};
            files.set(name.toLowerCase(),{meta,bytes:opts.body});
            return Response.json({save:meta},{status:prior?200:201});
        }
        const file = [...files.values()].find(x=>url === '/api/saves/'+x.meta.id+'?revision='+x.meta.revision);
        return new Response(file.bytes,{headers:{etag:'"'+file.meta.revision+'"'}});
    };
    return {files,fetcher};
}
function browser(fetcher) {
    const files = new Map(), metadata = new Map();
    const run = (pull = true, transport = fetcher) => syncSaves({
        fetcher:transport,pull,snapshot:[...files].map(([name,bytes])=>({name,size:bytes.length})),
        read:async x=>x.bytes || files.get(x.name), known:key=>metadata.get(key),
        acknowledge:(key,v)=>metadata.set(key,v),
        store:async (n,bytes,expected)=>{
            const old=files.get(n);
            assert.equal(old ? await saveDigest(old) : null,expected);
            files.set(n,bytes);
        },
    });
    return {run,files};
}
test('profile B receives A exact bytes and updates only before Play',async()=>{
    const s=server(), a=browser(s.fetcher), b=browser(s.fetcher);
    a.files.set(name,data(1)); await a.run(false);
    await b.run(); assert.deepEqual(b.files.get(name),data(1));
    a.files.set(name,data(2)); await a.run(false);
    assert.equal((await b.run(false)).remotePending,true); assert.deepEqual(b.files.get(name),data(1));
    await b.run(); assert.deepEqual(b.files.get(name),data(2));
});
test('simultaneous divergent updates preserve both and deduplicate conflict retries',async()=>{
    const s=server(), a=browser(s.fetcher), b=browser(s.fetcher);
    a.files.set(name,data(1)); await a.run(); await b.run();
    a.files.set(name,data(2)); await a.run(false);
    b.files.set(name,data(3)); assert.equal((await b.run(false)).conflicts,true);
    await b.run(false); assert.equal(s.files.size,2);
    assert.deepEqual(b.files.get(name),data(3));
    await b.run();
    assert.deepEqual(b.files.get(name),data(2));
    assert.deepEqual([...b.files.values()][1],data(3));
    await b.run(); assert.equal(s.files.size,2);
});
test('unauthorized and unavailable transport preserve local and retry',async()=>{
    const s=server(), a=browser(s.fetcher);
    a.files.set(name,data(5));
    await assert.rejects(a.run(false,async()=>new Response(null,{status:401})),/Sign in/);
    await assert.rejects(a.run(false,async()=>{throw new Error('offline');}),/offline/);
    assert.deepEqual(a.files.get(name),data(5));
    await a.run(false); assert.deepEqual(s.files.get(name).bytes,data(5));
});
test('bad checksum is refused before writing',async()=>{
    const s=server(), a=browser(s.fetcher), b=browser(s.fetcher);
    a.files.set(name,data(7)); await a.run(false);
    await assert.rejects(b.run(true,async (url,opts)=>url==='/api/saves/1?revision=1'
        ? new Response(data(8),{headers:{etag:'"1"'}}):s.fetcher(url,opts)),/integrity/);
    assert.equal(b.files.size,0);
});
test('server rollback and replacement preserve the previously acknowledged local version', async () => {
    for (const replace of [false,true]) {
        const s=server(), a=browser(s.fetcher);
        a.files.set(name,data(1)); await a.run();
        a.files.set(name,data(2)); await a.run();
        const previous = s.files.get(name);
        const remote = data(9);
        s.files.set(name,{bytes:remote,meta:{...previous.meta,id:replace?'fe':previous.meta.id,
            revision:replace?3:1,sha256:await saveDigest(remote)}});
        assert.equal((await a.run()).conflicts,true);
        assert.deepEqual(a.files.get(name),remote);
        assert.ok([...a.files.entries()].some(([key,value])=>key!==name&&value[0]===2));
        assert.equal(s.files.size,2);
    }
});
test('folded duplicate local names abort before any writes',async()=>{
    const s=server(),a=browser(s.fetcher);
    a.files.set('ΟΣ.sav',data(1)); a.files.set('οσ.sav',data(2));
    await assert.rejects(a.run(),/collide/);
    assert.equal(s.files.size,0);
    assert.equal(a.files.size,2);
});
