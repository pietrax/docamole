// Run only system tools in the signing job. Never expose npm or the app to signing credentials.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const entitlements = join(import.meta.dirname, 'macos.plist');
const appName = 'Docamole.app';

export const systemTools = Object.freeze({
  codesign: '/usr/bin/codesign',
  ditto: '/usr/bin/ditto',
  security: '/usr/bin/security',
  spctl: '/usr/sbin/spctl',
  xcrun: '/usr/bin/xcrun',
});

function execute(tool, args, timeout) {
  return spawnSync(systemTools[tool], args, {
    encoding: 'utf8',
    timeout,
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmpdir(), LANG: 'en_US.UTF-8' },
  });
}

function run(tool, args, { quiet = false } = {}) {
  // Never put passwords, key material or notary credentials in thrown errors.
  const result = execute(tool, args);
  if (result.status !== 0) {
    if (!quiet && result.stderr) console.error(result.stderr.trim());
    throw new Error(tool + ' failed (' + (result.status ?? result.error?.code ?? result.signal ?? 'unavailable') + ')');
  }
  return (tool === 'codesign' ? result.stdout + result.stderr : result.stdout).trim();
}

function teamID() {
  const team = process.env.APPLE_TEAM_ID ?? '';
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Set APPLE_TEAM_ID to the expected Apple Developer team.');
  return team;
}

export function identityFor(output, team) {
  const identities = output.split(/\r?\n/).flatMap(line => {
    const m = line.match(/^\s*\d+\)\s+([0-9A-Fa-f]{40})\s+"Developer ID Application: .+ \(([A-Z0-9]{10})\)"\s*$/);
    return m && m[2] === team ? [m[1]] : [];
  });
  if (identities.length !== 1) throw new Error('Expected exactly one valid Developer ID Application identity for this team.');
  return identities[0];
}

function decode(name) {
  const value = (process.env[name] ?? '').replace(/\s/g, '');
  if (!value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Missing or invalid ' + name);
  return Buffer.from(value, 'base64');
}

// codesign resolves the chain through the user's search list even for a
// certificate found in a specific keychain. Preserve paths containing spaces.
export function withSigningKeychain(security, keychain, pin, callback) {
  const previous = security('list-keychains', '-d', 'user').split(/\r?\n/)
    .map(line => line.trim()).filter(Boolean).map(line => JSON.parse(line));
  if (previous.some(path => typeof path !== 'string' || !path.startsWith('/'))) {
    throw new Error('Unexpected user keychain search list.');
  }
  const setList = paths => security('list-keychains', '-d', 'user', '-s', ...paths);
  security('create-keychain', '-p', pin, keychain);
  try {
    setList([keychain, ...previous]);
    callback();
  } finally {
    try {
      setList(previous);
    } finally {
      security('delete-keychain', keychain);
    }
  }
}

function withIdentity(callback) {
  const team = teamID();
  const password = process.env.APPLE_CERTIFICATE_PASSWORD;
  if (!password) throw new Error('Missing APPLE_CERTIFICATE_PASSWORD');
  const dir = mkdtempSync(join(tmpdir(), 'docamole-sign-'));
  const keychain = join(dir, 'temporary.keychain-db');
  const p12 = join(dir, 'developer.p12');
  const pin = randomBytes(32).toString('hex');
  const security = (...args) => run('security', args, { quiet: true });
  try {
    writeFileSync(p12, decode('APPLE_CERTIFICATE_BASE64'), { mode: 0o600 });
    withSigningKeychain(security, keychain, pin, () => {
      security('set-keychain-settings', '-lut', '1800', keychain);
      security('unlock-keychain', '-p', pin, keychain);
      security('import', p12, '-k', keychain, '-f', 'pkcs12', '-x', '-P', password, '-T', '/usr/bin/codesign');
      rmSync(p12);
      security('set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', pin, keychain);
      const find = (...paths) => identityFor(security('find-identity', '-v', '-p', 'codesigning', ...paths), team);
      const identity = find(keychain);
      if (find() !== identity) throw new Error('The active signing identity does not match the imported certificate.');
      callback({ identity });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function documentTools(app) {
  const dir = join(app, 'Contents', 'Helpers');
  if (!lstatSync(dir).isDirectory()) throw new Error('Invalid document tool directory.');
  return ['pandoc', 'typst'].map(name => {
    const file = join(dir, name);
    if (!lstatSync(file).isFile()) throw new Error('Invalid document helper ' + name);
    return file;
  });
}

export function verifyApp(app, team) {
  run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
  for (const file of [app, ...documentTools(app)]) {
    const details = run('codesign', ['-dv', '--verbose=4', file]);
    if (file === app && !/^Identifier=dev\.docamole\.desktop$/m.test(details)) {
      throw new Error('Unexpected bundle ID.');
    }
    if (!/flags=.*runtime/.test(details)) throw new Error('Missing hardened runtime.');
    if (team && (!details.split('\n').includes('TeamIdentifier=' + team) ||
        !/^Authority=Developer ID Application: /m.test(details) || !/^Timestamp=/m.test(details))) {
      throw new Error('Developer ID, team or secure timestamp did not verify.');
    }
  }
}

// Electron ships nested frameworks, helper apps and standalone executables.
// Sign from the inside out. Only V8 hosts need permission to JIT.
export function signApp(app, credentials) {
  const adHoc = credentials === 'preview';
  if (!adHoc && !/^[0-9a-f]{40}$/i.test(credentials?.identity ?? '')) {
    throw new Error('A Developer ID certificate fingerprint is required.');
  }
  const flags = adHoc ? ['--sign', '-', '--timestamp=none']
    : ['--sign', credentials.identity, '--timestamp'];
  function sign(path, jit = false) {
    run('codesign', ['--force', '--options', 'runtime', ...flags,
      ...(jit ? ['--entitlements', entitlements] : []), path]);
  }
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        if (entry.name.endsWith('.app')) sign(file, true);
        else if (/\.(framework|xpc|appex)$/.test(entry.name)) sign(file);
      } else if (entry.isFile() && (/\.(dylib|node)$/.test(file) ||
        /\/(Helpers\/(app_shim_loader|chrome_crashpad_handler)|Resources\/ShipIt)$/.test(file))) {
        sign(file);
      }
    }
  }
  visit(join(app, 'Contents', 'Frameworks'));
  for (const file of documentTools(app)) sign(file);
  sign(app, true);
  verifyApp(app, adHoc ? undefined : teamID());
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// Parse only structured results. Raw CLI errors may include credentials or upload URLs.
function notaryResponse(result) {
  try { return JSON.parse(result.stdout) ?? {}; } catch { return {}; }
}

function failureReason(result) {
  const message = result.stderr ?? '';
  if (/HTTP status code: (401|403)|unauthorized|forbidden/i.test(message)) return 'authentication failed';
  if (/timeout|timed out/i.test(message) || result.error?.code === 'ETIMEDOUT') return 'timeout';
  if (/network|connection|NSURLErrorDomain|HTTP status code: 5\d\d/i.test(message)) return 'network or service failure';
  return 'exit ' + (result.status ?? result.error?.code ?? 'unavailable');
}

function rejectionSummary(result) {
  const { issues } = notaryResponse(result);
  if (!Array.isArray(issues)) return '';
  // Do not publish the complete notary log in the public build.
  const descriptions = issues.slice(0, 5).map(issue => {
    const category = /timestamp|hardened runtime|entitlement|signature|not signed|certificate|SDK/i.exec(issue?.message)?.[0];
    const file = typeof issue?.path === 'string' ? issue.path.split('/').pop() : '';
    return (category ?? 'validation error') + (file && /^[\w .()+-]{1,90}$/.test(file) ? ' in ' + file : '');
  });
  return descriptions.length ? ' (' + descriptions.join(', ') + ')' : '';
}

export async function submitForNotarization(zip, request, { sleep = delay, now = Date.now, log = console.log } = {}) {
  // Keep the ID even if the network connection drops while Apple is processing the upload.
  const upload = request('submit', zip, '--no-wait', ...(process.arch === 'x64' ? ['--no-s3-acceleration'] : []));
  const { id } = notaryResponse(upload);
  if (typeof id !== 'string' || !uuid.test(id)) {
    throw new Error('No valid Apple submission ID. Check notarytool history before retrying (' + failureReason(upload) + ').');
  }
  log('Apple submission ' + id);
  const deadline = now() + 45 * 60_000;
  let failures = 0;
  while (now() < deadline) {
    const info = request('info', id);
    const response = notaryResponse(info);
    if (response.id && response.id !== id) throw new Error('Apple returned a different submission ID.');
    if (response.id === id && ['Invalid', 'Rejected'].includes(response.status)) {
      throw new Error('Apple rejected submission ' + id + rejectionSummary(request('log', id)) + '.');
    }
    if (info.status !== 0) {
      const reason = failureReason(info);
      if (++failures >= 4 || reason === 'authentication failed') {
        throw new Error('Cannot check Apple submission ' + id + ' (' + reason + ').');
      }
      log('Retrying the status check for ' + id + ' (' + reason + ').');
    } else {
      if (response.id !== id) throw new Error('Missing Apple submission ID in status response.');
      if (response.status === 'Accepted') return id;
      if (response.status !== 'In Progress') throw new Error('Unexpected Apple status for ' + id + '.');
      failures = 0;
    }
    await sleep(20_000);
  }
  throw new Error('Timed out waiting for Apple submission ' + id + '. Check its status before retrying.');
}

async function notarize(app) {
  verifyApp(app, teamID());
  const id = process.env.APPLE_API_KEY_ID ?? '';
  const issuer = process.env.APPLE_API_ISSUER_ID ?? '';
  if (!/^[A-Z0-9]{10,}$/.test(id) || !uuid.test(issuer)) {
    throw new Error('Set the App Store Connect team key ID and issuer UUID.');
  }
  const dir = mkdtempSync(join(tmpdir(), 'docamole-notary-'));
  const key = join(dir, 'AuthKey_' + id + '.p8');
  const zip = join(dir, 'submission.zip');
  try {
    run('ditto', ['-c', '-k', '--keepParent', app, zip]);
    writeFileSync(key, decode('APPLE_API_KEY_BASE64'), { mode: 0o600 });
    const submission = await submitForNotarization(zip, (action, ...args) =>
      execute('xcrun', ['notarytool', action, ...args, '--key', key, '--key-id', id,
        '--issuer', issuer, '--output-format', 'json'], action === 'submit' ? 600_000 : 60_000));
    console.log('Apple accepted submission ' + submission);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // An accepted ticket can take a short time to reach Apple's distribution servers.
  for (let attempt = 1; ; attempt++) {
    try {
      run('xcrun', ['stapler', 'staple', app]);
      break;
    } catch (error) {
      if (attempt === 4) throw error;
      await delay(15000 * attempt);
    }
  }
  run('xcrun', ['stapler', 'validate', app]);
}

if (import.meta.main) {
  const [phase, path] = process.argv.slice(2);
  if (process.platform !== 'darwin' || !path || !resolve(path).endsWith('/' + appName)) {
    throw new Error('Expected the path to Docamole.app on macOS.');
  }
  const app = resolve(path);
  if (phase === 'sign') {
    verifyApp(app);
    withIdentity(credentials => signApp(app, credentials));
  } else if (phase === 'notarize') {
    await notarize(app);
  } else if (phase === 'verify') {
    verifyApp(app, teamID());
    run('xcrun', ['stapler', 'validate', app]);
    run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
    console.log('Developer ID, ticket and Gatekeeper checks passed.');
  } else throw new Error('Expected sign, notarize or verify.');
}
