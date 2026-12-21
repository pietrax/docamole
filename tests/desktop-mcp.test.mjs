import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { activeMcpSession, clientSetup, markMcpSession, mcpActions, probeMcp, projectRoot } from '../desktop/mcp.mjs';

test('setup uses a native project selection, encodes paths as data and limits external links', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'MCP project & notes '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const folder = await realpath(temp);
  const command = join(folder, 'Docamole.exe');
  const opened = [];
  let selected = null, checked;
  const actions = mcpActions({
    command, pickProject: async () => selected,
    openExternal: url => opened.push(url),
    probe: async params => { checked = params; return true; },
  });
  assert.equal(await actions.testMcp(), false);
  assert.equal(await actions.chooseMcpProject('injected'), null);
  selected = folder;
  const result = await actions.chooseMcpProject();
  assert.equal(result.folder, folder);
  assert.deepEqual(result.args, [
    process.platform === 'win32' ? join(folder, 'resources/app/desktop/mcp-windows.mjs') : '--docamole-mcp',
    '--project=' + folder,
  ]);
  assert.deepEqual(JSON.parse(result.claude), { mcpServers: { docamole: { command: result.command, args: result.args } } });
  assert.equal(await actions.testMcp('injected'), true);
  assert.deepEqual(checked, result);
  const windows = clientSetup('C:\\Program Files\\Docamole.exe', 'D:\\Client & work', 'win32');
  assert.equal(windows.platform, 'windows');
  assert.equal(windows.command, 'C:\\Program Files\\resources\\tools\\node.exe');
  assert.deepEqual(windows.args, ['C:\\Program Files\\resources\\app\\desktop\\mcp-windows.mjs', '--project=D:\\Client & work']);
  assert.equal(windows.codex, '[mcp_servers.docamole]\ncommand = ' + JSON.stringify(windows.command) +
    '\nargs = ' + JSON.stringify(windows.args));
  for (const id of ['claude', 'chatgpt', 'codex']) actions.openMcpGuide(id);
  assert.ok(opened.every(url => /^https:\/\/(modelcontextprotocol\.io|developers\.openai\.com)\//.test(url)));
  for (const bad of ['__proto__', 'constructor', [], 'file:///tmp/', 'https://example.invalid']) {
    assert.throws(() => actions.openMcpGuide(bad));
  }
  assert.equal(opened.length, 3);
});

test('missing, ambiguous and over-broad roots never fall back to the current directory', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'MCP root '));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'readme.md');
  await writeFile(file, '# Example');
  const valid = '--project=' + folder;
  await assert.rejects(projectRoot([]));
  await assert.rejects(projectRoot([valid, valid]));
  for (const value of ['', '.', homedir(), dirname(homedir()), parse(folder).root, file, join(folder, 'missing')]) {
    await assert.rejects(projectRoot(['--project=' + value]));
  }
  assert.equal(await projectRoot(['--docamole-mcp', valid]), await realpath(folder));
});

test('the MCP check requires both real tool names on the stdio transport', async () => {
  const url = new URL('../dist/mcp/index.js', import.meta.url);
  const args = ['--input-type=module', '--eval', 'const mcp = await import(' + JSON.stringify(url.href) + '); await mcp.startMcp()'];
  assert.equal(await probeMcp({ command: process.execPath, args }), true);
  assert.equal(await probeMcp({ command: process.execPath, args: ['--version'] }), false);
});

test('MCP activity is shared with the editor until the helper exits', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'MCP activity '));
  t.after(() => rm(profile, { recursive: true, force: true }));
  assert.equal(await activeMcpSession(profile), false);
  const unregister = markMcpSession(profile);
  assert.equal(await activeMcpSession(profile), true);
  unregister();
  assert.equal(await activeMcpSession(profile), false);
});

test('preload sends fixed update and MCP actions, stripping Electron events and unexpected parameters', async () => {
  const page = {};
  const ipcRenderer = new EventEmitter();
  const calls = [];
  ipcRenderer.invoke = async (...args) => { calls.push(args); return {}; };
  const env = {
    process: { isMainFrame: true, argv: ['--docamole-packaged'] }, location: { href: 'docamole://app/' },
    require: () => ({ contextBridge: { exposeInMainWorld(key, api) { page[key] = api; } }, ipcRenderer }),
  };
  runInNewContext(await readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8'), env);
  const { updates, mcp } = page.docamoleDesktop;
  const states = [];
  const off = updates.onChange((...args) => states.push(args));
  const emit = () => ipcRenderer.emit('docamole:update', { private: true }, { phase: 'idle' });
  emit();
  off();
  emit();
  assert.deepEqual(states, [[{ phase: 'idle' }]]);
  for (const method of [updates.status, updates.check, updates.download, updates.restart, updates.openRelease, mcp.test, mcp.chooseProject]) {
    await method('injected');
  }
  assert.deepEqual(calls.map(call => call[1]), [
    'updateStatus', 'checkUpdates', 'downloadUpdate', 'restartForUpdate', 'openUpdateRelease', 'testMcp', 'chooseMcpProject',
  ]);
  assert.ok(calls.every(call => call[0] === 'docamole:desktop' && call[2] === undefined));
});
