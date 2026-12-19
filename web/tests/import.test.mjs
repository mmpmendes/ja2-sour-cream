import assert from 'node:assert/strict';
import test from 'node:test';
import {clearFolder, gameRoot, importFolder, planFolder} from '../launcher/import.mjs';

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
