import {t,setText,uiLanguage} from './i18n.mjs';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const deviceIdPattern = /^[0-9a-f][0-9a-f-]{0,127}$/;

async function deviceRequest(path = '', init = {}) {
    const headers = new Headers(init.headers || {});
    const account = document.querySelector('meta[name="sourcream-account"]')?.content;
    if (account) headers.set('X-SourCream-Account',account);
    const response = await fetch('/api/devices' + path, {...init, headers, credentials:'same-origin',
        mode:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000)});
    if (response.status === 401 || response.status === 403)
        throw new Error('Sign in as the server owner to manage Android devices.');
    if (response.status === 409 || response.status === 429)
        throw new Error('The server could not add this device. Check the device list and retry.');
    if (!response.ok) throw new Error('Could not complete the device request. Refresh the list before trying again.');
    return response;
}

function readDevice(device) {
    if (!device || typeof device.id !== 'string' || !deviceIdPattern.test(device.id) ||
        typeof device.name !== 'string' || device.name.length < 1 || device.name.length > 200 ||
        typeof device.createdUtc !== 'string' || !Number.isFinite(Date.parse(device.createdUtc)))
        throw new Error('Received invalid device information from the server.');
    return device;
}

export function setupDeviceManager() {
    const open = document.querySelector('#android-devices-open');
    const dialog = document.querySelector('#android-devices');
    const close = document.querySelector('#android-devices-close');
    const form = document.querySelector('#android-device-create');
    const name = document.querySelector('#android-device-name');
    const create = document.querySelector('#android-device-add');
    const list = document.querySelector('#android-device-list');
    const outcome = document.querySelector('#android-device-status');
    const refresh = document.querySelector('#android-devices-refresh');
    const secret = document.querySelector('#android-device-secret');
    const token = document.querySelector('#android-device-token');
    const copy = document.querySelector('#android-device-copy');
    const server = document.querySelector('#android-device-origin');
    let busy = false;
    let generation = 0;
    let panelVersion = 0;
    let reportedDevices = [];
    const marker = {'X-SourCream-Sync':'1'};

    function clearToken() {
        generation++;
        token.value = '';
        secret.hidden = true;
    }

    function status(message) { setText(outcome,message); }

    function render() {
        list.replaceChildren();
        for (const device of reportedDevices) {
            const item = document.createElement('li');
            const caption = document.createElement('span');
            caption.textContent = device.name + ' · ' + new Date(device.createdUtc).toLocaleString(uiLanguage);
            const revoke = document.createElement('button');
            revoke.type = 'button';
            revoke.textContent = t('Revoke');
            revoke.setAttribute('aria-label', t('Revoke ' + device.name));
            revoke.disabled = busy;
            revoke.addEventListener('click', () => {
                if (busy || !window.confirm(t('Revoke access for “' + device.name + '”?'))) return;
                clearToken();
                void action(async () => {
                    await deviceRequest('/' + encodeURIComponent(device.id), {method:'DELETE',headers:marker});
                    await loadDevices();
                    status('Device access revoked.');
                });
            });
            item.append(caption, revoke);
            list.append(item);
        }
        create.disabled = busy;
        refresh.disabled = busy;
        name.disabled = busy;
    }

    async function loadDevices() {
        const response = await deviceRequest();
        const {devices} = await response.json();
        if (!Array.isArray(devices) || devices.length > 128) throw new Error('Received an invalid device list.');
        const parsed = devices.map(readDevice);
        if (new Set(parsed.map(device => device.id)).size !== parsed.length)
            throw new Error('Received duplicate device identifiers.');
        reportedDevices = parsed;
    }

    async function action(run) {
        if (busy || !dialog.open) return;
        busy = true;
        const currentPanel = panelVersion;
        render();
        status('Working…');
        try { await run(); }
        catch (error) {
            if (dialog.open && currentPanel === panelVersion)
                status(error.message || 'Device management failed.');
        } finally {
            busy = false;
            if (dialog.open) {
                render();
                if (currentPanel !== panelVersion) void reload();
            }
        }
    }

    function reload() {
        return action(async () => {
            await loadDevices();
            status(reportedDevices.length ? 'Devices with access to your saves.' : 'No Android devices have access yet.');
        });
    }

    open.hidden = false;
    open.addEventListener('click', () => {
        if (dialog.open) return;
        panelVersion++;
        clearToken();
        reportedDevices = [];
        status('');
        server.value = location.origin;
        dialog.showModal();
        render();
        void reload();
    });
    close.addEventListener('click', () => { clearToken(); dialog.close(); });
    dialog.addEventListener('cancel', clearToken);
    dialog.addEventListener('close', clearToken);
    window.addEventListener('pagehide', clearToken);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') clearToken();
    });
    refresh.addEventListener('click', reload);

    form.addEventListener('submit', event => {
        event.preventDefault();
        if (busy) return;
        const supplied = name.value.trim();
        if (!supplied || supplied.length > 64) { status('Enter a device name of up to 64 characters.'); return; }
        clearToken();
        const currentGeneration = generation;
        void action(async () => {
            const response = await deviceRequest('', {method:'POST',
                headers:{...marker,'Content-Type':'application/json'},body:JSON.stringify({name:supplied})});
            const answer = await response.json();
            const device = readDevice(answer.device);
            if (typeof answer.token !== 'string' || !tokenPattern.test(answer.token))
                throw new Error('The server did not return a valid token. Revoke the device and try again.');
            reportedDevices = [...reportedDevices.filter(d => d.id !== device.id),device];
            name.value = '';
            if (dialog.open && currentGeneration === generation && document.visibilityState === 'visible') {
                token.value = answer.token;
                secret.hidden = false;
                status('Device added. Copy the token now: it will not be shown again.');
            } else if (dialog.open) {
                status('Device added, but its token was cleared. Revoke it and generate a new token.');
            }
        });
    });

    copy.addEventListener('click', async () => {
        if (secret.hidden || !token.value) return;
        const currentGeneration = generation;
        try {
            await navigator.clipboard.writeText(token.value);
            if (generation === currentGeneration && dialog.open) status('Token copied.');
        } catch {
            if (generation !== currentGeneration || !dialog.open) return;
            token.focus();
            token.select();
            status('Clipboard unavailable. The token is selected; copy it manually.');
        }
    });
}
