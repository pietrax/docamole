import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const helper = 'DocamoleUpdate.exe';
const hash = /^[a-f0-9]{64}$/;
const locationError = () => Object.assign(new Error('Use an unmodified, writable Docamole folder.'), { code: 'LOCATION' });

// Called only by the Windows packager. Inventory the final, post-fuse files,
// so the updater never treats a user's Downloads or Documents as a bundle.
export async function buildWindowsUpdater(root) {
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const program = join(root, 'resources', helper);
  await run(compiler, [
    '/nologo', '/platform:x64', '/optimize+', '/reference:System.IO.Compression.dll',
    '/out:' + program, join(import.meta.dirname, 'UpdateWindows.cs'),
  ]);
  await run(program, ['record', root]);
}

async function verifyApp(root, version) {
  const pkg = JSON.parse(await readFile(join(root, 'resources/app/package.json'), 'utf8'));
  if (pkg.name !== 'docamole-desktop' || pkg.main !== 'desktop/main.mjs' || pkg.version !== version ||
      !(await lstat(join(root, 'Docamole.exe'))).isFile() ||
      !(await lstat(join(root, 'resources', helper))).isFile()) {
    throw new Error('Invalid Docamole package.');
  }
}

// Resolve only once the helper has opened a handle to this exact app process
// and is ready to wait for it. Never pass a renderer-supplied path or command.
function handoff(program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd: dirname(program), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => child.kill(), 30000);
    function failed(code) {
      clearTimeout(timer);
      reject(code === 2 ? locationError() : new Error('The Windows updater could not start.'));
    }
    child.once('error', failed);
    child.once('close', failed);
    child.stdout.once('data', data => {
      if (data[0] !== 1) return child.kill();
      clearTimeout(timer);
      child.off('close', failed);
      child.stdout.destroy();
      child.unref();
      resolve();
    });
  });
}

export async function prepareWindowsUpdate({ exePath, zipPath, sha256, version, current, signal }) {
  if (process.platform !== 'win32' || !isAbsolute(exePath) || !isAbsolute(zipPath) ||
      basename(exePath) !== 'Docamole.exe' || !hash.test(sha256) || current === version) {
    throw locationError();
  }
  signal?.throwIfAborted();
  const root = dirname(exePath);
  const program = join(dirname(zipPath), helper);
  let work;
  let committed = false;
  async function dispose() {
    if (committed || !work) return;
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
    work = undefined;
  }
  try {
    try {
      if (!/^[a-z]:\\/i.test(root) || dirname(root) === root ||
          relative(resolve(exePath), await realpath(exePath)) ||
          !/^\.\.\\|^[a-z]:\\/i.test(relative(root, await realpath(zipPath)))) {
        throw locationError();
      }
      await verifyApp(root, current);
      work = await mkdtemp(join(dirname(root), '.docamole-'));
      await copyFile(join(root, 'resources', helper), program, constants.COPYFILE_EXCL);
    } catch { throw locationError(); }
    const { stdout } = await run(program, ['prepare', root, work, zipPath, sha256], {
      cwd: dirname(program), windowsHide: true, timeout: 180000, signal,
    }).catch(error => {
      if (error.code === 2) throw locationError();
      throw error;
    });
    signal?.throwIfAborted();
    const pins = stdout.trim().split(' ');
    if (pins.length !== 2 || !pins.every(value => hash.test(value))) throw new Error('Invalid update inventory.');
    await verifyApp(join(work, 'next'), version);
    return {
      dispose,
      async restart() {
        if (committed || !work) throw new Error('No update pending.');
        committed = true;
        try {
          await handoff(program, ['install', root, work, String(process.pid), ...pins]);
        } catch (error) {
          committed = false;
          throw error;
        }
      },
    };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}
