// The only writable destination for selected files is the in-memory game tree.
export const gameRoot = '/ja2-local';
export const maxBytes = 1024 ** 3;
const maxFiles = 10000;
const badCharacter = /[\\:\u0000-\u001f\u007f]/u;
const portable = segment => segment && segment !== '.' && segment !== '..' && !badCharacter.test(segment);
const fold = segment => segment.normalize('NFC').toLowerCase();

// Chrome on Android may expose encoded SAF document IDs in webkitRelativePath.
// Accept only descendant documents on the same local storage volume and tree;
// never turn a document ID into a native path or decode a desktop filename.
function relativeParts(file) {
    const path = file.webkitRelativePath;
    const android = /^tree\/([^/]+)\/document\/([^/]+)$/u.exec(path);
    if (!android || !/%3a/i.test(android[1])) return {parts: path.split('/'), tree: null};
    const invalid = () => new Error('Can’t read this Android folder. Choose the JA2 folder from internal storage or an SD card.');
    function parse(id) {
        let decoded;
        try { decoded = decodeURIComponent(id); }
        catch { throw invalid(); }
        const match = /^(primary|home|[0-9a-f]{4}-[0-9a-f]{4}):(.+)$/iu.exec(decoded);
        if (!match) throw invalid();
        const parts = match[2].split('/');
        if (parts.length > 64 || !parts.every(part => portable(part) && part.length <= 255)) {
            throw invalid();
        }
        return {volume: match[1], parts};
    }
    const root = parse(android[1]);
    const document = parse(android[2]);
    if (root.volume !== document.volume || document.parts.length <= root.parts.length ||
        !root.parts.every((part, i) => part === document.parts[i]) ||
        document.parts.at(-1) !== file.name) {
        throw invalid();
    }
    return {
        parts: [root.parts.at(-1), ...document.parts.slice(root.parts.length)],
        tree: root.volume + ':' + root.parts.join('/'),
    };
}


export function planFolder(files, byteLimit = maxBytes) {
    const entries = [];
    const spellings = new Map();
    const paths = new Set();
    const directoryPaths = new Set();
    let root;
    let selectedTree;
    let bytes = 0;
    let hasArchive = false;
    for (const file of files) {
        const {parts, tree} = relativeParts(file);
        if (parts.length < 2 || !parts.every(portable)) {
            throw new Error('Choose a directory; one of its paths cannot be imported.');
        }
        if (root === undefined) { root = parts[0]; selectedTree = tree; }
        if (root !== parts[0] || selectedTree !== tree) throw new Error('Choose only one game directory.');
        const contents = parts.slice(1);
        if (fold(root) !== 'data') {
            if (fold(contents[0]) !== 'data') continue;
            contents.shift();
        }
        if (!contents.length) continue;
        const pathParts = ['data', ...contents];
        for (let i = 1; i <= pathParts.length; ++i) {
            const prefix = pathParts.slice(0, i);
            const key = prefix.map(fold).join('/');
            const display = prefix.join('/');
            if (spellings.has(key) && spellings.get(key) !== display) {
                throw new Error('Some paths differ only in case or Unicode spelling.');
            }
            spellings.set(key, display);
            if (i === pathParts.length) {
                if (paths.has(key) || directoryPaths.has(key)) {
                    throw new Error('The selected directory contains conflicting paths.');
                }
                paths.add(key);
            } else {
                if (paths.has(key)) throw new Error('A file is also used as a directory.');
                directoryPaths.add(key);
            }
        }
        if (!Number.isSafeInteger(file.size) || file.size < 0 || bytes + file.size > byteLimit) {
            throw new Error('This prototype cannot hold this directory in memory (limit: 1 GiB).');
        }
        if (entries.length >= maxFiles) throw new Error('The selected directory has too many files.');
        bytes += file.size;
        hasArchive ||= contents.length === 1 && /\.slf$/i.test(contents[0]) && file.size > 0;
        entries.push({path: pathParts.join('/'), file});
    }
    if (!hasArchive) throw new Error('No game archives found. Choose the installed JA2 folder or its Data folder.');
    return {entries, bytes};
}

export function clearFolder(fs) {
    if (!fs.analyzePath(gameRoot).exists) return;
    function removeChildren(dir) {
        for (const name of fs.readdir(dir)) {
            if (name === '.' || name === '..') continue;
            const path = dir + '/' + name;
            if (fs.isDir(fs.stat(path).mode)) {
                removeChildren(path);
                fs.rmdir(path);
            } else {
                fs.unlink(path);
            }
        }
    }
    removeChildren(gameRoot);
    fs.rmdir(gameRoot);
}

export async function importFolder(fs, {entries}, report = () => {}) {
    clearFolder(fs);
    try {
        fs.mkdirTree(gameRoot + '/data');
        for (const [i, {path, file}] of entries.entries()) {
            const out = gameRoot + '/' + path;
            fs.mkdirTree(out.slice(0, out.lastIndexOf('/')));
            // This typed array is kept in MEMFS; no network or disk writes to the original.
            fs.writeFile(out, new Uint8Array(await file.arrayBuffer()), {canOwn: true});
            report(i + 1, entries.length);
        }
    } catch (error) {
        clearFolder(fs);
        throw error;
    }
}

export function planRemote(manifest) {
    if (!manifest || typeof manifest.version !== 'string' || !manifest.version ||
        !Array.isArray(manifest.files) || manifest.files.length > maxFiles)
        throw new Error('Invalid server game manifest.');
    const ids = new Set();
    const files = manifest.files.map(({id, path, size, sha256}) => {
        if (typeof id !== 'string' || !/^[0-9a-f]{1,128}$/.test(id) || ids.has(id) ||
            typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256) ||
            typeof path !== 'string' || path.length > 4096 ||
            !path.split('/').every(part => portable(part) && part.length <= 255))
            throw new Error('Invalid server game file entry.');
        ids.add(id);
        return {id, webkitRelativePath: 'data/' + path, size, sha256};
    });
    const plan = planFolder(files);
    if (manifest.totalBytes !== plan.bytes) throw new Error('Incorrect server game manifest size.');
    return {...plan, version:manifest.version, buildId:typeof manifest.buildId === 'string' && /^[0-9a-f]{12}$/.test(manifest.buildId) ? manifest.buildId : null};
}

async function remoteRequest(url, signal, request) {
    const response = await request(url, {signal, credentials: 'same-origin', mode: 'same-origin',
        redirect: 'error', cache: 'no-store'});
    if (response.status === 401 || response.status === 403) throw new Error('Sign in to the private game server and retry.');
    if (!response.ok) throw new Error('The game server could not deliver the requested data.');
    return response;
}

// A separate, origin-private game cache. Never touch the IDBFS save profile
// or remove other origin data. Entries are immutable, addressed by SHA-256.
export const gameCacheName = 'sourcream-game-cache-v1';
const cacheLock = 'sourcream-game-cache-v1';
export const blobCacheName = 'sourcream-game-blobs-v1';
// Do not consume the entire origin quota: IDBFS needs room for saves.
const saveHeadroom = 128 * 1024 * 1024;
export const integrityInterval = 7 * 24 * 60 * 60 * 1000;
const verificationFile = 'verification-v1.json';

export function verificationCurrent(record, plan, now = Date.now()) {
    return Boolean(plan.buildId && record && record.buildId === plan.buildId &&
        record.version === plan.version && Number.isFinite(record.verifiedAt) &&
        record.verifiedAt <= now && now - record.verifiedAt < integrityInterval);
}

function verifiedRecord(plan) {
    return {buildId:plan.buildId, version:plan.version, verifiedAt:Date.now()};
}

// Migrate browsers with a populated legacy cache without requiring another click.
// Do not create a cache or inspect the separate save storage.
export async function hasGameCache() {
    try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(gameCacheName);
        for await (const name of dir.keys()) if (/^[0-9a-f]{64}$/.test(name)) return true;
    } catch { /* OPFS absent or empty. */ }
    try {
        if (!(await indexedDB.databases()).some(db => db.name === blobCacheName)) return false;
        // A database left empty by a canceled first transfer is not consent
        // to an automatic full download.
        return await new Promise(resolve => {
            const request = indexedDB.open(blobCacheName, 1);
            request.onupgradeneeded = () => request.transaction.abort();
            request.onerror = () => resolve(false);
            request.onblocked = () => resolve(false);
            request.onsuccess = () => {
                const db = request.result;
                try {
                    const count = db.transaction('files','readonly').objectStore('files').count();
                    count.onsuccess = () => { db.close(); resolve(count.result > 0); };
                    count.onerror = () => { db.close(); resolve(false); };
                } catch { db.close(); resolve(false); }
            };
        });
    } catch { return false; }
}

async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function withCacheLock(work, fallback) {
    const nav = globalThis.navigator;
    if (!nav?.locks?.request) return fallback();
    let entered = false;
    try {
        return await nav.locks.request(cacheLock, {ifAvailable:true}, async lock => {
            entered = true;
            if (!lock) return fallback();
            return work(nav.storage);
        });
    } catch (error) {
        // Never retry a failed load as a fresh download. Only fall back when
        // the lock API itself is unavailable.
        if (entered) throw error;
        return fallback();
    }
}

export async function clearGameCache() {
    return withCacheLock(async storage => {
        let supported = false, failure = null;
        if (storage?.getDirectory) {
            supported = true;
            try {
                const root = await storage.getDirectory();
                await root.removeEntry(gameCacheName, {recursive:true});
            } catch (error) { if (error.name !== 'NotFoundError') failure = error; }
        }
        try {
            if (globalThis.indexedDB) {
                supported = true;
                await new Promise((resolve,reject) => {
                    const request = indexedDB.deleteDatabase(blobCacheName);
                    request.onsuccess = () => resolve();
                    request.onerror = () => reject(request.error);
                    request.onblocked = () => reject(new Error('Game cache is in use.'));
                });
            }
        } catch (error) { failure = error; }
        if (!supported || failure) throw failure || new Error('Game cache unavailable.');
    }, () => { throw new Error('Game cache unavailable or in use in another tab.'); });
}

async function verifyQuota(storage, size) {
    if (!storage?.estimate) return;
    const {quota, usage} = await storage.estimate();
    if (Number.isFinite(quota) && Number.isFinite(usage) && quota - usage < size + saveHeadroom)
        throw new Error('Insufficient game cache space with save headroom.');
}

function requestPersistence(storage) {
    // Don't block loading on a permission prompt.
    if (storage?.persist) Promise.resolve().then(() => storage.persist()).catch(() => {});
}

// Some browsers do not expose OPFS or a working Cache Storage API. Use a
// separate IndexedDB database of verified content-addressed blobs, not the
// engine's IDBFS save database. No service worker or public HTTP cache.
async function openBlobCache(storage, plan, onCache, forceVerify) {
    const db = await new Promise((resolve,reject) => {
        let blocked = false;
        const request = indexedDB.open(blobCacheName, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('files');
        request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
        request.onerror = () => reject(request.error);
        request.onblocked = () => { blocked = true; reject(new Error('Game cache is in use.')); };
    });
    const operation = (mode, run) => new Promise((resolve,reject) => {
        const tx = db.transaction('files', mode);
        const request = run(tx.objectStore('files'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error('Game cache transaction failed.'));
    });
    const wanted = new Map(plan.entries.map(({file}) => [file.sha256,file.size]));
    let writable = Boolean(storage?.estimate) ||
        [...wanted.values()].reduce((sum,size) => sum + size,0) <= maxBytes - saveHeadroom;
    try {
        for (const hash of await operation('readonly', store => store.getAllKeys())) {
            if (!wanted.has(hash)) await operation('readwrite', store => store.delete(hash));
        }
    } catch { writable = false; }
    if (!writable) onCache('read-only');
    requestPersistence(storage);
    return {
        async read(file) {
            try {
                const record = await operation('readonly', store => store.get(file.sha256));
                if (!record) return null;
                const blob = record instanceof Blob ? record : record.blob;
                if (blob instanceof Blob && blob.size === file.size) {
                    const bytes = new Uint8Array(await blob.arrayBuffer());
                    if (bytes.length === file.size) {
                        if (!forceVerify && verificationCurrent(record, plan)) return bytes;
                        if (await digest(bytes) === file.sha256) {
                            if (writable) await operation('readwrite', store => store.put({blob, ...verifiedRecord(plan)}, file.sha256)).catch(() => {});
                            return bytes;
                        }
                    }
                }
            } catch { /* Treat corrupt/inaccessible entries as misses. */ }
            await operation('readwrite', store => store.delete(file.sha256)).catch(() => {});
            return null;
        },
        async write(file, bytes, signal) {
            if (!writable) return;
            try {
                signal.throwIfAborted();
                await verifyQuota(storage, bytes.length);
                signal.throwIfAborted();
                // The transaction commits the complete verified Blob atomically.
                await operation('readwrite', store => store.put({blob:new Blob([bytes]), ...verifiedRecord(plan)}, file.sha256));
            } catch (error) {
                signal.throwIfAborted();
                writable = false;
                // With no quota estimate a quota failure could leave too little
                // space for saves. Reclaim only reconstructable cache data.
                if (!storage?.estimate && (error?.name === 'QuotaExceededError' || error?.name === 'AbortError'))
                    await operation('readwrite', store => store.clear()).catch(() => {});
                onCache('read-only');
            }
        },
        close() { db.close(); },
    };
}

async function openGameCache(storage, plan, onCache, forceVerify) {
    const root = await storage.getDirectory();
    const dir = await root.getDirectoryHandle(gameCacheName, {create:true});
    const wanted = new Set(plan.entries.map(({file}) => file.sha256));
    let metadata = {};
    try {
        const file = await (await dir.getFileHandle(verificationFile)).getFile();
        if (file.size <= 2 * 1024 * 1024) metadata = JSON.parse(await file.text()) || {};
    } catch { /* Old or missing metadata requires full verification. */ }
    const nextMetadata = Object.create(null);
    let writable = true;
    try {
        // Retain only hashes in the latest authenticated and validated manifest.
        // This bounds disk use to the current game data (at most 1 GiB).
        for await (const name of dir.keys()) {
            if (/^[0-9a-f]{64}$/.test(name) && !wanted.has(name)) await dir.removeEntry(name);
        }
    } catch {
        writable = false;
        onCache('read-only');
    }
    // A denied persistence request is fine: browser eviction remains possible.
    // Do not block starting a game on a permission prompt.
    requestPersistence(storage);
    return {
        async read(file) {
            try {
                const handle = await dir.getFileHandle(file.sha256);
                const blob = await handle.getFile();
                if (blob.size === file.size) {
                    const bytes = new Uint8Array(await blob.arrayBuffer());
                    if (bytes.length === file.size) {
                        const record = metadata[file.sha256];
                        if (!forceVerify && record?.modified === blob.lastModified && verificationCurrent(record, plan)) {
                            nextMetadata[file.sha256] = record;
                            return bytes;
                        }
                        if (await digest(bytes) === file.sha256) {
                            nextMetadata[file.sha256] = {...verifiedRecord(plan), modified:blob.lastModified};
                            return bytes;
                        }
                    }
                }
                // Hash failures are repaired from the server.
                await dir.removeEntry(file.sha256);
            } catch { /* Missing, inaccessible or evicted: use the network. */ }
            return null;
        },
        async write(file, bytes, signal) {
            if (!writable) return;
            let stream;
            try {
                signal.throwIfAborted();
                await verifyQuota(storage, bytes.length);
                const handle = await dir.getFileHandle(file.sha256, {create:true});
                stream = await handle.createWritable();
                await stream.write(bytes);
                signal.throwIfAborted();
                await stream.close(); // Commit only verified complete data.
                const committed = await handle.getFile();
                nextMetadata[file.sha256] = {...verifiedRecord(plan), modified:committed.lastModified};
            } catch {
                if (stream) await stream.abort().catch(() => {});
                // An interrupted write can leave a zero-length placeholder.
                // This was a cache miss, so no known-good entry is removed.
                await dir.removeEntry(file.sha256).catch(() => {});
                signal.throwIfAborted();
                writable = false;
                onCache('read-only');
            }
        },
        async finish() {
            if (!writable) return;
            let stream;
            try {
                const handle = await dir.getFileHandle(verificationFile, {create:true});
                stream = await handle.createWritable();
                await stream.write(JSON.stringify(nextMetadata));
                await stream.close();
            } catch {
                if (stream) await stream.abort().catch(() => {});
                // If metadata cannot be saved the next launch verifies again.
            }
        },
    };
}

export async function importRemote(fs, {signal, report, request = fetch, useCache = true, forceVerify = false, onCache = () => {}}) {
    let received = 0, cached = 0, downloaded = 0;
    const emit = (stage, total = 0, completed = 0, count = 0) =>
        report({stage, received, total, completed, count, cached, downloaded});
    try {
        clearFolder(fs);
        emit('Preparing');
        // Always authenticate and validate the current manifest BEFORE opening
        // the cache. Local assets cannot bypass the server's access controls.
        const response = await remoteRequest('/api/game/manifest', signal, request);
        const plan = planRemote(await response.json());
        signal.throwIfAborted();
        fs.mkdirTree(gameRoot + '/data');
        const load = async cache => {
            for (const [index, {path, file}] of plan.entries.entries()) {
                signal.throwIfAborted();
                let bytes = null;
                if (cache) {
                    emit('Checking cached data', plan.bytes, index, plan.entries.length);
                    bytes = await cache.read(file);
                    signal.throwIfAborted();
                }
                if (bytes) {
                    cached += bytes.length;
                    received += bytes.length;
                } else {
                    emit('Downloading', plan.bytes, index, plan.entries.length);
                    const response = await remoteRequest('/api/game/files/' + file.id, signal, request);
                    bytes = new Uint8Array(file.size);
                    let offset = 0;
                    const reader = response.body.getReader();
                    try {
                        for (;;) {
                            const {value, done} = await reader.read();
                            signal.throwIfAborted();
                            if (done) break;
                            if (offset + value.byteLength > file.size) throw new Error('Server sent more data than expected.');
                            bytes.set(value, offset);
                            offset += value.byteLength;
                            downloaded += value.byteLength;
                            received += value.byteLength;
                            emit('Downloading', plan.bytes, index, plan.entries.length);
                        }
                    } finally {
                        await reader.cancel().catch(() => {});
                        reader.releaseLock();
                    }
                    if (offset !== file.size) throw new Error('Server download was incomplete.');
                    emit('Verifying', plan.bytes, index, plan.entries.length);
                    if (await digest(bytes) !== file.sha256)
                        throw new Error('Server download failed its integrity check.');
                    signal.throwIfAborted();
                    if (cache) {
                        emit('Saving game cache', plan.bytes, index, plan.entries.length);
                        await cache.write(file, bytes, signal);
                    }
                }
                signal.throwIfAborted();
                emit('Loading game data', plan.bytes, index, plan.entries.length);
                const out = gameRoot + '/' + path;
                fs.mkdirTree(out.slice(0, out.lastIndexOf('/')));
                fs.writeFile(out, bytes, {canOwn: true});
            }
            await cache?.finish?.();
            emit('Ready to play', plan.bytes, plan.entries.length, plan.entries.length);
            return plan;
        };
        if (!useCache) { onCache('disabled'); return await load(null); }
        const withoutCache = () => { onCache('unavailable'); return load(null); };
        return await withCacheLock(async storage => {
            let cache;
            try {
                // Keep using an existing fallback cache after browser upgrades
                // rather than duplicating the entire dataset in another store.
                if (globalThis.indexedDB?.databases &&
                    (await indexedDB.databases()).some(db => db.name === blobCacheName)) {
                    onCache('blob-cache');
                    cache = await openBlobCache(storage, plan, onCache, forceVerify);
                }
            } catch { /* Try OPFS instead. */ }
            if (!cache) try {
                onCache('enabled');
                cache = await openGameCache(storage, plan, onCache, forceVerify);
            } catch {
                try {
                    onCache('blob-cache');
                    cache = await openBlobCache(storage, plan, onCache, forceVerify);
                } catch { return withoutCache(); }
            }
            try { return await load(cache); }
            finally { cache.close?.(); }
        }, withoutCache);
    } catch (error) {
        clearFolder(fs);
        throw error;
    }
}
