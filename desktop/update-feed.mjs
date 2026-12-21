import { createHash } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';

const feed = 'https://docamole.dev/updates/desktop.json';
const api = 'https://api.github.com/repos/pietrax/docamole/releases/tags/desktop-v';
const downloads = 'https://github.com/pietrax/docamole/releases/download/desktop-v';
const cdns = ['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'];
const targets = ['macos-arm64-notarized', 'macos-x64-notarized', 'windows-x64'];
const maxMetadata = 256 * 1024;
const maxZip = 512 * 1024 * 1024;

// Only Desktop's release channels are supported. Numeric components (including
// the preview counter) must be compared numerically, e.g. alpha.10 > alpha.9.
function parse(version) {
  const match = typeof version === 'string' &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/.exec(version);
  if (!match) throw Error('Invalid desktop version.');
  const [, major, minor, patch, channel, number] = match;
  const parts = [+major, +minor, +patch, ['alpha', 'beta', 'rc', undefined].indexOf(channel), Number(number ?? 0)];
  if (!parts.every(Number.isSafeInteger)) throw Error('Invalid desktop version.');
  return { parts, preview: !!channel };
}

function newer(a, b) {
  const index = a.parts.findIndex((part, i) => part !== b.parts[i]);
  return index !== -1 && a.parts[index] > b.parts[index];
}

function validAsset(asset) {
  return Number.isSafeInteger(asset?.size) && asset.size > 0 && asset.size <= maxZip &&
    typeof asset.sha256 === 'string' && /^[0-9a-f]{64}$/.test(asset.sha256);
}

function assetUrl(version, target) {
  return downloads + version + '/docamole-' + version + '-' + target + '.zip';
}

function request(signal, accept) {
  return {
    signal, redirect: 'manual', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { Accept: accept, 'User-Agent': 'Docamole' },
  };
}

async function metadata(fetchImpl, url, signal) {
  const response = await fetchImpl(url, request(signal, 'application/json'));
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > maxMetadata) {
    await response.body?.cancel();
    throw Error('Cannot read release metadata.');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxMetadata) throw Error('Release metadata too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
}

export async function findUpdate({ current, platform, arch, fetchImpl = globalThis.fetch }) {
  const target = platform === 'darwin' ? 'macos-' + arch + '-notarized' : platform === 'win32' ? 'windows-' + arch : '';
  if (!targets.includes(target)) throw Error('Unsupported desktop target.');
  const installed = parse(current);
  const signal = AbortSignal.timeout(15_000);
  const channels = await metadata(fetchImpl, feed, signal);
  if (channels?.schema !== 1) throw Error('Unknown update feed.');
  let best = installed;
  let candidate;
  for (const channel of installed.preview ? ['stable', 'preview'] : ['stable']) {
    const entry = channels[channel];
    if (entry === null) continue;
    const version = parse(entry?.version);
    if (version.preview !== (channel === 'preview')) throw Error('Invalid release channel.');
    if (newer(version, best)) {
      candidate = entry;
      best = version;
    }
  }
  if (!candidate) return null;

  // Neither site controls the download on its own. Derive the URL locally and
  // require both publishers to agree on the exact bytes for this platform.
  const { version, assets } = candidate;
  const pin = assets?.[target];
  if (!validAsset(pin)) throw Error('Missing or invalid release asset.');
  const url = assetUrl(version, target);
  const release = await metadata(fetchImpl, api + version, signal);
  const filename = url.split('/').pop();
  const matches = Array.isArray(release?.assets)
    ? release.assets.filter(asset => asset?.name === filename) : [];
  const [asset] = matches;
  if (matches.length !== 1 || release.tag_name !== 'desktop-v' + version ||
      release.draft !== false || release.prerelease !== best.preview ||
      typeof release.published_at !== 'string' || !Number.isFinite(Date.parse(release.published_at)) ||
      asset.state !== 'uploaded' || asset.browser_download_url !== url ||
      asset.size !== pin.size || asset.digest !== 'sha256:' + pin.sha256) {
    throw Error('Release verification failed.');
  }
  return Object.freeze({ version, url, size: pin.size, sha256: pin.sha256 });
}

async function zipResponse(fetchImpl, url, signal, size) {
  // GitHub normally returns one temporary signed CDN URL. Never follow a
  // redirect to any other origin or persist the temporary URL.
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetchImpl(url, request(signal, 'application/octet-stream'));
    const length = response.headers.get('content-length');
    if (response.status === 200 && response.body && (length === null || Number(length) === size)) {
      return response.body;
    }
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) break;
    const next = new URL(location, url);
    if (next.protocol !== 'https:' || !cdns.includes(next.origin) || next.username || next.password || next.hash) break;
    url = next.href;
  }
  throw Error('Invalid release download.');
}

export async function downloadUpdate({ release, directory, onProgress, fetchImpl = globalThis.fetch, signal }) {
  const { version, url, size, sha256 } = release;
  parse(version);
  if (!validAsset(release) || !targets.some(target => url === assetUrl(version, target))) {
    throw Error('Invalid release asset.');
  }
  const timeout = AbortSignal.timeout(15 * 60_000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const path = join(directory, 'update.zip');
  const file = await open(path, 'wx', 0o600);
  try {
    const hash = createHash('sha256');
    let written = 0;
    let progress = 0;
    const body = await zipResponse(fetchImpl, url, deadline, size);
    for await (const chunk of body) {
      deadline.throwIfAborted();
      written += chunk.byteLength;
      if (written > size) throw Error('Release exceeds declared size.');
      hash.update(chunk);
      await file.writeFile(chunk);
      const percent = Math.min(99, Math.floor(100 * written / size));
      if (percent > progress) {
        progress = percent;
        onProgress?.(progress);
      }
    }
    if (written !== size || hash.digest('hex') !== sha256) throw Error('Release integrity check failed.');
    await file.close();
    deadline.throwIfAborted();
    onProgress?.(100);
    return path;
  } catch {
    await file.close().catch(() => {});
    await rm(path, { force: true });
    // Errors from fetch can include signed CDN parameters.
    throw Error('Could not download and verify the update.');
  }
}
