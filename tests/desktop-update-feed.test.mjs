import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { downloadUpdate, findUpdate } from '../desktop/update-feed.mjs';

const feed = 'https://docamole.dev/updates/desktop.json';
const api = 'https://api.github.com/repos/pietrax/docamole/releases/tags/desktop-v';
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/42/zip?sig=temporary';
const arm = 'macos-arm64-notarized';
const desktop = { current: '3.0.0-alpha.9', platform: 'darwin', arch: 'arm64' };
const data = Buffer.from('PK-contents-of-zip');
const pin = { size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
const entry = version => version ? { version, assets: {
  [arm]: { ...pin }, 'macos-x64-notarized': { ...pin }, 'windows-x64': { ...pin },
} } : null;
const channels = (preview = '3.0.0-alpha.10', stable = null) =>
  ({ schema: 1, preview: entry(preview), stable: entry(stable) });

function github(version = '3.0.0-alpha.10', target = arm) {
  const tag = 'desktop-v' + version;
  const name = 'docamole-' + version + '-' + target + '.zip';
  return {
    tag_name: tag, draft: false, prerelease: version.includes('-'), published_at: '2026-12-21T14:29:02Z',
    assets: [{
      name, state: 'uploaded', size: pin.size, digest: 'sha256:' + pin.sha256,
      browser_download_url: 'https://github.com/pietrax/docamole/releases/download/' + tag + '/' + name,
    }],
  };
}

function check(manifest, info, options = desktop) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return Response.json(url === feed ? manifest : info);
  };
  return { requests, result: findUpdate({ ...options, fetchImpl }) };
}

test('chooses only the current CPU, OS and notarized Mac packages, verifying with independent metadata', async () => {
  for (const [platform, arch, target] of [
    ['darwin', 'arm64', arm], ['darwin', 'x64', 'macos-x64-notarized'], ['win32', 'x64', 'windows-x64'],
  ]) {
    const info = github(undefined, target);
    const { result, requests } = check(channels(), info, { ...desktop, platform, arch });
    assert.deepEqual(await result, {
      version: '3.0.0-alpha.10', url: info.assets[0].browser_download_url, ...pin,
    });
    assert.deepEqual(requests.map(r => r.url), [feed, api + '3.0.0-alpha.10']);
    assert.equal(requests[0].init.signal, requests[1].init.signal);
    for (const { init } of requests) {
      assert.equal(init.redirect, 'manual');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.headers['User-Agent'], 'Docamole');
      assert.equal(init.cache, 'no-store');
    }
  }
  for (const options of [{ platform: 'linux', arch: 'x64' }, { platform: 'win32', arch: 'arm64' }]) {
    const { requests, result } = check(channels(), github(), { ...desktop, ...options });
    await assert.rejects(result);
    assert.equal(requests.length, 0);
  }
});

test('stable never opts into previews, and previews follow the highest newer release', async () => {
  for (const [current, preview, stable, expected] of [
    ['3.0.0-alpha.4', '3.0.0-alpha.4', '3.0.0', '3.0.0'],
    ['3.0.0', '3.0.0-alpha.4', '3.0.0', null],
    ['3.0.0-alpha.9', '3.0.0-alpha.10', '2.0.0', '3.0.0-alpha.10'],
    ['3.0.0-alpha.10', '3.0.0-beta.0', null, '3.0.0-beta.0'],
    ['3.0.0-beta.20', '3.0.0-rc.2', null, '3.0.0-rc.2'],
    ['3.0.0-rc.3', '3.0.0-rc.4', '3.0.0', '3.0.0'],
    ['3.0.0-rc.3', '3.1.0-alpha.1', '3.0.0', '3.1.0-alpha.1'],
    ['3.0.0', '4.0.0-alpha.1', '3.0.1', '3.0.1'],
    ['3.9.9', null, '3.10.0', '3.10.0'],
    ['9.9.9', null, '10.0.0', '10.0.0'],
    ['3.0.0', '4.0.0-alpha.1', null, null],
    ['3.0.0', null, '3.0.0', null],
    ['3.0.0-alpha.10', '3.0.0-alpha.9', '2.9.9', null],
    ['3.0.0-rc.2', null, null, null],
  ]) {
    const { requests, result } = check(channels(preview, stable), expected && github(expected), { ...desktop, current });
    assert.equal((await result)?.version ?? null, expected);
    assert.equal(requests.length, expected ? 2 : 1);
  }
});

test('malformed channels, versions and pins fail before any GitHub request', async () => {
  const invalidPins = [
    null, { size: 0 }, { size: 1.5 }, { size: '20' }, { size: 512 * 1024 * 1024 + 1 },
    { sha256: 'x'.repeat(64) }, { sha256: 'sha256:' + pin.sha256 }, { sha256: pin.sha256.toUpperCase() },
  ].map(change => {
    const manifest = channels();
    manifest.preview.assets[arm] = change && { ...pin, ...change };
    return manifest;
  });
  for (const manifest of [
    null, { ...channels(), schema: 2 }, channels('3.0.0'), channels(null, '3.0.0-beta.1'),
    ...['4.0.0-alpha.01', '04.0.0-alpha.1', '4.0.0-nightly.1', '4.0.0-rc', '4.0.0-alpha.2/../path',
      '4.0.0-rc.2+build', '4.0.0-rc.2\n', '4.0.0-alpha.9007199254740992', 4].map(v => channels(v)), ...invalidPins,
  ]) {
    const { requests, result } = check(manifest, github());
    await assert.rejects(result);
    assert.equal(requests.length, 1);
  }
});

test('rejects mismatched, unpublished, incomplete or ambiguous GitHub releases', async () => {
  const info = github();
  const [asset] = info.assets;
  for (const change of [
    { tag_name: 'v3.0.0-alpha.10' }, { draft: true }, { published_at: null }, { prerelease: false },
    { assets: [] }, { assets: [asset, asset] }, ...[
      { size: pin.size + 1 }, { digest: 'sha256:' + '0'.repeat(64) }, { digest: undefined },
      { state: 'new' }, { name: 'another.zip' }, { browser_download_url: 'https://example.com/zip' },
    ].map(fields => ({ assets: [{ ...asset, ...fields }] })),
  ]) {
    await assert.rejects(check(channels(), { ...info, ...change }).result);
  }
});

test('metadata must be direct, bounded JSON, even on chunked responses', async () => {
  for (const response of [
    Response.redirect(cdn), new Response('offline', { status: 503 }), new Response('not json'),
    Response.json(channels(), { headers: { 'content-length': '99999999' } }),
    new Response(' '.repeat(256 * 1024) + JSON.stringify(channels())),
  ]) {
    await assert.rejects(findUpdate({ ...desktop, fetchImpl: async () => response }));
  }
});

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'docamole-update-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, release: await check(channels(), github()).result };
}

test('streams a ZIP with monotonic progress and one deadline across vetted redirects', async t => {
  const options = await setup(t);
  const progress = [];
  const requests = [];
  const path = await downloadUpdate({
    ...options, onProgress: p => progress.push(p), fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url !== cdn) return Response.redirect(cdn);
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(data.subarray(0, 9));
        controller.enqueue(data.subarray(9));
        controller.close();
      } }));
    },
  });
  assert.deepEqual(await readFile(path), data);
  assert.deepEqual(progress, [50, 99, 100]);
  assert.deepEqual(requests.map(r => r.url), [options.release.url, cdn]);
  assert.equal(requests[0].init.signal, requests[1].init.signal);
  assert.ok(requests.every(r => r.init.redirect === 'manual' && r.init.credentials === 'omit'));
  await assert.rejects(downloadUpdate({ ...options, fetchImpl: async () => new Response('other') }));
  assert.deepEqual(await readFile(path), data);
});

test('does not contact arbitrary URLs or follow redirects outside GitHub release storage', async t => {
  const options = await setup(t);
  for (const location of [
    'https://localhost/', 'https://release-assets.githubusercontent.com.evil.example/',
    'http://release-assets.githubusercontent.com/path', 'https://user@release-assets.githubusercontent.com/',
    'https://objects.githubusercontent.com:8443/path', 'blob:' + cdn, 'file:///unsafe',
  ]) {
    let calls = 0;
    const fetchImpl = async () => { calls++; return Response.redirect(location); };
    await assert.rejects(downloadUpdate({ ...options, release: { ...options.release, url: location }, fetchImpl }));
    assert.equal(calls, 0);
    await assert.rejects(downloadUpdate({ ...options, fetchImpl }));
    assert.equal(calls, 1);
  }
  let hops = 0;
  await assert.rejects(downloadUpdate({ ...options, fetchImpl: async () => { hops++; return Response.redirect(cdn); } }));
  assert.equal(hops, 4);
  assert.deepEqual(await readdir(options.directory), []);
});

test('removes partial files and never marks failed or canceled transfers complete', async t => {
  const options = await setup(t);
  for (const fetchImpl of [
    async () => new Response(data, { status: 206 }),
    async () => new Response(data, { headers: { 'content-length': '1' } }),
    async () => new Response(data.subarray(1)),
    async () => new Response(Buffer.alloc(data.length)),
    async () => new Response(Buffer.alloc(data.length + 1)),
    async () => { throw Error('signed-url-secret'); },
    async () => new Response(data),
  ]) {
    const progress = [];
    const abort = new AbortController();
    const onProgress = percent => {
      progress.push(percent);
      if (percent === 99) abort.abort();
    };
    await assert.rejects(downloadUpdate({ ...options, fetchImpl, onProgress, signal: abort.signal }),
      error => !error.message.includes('secret'));
    assert.equal(progress.includes(100), false);
    assert.deepEqual(await readdir(options.directory), []);
  }
});
