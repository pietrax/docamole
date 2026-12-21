import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { markMcpSession } from '../desktop/mcp.mjs';
import { createUpdater, prepareMacUpdate } from '../desktop/updates.mjs';

const release = { version: '3.0.1', sha256: '1'.repeat(64), size: 12, url: 'https://example.invalid/' };
const current = '3.0.0';

async function fixture(t, options = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'updater test '));
  const events = [];
  const updater = await createUpdater({
    enabled: true, profile, platform: 'win32', arch: 'x64', current,
    find: async () => release,
    download: async ({ directory, onProgress }) => {
      onProgress(50);
      return join(directory, 'update.zip');
    },
    notify: value => events.push(value),
    ...options,
  });
  t.after(async () => {
    await updater.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  return { ...updater, events, profile };
}

test('developer and smoke-test builds do not check for or install anything', async t => {
  const { actions, start, events } = await fixture(t, { enabled: false, find: assert.fail });
  start();
  assert.equal((await actions.checkUpdates()).phase, 'unsupported');
  assert.equal((await actions.setAutomatic(true)).automatic, false);
  await actions.downloadUpdate('/not-authorized');
  await actions.restartForUpdate();
  assert.deepEqual(events, []);
});

test('startup checks are throttled, the toggle persists and checking manually stays possible', async t => {
  const { actions, profile, stop } = await fixture(t, { find: async () => null });
  assert.equal(actions.updateStatus().automatic, true);
  assert.equal((await actions.checkUpdates()).phase, 'current');
  await assert.rejects(actions.setAutomatic(1));
  await actions.setAutomatic(false);
  await stop();
  const saved = JSON.parse(await readFile(join(profile, 'updates.json')));
  assert.equal(saved.automatic, false);
  assert.ok(saved.lastCheck > 0);
  let visits = 0;
  const second = await createUpdater({
    current, profile, platform: 'win32', arch: 'x64', enabled: true, notify() {},
    find: async () => { visits++; return null; },
  });
  t.after(() => second.stop());
  assert.equal(second.actions.updateStatus().automatic, false);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  second.start();
  t.mock.timers.tick(1001);
  assert.equal(visits, 0);
  await second.actions.setAutomatic(true);
  t.mock.timers.tick(1001);
  assert.equal(visits, 0);
  t.mock.timers.tick(86_400_000);
  assert.equal(visits, 1);
  await Promise.resolve();
  await second.actions.setAutomatic(false);
  await second.actions.checkUpdates();
  assert.equal(visits, 2);
});

test('a check only reports a version, one download prepares it, only restart hands off', async t => {
  const calls = [];
  const f = await fixture(t, {
    prepareWindows: async options => {
      assert.equal(options.version, release.version);
      assert.equal(options.sha256, release.sha256);
      assert.equal(options.current, current);
      calls.push('prepare');
      return { restart: () => calls.push('install'), dispose: () => calls.push('dispose') };
    },
    quit: () => calls.push('quit'),
  });
  const a = f.actions;
  await a.downloadUpdate();
  await a.restartForUpdate();
  const status = await a.checkUpdates();
  assert.equal(status.available, release.version);
  assert.ok(!JSON.stringify(status).includes('https:'));
  assert.deepEqual(calls, []);
  await Promise.all([a.downloadUpdate(), a.downloadUpdate()]);
  assert.deepEqual(calls, ['prepare']);
  assert.ok(f.events.some(event => event.percent === 50));
  assert.equal((await a.checkUpdates()).phase, 'ready');
  await Promise.all([a.restartForUpdate(), a.restartForUpdate()]);
  await f.stop();
  assert.deepEqual(calls, ['prepare', 'install', 'quit']);
});

test('fails closed on offline checks, damaged downloads and an unsuitable location, allows retry', async t => {
  let offline = true, corrupt = true, opened;
  const { actions, profile } = await fixture(t, {
    find: async () => { if (offline) throw Error('private'); return release; },
    download: async () => { if (corrupt) throw Error('private'); return 'fake.zip'; },
    prepareWindows: async () => { throw Object.assign(Error('private'), { code: 'LOCATION' }); },
    openExternal: url => { opened = url; },
  });
  assert.equal((await actions.checkUpdates()).error, 'check');
  await actions.openUpdateRelease('https://example.invalid');
  assert.equal(opened, undefined);
  offline = false;
  await actions.checkUpdates();
  assert.equal((await actions.downloadUpdate()).error, 'download');
  corrupt = false;
  await actions.checkUpdates();
  assert.equal((await actions.downloadUpdate()).error, 'location');
  assert.deepEqual(await readdir(join(profile, 'updates')), []);
  assert.ok(!JSON.stringify(actions.updateStatus()).includes('private'));
  await actions.openUpdateRelease('https://example.invalid');
  assert.equal(opened, 'https://github.com/pietrax/docamole/releases/tag/desktop-v' + release.version);
});

test('quitting cancels unfinished downloads and removes their private directory', async t => {
  const started = Promise.withResolvers();
  const f = await fixture(t, {
    download: async ({ signal }) => {
      started.resolve();
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  });
  await f.actions.checkUpdates();
  const pending = f.actions.downloadUpdate();
  await started.promise;
  await f.stop();
  await pending;
  assert.deepEqual(await readdir(join(f.profile, 'updates')), []);
});

test('Squirrel reads the verified ZIP locally, waits for native verification, and rejects errors', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'native updater '));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const zipPath = join(folder, 'update.zip');
  const native = new EventEmitter();
  let feed, restarted = false;
  native.setFeedURL = options => { feed = options; };
  native.checkForUpdates = () => native.emit('update-downloaded');
  native.quitAndInstall = () => { restarted = true; };
  const prepared = await prepareMacUpdate({ ...release, autoUpdater: native, zipPath });
  assert.equal(feed.serverType, 'default');
  assert.equal(feed.url, pathToFileURL(join(folder, 'release.json')).href);
  assert.deepEqual(JSON.parse(await readFile(new URL(feed.url))), {
    name: release.version, sha256: release.sha256, size: release.size, url: pathToFileURL(zipPath).href,
  });
  assert.equal(restarted, false);
  await prepared.restart();
  assert.equal(restarted, true);
  for (const event of ['error', 'update-not-available']) {
    await rm(new URL(feed.url));
    native.checkForUpdates = () => native.emit(event, Error('bad signature'));
    await assert.rejects(prepareMacUpdate({ ...release, autoUpdater: native, zipPath }));
    assert.deepEqual(native.eventNames(), []);
  }
});

test('a failed Windows handoff keeps the app open and removes the staged copy', async t => {
  let disposed = false;
  const { actions } = await fixture(t, {
    prepareWindows: async () => ({
      restart() { throw Error('locked'); },
      async dispose() { disposed = true; },
    }),
    quit: assert.fail,
  });
  await actions.checkUpdates();
  await actions.downloadUpdate();
  assert.equal((await actions.restartForUpdate()).error, 'install');
  assert.ok(disposed);
});

test('restart waits for a connected MCP client to exit without losing the verified download', async t => {
  let restarted = 0;
  const { profile, actions } = await fixture(t, {
    prepareWindows: async () => ({ restart() { restarted++; } }),
    quit() {},
  });
  const end = markMcpSession(profile);
  await actions.checkUpdates();
  await actions.downloadUpdate();
  const busy = await actions.restartForUpdate();
  assert.equal(busy.phase, 'ready');
  assert.equal(busy.error, 'mcp');
  assert.equal(restarted, 0);
  end();
  await actions.restartForUpdate();
  assert.equal(restarted, 1);
});
