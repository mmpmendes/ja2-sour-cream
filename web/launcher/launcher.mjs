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
let volatileSession = false;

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
    onRuntimeInitialized() {
        ready = true;
        if (!Module.FS.analyzePath('/ja2-runtime/externalized').exists) {
            showFailure('The engine build is missing its externalized resources. Use the local preview build.');
            return;
        }
        if (!('webkitdirectory' in choose)) {
            showFailure('This browser does not support selecting a directory. Try Chromium on a desktop.');
            return;
        }
        choose.disabled = false;
        say('Choose the installed game directory or its Data folder.');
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
            volatileSession = true;
            window.addEventListener('beforeunload', confirmLeaving);
            say('Engine started. Closing or reloading this tab discards this session and its saves.');
        }
    } catch (error) {
        if (!aborted) showFailure(lastError || 'Could not start the engine. Check that you selected a complete JA2 Data folder, then reload.');
    }
});
reload.addEventListener('click', () => {
    if (volatileSession && !window.confirm('Start over? This will discard this session and its saves.')) return;
    // The launcher already asked; don't show the browser prompt a second time.
    window.removeEventListener('beforeunload', confirmLeaving);
    location.reload();
});

const script = document.createElement('script');
script.src = 'ja2.js';
script.onerror = () => showFailure('Could not load the engine. Check that the local preview was built and served.');
document.head.append(script);
