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
    return plan;
}

async function remoteRequest(url, signal, request) {
    const response = await request(url, {signal, credentials: 'same-origin', mode: 'same-origin',
        redirect: 'error', cache: 'no-store'});
    if (response.status === 401 || response.status === 403) throw new Error('Sign in to the private game server and retry.');
    if (!response.ok) throw new Error('The game server could not deliver the requested data.');
    return response;
}

export async function importRemote(fs, {signal, report, request = fetch}) {
    const emit = (stage, received = 0, total = 0, completed = 0, count = 0) =>
        report({stage, received, total, completed, count});
    try {
        clearFolder(fs);
        emit('Preparing');
        const response = await remoteRequest('/api/game/manifest', signal, request);
        const plan = planRemote(await response.json());
        fs.mkdirTree(gameRoot + '/data');
        let received = 0;
        for (const [index, {path, file}] of plan.entries.entries()) {
            signal.throwIfAborted();
            emit('Downloading', received, plan.bytes, index, plan.entries.length);
            const response = await remoteRequest('/api/game/files/' + file.id, signal, request);
            const bytes = new Uint8Array(file.size);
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
                    received += value.byteLength;
                    emit('Downloading', received, plan.bytes, index, plan.entries.length);
                }
            } finally {
                await reader.cancel().catch(() => {});
                reader.releaseLock();
            }
            if (offset !== file.size) throw new Error('Server download was incomplete.');
            emit('Verifying', received, plan.bytes, index, plan.entries.length);
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== file.sha256)
                throw new Error('Server download failed its integrity check.');
            signal.throwIfAborted();
            emit('Loading game data', received, plan.bytes, index, plan.entries.length);
            const out = gameRoot + '/' + path;
            fs.mkdirTree(out.slice(0, out.lastIndexOf('/')));
            fs.writeFile(out, bytes, {canOwn: true});
        }
        emit('Ready to play', received, plan.bytes, plan.entries.length, plan.entries.length);
        return plan;
    } catch (error) {
        clearFolder(fs);
        throw error;
    }
}
