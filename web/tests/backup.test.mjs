import {webcrypto} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {makeBackup, readBackup, maxBackup} from '../launcher/backup.mjs';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const save = (name = 'campanha-Ómerta.sav') => ({
    name, bytes: Uint8Array.from({length: 600}, (_, index) => index % 251),
});

test('round trip preserves filenames and bytes', async () => {
    const saves = [save(), save('Auto01.sav')];
    assert.deepEqual(await readBackup(await makeBackup(saves)), saves);
});

test('only valid non-overlapping save basenames are allowed', async () => {
    for (const name of ['../test.sav', 'a\\b.sav', '/test.sav', 'c:abc.sav', '.hidden.sav', 'Ja2.set']) {
        await assert.rejects(makeBackup([save(name)]), /invalid save filename/);
    }
    await assert.rejects(makeBackup([save('É.sav'), save('e\u0301.SAV')]), /duplicate/);
    await assert.rejects(makeBackup([{name:'short.sav', bytes: new Uint8Array(12)}]), /incomplete/);
});

test('damaged, truncated, oversized and unrelated files fail before restore', async () => {
    const file = await makeBackup([save()]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    bytes[bytes.length - 1] ^= 1;
    await assert.rejects(readBackup(new Blob([bytes])), /integrity/);
    await assert.rejects(readBackup(file.slice(0, -1)), /truncated/);
    await assert.rejects(readBackup(new Blob([file, 'tail'])), /extra data/);
    await assert.rejects(readBackup(new Blob(['not a backup'.repeat(10)])), /Sour Cream/);
    await assert.rejects(readBackup({size: maxBackup + 1}), /file size/);
});

test('import validates the untrusted index independently', async () => {
    const file = await makeBackup([save('hello.sav')]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pos = new TextDecoder().decode(bytes).indexOf('hello.sav');
    assert.ok(pos > 0);
    bytes.set(new TextEncoder().encode('../xx.sav'), pos);
    await assert.rejects(readBackup(new Blob([bytes])), /invalid save filename/);
});
