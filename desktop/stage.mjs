import { execFileSync } from 'node:child_process';
import { access, copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import app from './package.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));

export async function stageFiles(dir, npm = process.env.npm_execpath) {
  if (!npm) throw new Error('Use npm run desktop:package from the repository root.');
  // Follow the CLI archive's production-only dependency selection. Never package
  // the developer's checkout, local website, build tools or Electron itself.
  const paths = execFileSync(process.execPath, [
    npm, '--prefix', root, 'ls', '--omit=dev', '--all', '--parseable',
  ], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/);
  const lock = (await readJSON(join(root, 'package-lock.json'))).packages;
  await mkdir(join(dir, 'desktop'), { recursive: true });
  for (const path of paths) {
    const key = relative(root, path).split(sep).join('/');
    if (!key) continue;
    const pkg = await readJSON(join(path, 'package.json'));
    if (!key.startsWith('node_modules/') || lock[key]?.version !== pkg.version || lock[key]?.dev) {
      throw new Error('Unexpected dependency ' + key);
    }
    await cp(path, join(dir, key), { recursive: true, filter: (p) => basename(p) !== 'node_modules' });
  }
  for (const file of ['LICENSE', 'dist', 'assets', 'templates']) {
    await cp(join(root, file), join(dir, file), { recursive: true, filter: (p) => !p.endsWith('.js.map') });
  }
  for (const file of ['bridge.mjs', 'main.mjs', 'mcp-windows.mjs', 'mcp.mjs', 'preload.cjs',
    'update-feed.mjs', 'update-windows.mjs', 'updates.mjs']) {
    await copyFile(join(import.meta.dirname, file), join(dir, 'desktop', file));
  }
  await access(join(dir, 'dist/web/index.html'));
  await access(join(dir, 'dist/core/desktop-render.js'));
  const { devDependencies, scripts, ...metadata } = app;
  const { dependencies } = await readJSON(join(root, 'package.json'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    ...metadata, main: 'desktop/main.mjs', dependencies,
  }, null, 2));
}

export async function restoreDesktopVersion(resources) {
  // Packager writes the numeric native version over the package's SemVer.
  // Restore the preview suffix before signing and computing the Windows inventory.
  const metadata = join(resources, 'app/package.json');
  const packaged = JSON.parse(await readFile(metadata, 'utf8'));
  await writeFile(metadata, JSON.stringify({ ...packaged, version: app.version }, null, 2));
}
