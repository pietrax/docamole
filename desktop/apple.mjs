// Run only system tools in the signing job. Never expose npm or the app to signing credentials.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const entitlements = join(import.meta.dirname, 'macos.plist');
const appName = 'Docamole.app';

function run(tool, args, { quiet = false } = {}) {
  // ChildProcess errors from execFileSync can include the entire argument list.
  // Never put passwords, key material or notary credentials in thrown errors.
  const result = spawnSync('/usr/bin/' + tool, args, {
    encoding: 'utf8',
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmpdir(), LANG: 'en_US.UTF-8' },
  });
  if (result.status !== 0) {
    if (!quiet && result.stderr) console.error(result.stderr.trim());
    throw new Error(tool + ' failed (' + (result.status ?? 'unavailable') + ')');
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

export function verifyApp(app, team) {
  run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
  const details = run('codesign', ['-dv', '--verbose=4', app]);
  if (!/^Identifier=dev\.docamole\.desktop$/m.test(details) || !/flags=.*runtime/.test(details)) {
    throw new Error('Unexpected bundle ID or missing hardened runtime.');
  }
  if (team && (!details.split('\n').includes('TeamIdentifier=' + team) ||
      !/^Authority=Developer ID Application: /m.test(details) || !/^Timestamp=/m.test(details))) {
    throw new Error('Developer ID, team or secure timestamp did not verify.');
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
  sign(app, true);
  verifyApp(app, adHoc ? undefined : teamID());
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function requireAccepted(json) {
  const { status, id } = JSON.parse(json);
  if (!uuid.test(id ?? '')) throw new Error('Invalid Apple submission ID.');
  if (status !== 'Accepted') {
    throw new Error('Apple did not accept submission ' + id + '. Check its log with notarytool.');
  }
  return id;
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
    const result = run('xcrun', ['notarytool', 'submit', zip, '--key', key, '--key-id', id,
      '--issuer', issuer, '--wait', '--timeout', '45m', '--output-format', 'json'], { quiet: true });
    const submission = requireAccepted(result);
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
