import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {clearFolder, gameRoot, importFolder, planFolder, planRemote, importRemote, verificationCurrent, integrityInterval} from '../launcher/import.mjs';

const file = (path, contents = 'p', size = contents.length) => ({
    webkitRelativePath: path, size,
    arrayBuffer: async () => Uint8Array.from(Buffer.from(contents)).buffer,
});

function newFs() {
    const directories = new Set(['/']);
    const files = new Map();
    const parent = path => path.slice(0, path.lastIndexOf('/')) || '/';
    return {
        files,
        analyzePath: path => ({exists: directories.has(path) || files.has(path)}),
        readdir: dir => ['.', '..', ...[...directories, ...files.keys()]
            .filter(path => path !== dir && parent(path) === dir).map(x => x.split('/').at(-1))],
        isDir: mode => mode,
        stat: path => ({mode: directories.has(path)}),
        mkdirTree: path => {
            if (path === '/') return;
            const parts = path.split('/');
            for (let i = 2; i <= parts.length; ++i) directories.add(parts.slice(0, i).join('/'));
        },
        unlink: path => files.delete(path),
        rmdir: path => directories.delete(path),
        writeFile: (path, bytes) => {
            assert.ok(directories.has(parent(path)));
            files.set(path, bytes);
        },
    };
}

test('choose the install folder but import only Data, preserving file spelling', () => {
    const p = planFolder([file('GOG/Data/Maps.slf', 'foo'), file('GOG/Data/Speech/J1.wav'), file('GOG/save.sav')]);
    assert.deepEqual(p.entries.map(entry => entry.path), ['data/Maps.slf', 'data/Speech/J1.wav']);
    assert.equal(p.bytes, 4);
});

test('choose Data directly', () => {
    assert.equal(planFolder([file('DATA/ITEMS.SLF')]).entries[0].path, 'data/ITEMS.SLF');
});

test('no archives, empty archives, and unrelated folders are rejected', () => {
    for (const files of [[], [file('GOG/docs/test.slf')], [file('Data/item.slf', '')]]) {
        assert.throws(() => planFolder(files), /No game archives/);
    }
});

test('reject invalid paths, ambiguous directory spelling and duplicate files', () => {
    const archive = file('Data/maps.slf');
    for (const path of ['Data/a/../escape', 'Data/bad\\name', 'Data//empty', 'Other/clip.slf']) {
        assert.throws(() => planFolder([archive, file(path)]));
    }
    assert.throws(() => planFolder([archive, file('Data/MAPS.SLF')]), /case/);
    assert.throws(() => planFolder([archive, file('Data/e\u0301/maps.txt'), file('Data/é/other.txt')]), /Unicode/);
    assert.throws(() => planFolder([archive, file('Data/maps.slf/child')]), /also used as a directory/);
    assert.throws(() => planFolder([archive, archive]), /conflicting/);
});

test('reject proposed allocation over the budget', () => {
    assert.throws(() => planFolder([file('Data/maps.slf', 'long')], 3), /limit/);
});

test('replace an import, preserve exact bytes and remove partial files on failure', async () => {
    const fs = newFs();
    await importFolder(fs, planFolder([file('Data/maps.slf', 'bytes')]));
    assert.equal(Buffer.from(fs.files.get(gameRoot + '/data/maps.slf')).toString(), 'bytes');
    const bad = {...file('Data/z.wav'), arrayBuffer: async () => { throw new Error('device removed'); }};
    await assert.rejects(importFolder(fs, planFolder([file('Data/other.slf'), bad])), /device removed/);
    assert.equal(fs.analyzePath(gameRoot).exists, false);
    await importFolder(fs, planFolder([file('Data/ready.slf')]));
    assert.equal(fs.files.size, 1);
    clearFolder(fs);
    assert.equal(fs.files.size, 0);
});


const androidFile = (folder, document, name = document.split('/').at(-1)) => ({
    ...file('tree/' + encodeURIComponent(folder) + '/document/' + encodeURIComponent(document)),
    name,
});

test('accept Chrome Android local document IDs for install root or Data folder', () => {
    const root = 'primary:Download/JA2-Test';
    const p = planFolder([
        androidFile(root, root + '/data/Binarydata.slf'),
        androidFile(root, root + '/data/Speech/Olá %2F.wav'),
        androidFile(root, root + '/test.sav'),
    ]);
    assert.deepEqual(p.entries.map(entry => entry.path), ['data/Binarydata.slf', 'data/Speech/Olá %2F.wav']);
    const data = '128F-7CA2:Games/JA2/Data';
    assert.equal(planFolder([androidFile(data, data + '/Maps.slf')]).entries[0].path, 'data/Maps.slf');
});

test('reject Android siblings, escape segments, mismatched name, volume, and mixed roots', () => {
    const root = 'primary:Download/JA2-Test';
    for (const invalid of [
        androidFile(root, root + '-other/data/Maps.slf'),
        androidFile(root, root + '/data/../Maps.slf'),
        androidFile(root, root + '/data/Maps.slf', 'other.slf'),
        androidFile(root, '1234-ABCD:Download/JA2-Test/data/Maps.slf'),
        androidFile(root, root + '/data/Bad\\path.slf'),
        {...androidFile(root, root + '/data/Maps.slf'), webkitRelativePath: 'tree/primary%3A%ZZ/document/primary%3Athing'},
    ]) assert.throws(() => planFolder([invalid]), /Android folder/);
    const good = androidFile(root, root + '/data/Maps.slf');
    const other = 'primary:Documents/JA2-Test';
    assert.throws(() => planFolder([good, androidFile(other, other + '/data/foo.slf')]), /only one/);
    assert.throws(() => planFolder([good, file('JA2-Test/Data/Foo.slf')]), /only one/);
    assert.equal(planFolder([file('Data/percent%2Fname.slf')]).entries[0].path, 'data/percent%2Fname.slf');
});

const archive = {id: 'aa', path: 'Binarydata.slf', size: 4,
    sha256: createHash('sha256').update('test').digest('hex')};
const manifest = {version: 'v1', totalBytes: 4, files: [archive]};

test('remote manifest rejects invalid paths, IDs, checksums and totals', () => {
    for (const patch of [{path:'../other.slf'}, {path:'/other.slf'}, {path:'sub//file'}, {id:'https://example.com'}, {sha256:'bad'}]) {
        assert.throws(() => planRemote({...manifest, files:[{...archive, ...patch}]}));
    }
    assert.throws(() => planRemote({...manifest, totalBytes:3}));
    assert.throws(() => planRemote({...manifest, totalBytes:8, files:[archive,{...archive,path:'Maps.slf'}]}));
    assert.throws(() => planRemote({...manifest, totalBytes:8, files:[archive,{...archive,id:'bb',path:'BINARYDATA.slf'}]}));
});

test('remote file streams chunks and reports actual bytes before completion', async () => {
    const fs = newFs();
    const seen = [];
    await importRemote(fs, {
        signal: new AbortController().signal,
        report: event => seen.push(event),
        request: async (url, opts) => {
            assert.equal(opts.redirect,'error');
            assert.equal(opts.mode,'same-origin');
            if (url.endsWith('manifest')) return Response.json(manifest);
            assert.equal(url,'/api/game/files/aa');
            return new Response(new ReadableStream({start(c) {
                c.enqueue(new Uint8Array([116,101]));
                c.enqueue(new Uint8Array([115,116]));
                c.close();
            }}));
        },
    });
    assert.ok(seen.some(e => e.stage === 'Downloading' && e.received === 2 && e.completed === 0));
    assert.deepEqual(seen.at(-1), {stage:'Ready to play',received:4,total:4,completed:1,count:1,cached:0,downloaded:4});
    assert.equal(Buffer.from(fs.files.get(gameRoot+'/data/Binarydata.slf')).toString(),'test');
});

test('bad checksum, truncated/oversized transfer and cancellation clean up', async () => {
    for (const [body, abort] of [['bad!',false],['tes',false],['test!',false],['test',true]]) {
        const fs = newFs();
        const controller = new AbortController();
        await assert.rejects(importRemote(fs,{
            signal:controller.signal,
            report:e => { if (abort && e.received) controller.abort(); },
            request:async url => url.endsWith('manifest') ? Response.json(manifest) : new Response(body),
        }));
        assert.equal(fs.analyzePath(gameRoot).exists,false);
    }
});


test('cache verification expires and is scoped to the deployed build and manifest', () => {
    const plan = {buildId:'000000000001', version:'manifest-a'};
    const now = 1760000000000;
    const record = {...plan, verifiedAt:now};
    assert.equal(verificationCurrent(record, plan, now), true);
    assert.equal(verificationCurrent(record, plan, now + integrityInterval - 1), true);
    assert.equal(verificationCurrent(record, plan, now + integrityInterval), false);
    assert.equal(verificationCurrent(record, plan, now - 1), false);
    assert.equal(verificationCurrent(record, {...plan, buildId:'000000000002'}, now), false);
    assert.equal(verificationCurrent(record, {...plan, version:'manifest-b'}, now), false);
    assert.equal(verificationCurrent(record, {...plan, buildId:null}, now), false);
    assert.equal(verificationCurrent(null, plan, now), false);
});
