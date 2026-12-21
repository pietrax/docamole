import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { download, toolArchives } from '../desktop/tools.mjs';
import { restoreDesktopVersion, stageFiles } from '../desktop/stage.mjs';

// Staging asks npm for the production dependency tree, so it needs npm's own CLI.
const skip = !process.env.npm_execpath && 'run through npm run desktop:test, which provides npm_execpath';

test('a production-only staged copy serves the UI and built-in catalog independently', { skip }, async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'docamole-staging-'));
  const dir = join(tmp, 'app');
  process.env.DOCAMOLE_HOME = tmp;
  process.env.DOCAMOLE_TEMPLATES_DIR = join(tmp, 'local');
  t.after(() => rm(tmp, { recursive: true, force: true, maxRetries: 3 }));
  await stageFiles(dir);
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'desktop/main.mjs');
  // Electron Packager reads the Windows publisher from the staged package.
  assert.ok(typeof pkg.author === 'string' && pkg.author.trim(), 'Missing Windows publisher metadata');
  assert.equal(pkg.devDependencies, undefined);
  const modules = await readdir(join(dir, 'node_modules'));
  assert.ok(!modules.includes('electron') && !modules.includes('vite'));
  assert.deepEqual((await readdir(join(dir, 'desktop'))).sort(), ['bridge.mjs', 'main.mjs', 'mcp-windows.mjs', 'mcp.mjs', 'preload.cjs',
    'update-feed.mjs', 'update-windows.mjs', 'updates.mjs']);
  const staged = path => import(pathToFileURL(join(dir, path)).href);
  // Exercise the packaged stdio entry point with a real pipe and an isolated project.
  const { probeMcp } = await staged('desktop/mcp.mjs');
  const args = [join(dir, 'desktop/mcp-windows.mjs'), '--project=' + tmp];
  assert.equal(await probeMcp({ command: process.execPath, args }), false, 'missing Windows inventory');
  await writeFile(join(tmp, 'DocamoleUpdate.sha256'), 'test');
  assert.equal(await probeMcp({ command: process.execPath, args }), true);
  const { buildServer } = await staged('dist/server/app.js');
  const { HOME, serveDesktop, serialQueue } = await staged('desktop/bridge.mjs');
  const server = await buildServer({ offline: true });
  try {
    const send = serveDesktop(server, serialQueue());
    const html = await (await send(new Request(HOME))).text();
    assert.match(html, /id="root"/);
    const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(script);
    assert.equal((await send(new Request(new URL(script, HOME)))).status, 200);
    const templates = await (await send(new Request(HOME + 'api/templates'))).json();
    assert.ok(templates.some(entry => entry.builtin && entry.slug === 'standard'));
  } finally {
    await server.close();
  }
});

test('packages the native target and rejects unverified tool downloads', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'tools test '));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', async () => new Response('not a release archive'));
  for (const [platform, arch] of [['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64']]) {
    const files = toolArchives(platform, arch);
    assert.ok(files.binary.path.endsWith(platform === 'win32' ? '/pandoc.exe' : '/bin/pandoc'));
    for (const file of Object.values(files)) {
      assert.equal(new URL(file.url).origin, 'https://github.com');
      await assert.rejects(download(tmp, file), /Checksum mismatch/);
    }
    assert.deepEqual(await readdir(tmp), []);
  }
  assert.throws(() => toolArchives('win32', 'arm64'), /Unsupported/);
  await assert.rejects(download(tmp, { name: 'unknown.zip' }), /Unpinned archive/);
});

test('missing bundled helpers never fall back to working tools on PATH', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'missing helpers '));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const { useBundledTools, run } = await import('../dist/core/exec.js?isolated');
  assert.throws(() => useBundledTools('relative'), /absolute/);
  useBundledTools(tmp);
  for (const name of ['pandoc', 'typst']) {
    await assert.rejects(run(name, ['--version']), {
      code: 'ENOENT', path: join(tmp, name + (process.platform === 'win32' ? '.exe' : '')),
    });
  }
});

test('the app keeps its preview channel even when native packaging strips the suffix', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'docamole-package-'));
  t.after(() => rm(temp, { force: true, recursive: true }));
  await mkdir(join(temp, 'app'));
  const manifest = join(temp, 'app/package.json');
  const app = JSON.parse(await readFile(new URL('../desktop/package.json', import.meta.url)));
  await writeFile(manifest, JSON.stringify({ version: app.version.split('-')[0], main: 'desktop/main.mjs' }));
  await restoreDesktopVersion(temp);
  assert.deepEqual(JSON.parse(await readFile(manifest)), { version: app.version, main: 'desktop/main.mjs' });
});
