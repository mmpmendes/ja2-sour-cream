import {saveKey as backupSaveKey} from './backup.mjs';

const saveKey = name => backupSaveKey(name).replaceAll('ς', 'σ');

const maxSize = 8 * 1024 * 1024;
const hashPattern = /^[0-9a-f]{64}$/;
export const validSize = size => Number.isSafeInteger(size) && size >= 432 && size <= maxSize;
export const validName = name => typeof name === 'string' && !name.startsWith('.') &&
    !/[<>:"/\\|?*\x00-\x1f\x7f]/u.test(name) && /\.sav$/i.test(name) &&
    new TextEncoder().encode(name).length <= 255;
export async function saveDigest(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('');
}
function entry(save) {
    if (!save || !validName(save.name) || !validSize(save.size) || !hashPattern.test(save.sha256) ||
        typeof save.id !== 'string' || !/^[a-f0-9][a-f0-9-]{0,127}$/.test(save.id) ||
        !Number.isSafeInteger(save.revision) || save.revision < 1 ||
        typeof save.updatedUtc !== 'string' || !Number.isFinite(Date.parse(save.updatedUtc)))
        throw new Error('Invalid server save metadata.');
    return save;
}
async function request(fetcher, url, options = {}) {
    const response = await fetcher(url, {...options, credentials:'same-origin', mode:'same-origin',
        cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000)});
    if (response.status === 401 || response.status === 403)
        throw new Error('Sign in to the private server and retry.');
    if (response.status === 413 || response.status === 507)
        throw new Error('The server save quota or size limit was reached.');
    if (!response.ok && response.status !== 412) throw new Error('The save server is unavailable.');
    return response;
}
async function list(fetcher) {
    const response = await request(fetcher, '/api/saves');
    const {saves} = await response.json();
    if (!Array.isArray(saves) || saves.length > 128) throw new Error('Invalid server save list.');
    const result = new Map(), ids = new Set();
    for (const raw of saves) {
        const save = entry(raw), key = saveKey(save.name);
        if (result.has(key) || ids.has(save.id)) throw new Error('Duplicate server save metadata.');
        result.set(key, save);
        ids.add(save.id);
    }
    return result;
}
async function download(fetcher, save) {
    const response = await request(fetcher, '/api/saves/' + encodeURIComponent(save.id) + '?revision=' + save.revision);
    if (response.headers.get('etag') !== '"' + save.revision + '"')
        throw new Error('A server save changed during synchronization. Retry.');
    const bytes = new Uint8Array(save.size);
    const reader = response.body.getReader();
    let offset = 0;
    try {
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            if (offset + value.length > bytes.length) throw new Error('Invalid server save size.');
            bytes.set(value, offset);
            offset += value.length;
        }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (offset !== bytes.length || await saveDigest(bytes) !== save.sha256)
        throw new Error('The server save failed its integrity check.');
    return bytes;
}
async function upload(fetcher, name, bytes, sha256, current) {
    const condition = current ? {'If-Match':'"' + current.revision + '"'} : {'If-None-Match':'*'};
    const response = await request(fetcher, '/api/saves?name=' + encodeURIComponent(name), {
        method:'PUT', body:bytes, headers:{...condition, 'Content-Type':'application/octet-stream',
            'X-SourCream-Save-Sha256':sha256, 'X-SourCream-Sync':'1'},
    });
    if (response.status === 412) return null;
    const {save} = await response.json();
    const recorded = entry(save);
    if (saveKey(recorded.name) !== saveKey(name) || recorded.sha256 !== sha256 ||
        recorded.size !== bytes.length) throw new Error('Unexpected server save acknowledgment.');
    return recorded;
}
function conflictName(name, hash, index) {
    const suffix = ' [conflict ' + hash.slice(0,16) + (index ? '-' + index : '') + '].sav';
    let stem = '';
    for (const c of name.slice(0,-4)) {
        if (new TextEncoder().encode(stem + c + suffix).length > 180) break;
        stem += c;
    }
    return stem + suffix;
}

// snapshot contains only saves already committed locally. store runs only before
// Play and must durably commit bytes, without overwriting an unexpected value.
export async function syncSaves({fetcher = fetch, snapshot, read, store, known, acknowledge, pull}) {
    let remote = await list(fetcher);
    let conflicts = false, remotePending = false, skipped = 0;
    const local = new Map();
    const seen = new Set();
    for (const file of snapshot) {
        if (!validName(file.name)) { skipped++; continue; }
        const key = saveKey(file.name);
        if (seen.has(key)) throw new Error('Local save names collide. Rename one and retry; nothing was replaced.');
        seen.add(key);
        if (validSize(file.size)) local.set(key,file);
        else skipped++;
    }
    for (const [key, file] of local) {
        const bytes = await read(file);
        if (!bytes) continue; // changed after the durable snapshot; next flush will queue it
        const hash = await saveDigest(bytes);
        let latest = remote.get(key);
        if (hash === latest?.sha256) { acknowledge(key, latest); continue; }
        const previous = known(key);
        if (latest && hash === previous?.sha256 && latest.id === previous.id && latest.revision > previous.revision) {
            if (pull) {
                await store(file.name, await download(fetcher, latest), hash, latest.updatedUtc);
                acknowledge(key, latest);
            } else remotePending = true;
            continue;
        }
        if (!latest || (previous?.id === latest.id && previous?.revision === latest.revision &&
            previous?.sha256 === latest.sha256)) {
            const saved = await upload(fetcher, file.name, bytes, hash, latest);
            if (saved) { remote.set(key,saved); acknowledge(key,saved); continue; }
            remote = await list(fetcher);
            latest = remote.get(key);
            if (latest?.sha256 === hash) { acknowledge(key,latest); continue; }
        }
        conflicts = true;
        let copy;
        for (let index = 0; index < 32; index++) {
            const name = conflictName(file.name, hash, index), aliasKey = saveKey(name);
            const existing = remote.get(aliasKey);
            const localCopy = local.get(aliasKey);
            if (localCopy) {
                const existingBytes = await read(localCopy);
                if (!existingBytes || await saveDigest(existingBytes) !== hash) continue;
            }
            if (existing?.sha256 === hash) { copy = existing; break; }
            if (existing) continue;
            const saved = await upload(fetcher, name, bytes, hash);
            if (saved) { copy = saved; remote.set(aliasKey,saved); break; }
            remote = await list(fetcher);
            if (remote.get(aliasKey)?.sha256 === hash) { copy = remote.get(aliasKey); break; }
        }
        if (!copy) throw new Error('Could not preserve a separate conflict copy. The local save was not replaced.');
        if (pull) {
            const aliasKey = saveKey(copy.name);
            if (!local.has(aliasKey)) {
                await store(copy.name, bytes, null, copy.updatedUtc);
                local.set(aliasKey,{name:copy.name,size:copy.size,bytes});
            }
            acknowledge(aliasKey,copy);
            if (latest) {
                await store(file.name, await download(fetcher, latest), hash, latest.updatedUtc);
                acknowledge(key,latest);
            }
        }
    }
    if (pull) for (const [key, save] of remote) {
        if (seen.has(key) || local.has(key)) continue;
        await store(save.name, await download(fetcher, save), null, save.updatedUtc);
        acknowledge(key, save);
    }
    if (!pull && [...remote.keys()].some(key => !local.has(key))) remotePending = true;
    return {conflicts, remotePending, skipped};
}
