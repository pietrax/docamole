import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses';
import { packager } from '@electron/packager';
import icons from 'png2icons';
import { signApp } from './apple.mjs';
import { stageTools } from './tools.mjs';
import { buildWindowsUpdater } from './update-windows.mjs';
import { probeMcp, clientSetup } from './mcp.mjs';
import { restoreDesktopVersion, stageFiles } from './stage.mjs';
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

// Close the ways to run the signed binary as a plain Node.js runtime or to inject
// code through Node options and inspector flags. These fuses need no asar archive:
// Pandoc and Typst read the filters, templates and logos as regular files, so the
// app stays unpacked.
const FUSES = [
  FuseV1Options.RunAsNode,
  FuseV1Options.EnableNodeOptionsEnvironmentVariable,
  FuseV1Options.EnableNodeCliInspectArguments,
  FuseV1Options.GrantFileProtocolExtraPrivileges,
];

async function assertFuses(binary) {
  const wire = await getCurrentFuseWire(binary);
  for (const fuse of FUSES) {
    if (wire[fuse] !== FuseState.DISABLE) throw new Error('Electron fuse ' + FuseV1Options[fuse] + ' is still enabled.');
  }
}

function roundTripWindowsZip(source, zip, extracted) {
  // Use .NET for the full directory tree, including hidden files. Keep paths
  // out of the command so quotes and spaces in a profile name are harmless.
  const command = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:ZIP_SOURCE, $env:ZIP_PATH)',
    '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:ZIP_PATH, $env:ZIP_EXTRACTED)',
  ].join('; ');
  const args = ['-NoProfile', '-NonInteractive', '-Command', command];
  const options = { env: { ...process.env, ZIP_SOURCE: source, ZIP_PATH: zip, ZIP_EXTRACTED: extracted } };
  try {
    run('pwsh.exe', args, options);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    run('powershell.exe', args, options);
  }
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
  const resources = mac ? join(macApp, 'Contents', 'Resources') : join(output, 'resources');
  await restoreDesktopVersion(resources);
  await stageTools(tmp, resources);
  // Flip the fuses before signing: they change the Electron binary.
  await flipFuses(mac ? macApp : join(output, 'Docamole.exe'), {
    version: FuseVersion.V1,
    ...Object.fromEntries(FUSES.map(fuse => [fuse, false])),
  });
  // Apple credentials are only available to a separate, protected job.
  if (mac) signApp(macApp, 'preview');
  const destination = join(root, 'release/desktop');
  await mkdir(destination, { recursive: true });
  const file = 'docamole-' + app.version + '-' + (mac ? 'macos' : 'windows') + '-' + arch + '.zip';
  const zip = join(tmp, file);
  const extracted = join(tmp, 'extracted');
  if (mac) {
    run('ditto', ['-c', '-k', '--keepParent', macApp, zip]);
    run('ditto', ['-x', '-k', zip, extracted]);
  } else {
    await buildWindowsUpdater(output);
    roundTripWindowsZip(output, zip, extracted);
  }
  const executable = join(extracted, mac ? 'Docamole.app/Contents/MacOS/Docamole' : 'Docamole.exe');
  const manifest = join(extracted, mac ? 'Docamole.app/Contents/Resources' : 'resources', 'app/package.json');
  if (JSON.parse(await readFile(manifest, 'utf8')).version !== app.version) throw Error('Incorrect app version.');
  await assertFuses(mac ? join(extracted, 'Docamole.app') : executable);
  run(executable, ['--smoke-test'], { cwd: tmp, timeout: 90000 });
  if (!(await probeMcp(clientSetup(executable, tmp, platform)))) {
    throw Error('The packaged MCP server did not advertise both tools over stdio.');
  }
  console.log('Extracted app passed MCP, fuse, startup, thumbnail, paste, PDF and DOCX checks with an empty tool search path.');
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
