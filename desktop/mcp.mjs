import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, realpath, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';

const guides = Object.freeze({
  claude: 'https://modelcontextprotocol.io/docs/develop/connect-local-servers',
  chatgpt: 'https://developers.openai.com/api/docs/guides/secure-mcp-tunnels',
  codex: 'https://developers.openai.com/codex/mcp/',
});

// Do not fall back to the assistant's working directory if configuration is incomplete.
export async function projectRoot(args) {
  const values = args.filter(value => value.startsWith('--project='));
  const path = values[0]?.slice('--project='.length);
  if (values.length !== 1 || !path || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) {
    throw Error('Choose a project folder.');
  }
  const folder = await realpath(path);
  const home = await realpath(homedir());
  const toHome = relative(folder, home);
  if (!(await stat(folder)).isDirectory() || dirname(folder) === folder ||
      (!isAbsolute(toHome) && toHome.split(sep)[0] !== '..')) {
    throw Error('Choose a dedicated project folder.');
  }
  return folder;
}

// An assistant may keep the same executable open for hours. Don't quit the
// editor for an upgrade until that client has finished using the application.
export function markMcpSession(profile) {
  const dir = join(profile, 'mcp-sessions');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, String(process.pid));
  // A stale PID file may be left behind when the client terminates the child.
  rmSync(path, { force: true });
  writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  return () => { try { rmSync(path, { force: true }); } catch { /* stale PID checked below */ } };
}

export async function activeMcpSession(profile) {
  const dir = join(profile, 'mcp-sessions');
  for (const name of await readdir(dir).catch(() => [])) {
    if (!/^[1-9]\d{0,8}$/.test(name)) continue;
    try {
      process.kill(Number(name), 0);
      return true;
    } catch (error) {
      if (error.code !== 'ESRCH') return true;
      await rm(join(dir, name), { force: true }).catch(() => {});
    }
  }
  return false;
}

export function clientSetup(command, folder, platform) {
  let launcher = '--docamole-mcp';
  if (platform === 'win32') {
    const resources = win32.join(win32.dirname(command), 'resources');
    command = win32.join(resources, 'tools', 'node.exe');
    launcher = win32.join(resources, 'app', 'desktop', 'mcp-windows.mjs');
  }
  const args = [launcher, '--project=' + folder];
  // JSON string escaping also covers quotes and backslashes in TOML basic strings.
  const codex = ['[mcp_servers.docamole]', 'command = ' + JSON.stringify(command),
    'args = ' + JSON.stringify(args)].join('\n');
  const claude = JSON.stringify({ mcpServers: { docamole: { command, args } } }, null, 2);
  return { command, folder, args, codex, claude, platform: platform === 'win32' ? 'windows' : 'mac' };
}

// Exercise exactly the command generated for the client. Never render, read
// project documents or expose the child process pipes to the renderer.
export function probeMcp({ command, args }) {
  const messages = [
    { id: 1, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'docamole-check', version: '1' },
    } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
  ].map(item => JSON.stringify({ jsonrpc: '2.0', ...item }) + '\n').join('');
  return new Promise(resolve => {
    const child = execFile(command, args, {
      windowsHide: true, timeout: 20_000, maxBuffer: 128 * 1024, encoding: 'utf8',
    }, (error, stdout) => {
      if (error) return resolve(false);
      try {
        const responses = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
        const tools = responses.find(msg => msg.id === 2)?.result?.tools?.map(tool => tool.name);
        resolve(responses.find(msg => msg.id === 1)?.result?.serverInfo?.name === 'docamole' &&
          ['docamole_list_templates', 'docamole_render'].every(name => tools?.includes(name)));
      } catch {
        resolve(false);
      }
    });
    child.stdin.on('error', () => resolve(false));
    child.stdin.end(messages);
  });
}

export function mcpActions({ pickProject, openExternal, command = process.execPath, probe = probeMcp }) {
  let selected;
  let checking = false;
  return {
    chooseMcpProject: async () => {
      const path = await pickProject();
      if (!path) return null;
      const folder = await projectRoot(['--project=' + path]);
      selected = clientSetup(resolve(command), folder, process.platform);
      return selected;
    },
    testMcp: async () => {
      if (!selected || checking) return false;
      checking = true;
      try {
        return await probe(selected);
      } finally {
        checking = false;
      }
    },
    openMcpGuide: key => {
      if (typeof key !== 'string' || !Object.hasOwn(guides, key)) throw Error('Unknown MCP guide.');
      return openExternal(guides[key]);
    },
  };
}
