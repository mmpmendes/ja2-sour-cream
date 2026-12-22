const magic = 'SOUR-CREAM-SAVES-1\n';
const encoder = new TextEncoder();
const maxHeader = 64 * 1024;
const maxPayload = 32 * 1024 * 1024;
const maxSave = 8 * 1024 * 1024;
const maxFiles = 128;
const minSave = 432;
export const maxBackup = magic.length + 4 + maxHeader + maxPayload;

export function saveKey(name) {
    return name.normalize('NFC').toLowerCase();
}

function checkName(name) {
    if (typeof name !== 'string' || name.startsWith('.') || !/\.sav$/i.test(name)
        || /[<>:"/\\|?*\x00-\x1f\x7f]/u.test(name) || encoder.encode(name).length > 255) {
        throw new Error('The backup contains an invalid save filename.');
    }
}

function checkEntry(name, size, seen) {
    checkName(name);
    const key = saveKey(name);
    if (seen.has(key)) throw new Error('The backup contains duplicate save filenames.');
    seen.add(key);
    if (!Number.isSafeInteger(size) || size < minSave || size > maxSave) {
        throw new Error('A save is empty, incomplete or larger than 8 MiB.');
    }
}

// Raw saves are the format used by the native Android and desktop game.
export async function readRawSave(file) {
    checkEntry(file.name, file.size, new Set());
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error('The save file changed while being read.');
    return {name: file.name, bytes};
}

export function makeRawSave(name, bytes) {
    checkEntry(name, bytes.length, new Set());
    return new Blob([bytes], {type: 'application/octet-stream'});
}

async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function makeBackup(saves) {
    if (!saves.length) throw new Error('There are no saves to export.');
    if (saves.length > maxFiles) throw new Error('A backup supports at most 128 saves.');
    const seen = new Set();
    let size = 0;
    for (const {name, bytes} of saves) {
        checkEntry(name, bytes.length, seen);
        size += bytes.length;
    }
    if (size > maxPayload) throw new Error('The saves exceed the 32 MiB backup limit.');
    const entries = [];
    for (const {name, bytes} of saves) entries.push({name, size: bytes.length, sha256: await digest(bytes)});
    const header = encoder.encode(JSON.stringify(entries));
    if (header.length > maxHeader) throw new Error('The backup index is too large.');
    const prefix = new Uint8Array(magic.length + 4);
    prefix.set(encoder.encode(magic));
    new DataView(prefix.buffer).setUint32(magic.length, header.length, true);
    return new Blob([prefix, header, ...saves.map(save => save.bytes)], {type: 'application/octet-stream'});
}

export async function readBackup(file) {
    const prefixSize = magic.length + 4;
    if (file.size < prefixSize || file.size > maxBackup) throw new Error('The backup file size is invalid.');
    const prefix = await file.slice(0, prefixSize).arrayBuffer();
    const decoder = new TextDecoder('utf-8', {fatal: true});
    if (decoder.decode(prefix.slice(0, magic.length)) !== magic) {
        throw new Error('Select a Sour Cream save backup.');
    }
    const headerSize = new DataView(prefix).getUint32(magic.length, true);
    let offset = prefixSize + headerSize;
    if (!headerSize || headerSize > maxHeader || offset > file.size) throw new Error('The backup index is invalid.');
    let entries;
    try { entries = JSON.parse(decoder.decode(await file.slice(prefixSize, offset).arrayBuffer())); }
    catch { throw new Error('The backup index is invalid.'); }
    if (!Array.isArray(entries) || !entries.length || entries.length > maxFiles) {
        throw new Error('The backup must contain between 1 and 128 saves.');
    }
    const seen = new Set();
    const start = offset;
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || typeof entry.sha256 !== 'string'
            || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw new Error('The backup index is invalid.');
        checkEntry(entry.name, entry.size, seen);
        offset += entry.size;
    }
    if (offset !== file.size || offset - start > maxPayload) throw new Error('The backup is truncated or has extra data.');
    offset = start;
    const saves = [];
    for (const {name, size, sha256} of entries) {
        const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
        if (await digest(bytes) !== sha256) throw new Error('A save did not pass the backup integrity check.');
        saves.push({name, bytes});
        offset += size;
    }
    return saves;
}
