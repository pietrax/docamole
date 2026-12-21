import { constants } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { activeMcpSession } from './mcp.mjs';
import { findUpdate, downloadUpdate } from './update-feed.mjs';
import { prepareWindowsUpdate } from './update-windows.mjs';

const day = 86_400_000;
const remove = path => rm(path, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});

// Squirrel gets a private, local feed with the exact ZIP the user selected.
// No second network request, HTTP listener or changes to App Transport Security.
// Squirrel checks the new app's code signature before reporting readiness.
export async function prepareMacUpdate({ autoUpdater, zipPath, version, sha256, size }) {
  const feed = join(dirname(zipPath), 'release.json');
  await writeFile(feed, JSON.stringify({
    url: pathToFileURL(zipPath).href, name: version, sha256, size,
  }), { flag: 'wx', mode: 0o600 });
  await new Promise((resolve, reject) => {
    let waiting = true;
    const done = () => finish(resolve);
    const failed = () => finish(() => reject(Error('Could not prepare the Mac application.')));
    const watchdog = setTimeout(failed, 5 * 60_000);
    watchdog.unref();
    function finish(callback) {
      clearTimeout(watchdog);
      waiting = false;
      autoUpdater.off('update-downloaded', done);
      autoUpdater.off('update-not-available', failed);
      autoUpdater.off('error', failed);
      callback();
    }
    autoUpdater.once('update-downloaded', done);
    autoUpdater.once('update-not-available', failed);
    autoUpdater.once('error', failed);
    try {
      autoUpdater.setFeedURL({ url: pathToFileURL(feed).href, serverType: 'default' });
      if (waiting) autoUpdater.checkForUpdates();
    } catch { failed(); }
  });
  return { restart: () => autoUpdater.quitAndInstall() };
}

async function ensureMacLocation(exePath) {
  try {
    if (exePath.includes('/AppTranslocation/')) throw Error();
    await access(join(dirname(exePath), '../../..'), constants.W_OK);
  } catch {
    throw Object.assign(Error('Move Docamole to a writable Applications folder.'), { code: 'LOCATION' });
  }
}

export async function createUpdater({
  current, profile, enabled, notify, openExternal, autoUpdater, quit,
  platform = process.platform, arch = process.arch, exePath = process.execPath,
  find = findUpdate, download = downloadUpdate, prepareWindows = prepareWindowsUpdate,
}) {
  const mac = platform === 'darwin';
  const supported = enabled && (mac ? ['arm64', 'x64'].includes(arch) : platform === 'win32' && arch === 'x64');
  const settings = join(profile, 'updates.json');
  const cache = join(profile, 'updates');
  let automatic = supported;
  let lastCheck = 0;
  let timer, release, installer, directory, request, pending;
  let closing = false;
  let restarting = false;
  let saving = Promise.resolve();
  if (supported) {
    try {
      const prefs = JSON.parse(await readFile(settings, 'utf8'));
      automatic = prefs.automatic === true;
      if (Number.isSafeInteger(prefs.lastCheck) && prefs.lastCheck <= Date.now()) lastCheck = prefs.lastCheck;
    } catch (error) {
      if (error.code !== 'ENOENT') automatic = false;
    }
    // A previous run may have been interrupted or handed off to the Windows helper.
    for (const name of await readdir(cache).catch(() => [])) {
      if (/^package-[A-Za-z0-9]{6}$/.test(name)) void remove(join(cache, name));
    }
  }

  let state = { current, platform: mac ? 'mac' : 'windows', automatic, phase: supported ? 'idle' : 'unsupported' };
  function change(phase, detail = {}) {
    state = { current, platform: state.platform, automatic, phase, ...detail };
    if (!closing) notify(state);
    return state;
  }
  function save() {
    const json = JSON.stringify({ automatic, lastCheck });
    saving = saving.catch(() => {}).then(async () => {
      await writeFile(settings + '.tmp', json, { mode: 0o600 });
      await rename(settings + '.tmp', settings);
    });
    return saving;
  }
  function schedule() {
    clearTimeout(timer);
    if (!automatic || closing || !supported || installer) return;
    timer = setTimeout(() => {
      if (automatic && !closing) void check();
    }, Math.max(1000, lastCheck + day - Date.now()));
    timer.unref();
  }
  async function check() {
    if (!supported || closing || restarting || ['checking', 'downloading', 'ready'].includes(state.phase)) return state;
    clearTimeout(timer);
    change('checking');
    release = undefined;
    try {
      release = await find({ current, platform, arch });
      return release ? change('available', { available: release.version }) : change('current');
    } catch {
      return change('error', { error: 'check' });
    } finally {
      lastCheck = Date.now();
      void save().catch(() => {});
      schedule();
    }
  }
  async function discard() {
    await installer?.dispose?.().catch(() => {});
    installer = undefined;
    if (directory) await remove(directory);
    directory = undefined;
  }
  async function startDownload() {
    if (closing || !release || state.phase !== 'available') return state;
    clearTimeout(timer);
    const available = release.version;
    change('downloading', { available, percent: 0 });
    request = new AbortController();
    let error = 'download';
    try {
      if (mac) await ensureMacLocation(exePath);
      await mkdir(cache, { recursive: true, mode: 0o700 });
      directory = await mkdtemp(join(cache, 'package-'));
      const zipPath = await download({
        release, directory, signal: request.signal,
        onProgress: percent => change('downloading', { available, percent: Math.min(percent, 99) }),
      });
      request.signal.throwIfAborted();
      error = 'install';
      const options = { ...release, exePath, current, zipPath, signal: request.signal };
      installer = mac ? await prepareMacUpdate({ autoUpdater, ...options }) : await prepareWindows(options);
      if (closing) await discard();
      return change('ready', { available });
    } catch (cause) {
      await discard();
      schedule();
      return change('error', { error: cause.code === 'LOCATION' ? 'location' : error, available });
    } finally {
      request = undefined;
    }
  }
  function installError() {
    if (restarting && mac && !closing) {
      restarting = false;
      void discard().then(() => {
        schedule();
        change('error', { error: 'install', available: release.version });
      });
    }
  }
  if (supported && mac) autoUpdater.on('error', installError);
  const actions = {
    updateStatus: () => state,
    checkUpdates: check,
    setAutomatic: async value => {
      if (typeof value !== 'boolean') throw Error('Expected a boolean.');
      if (!supported || closing) return state;
      automatic = value;
      schedule();
      change(state.phase, { ...state, automatic });
      await save();
      return state;
    },
    downloadUpdate: () => {
      if (!pending) pending = startDownload().finally(() => { pending = undefined; });
      return pending;
    },
    restartForUpdate: async () => {
      if (closing || restarting || state.phase !== 'ready' || !installer) return state;
      restarting = true;
      try {
        if (await activeMcpSession(profile)) {
          restarting = false;
          return change('ready', { error: 'mcp', available: release.version });
        }
        await installer.restart();
        if (!mac) quit();
        return state;
      } catch (cause) {
        restarting = false;
        if (cause.code === 'LOCATION') return change('ready', { error: 'mcp', available: release.version });
        await discard();
        schedule();
        return change('error', { error: 'install', available: release.version });
      }
    },
    openUpdateRelease: () => {
      if (release) return openExternal('https://github.com/pietrax/docamole/releases/tag/desktop-v' + release.version);
    },
  };
  return {
    actions, start: schedule,
    async stop() {
      closing = true;
      clearTimeout(timer);
      request?.abort();
      if (!mac) await pending;
      if (!restarting && !request) await discard();
      await saving.catch(() => {});
    },
  };
}
