import {initI18n, setText, rawText, t, uiLanguage, refreshFileInput} from './i18n.mjs';
import {setupDeviceManager} from './devices.mjs';
import {syncSaves, saveDigest, validName, validSize} from './sync.mjs';
import {makeBackup, readBackup, makeRawSave, readRawSave, saveKey} from './backup.mjs';
import {clearFolder, gameRoot, importFolder, planFolder, importRemote, clearGameCache, hasGameCache} from './import.mjs';

const choose = document.querySelector('#game-directory');
const play = document.querySelector('#play');
const status = document.querySelector('#status');
const canvas = document.querySelector('#canvas');
const reload = document.querySelector('#reload');
const gameStage = document.querySelector('#game-stage');
const fullscreenGame = document.querySelector('#fullscreen-game');
const gameToolbar = document.querySelector('.game-toolbar');
const gameToolbarToggle = document.querySelector('#game-toolbar-toggle');
const gameToolbarActions = document.querySelector('#game-toolbar-actions');
const railPreferenceKey = 'sour-cream-game-rail-collapsed-v1';
let preferredRailCollapsed = false;
try { preferredRailCollapsed = localStorage.getItem(railPreferenceKey) === '1'; }
catch { /* The preference is optional. */ }
function setIconLabel(button, label) {
    setText(button.querySelector('.game-icon-label'), label);
    button.title = t(label);
}
function updateRailLabel() {
    const collapsed = gameToolbar.dataset.collapsed === 'true';
    const label = collapsed ? 'Show game controls' : 'Hide game controls';
    setIconLabel(gameToolbarToggle, label);
    const saveState = gameToolbar.dataset.saveState;
    const saveLabel = saveState === 'warning' ? 'Saves: check log' : saveState === 'busy' ? 'Saves: working' : '';
    gameToolbarToggle.setAttribute('aria-label', t(label) + (collapsed && saveLabel ? '. ' + t(saveLabel) : ''));
}
function setRailCollapsed(collapsed, remember = false) {
    gameToolbar.dataset.collapsed = String(collapsed);
    gameToolbarToggle.setAttribute('aria-expanded', String(!collapsed));
    gameToolbarActions.inert = collapsed;
    updateRailLabel();
    if (remember) {
        preferredRailCollapsed = collapsed;
        try { localStorage.setItem(railPreferenceKey, collapsed ? '1' : '0'); }
        catch { /* The preference is optional. */ }
    }
}
gameToolbarToggle.addEventListener('click', event => {
    const collapsed = gameToolbar.dataset.collapsed !== 'true';
    setRailCollapsed(collapsed, true);
    if (collapsed && event.detail > 0 && !canvas.hidden) canvas.focus({preventScroll: true});
});

const saveSummary = document.querySelector('#save-summary');
const recentSaves = document.querySelector('#recent-saves');
let lastRecentKey = '';
const gameSaveIndicator = document.querySelector('#game-save-indicator');
gameSaveIndicator.addEventListener('click', async () => {
    try {
        if (document.fullscreenElement === gameStage) await document.exitFullscreen();
    } catch { return; }
    document.querySelector('#field-log').focus({preventScroll: true});
    document.querySelector('#field-log').scrollIntoView({block: 'center'});
});
function updateFullscreen() {
    const active = document.fullscreenElement === gameStage;
    setIconLabel(fullscreenGame, active ? 'Exit fullscreen' : 'Fullscreen');
    fullscreenGame.setAttribute('aria-pressed', String(active));
}
fullscreenGame.addEventListener('click', async () => {
    try {
        if (document.fullscreenElement === gameStage) await document.exitFullscreen();
        else await gameStage.requestFullscreen();
    } catch { /* Fullscreen can be blocked by browser policies. */ }
    if (!canvas.hidden) {
        canvas.focus({preventScroll: true});
        frameActiveGame();
    }
});
document.addEventListener('fullscreenchange', () => {
    updateFullscreen();
    if (!document.fullscreenElement && document.activeElement === canvas) frameActiveGame();
});

let ready = false;
let selected = false;
let started = false;
let aborted = false;
let lastError = '';
let sessionStarted = false;
let persistent = false;
let pendingSave = false;
let syncing = false;
let cacheRecoveryAttempted = false;
const saveStatus = document.querySelector('#save-status');
const retry = document.querySelector('#save-retry');
const autosave = document.querySelector('#autosave-minutes');
const engineLanguage = document.querySelector('#engine-language');
const engineLanguageKey = 'sour-cream-engine-language-v1';
try {
    const savedEngineLanguage = localStorage.getItem(engineLanguageKey);
    if (savedEngineLanguage === 'pt-PT' || savedEngineLanguage === 'original')
        engineLanguage.value = savedEngineLanguage;
} catch { /* Optional local persistence */ }
engineLanguage.addEventListener('change', () => {
    try { localStorage.setItem(engineLanguageKey, engineLanguage.value); }
    catch { /* Optional local persistence */ }
});
initI18n(() => !started && !dataBusy && !backupBusy && !syncing && !pendingSave && !syncBusy);
const profileDir = '/ja2-profile';
const accountId = document.querySelector('meta[name="sourcream-account"]')?.content || null;
const accountName = document.querySelector('meta[name="sourcream-name"]')?.content || '';
const accountAdmin = document.querySelector('meta[name="sourcream-admin"]')?.content === 'true';
const separateProfile = Boolean(accountId && accountId !== 'owner');
const storageDir = separateProfile ? profileDir + '-' + accountId : profileDir;
const profileLockName = separateProfile ? 'sour-cream-profile:' + accountId : 'sour-cream-profile';
const saveDir = profileDir + '/SavedGames';
const exportSaves = document.querySelector('#backup-export');
const importSaves = document.querySelector('#backup-import');
const rawExport = document.querySelector('#save-export');
const rawName = document.querySelector('#save-export-name');
const backupStatus = document.querySelector('#backup-status');
let backupBusy = false;
const useServer = document.querySelector('#server-data');
const allowServer = Boolean(document.querySelector('meta[name="sourcream-selfhost"][content="enabled"]'));
if (allowServer && (!accountId || accountId === "owner")) setupDeviceManager();
const localSupported = 'webkitdirectory' in choose;
if (allowServer) {
    document.title = t('Jagged Alliance 2 | Private game server');
    setText(document.querySelector('#deployment-mode'), 'Private game server. Saves are stored locally first and synchronized with your private server.');
    setText(document.querySelector('#data-explanation'), 'Load game data from the private server, or select a local Data folder. Original game data selected locally is never uploaded.');
}

const panel = document.querySelector('#server-progress');
const stageLabel = document.querySelector('#server-stage');
const detail = document.querySelector('#server-detail');
const bar = document.querySelector('#server-bar');
const cancel = document.querySelector('#server-cancel');
const retryDownload = document.querySelector('#server-retry');
const cacheControls = document.querySelector('#server-cache-controls');
const cacheEnabled = document.querySelector('#server-cache');
const cacheClear = document.querySelector('#server-cache-clear');
const cacheStatus = document.querySelector('#server-cache-status');
const autoServer = document.querySelector('#server-auto');
const sourceKey = 'sour-cream-server-source-v1';
const cacheEnabledKey = 'sour-cream-server-cache-enabled-v1';
const autoServerKey = 'sour-cream-server-auto-v1';
function getPreference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
function setPreference(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Optional preference */ }
}
cacheEnabled.checked = getPreference(cacheEnabledKey) !== '0';
autoServer.checked = getPreference(autoServerKey) !== '0';
cacheEnabled.addEventListener('change', () => {
    setPreference(cacheEnabledKey, cacheEnabled.checked ? '1' : '0');
    updateControls();
});
autoServer.addEventListener('change', () => setPreference(autoServerKey, autoServer.checked ? '1' : '0'));
cacheControls.hidden = !allowServer;
const cacheMessages = {
    enabled: 'Game cache enabled on this browser. The browser may reclaim storage.',
    'blob-cache': 'Compatible game cache enabled. The browser may reclaim storage.',
    disabled: 'Cache not used or written for this load. Existing cache stays until cleared.',
    unavailable: 'Game cache unavailable or busy. Loading directly from the server.',
    'read-only': 'Could not write game cache (storage may be full). Loading directly when needed.',
};

async function accountFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (accountId) headers.set('X-SourCream-Account', accountId);
    const response = await fetch(url,{...options,headers});
    if (accountId && response.status === 401) offerReauth();
    if (accountId && response.status === 409 && new URL(url,location.href).pathname.startsWith('/api/saves')) offerReauth(false,true);
    return response;
}
let reauthOffered = false;
let accountMismatch = false;
function offerReauth(force = false, mismatch = false) {
    if (!accountId || (reauthOffered && !force && !mismatch)) return;
    if (mismatch) accountMismatch = true;
    const close = document.querySelector('#reauth-close');
    setText(close, accountMismatch ? 'Return to command' : 'Keep playing locally');
    reauthOffered = true;
    const dialog = document.querySelector('#reauth-dialog');
    if (dialog.open) return;
    const show = () => { if (!dialog.open) dialog.showModal(); };
    if (document.fullscreenElement) document.exitFullscreen().then(show,show);
    else show();
}
function setupAccounts() {
    if (!accountId) return;
    const panel = document.querySelector('#account-panel');
    const status = document.querySelector('#account-status');
    const reauth = document.querySelector('#reauth-dialog');
    const reauthForm = document.querySelector('#reauth-form');
    const reauthStatus = document.querySelector('#reauth-status');
    const reauthPassword = document.querySelector('#reauth-password');
    document.querySelector('#account-name').textContent = accountName + ' · ' + t(accountAdmin ? 'Administrator' : 'Personnel');
    document.querySelector('#reauth-user').value = accountName;
    panel.hidden = false;
    document.querySelector('#reauth-open').addEventListener('click',()=>offerReauth(true));
    document.querySelector('#reauth-close').addEventListener('click',()=>{
        if (accountMismatch) {
            if (window.confirm(t('Another account is signed in. Return to command? Unsaved game progress will be lost.'))) {
                window.removeEventListener('beforeunload', confirmLeaving);
                location.reload();
            }
        } else reauth.close();
    });
    reauth.addEventListener('cancel',e=>{if(accountMismatch)e.preventDefault();});
    async function verifySession() {
        if (document.visibilityState !== 'visible') return;
        try {
            const response=await fetch('/api/auth/session',{credentials:'same-origin',cache:'no-store'});
            if(response.status===401) offerReauth();
            else if(response.ok && (await response.json()).id!==accountId) offerReauth(false,true);
        } catch { /* Offline play remains available under the original local profile. */ }
    }
    window.addEventListener('focus',verifySession);
    document.addEventListener('visibilitychange',verifySession);
    reauth.addEventListener('close',()=>{reauthPassword.value='';if(!canvas.hidden)canvas.focus({preventScroll:true});});
    reauthForm.addEventListener('submit',async e=>{
        e.preventDefault();
        const button=reauthForm.querySelector('button[type=submit]');
        button.disabled=true;
        try {
            const response=await fetch('/api/auth/login',{method:'POST',credentials:'same-origin',cache:'no-store',
                headers:{'Content-Type':'application/json','X-SourCream-Sync':'1'},
                body:JSON.stringify({username:document.querySelector('#reauth-user').value,password:reauthPassword.value,
                    remember:document.querySelector('#reauth-remember').checked,expectedAccount:accountId})});
            reauthPassword.value='';
            if (!response.ok) {
                setText(reauthStatus, response.status===409?'Sign in as the account that opened this game.':response.status===429?'Too many attempts. Try later.':'Could not sign in.');
                return;
            }
            reauthOffered=false;
            accountMismatch=false;
            reauth.close();
            setText(status, 'Session restored.');
            queueServerSync(true);
        } catch { setText(reauthStatus, 'Connection unavailable. Retry.'); }
        finally {button.disabled=false;}
    });
    async function signOut(all) {
        if (started || syncing || pendingSave || syncBusy || backupBusy) {
            setText(status, 'Return to command and finish saving before signing out.');
            return;
        }
        if (all && !window.confirm(t('Sign out all browser sessions for this account?'))) return;
        try {
            const response=await accountFetch(all?'/api/auth/revoke-all':'/api/auth/logout',{
                method:'POST',credentials:'same-origin',headers:{'X-SourCream-Sync':'1'}});
            if(!response.ok) throw new Error();
            location.replace('/');
        } catch {setText(status, 'Could not sign out. Retry.');}
    }
    document.querySelector('#account-logout').addEventListener('click',()=>signOut(false));
    document.querySelector('#account-revoke').addEventListener('click',()=>signOut(true));
    if (!accountAdmin) return;
    const open = document.querySelector('#manage-accounts'), dialog = document.querySelector('#accounts-dialog');
    const list = document.querySelector('#account-list'), feedback = document.querySelector('#accounts-status');
    const create = document.querySelector('#account-create'), password = document.querySelector('#new-password');
    open.hidden=false;
    async function request(url, method='GET', value) {
        const response=await accountFetch(url,{method,credentials:'same-origin',cache:'no-store',
            headers:{'Content-Type':'application/json','X-SourCream-Sync':'1'},...(value!==undefined?{body:JSON.stringify(value)}:{})});
        if(!response.ok) throw new Error(response.status===409?'That username already exists.':response.status===507?'User limit reached.':'Could not complete the request.');
        return response.status===204?null:response.json();
    }
    async function refresh() {
        const {users}=await request('/api/accounts');
        list.replaceChildren(...users.map(user=>{
            const li=document.createElement('li'), label=document.createElement('strong');
            label.textContent=user.username+' · '+t(user.admin?'Administrator':user.active?'Active':'Disabled');
            li.append(label);
            if(user.admin) return li;
            const toggle=document.createElement('button');
            toggle.type='button';setText(toggle, user.active?'Disable':'Enable');
            toggle.addEventListener('click',async()=>{try{await request('/api/accounts/'+encodeURIComponent(user.id),'PUT',{active:!user.active});await refresh();}catch(e){setText(feedback, e.message);}});
            const reset=document.createElement('form'), field=document.createElement('input'), button=document.createElement('button');
            field.type='password';field.minLength=12;field.maxLength=1024;field.required=true;field.autocomplete='new-password';field.placeholder=t('New password');field.setAttribute('aria-label',t('New password for '+user.username));
            button.type='submit';setText(button, 'Reset password');
            reset.append(field,button);
            reset.addEventListener('submit',async e=>{e.preventDefault();button.disabled=true;try{await request('/api/accounts/'+encodeURIComponent(user.id),'PUT',{password:field.value});field.value='';setText(feedback, 'Password reset. Sessions revoked.');}catch(error){setText(feedback, error.message);}finally{field.value='';button.disabled=false;}});
            li.append(toggle,reset);return li;
        }));
    }
    open.addEventListener('click',async()=>{dialog.showModal();try{await refresh();}catch(e){setText(feedback, e.message);}});
    const auditButton=document.querySelector('#security-audit-refresh');
    const auditList=document.querySelector('#security-audit-list'), auditStatus=document.querySelector('#security-audit-status');
    let auditGeneration=0;
    auditButton.addEventListener('click',async()=>{
        const generation=++auditGeneration;
        auditButton.disabled=true;
        auditList.replaceChildren();
        setText(auditStatus,'Loading security events…');
        try {
            const {events}=await request('/api/security/audit');
            if(generation!==auditGeneration || !dialog.open) return;
            auditList.replaceChildren(...events.map(event=>{
                const item=document.createElement('li'), title=document.createElement('strong'), detail=document.createElement('small');
                title.textContent=event.utc.replace('T',' ').replace('+00:00',' UTC')+' · '+t(event.kind)+' · '+t(event.outcome);
                detail.textContent=[['Actor',event.actor],['Target',event.target],['Source',event.source]].filter(([,value])=>value).map(([label,value])=>t(label)+': '+value).join(' · ');
                item.append(title,detail);
                return item;
            }));
            setText(auditStatus,events.length?'Recent security events loaded.':'No security events yet.');
        } catch {
            if(generation===auditGeneration) setText(auditStatus,'Could not load security events.');
        } finally {
            if(generation===auditGeneration) auditButton.disabled=false;
        }
    });
    document.querySelector('#accounts-close').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{password.value='';list.replaceChildren();auditGeneration++;auditButton.disabled=false;auditList.replaceChildren();setText(auditStatus,'');});
    create.addEventListener('submit',async e=>{
        e.preventDefault();const button=create.querySelector('button');button.disabled=true;
        try{await request('/api/accounts','POST',{username:document.querySelector('#new-username').value,password:password.value});
            create.reset();setText(feedback, 'User created.');await refresh();}
        catch(e){setText(feedback, e.message);}finally{password.value='';button.disabled=false;}
    });
}
setupAccounts();

let dataBusy = false;
let remote = null;
let fromServer = false;
let lastReport = -Infinity;
let lastStage = '';

function reportDownload({stage, received, total, completed, count, cached, downloaded}) {
    const now = performance.now();
    const elapsed = (now - remote.startedAt) / 1000;
    if (lastStage !== stage) {
        setText(stageLabel, stage);
        lastStage = stage;
    } else if (now - lastReport < 120) return;
    lastReport = now;
    if (!total) {
        bar.removeAttribute('value');
        setText(detail, '');
        return;
    }
    bar.max = total;
    bar.value = received;
    const mb = n => (n / 1e6).toFixed(1);
    const speed = elapsed >= 2 && downloaded > 0 ? downloaded / elapsed : 0;
    const eta = speed && stage === 'Downloading' ? Math.ceil((total - received) / speed) : 0;
    setText(detail, `${Math.floor(100 * received / total)}% · ${mb(received)} of ${mb(total)} MB · ${completed}/${count} files`
        + ` · ${mb(cached)} MB cached · ${mb(downloaded)} MB downloaded`
        + (eta ? ` · ${mb(speed)} MB/s · about ${eta} s if remaining data is downloaded` : ''));
}

async function loadFromServer(automatic = false) {
    if (!allowServer || !ready || started || aborted || backupBusy || dataBusy) return;
    dataBusy = true;
    selected = false;
    fromServer = true;
    const controller = new AbortController();
    remote = {controller, startedAt: performance.now()};
    lastStage = '';
    panel.hidden = false;
    if (!automatic) panel.scrollIntoView({block: 'nearest'});
    retryDownload.hidden = true;
    cancel.hidden = false;
    updateControls();
    try {
        await importRemote(Module.FS, {signal: controller.signal, report: reportDownload, request:accountId ? accountFetch : fetch,
            useCache: cacheEnabled.checked, forceVerify: !automatic, onCache: state => {setText(cacheStatus, cacheMessages[state]);}});
        selected = true;
        setPreference(sourceKey, 'server');
        setText(useServer, 'Verify server game data');
        say('Server game data is ready. Select Play to start.');
        if (!automatic) play.scrollIntoView({block: 'nearest'});
    } catch (error) {
        setText(stageLabel, controller.signal.aborted ? 'Download canceled.' : 'Download failed.');
        setText(detail, controller.signal.aborted ? '' : (error.message || 'Could not load game data.'));
        retryDownload.hidden = false;
        say(rawText(stageLabel));
    } finally {
        remote = null;
        dataBusy = false;
        cancel.hidden = true;
        updateControls();
    }
}

useServer.hidden = !allowServer;
useServer.addEventListener('click', () => loadFromServer());
retryDownload.addEventListener('click', () => loadFromServer());
cancel.addEventListener('click', () => remote?.controller.abort());
cacheClear.addEventListener('click', async () => {
    if (!allowServer || !ready || started || aborted || backupBusy || dataBusy) return;
    dataBusy = true;
    updateControls();
    try {
        await clearGameCache();
        setPreference(sourceKey, 'ask');
        setText(cacheStatus, 'Game cache cleared. Your saves have not been changed.');
    } catch (error) {
        setText(cacheStatus, 'Could not clear game cache: ' + error.message);
    } finally {
        dataBusy = false;
        updateControls();
    }
});



const syncPanel = document.querySelector('#server-sync');
const syncStatus = document.querySelector('#server-sync-status');
const syncRetry = document.querySelector('#server-sync-retry');
function refreshGameSaveIndicator() {
    const local = rawText(saveStatus);
    const remoteStatus = rawText(syncStatus);
    const warning = /temporary|cannot|failed|not stored|lost|will lose|unavailable|offline|conflict|newer or additional|kept locally|outside the server/i.test(local + ' ' + remoteStatus);
    const busy = /saving to|synchronizing saves|retrying/i.test(local + ' ' + remoteStatus);
    setIconLabel(gameSaveIndicator, warning ? 'Saves: check log' : busy ? 'Saves: working' : 'Save status');
    gameToolbar.dataset.saveState = warning ? 'warning' : busy ? 'busy' : 'ready';
    updateRailLabel();
    gameSaveIndicator.classList.toggle('working', busy && !warning);
    gameSaveIndicator.classList.toggle('attention', warning);
    gameSaveIndicator.title = [local, remoteStatus].filter(Boolean).map(t).join(' ');
    gameSaveIndicator.setAttribute('aria-label', t('Save status.') + ' ' + gameSaveIndicator.title + ' ' + t('Open field log.'));
}
const saveIndicatorObserver = new MutationObserver(refreshGameSaveIndicator);
for (const node of [saveStatus, syncStatus]) saveIndicatorObserver.observe(node, {childList:true, characterData:true, subtree:true});
const syncKey = 'sour-cream-save-revisions-v1' + (separateProfile ? ':' + accountId : '');
let syncMetadata = new Map();
let syncBusy = false;
let syncQueued = false;
let syncPull = false;
let syncTimer;
let syncDelay = 1000;
let saveGeneration = 0;
let conflictSeen = false;

function loadSyncMetadata() {
    try {
        const records = JSON.parse(localStorage.getItem(syncKey) || '[]');
        if (Array.isArray(records) && records.length <= 512) syncMetadata = new Map(records);
    } catch { /* Missing metadata is treated as unknown, never overwritten. */ }
}

function persistRevision(key, previous) {
    syncMetadata.set(key, previous);
    try { localStorage.setItem(syncKey, JSON.stringify([...syncMetadata].slice(-512))); }
    catch { /* Preserve local/server copies even when preferences cannot be stored. */ }
}

function syncDisk(fs) {
    return new Promise((resolve, reject) => fs.syncfs(false, err => err ? reject(err) : resolve()));
}

async function storeServerSave(name, bytes, expectedHash, updatedUtc) {
    if (started || !syncPull || !validName(name) || !validSize(bytes.length)) throw new Error('Save transfer is not available during play.');
    const fs = Module.FS;
    fs.mkdirTree(saveDir);
    const path = saveDir + '/' + name;
    const previous = fs.analyzePath(path).exists ? fs.readFile(path) : null;
    if (expectedHash === null ? previous !== null : !previous || await saveDigest(previous) !== expectedHash)
        throw new Error('A local save changed during synchronization. Nothing was replaced.');
    fs.writeFile(path,bytes);
    // Preserve the server's modification ordering for the engine load menu.
    const mtime = Date.parse(updatedUtc);
    if (Number.isFinite(mtime) && fs.utime) {
        try {fs.utime(path,mtime,mtime);} catch { /* Ordering is not a safety condition. */ }
    }
    try { await syncDisk(fs); }
    catch (error) {
        if (previous) fs.writeFile(path,previous);
        else fs.unlink(path);
        throw error;
    }
}

function queueServerSync(immediate = false) {
    if (!allowServer || !persistent) return;
    syncQueued = true;
    if (syncBusy) return;
    if (immediate) clearTimeout(syncTimer);
    else if (syncTimer) return;
    syncTimer = setTimeout(() => {
        syncTimer = undefined;
        void runServerSync();
    }, immediate ? 0 : syncDelay);
}

async function runServerSync() {
    if (!allowServer || !persistent || syncBusy || pendingSave || syncing || backupBusy) {
        if (syncQueued && !syncBusy) queueServerSync();
        return;
    }
    syncQueued = false;
    syncBusy = true;
    syncPull = !started;
    updateControls();
    setText(syncStatus, 'Synchronizing saves…');
    syncRetry.hidden = true;
    const fs = Module.FS;
    const generation = saveGeneration;
    try {
        const snapshot = savedFiles(fs).flatMap(name => {
            const stat = fs.lstat(saveDir + '/' + name);
            return fs.isFile(stat.mode) ? [{name,size:stat.size}] : [];
        });
        const result = await syncSaves({
            fetcher: accountId ? accountFetch : fetch,
            snapshot,
            pull:syncPull,
            read: async file => {
                if (file.bytes) return file.bytes;
                if (generation !== saveGeneration || pendingSave || syncing) return null;
                const path = saveDir + '/' + file.name;
                return fs.analyzePath(path).exists ? fs.readFile(path) : null;
            },
            store:storeServerSave,
            known:key => syncMetadata.get(key),
            acknowledge:persistRevision,
        });
        conflictSeen ||= result.conflicts;
        setText(syncStatus, conflictSeen
            ? 'Save conflict: both versions were kept. Reopen the launcher if playing, then choose the version in Load Game.'
            : result.remotePending ? 'Newer or additional server saves are available. Reopen the launcher to load them.'
            : result.skipped ? 'Some local saves are outside the server name or size limits.'
            : 'Saves are synchronized with the server.');
        syncDelay = 1000;
    } catch (error) {
        setText(syncStatus, navigator.onLine
            ? 'Saves kept locally. ' + (error.message || 'Synchronization failed.')
            : 'Offline. Saves kept locally and will synchronize when online.');
        syncRetry.hidden = false;
        syncDelay = Math.min(60000, syncDelay * 2);
        syncQueued = true;
    } finally {
        syncBusy = false;
        syncPull = false;
        updateControls();
        if (syncQueued) queueServerSync();
    }
}

syncRetry.addEventListener('click', () => queueServerSync(true));
window.addEventListener('online', () => queueServerSync(true));

function updateControls() {
    const loadingUnavailable = !ready || started || aborted || backupBusy || dataBusy;
    document.querySelector('#language-select').disabled = started || dataBusy || backupBusy || syncing || pendingSave || syncBusy;
    engineLanguage.disabled = started;
    choose.disabled = !localSupported || loadingUnavailable;
    useServer.disabled = !allowServer || loadingUnavailable;
    retryDownload.disabled = useServer.disabled;
    cacheEnabled.disabled = useServer.disabled;
    autoServer.disabled = useServer.disabled || !cacheEnabled.checked;
    cacheClear.disabled = useServer.disabled;
    exportSaves.disabled = !ready || backupBusy || dataBusy;
    refreshSaveChoices();
    rawName.disabled = !ready || backupBusy || dataBusy || !rawName.options.length;
    rawExport.disabled = rawName.disabled || !rawName.value;
    importSaves.disabled = !ready || !persistent || started || aborted || backupBusy || dataBusy || syncPull;
    play.disabled = !selected || started || aborted || backupBusy || dataBusy || syncPull;
    if (accountId) {
        document.querySelector('#account-logout').disabled = started || syncBusy || backupBusy;
        document.querySelector('#account-revoke').disabled = started || syncBusy || backupBusy;
    }
}

function savedFiles(fs) {
    return fs.analyzePath(saveDir).exists
        ? fs.readdir(saveDir).filter(name => /\.sav$/i.test(name)) : [];
}

function renderRecentSaves(names) {
    const newest = names.flatMap(name => {
        try {
            const stat = Module.FS.lstat(saveDir + '/' + name);
            const mtime = new Date(stat.mtime).getTime();
            return Module.FS.isFile(stat.mode) && Number.isFinite(mtime) ? [{name, mtime}] : [];
        } catch { return []; }
    }).sort((a,b) => b.mtime - a.mtime || a.name.localeCompare(b.name)).slice(0, 3);
    const key = JSON.stringify(newest);
    if (key === lastRecentKey) return;
    lastRecentKey = key;
    recentSaves.hidden = newest.length === 0;
    recentSaves.replaceChildren(...newest.map(({name,mtime}) => {
        const row = document.createElement('li');
        const label = document.createElement('span');
        const time = document.createElement('time');
        label.textContent = name;
        time.dateTime = new Date(mtime).toISOString();
        time.textContent = new Date(mtime).toLocaleString(uiLanguage, {dateStyle:'medium',timeStyle:'short'});
        row.append(label,time);
        return row;
    }));
}

function refreshSaveChoices() {
    if (!ready) return;
    const selectedName = rawName.value;
    let names = [];
    try {
        names = savedFiles(Module.FS).sort();
        renderRecentSaves(names);
        setText(saveSummary, names.length
            ? names.length + (names.length === 1 ? ' campaign file available' : ' campaign files available')
              + ' · Choose Load Game after Play.'
            : 'No campaign files yet. Begin a new game.');
    }
    catch { renderRecentSaves([]); setText(saveSummary, 'Campaign files unavailable.'); }
    if (names.length === rawName.options.length &&
        names.every((name, index) => rawName.options[index].value === name)) return;
    rawName.replaceChildren(...names.map(name => new Option(name, name)));
    if (names.includes(selectedName)) rawName.value = selectedName;
}

function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

rawName.addEventListener('change', updateControls);
rawExport.addEventListener('click', () => {
    if (!ready || backupBusy || dataBusy || !rawName.value) return;
    backupBusy = true;
    const name = rawName.value;
    updateControls();
    try {
        const fs = Module.FS;
        if (!savedFiles(fs).includes(name)) throw new Error('This save no longer exists.');
        const path = saveDir + '/' + name;
        const stat = fs.lstat(path);
        if (!fs.isFile(stat.mode) || stat.size > 8 * 1024 * 1024) {
            throw new Error('This save is unsupported or exceeds the size limit.');
        }
        download(makeRawSave(name, fs.readFile(path)), name);
        setText(backupStatus, 'Save download started. Import the .sav on Android or desktop.');
    } catch (error) {
        setText(backupStatus, 'Could not export save: ' + error.message);
    } finally {
        backupBusy = false;
        updateControls();
    }
});

exportSaves.addEventListener('click', async () => {
    if (!ready || backupBusy || dataBusy) return;
    backupBusy = true;
    updateControls();
    try {
        const fs = Module.FS;
        let size = 0;
        const saves = savedFiles(fs).sort().map(name => {
            const path = saveDir + '/' + name;
            const stat = fs.lstat(path);
            size += stat.size;
            if (!fs.isFile(stat.mode) || stat.size > 8 * 1024 * 1024 || size > 32 * 1024 * 1024) {
                throw new Error('The saves contain an unsupported file or exceed the backup size limit.');
            }
            return {name, bytes: fs.readFile(path)};
        });
        const backup = await makeBackup(saves);
        download(backup, 'sour-cream-' + new Date().toISOString().slice(0, 10) + '.scsaves');
        setText(backupStatus, 'Backup download started: ' + saves.length + ' save(s). Keep the file somewhere safe.');
    } catch (error) {
        setText(backupStatus, 'Could not export saves: ' + error.message);
    } finally {
        backupBusy = false;
        updateControls();
    }
});

importSaves.addEventListener('change', async () => {
    const file = importSaves.files[0];
    importSaves.value = '';
    refreshFileInput(importSaves);
    if (!file || !ready || !persistent || started || aborted || backupBusy || dataBusy || syncPull) return;
    backupBusy = true;
    updateControls();
    const fs = Module.FS;
    const written = [];
    try {
        setText(backupStatus, 'Checking the selected file…');
        const saves = /\.sav$/i.test(file.name) ? [await readRawSave(file)] : await readBackup(file);
        const existing = fs.analyzePath(saveDir).exists ? fs.readdir(saveDir) : [];
        const names = new Set(existing.map(saveKey));
        if (saves.some(save => names.has(saveKey(save.name)))) {
            throw new Error('Existing saves have the same names. Nothing was replaced. Rename the file or import into a clean browser profile.');
        }
        fs.mkdirTree(saveDir);
        for (const {name, bytes} of saves) {
            const path = saveDir + '/' + name;
            if (fs.analyzePath(path).exists) throw new Error('A save with that name already exists.');
            written.push(path);
            // Emscripten uses Linux flag values: O_WRONLY | O_CREAT | O_EXCL.
            fs.writeFile(path, bytes, {flags: 1 | 64 | 128});
        }
        // Only possible before Play, so no game save or retry can race this write.
        await new Promise((resolve, reject) => fs.syncfs(false, err => err ? reject(err) : resolve()));
        saveGeneration++;
        queueServerSync(true);
        setText(backupStatus, 'Imported ' + saves.length + ' save(s) into this browser. Use Load Game after Play.');
    } catch (error) {
        for (const path of written) if (fs.analyzePath(path).exists) fs.unlink(path);
        setText(backupStatus, 'Could not import saves: ' + error.message);
    } finally {
        backupBusy = false;
        updateControls();
    }
});

function profileLock() {
    // Keep at most one writer per origin, for the lifetime of the tab.
    return new Promise(resolve => {
        if (!navigator.locks) return resolve(false);
        navigator.locks.request(profileLockName, {ifAvailable: true}, async lock => {
            resolve(Boolean(lock));
            if (lock) await new Promise(() => {});
        }).catch(() => resolve(false));
    });
}

async function restoreProfile() {
    if (!await profileLock()) {
        setText(saveStatus, 'Browser save storage is unavailable or in use in another tab. This session is temporary.');
        return;
    }
    const fs = Module.FS;
    let mounted = false;
    try {
        fs.mkdirTree(storageDir);
        fs.mount(fs.filesystems.IDBFS, {}, storageDir);
        mounted = true;
        await new Promise((resolve, reject) => fs.syncfs(true, err => err ? reject(err) : resolve()));
        if (separateProfile) {
            if (fs.analyzePath(profileDir).exists) fs.rmdir(profileDir);
            fs.symlink(storageDir, profileDir);
        }
        persistent = true;
        setText(saveStatus, 'Browser save storage is ready.');
    } catch (error) {
        if (mounted) fs.unmount(storageDir);
        setText(saveStatus, 'Could not open browser save storage. This session is temporary.');
    }
}

function flushProfile() {
    if (!persistent || syncing || !pendingSave) return;
    syncing = true;
    pendingSave = false;
    retry.hidden = true;
    setText(saveStatus, 'Saving to this browser…');
    const finish = error => {
        syncing = false;
        if (error) {
            pendingSave = true;
            if (allowServer && fromServer && cacheEnabled.checked && !cacheRecoveryAttempted) {
                cacheRecoveryAttempted = true;
                syncing = true;
                setText(saveStatus, 'Local save failed. Freeing game cache and retrying…');
                clearGameCache().then(() => {
                    setText(cacheStatus, 'Game cache cleared to recover space for your saves.');
                    syncing = false;
                    flushProfile();
                }).catch(() => {
                    syncing = false;
                    setText(saveStatus, 'Save not stored in this browser. Keep this tab open and retry.');
                    retry.hidden = false;
                });
                return;
            }
            setText(saveStatus, 'Save not stored in this browser. Keep this tab open and retry.');
            retry.hidden = false;
        } else if (pendingSave) {
            queueMicrotask(flushProfile);
        } else {
            setText(saveStatus, 'Saved in this browser.');
            saveGeneration++;
            queueServerSync(true);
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

// With a short landscape viewport the game fits, but Chrome can leave it on
// the old scroll position after rotation. Follow the active game, not a user
// interacting with the backup/import controls above it.
const landscape = window.matchMedia('(orientation: landscape)');
let frameGame = 0;
function frameActiveGame() {
    cancelAnimationFrame(frameGame);
    frameGame = requestAnimationFrame(() => {
        frameGame = requestAnimationFrame(() => {
            if (!canvas.hidden && document.activeElement === canvas && !movieDialog.open) {
                if (!document.fullscreenElement) gameStage.scrollIntoView({block: 'nearest', inline: 'nearest'});
            }
        });
    });
}
landscape.addEventListener('change', frameActiveGame);
window.addEventListener('resize', frameActiveGame);
window.visualViewport?.addEventListener('resize', frameActiveGame);


function say(message) { setText(status, message); }

function showFailure(message) {
    aborted = true;
    if (fromServer) setText(stageLabel, 'Could not start the game.');
    choose.disabled = true;
    updateControls();
    canvas.hidden = true;
    document.body.classList.remove('game-active');
    fullscreenGame.hidden = true;
    gameSaveIndicator.hidden = true;
    setRailCollapsed(false); // The recovery action must stay reachable.
    if (document.fullscreenElement === gameStage) document.exitFullscreen().catch(() => {});
    reload.hidden = false;
    say(message);
}

const movieInput = document.querySelector('#movie-files');
const movieDialog = document.querySelector('#movie-dialog');
const movieVideo = document.querySelector('#movie-player');
const movieStatus = document.querySelector('#movie-state');
let movieURL = null;

function stopMovie() {
    if (!movieURL) return;
    const url = movieURL;
    movieURL = null;
    movieVideo.pause();
    movieVideo.removeAttribute('src');
    movieVideo.load();
    URL.revokeObjectURL(url);
    movieDialog.close();
    canvas.focus();
}
movieVideo.addEventListener('ended', () => { if (movieVideo.ended) stopMovie(); });
movieVideo.addEventListener('error', () => { if (movieVideo.error) stopMovie(); });
movieDialog.addEventListener('cancel', event => {
    event.preventDefault();
    stopMovie();
});
document.querySelector('#movie-skip').addEventListener('click', stopMovie);
window.addEventListener('pagehide', stopMovie);

const webMovie = {
    start(filename) {
        stopMovie();
        const leaf = filename.replaceAll(String.fromCharCode(92), '/').split('/').pop().toLowerCase();
        if (!/^[a-z0-9_]+[.]smk$/.test(leaf)) return false;
        const name = leaf.slice(0, -4) + '.webm';
        const files = Array.from(movieInput.files).filter(file => file.name.toLowerCase() === name);
        if (files.length !== 1 || files[0].size === 0 || files[0].size > 32 * 1024 * 1024) return false;
        movieURL = URL.createObjectURL(files[0]);
        const playing = movieURL;
        movieVideo.src = playing;
        setText(movieStatus, '');
        movieDialog.showModal();
        movieVideo.play().catch(error => {
            if (movieURL !== playing) return;
            if (error.name === 'NotAllowedError') {
                setText(movieStatus, 'Press Play or Skip cutscene to continue.');
            } else {
                stopMovie();
            }
        });
        return true;
    },
    active() { return movieURL !== null; },
    stop: stopMovie,
};

window.Module = {
    webMovie,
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
        if (!localSupported && !allowServer) {
            showFailure('This browser does not support selecting a directory. Try Chromium on a desktop.');
            return;
        }
        await restoreProfile();
        if (allowServer && persistent) {
            loadSyncMetadata();
            syncPanel.hidden = false;
            await runServerSync();
        }
        if (aborted) return;
        const source = getPreference(sourceKey);
        // Existing cached installs are migrated automatically. Fresh installs
        // still consent to the first potentially large download.
        const automatic = allowServer && cacheEnabled.checked && autoServer.checked &&
            (source === 'server' || (source === null && await hasGameCache()));
        ready = true;
        if (automatic) {
            await loadFromServer(true);
            return;
        }
        updateControls();
        say(allowServer
            ? (localSupported ? 'Use server game data or choose the local Data folder.' : 'Use server game data.')
            : 'Choose the installed game directory or its Data folder.');
    },
    webAutosaveMinutes: 0,
    onSaveWritten() {
        queueMicrotask(updateControls);
        if (!persistent) {
            setText(saveStatus, 'Saved for this tab only. Closing or reloading it will lose this save.');
            return;
        }
        pendingSave = true;
        queueMicrotask(flushProfile);
    },
    onAutosaveFailed() {
        setText(saveStatus, 'Autosave failed. Try saving manually.');
    },
    onAbort() { showFailure(lastError || 'The engine stopped. Reload this page to try again.'); },
};

choose.addEventListener('change', async () => {
    if (!ready || started || aborted || backupBusy || dataBusy || !choose.files.length) return;
    dataBusy = true;
    selected = false;
    fromServer = false;
    panel.hidden = true;
    updateControls();
    try {
        const plan = planFolder(choose.files);
        say('Reading local files…');
        await importFolder(Module.FS, plan, (i, total) => {
            if (i === total || i % 16 === 0) say(`Reading local files: ${i} of ${total}`);
        });
        selected = true;
        setPreference(sourceKey, 'local');
        setText(useServer, 'Use server game data');
        updateControls();
        say(`Ready: ${plan.entries.length} files read locally. Select Play to start.`);
    } catch (error) {
        clearFolder(Module.FS);
        say(error instanceof Error ? error.message : 'Could not read the selected game folder.');
    } finally {
        choose.value = '';
        refreshFileInput(choose);
        dataBusy = false;
        updateControls();
    }
});

play.addEventListener('click', () => {
    if (!selected || started || aborted || backupBusy || dataBusy || syncPull) return;
    started = true;
    choose.disabled = true;
    updateControls();
    Module.webAutosaveMinutes = persistent ? Number(autosave.value) : 0;
    autosave.disabled = true;
    canvas.hidden = false;
    document.body.classList.add('game-active');
    fullscreenGame.hidden = !document.fullscreenEnabled || !gameStage.requestFullscreen;
    gameSaveIndicator.hidden = false;
    setRailCollapsed(preferredRailCollapsed);
    updateFullscreen();
    refreshGameSaveIndicator();
    canvas.focus({preventScroll: true});
    frameActiveGame();
    reload.hidden = false;
    say('Starting the engine…');
    if (fromServer) setText(stageLabel, 'Starting the game…');
    try {
        // One explicit gesture after file selection so the browser can unlock audio.
        const args = ['-gamedir', gameRoot, '-ui-language', engineLanguage.value === 'pt-PT' ? 'pt-PT' : 'original'];
        const result = Module.callMain(args);
        if (aborted) return;
        if (result !== 0) {
            showFailure(lastError || 'The engine could not start. Reload and verify the original game data.');
        } else {
            sessionStarted = true;
            if (fromServer) setText(stageLabel, 'Game started.');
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
        if (!window.confirm(t(warning))) return;
    }
    // The launcher already asked; don't show the browser prompt a second time.
    window.removeEventListener('beforeunload', confirmLeaving);
    location.reload();
});

const script = document.createElement('script');
script.src = 'ja2.js';
script.onerror = () => showFailure('Could not load the engine. Check that the local preview was built and served.');
document.head.append(script);
