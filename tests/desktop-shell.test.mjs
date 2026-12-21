// Run with node --test tests/desktop-shell.test.mjs after npm run build.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { desktopActions, HOME, saveOptions, serialQueue, serveDesktop, trustedSender } from '../desktop/bridge.mjs';
import { buildServer } from '../dist/server/app.js';

test('the private protocol serves the packaged UI and Fastify catalog without a socket', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'docamole-shell-'));
  process.env.DOCAMOLE_HOME = tmp;
  process.env.DOCAMOLE_TEMPLATES_DIR = join(tmp, 'templates');
  const server = await buildServer({ offline: true });
  t.after(async () => {
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const dispatch = serveDesktop(server, serialQueue());
  const get = path => dispatch(new Request(HOME + path));
  const home = await get('');
  assert.match(await home.text(), /id="root"/);
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await (await get('api/preferences')).json()).offlineRequired, true);
  assert.equal((await dispatch(new Request('docamole://other/api/templates'))).status, 403);
  assert.equal((await dispatch(new Request(HOME + 'api/settings', { method: 'PUT' }))).status, 403);
  const headers = { 'x-docamole': '1', 'content-type': 'application/json' };
  const oversized = await dispatch(new Request(HOME + 'api/templates', {
    method: 'POST', headers, body: Buffer.alloc(6 * 1024 * 1024 + 1),
  }));
  assert.equal(oversized.status, 413);
  const testTemplate = await dispatch(new Request(HOME + 'api/templates', {
    method: 'POST', headers, body: JSON.stringify({ slug: 'testing', name: 'Testing' }),
  }));
  assert.equal(testTemplate.status, 201);
  const { id } = await testTemplate.json();
  const zip = await get('api/templates/' + id + '/export');
  assert.match(zip.headers.get('content-disposition'), /testing\.zip/);
  assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const del = await dispatch(new Request(HOME + 'api/templates/' + id, {
    method: 'DELETE', headers: { 'x-docamole': '1' },
  }));
  assert.equal(del.status, 204);
  assert.equal(server.server.listening, false);
});

test('only the exact main frame has native access', () => {
  const frame = { url: HOME };
  const contents = { isDestroyed: () => false, mainFrame: frame };
  const event = { sender: contents, senderFrame: frame };
  assert.ok(trustedSender(event, contents));
  assert.ok(!trustedSender({ ...event, senderFrame: { url: HOME } }, contents));
  assert.ok(!trustedSender({ ...event, sender: {} }, contents));
  for (const url of [HOME + 'api/templates', 'docamole://app.evil/', 'file:///path', 'blob:' + HOME]) {
    frame.url = url;
    assert.ok(!trustedSender(event, contents));
  }
});

test('the preload passes dropped File objects through webUtils and exposes no arbitrary IPC', async () => {
  const source = await readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
  const sent = [];
  const file = {};
  const page = {};
  const env = {
    process: { isMainFrame: true }, location: { href: HOME },
    require: () => ({
      contextBridge: { exposeInMainWorld: (key, value) => { page[key] = value; } },
      ipcRenderer: { invoke: async (...args) => { sent.push(args); return { value: [] }; } },
      webUtils: { getPathForFile: f => {
        if (f !== file) throw Error('Expected native file');
        return join(tmpdir(), 'report.md');
      } },
    }),
  };
  runInNewContext(source, env);
  const api = page.docamoleDesktop;
  assert.equal(api.invoke, undefined);
  await assert.rejects(api.dropped(['/arbitrary.md']), /native file/);
  await api.dropped([file]);
  assert.deepEqual(structuredClone(sent), [['docamole:desktop', 'dropped', [join(tmpdir(), 'report.md')]]]);
  assert.equal(api.team.inspectFile, undefined);
  await api.team.pickZip('/arbitrary.zip');
  await api.team.refresh('xy987654');
  assert.deepEqual(sent.slice(1), [
    ['docamole:desktop', 'pickZip', undefined],
    ['docamole:desktop', 'refresh', 'xy987654'],
  ]);
  delete page.docamoleDesktop;
  runInNewContext(source, { ...env, process: { isMainFrame: false } });
  assert.equal(page.docamoleDesktop, undefined);
});

test('only the native ZIP picker grants file access and refresh only takes a catalog ID', async () => {
  const zip = join(tmpdir(), 'OneDrive', 'Reports.ZIP');
  const preview = { id: 'xy987654', name: 'Reports', token: 'approval' };
  const seen = [];
  let selected = null;
  const actions = desktopActions({
    pickZip: async () => selected,
    team: {
      inspectFile: async path => { seen.push(path); return preview; },
      refresh: async id => { seen.push(id); return preview; },
    },
  });
  assert.equal(actions.inspectFile, undefined);
  assert.equal(await actions.pickZip('/arbitrary.zip'), null);
  for (selected of ['relative.zip', zip + '.md']) await assert.rejects(actions.pickZip(), /ZIP/);
  selected = zip;
  assert.deepEqual(await actions.pickZip('/arbitrary.zip'), preview);
  assert.throws(() => actions.refresh(zip), /ID/);
  assert.deepEqual(await actions.refresh(preview.id), preview);
  assert.deepEqual(seen, [zip, preview.id]);
});

test('picker, render and reveal use opaque, scoped handles and ignore injected paths', async () => {
  const file = join(tmpdir(), 'notes.MD');
  const folder = join(tmpdir(), 'reports');
  const output = join(folder, 'notes.pdf');
  const seen = [];
  const actions = desktopActions({
    serial: serialQueue(), pickFiles: async () => [file], chooseFolder: async () => folder,
    renderFile: async request => { seen.push(request); return { outputs: [output], warnings: [] }; },
    reveal: path => seen.push(path),
  });
  const [picked] = await actions.pickFiles();
  const dest = await actions.chooseFolder();
  assert.equal(picked.name, 'notes.MD');
  assert.equal(dest.name, 'reports');
  assert.ok(!JSON.stringify(picked).includes(tmpdir()));
  assert.throws(() => actions.dropped(['relative.md']), /Markdown/);
  assert.throws(() => actions.dropped([join(tmpdir(), 'note.exe')]), /Markdown/);
  const args = { id: picked.id, folder: dest.id, formats: ['pdf'], template: 'report@1' };
  await assert.rejects(actions.render({ ...args, lang: 'invalid' }), /language/);
  await assert.rejects(actions.render({ ...args, id: file }), /again/);
  await assert.rejects(actions.render({ ...args, folder: picked.id }), /again/);
  await assert.rejects(actions.render({ ...args, formats: ['exe'] }), /PDF/);
  assert.throws(() => actions.reveal(picked.id), /again/);
  const result = await actions.render({ ...args, lang: 'it', file: 'arbitrary', outputDir: 'arbitrary' });
  assert.equal(result.outputs[0].name, 'notes.pdf');
  actions.reveal(result.outputs[0].id);
  assert.deepEqual(seen, [{ file, outputDir: folder, formats: ['pdf'], template: 'report@1', lang: 'it' }, output]);
});

test('serialize edits, team updates and renders even when a write fails', async () => {
  const serial = serialQueue();
  const log = [];
  const actions = desktopActions({ serial, team: { apply: token => log.push(token) } });
  const failed = serial(async () => {
    log.push('start');
    await Promise.resolve();
    log.push('end');
    throw Error('conflict');
  });
  const update = actions.apply('approved');
  await assert.rejects(failed, /conflict/);
  await update;
  assert.deepEqual(log, ['start', 'end', 'approved']);
});

test('native Save As is restricted to catalog ZIPs and generated editor documents', () => {
  const blob = 'blob:' + HOME + '1234';
  const zip = HOME + 'api/templates/12345678/export';
  for (const [url, name] of [[blob, 'doc.pdf'], [blob, 'doc.docx'], [zip, 'sample.zip']]) {
    assert.equal(saveOptions(url, name, tmpdir()).defaultPath, join(tmpdir(), name));
  }
  for (const [url, name] of [[zip, 'x.cmd'], [blob, 'pdf'], [blob, 'x.zip'], [HOME, 'x.zip'], ['https://outside/', 'x.pdf']]) {
    assert.equal(saveOptions(url, name, tmpdir()), null);
  }
});
