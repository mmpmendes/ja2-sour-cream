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
