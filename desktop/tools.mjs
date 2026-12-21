// Build-time only. Nothing here is loaded by the shipped app or by the signing job.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const pandoc = '3.14';
const typst = '0.15.1';
const windowsNode = '24.24.0';

// Release asset digests from GitHub and tag archive hashes from Homebrew core.
const archives = {
  // nodejs.org/dist/v24.24.0/SHASUMS256.txt
  'node-v24.24.0-win-x64.zip': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  'pandoc-3.14-arm64-macOS.zip': '58d6593884fec9d4424b641b92503c316d9c36decb2891ff8d73ae74dd3b6304',
  'pandoc-3.14-x86_64-macOS.zip': '891708579061e7b1c1a6ce0df30ebb3cb2b6d0ca045ed3c8554ab830c1e0c270',
  'pandoc-3.14-windows-x86_64.zip': '0144b96e8c7b023fd382ec5ef5bdc475e873f1019d6fa72502492df2c9a94a3b',
  'pandoc-3.14.tar.gz': 'e4c4292642531b94793c2f5dea38f3b8d5424b2d048818a4d047f8b8320b999a',
  'typst-aarch64-apple-darwin.tar.xz': '48f62ed034aa3a7978309579ac6ca00045e2ef0da73114e8af27cfd8e74dc05a',
  'typst-x86_64-apple-darwin.tar.xz': '7f9fdd9584866245de9a79e0add8f9236fae6f40a8a45e2c4771ccc14db4e0fa',
  'typst-0.15.1.tar.gz': 'c07909e01a2a6941e52c9b616e48c209c755eed416d62bcf5583c37a4aca01a3',
};

export function toolArchives(platform, arch) {
  const mac = platform === 'darwin';
  if (!(mac && ['arm64', 'x64'].includes(arch)) && !(platform === 'win32' && arch === 'x64')) {
    throw new Error('Unsupported tool target.');
  }
  const cpu = arch === 'arm64' ? 'arm64' : 'x86_64';
  const base = 'pandoc-' + pandoc;
  const zip = base + (mac ? '-' + cpu + '-macOS.zip' : '-windows-x86_64.zip');
  const rust = mac ? 'typst-' + (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-apple-darwin' : 'typst-' + typst;
  const asset = rust + (mac ? '.tar.xz' : '.tar.gz');
  return {
    binary: { name: zip, url: 'https://github.com/jgm/pandoc/releases/download/' + pandoc + '/' + zip,
      path: base + (mac ? '-' + cpu + '/bin/pandoc' : '/pandoc.exe') },
    source: { name: base + '.tar.gz', url: 'https://github.com/jgm/pandoc/archive/refs/tags/' + pandoc + '.tar.gz', path: base },
    compiler: { name: asset, path: rust, url: 'https://github.com/typst/typst/' + (mac
      ? 'releases/download/v' + typst + '/' + asset : 'archive/refs/tags/v' + typst + '.tar.gz') },
  };
}

export async function download(dir, { name, url }) {
  if (!Object.hasOwn(archives, name)) throw new Error('Unpinned archive ' + name);
  const target = join(dir, name);
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw new Error('Download failed for ' + name + ' (' + response.status + ')');
  const hash = createHash('sha256');
  await pipeline(response.body, async function* (stream) {
    for await (const chunk of stream) {
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(target, { flags: 'wx' }));
  if (hash.digest('hex') !== archives[name]) {
    await rm(target);
    throw new Error('Checksum mismatch for ' + name);
  }
  return target;
}

// macOS and Windows both provide bsdtar with ZIP and xz support.
function unpack(dir, archive, ...entries) {
  execFileSync('tar', ['-xf', archive, '-C', dir, ...entries], { stdio: 'inherit' });
}

function buildWindowsTypst(dir) {
  // Link the C runtime into Typst itself so a new PC needs no VC++ redist installer.
  const target = 'x86_64-pc-windows-msvc';
  execFileSync('cargo', ['build', '--locked', '--release', '--target', target, '-p', 'typst-cli'], {
    cwd: dir, stdio: 'inherit', env: { ...process.env, RUSTFLAGS: '-C target-feature=+crt-static',
      CARGO_TARGET_DIR: join(dir, 'target'), CARGO_PROFILE_RELEASE_LTO: 'off', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16' },
  });
  return join(dir, 'target', target, 'release', 'typst.exe');
}

async function install(file, destination, name, version) {
  if (!(await lstat(file)).isFile()) throw new Error('Invalid executable for ' + name);
  await copyFile(file, destination);
  if (process.platform === 'darwin') {
    await chmod(destination, 0o755);
    const libs = execFileSync('/usr/bin/otool', ['-L', destination], { encoding: 'utf8' });
    if (libs.split('\n').some(line => /^\s+\S/.test(line) && !/^\s+\/(usr\/lib|System\/Library)\//.test(line))) {
      throw new Error('Non-system library required by ' + name);
    }
  }
  const info = execFileSync(destination, ['--version'], { encoding: 'utf8', timeout: 15000 });
  if (info.split(/\s+/)[1] !== version) throw new Error('Unexpected version for ' + name);
  console.log('Bundled ' + name + ' ' + version);
}

export async function stageTools(tmp, resources) {
  const mac = process.platform === 'darwin';
  const { binary, source, compiler } = toolArchives(process.platform, process.arch);
  const tools = mac ? join(resources, '..', 'Helpers') : join(resources, 'tools');
  const notices = join(resources, 'third-party');
  const dir = join(tmp, 'tools');
  await Promise.all([tools, notices, dir].map(path => mkdir(path, { recursive: true })));
  if (!mac) {
    // Only the Windows MCP console launcher needs a separate runtime.
    const base = 'node-v' + windowsNode + '-win-x64';
    const name = base + '.zip';
    const archive = await download(dir, { name, url: 'https://nodejs.org/dist/v' + windowsNode + '/' + name });
    unpack(dir, archive, base + '/node.exe', base + '/LICENSE');
    const executable = join(tools, 'node.exe');
    await copyFile(join(dir, base, 'node.exe'), executable);
    await copyFile(join(dir, base, 'LICENSE'), join(notices, 'node-LICENSE'));
    const version = execFileSync(executable, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
    if (version !== 'v' + windowsNode) throw Error('Unexpected MCP runtime version.');
  }
  const pandocZip = await download(dir, binary);
  unpack(dir, pandocZip, binary.path);
  await install(join(dir, binary.path), join(tools, mac ? 'pandoc' : 'pandoc.exe'), 'pandoc', pandoc);

  // Keep the matching source, build scripts and notices with every offline copy.
  const src = await download(notices, source);
  for (const file of ['COPYING.md', 'COPYRIGHT']) {
    unpack(dir, src, source.path + '/' + file);
    await copyFile(join(dir, source.path, file), join(notices, 'pandoc-' + file));
  }

  const typstArchive = await download(dir, compiler);
  unpack(dir, typstArchive);
  const folder = join(dir, compiler.path);
  for (const file of ['LICENSE', 'NOTICE']) {
    await copyFile(join(folder, file), join(notices, 'typst-' + file));
  }
  await install(mac ? join(folder, 'typst') : buildWindowsTypst(folder),
    join(tools, mac ? 'typst' : 'typst.exe'), 'typst', typst);
}
