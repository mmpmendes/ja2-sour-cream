import {clearFolder, gameRoot, importFolder, planFolder} from './import.mjs';

const choose = document.querySelector('#game-directory');
const play = document.querySelector('#play');
const status = document.querySelector('#status');
const canvas = document.querySelector('#canvas');
const reload = document.querySelector('#reload');

let ready = false;
let selected = false;
let started = false;
let aborted = false;
let lastError = '';
let sessionStarted = false;
let persistent = false;
let pendingSave = false;
let syncing = false;
const saveStatus = document.querySelector('#save-status');
const retry = document.querySelector('#save-retry');
const autosave = document.querySelector('#autosave-minutes');
const profileDir = '/ja2-profile';

function profileLock() {
    // Keep at most one writer per origin, for the lifetime of the tab.
    return new Promise(resolve => {
        if (!navigator.locks) return resolve(false);
        navigator.locks.request('sour-cream-profile', {ifAvailable: true}, async lock => {
            resolve(Boolean(lock));
            if (lock) await new Promise(() => {});
        }).catch(() => resolve(false));
    });
}

async function restoreProfile() {
    if (!await profileLock()) {
        saveStatus.textContent = 'Browser save storage is unavailable or in use in another tab. This session is temporary.';
        return;
    }
    const fs = Module.FS;
    let mounted = false;
    try {
        fs.mkdirTree(profileDir);
        fs.mount(fs.filesystems.IDBFS, {}, profileDir);
        mounted = true;
        await new Promise((resolve, reject) => fs.syncfs(true, err => err ? reject(err) : resolve()));
        persistent = true;
        saveStatus.textContent = 'Browser save storage is ready.';
    } catch (error) {
        if (mounted) fs.unmount(profileDir);
        saveStatus.textContent = 'Could not open browser save storage. This session is temporary.';
    }
}

function flushProfile() {
    if (!persistent || syncing || !pendingSave) return;
    syncing = true;
    pendingSave = false;
    retry.hidden = true;
    saveStatus.textContent = 'Saving to this browser…';
    const finish = error => {
        syncing = false;
        if (error) {
            pendingSave = true;
            saveStatus.textContent = 'Save not stored in this browser. Keep this tab open and retry.';
            retry.hidden = false;
        } else if (pendingSave) {
            queueMicrotask(flushProfile);
        } else {
            saveStatus.textContent = 'Saved in this browser.';
        }
    };
    try { Module.FS.syncfs(false, finish); }
    catch (error) { finish(error); }
}

retry.addEventListener('click', flushProfile);

function confirmLeaving(event) {
    event.preventDefault();
    event.returnValue = true;
}

// Keep the secondary button available to the game, not the browser menu.
canvas.addEventListener('contextmenu', event => event.preventDefault());

function say(message) { status.textContent = message; }

function showFailure(message) {
    aborted = true;
    choose.disabled = true;
    play.disabled = true;
    canvas.hidden = true;
    reload.hidden = false;
    say(message);
}

window.Module = {
    canvas,
    noInitialRun: true,
    print: message => {
        if (message.includes('[ERROR]')) lastError = message.slice(0, 360);
        console.info(message);
    },
    printErr: message => {
        if (message.includes('[ERROR]')) lastError = message.slice(0, 360);
        console.warn(message);
    },
    async onRuntimeInitialized() {
        if (!Module.FS.analyzePath('/ja2-runtime/externalized').exists) {
            showFailure('The engine build is missing its externalized resources. Use the local preview build.');
            return;
        }
        if (!('webkitdirectory' in choose)) {
            showFailure('This browser does not support selecting a directory. Try Chromium on a desktop.');
            return;
        }
        await restoreProfile();
        ready = true;
        if (aborted) return;
        choose.disabled = false;
        say('Choose the installed game directory or its Data folder.');
    },
    webAutosaveMinutes: 0,
    onSaveWritten() {
        if (!persistent) {
            saveStatus.textContent = 'Saved for this tab only. Closing or reloading it will lose this save.';
            return;
        }
        pendingSave = true;
        queueMicrotask(flushProfile);
    },
    onAutosaveFailed() {
        saveStatus.textContent = 'Autosave failed. Try saving manually.';
    },
    onAbort() { showFailure(lastError || 'The engine stopped. Reload this page to try again.'); },
};

choose.addEventListener('change', async () => {
    if (!ready || started || aborted || !choose.files.length) return;
    choose.disabled = true;
    play.disabled = true;
    selected = false;
    try {
        const plan = planFolder(choose.files);
        say('Reading local files…');
        await importFolder(Module.FS, plan, (i, total) => {
            if (i === total || i % 16 === 0) say(`Reading local files: ${i} of ${total}`);
        });
        selected = true;
        play.disabled = false;
        say(`Ready: ${plan.entries.length} files read locally. Select Play to start.`);
    } catch (error) {
        clearFolder(Module.FS);
        say(error instanceof Error ? error.message : 'Could not read the selected game folder.');
    } finally {
        choose.value = '';
        choose.disabled = false;
    }
});

play.addEventListener('click', () => {
    if (!selected || started || aborted) return;
    started = true;
    choose.disabled = true;
    play.disabled = true;
    Module.webAutosaveMinutes = persistent ? Number(autosave.value) : 0;
    autosave.disabled = true;
    canvas.hidden = false;
    canvas.focus();
    reload.hidden = false;
    say('Starting the engine…');
    try {
        // One explicit gesture after file selection so the browser can unlock audio.
        const result = Module.callMain(['-gamedir', gameRoot]);
        if (aborted) return;
        if (result !== 0) {
            showFailure(lastError || 'The engine could not start. Reload and verify the original game data.');
        } else {
            sessionStarted = true;
            window.addEventListener('beforeunload', confirmLeaving);
            say(persistent ? 'Engine started. Progress since the last browser save can be lost when leaving.'
                : 'Engine started. Closing or reloading this tab discards this session and its saves.');
        }
    } catch (error) {
        if (!aborted) showFailure(lastError || 'Could not start the engine. Check that you selected a complete JA2 Data folder, then reload.');
    }
});
reload.addEventListener('click', () => {
    if (sessionStarted) {
        const warning = persistent && !pendingSave && !syncing
            ? 'Restart? Progress since the last browser save will be lost.'
            : 'Restart? Progress not stored in this browser will be lost.';
        if (!window.confirm(warning)) return;
    }
    // The launcher already asked; don't show the browser prompt a second time.
    window.removeEventListener('beforeunload', confirmLeaving);
    location.reload();
});

const script = document.createElement('script');
script.src = 'ja2.js';
script.onerror = () => showFailure('Could not load the engine. Check that the local preview was built and served.');
document.head.append(script);
