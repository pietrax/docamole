import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { packager } from '@electron/packager';
import icons from 'png2icons';
import { stageFiles } from './stage.mjs';
import app from './package.json' with { type: 'json' };
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { platform, arch } = process;
const mac = platform === 'darwin';
if (!(mac && ['x64', 'arm64'].includes(arch)) && !(platform === 'win32' && arch === 'x64')) {
  throw new Error('Package on an Intel or Apple Silicon Mac, or on Windows x64.');
}
if (!process.env.npm_execpath) throw new Error('Use npm --prefix desktop run package');

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

async function bundle(tmp) {
  const dir = join(tmp, 'app');
  await stageFiles(dir);
  const png = await readFile(join(dir, 'assets/brand/docamole.png'));
  const icon = join(tmp, mac ? 'Docamole.icns' : 'Docamole.ico');
  await writeFile(icon, mac ? icons.createICNS(png, icons.BILINEAR, 0)
    : icons.createICO(png, icons.BILINEAR, 0, true, true));
  const [output] = await packager({
    name: app.productName, appVersion: app.version.split('-')[0], buildVersion: app.version.split('-')[0],
    appBundleId: 'dev.docamole.desktop', electronVersion: app.devDependencies.electron,
    dir, out: join(tmp, 'bundles'), icon, platform, arch, asar: false, prune: false,
  });
  const macApp = join(output, 'Docamole.app');
  // Local ad hoc signature only. Release signing and notarization require the publisher's identity.
  if (mac) run('codesign', ['--force', '--deep', '--sign', '-', macApp]);
  const executable = mac ? join(macApp, 'Contents/MacOS/Docamole') : join(output, 'Docamole.exe');
  run(executable, ['--smoke-test'], { cwd: tmp, timeout: 90000 });

  const destination = join(root, 'release/desktop');
  await mkdir(destination, { recursive: true });
  const file = 'docamole-' + app.version + '-' + (mac ? 'macos' : 'windows') + '-' + arch + '.zip';
  const zip = join(tmp, file);
  if (mac) run('ditto', ['-c', '-k', '--keepParent', macApp, zip]);
  else run('tar.exe', ['-a', '-c', '-f', zip, '-C', output, '.']);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(zip)) digest.update(chunk);
  await copyFile(zip, join(destination, file));
  await writeFile(join(destination, file + '.sha256'), digest.digest('hex') + '  ' + file + '\n');
  console.log('Packaged ' + join(destination, file));
}

const work = await mkdtemp(join(tmpdir(), 'docamole-desktop-'));
try {
  await bundle(work);
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
