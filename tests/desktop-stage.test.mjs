import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { stageFiles } from '../desktop/stage.mjs';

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
  assert.deepEqual((await readdir(join(dir, 'desktop'))).sort(), ['bridge.mjs', 'main.mjs', 'preload.cjs']);
  const staged = path => import(pathToFileURL(join(dir, path)).href);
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
