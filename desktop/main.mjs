import { app, autoUpdater, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron';
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useBundledTools } from '../dist/core/exec.js';
import { renderDesktopFile } from '../dist/core/desktop-render.js';
import { TeamSources } from '../dist/core/team-sources.js';
import { buildServer } from '../dist/server/app.js';
import { markMcpSession, mcpActions, projectRoot } from './mcp.mjs';
import { createUpdater } from './updates.mjs';
import { desktopActions, HOME, saveOptions, serialQueue, serveDesktop, trustedSender } from './bridge.mjs';

app.setName('Docamole');
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{
  scheme: 'docamole', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

if (app.isPackaged) {
  useBundledTools(process.platform === 'darwin'
    ? join(process.resourcesPath, '..', 'Helpers')
    : join(process.resourcesPath, 'tools'));
} else if (process.platform === 'darwin') {
  // Only developers running from source need Homebrew or Cargo on PATH.
  process.env.PATH = [...new Set([
    ...(process.env.PATH || '').split(delimiter).filter(Boolean),
    '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.cargo', 'bin'),
  ])].join(delimiter);
}

const mcp = process.argv.includes('--docamole-mcp');
const smoke = !mcp && process.argv.includes('--smoke-test');
if (smoke) {
  const tmp = mkdtempSync(join(tmpdir(), 'docamole-smoke-'));
  // No shell-installed tools are visible in preview or notarized ZIP tests.
  if (app.isPackaged) process.env.PATH = tmp;
  app.setPath('userData', tmp);
  process.env.DOCAMOLE_HOME = tmp;
  process.env.DOCAMOLE_TEMPLATES_DIR = join(tmp, 'templates');
  app.once('quit', () => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Chromium can still hold locks on Windows. */ }
  });
  setTimeout(() => app.exit(1), 60000).unref();
}

const serial = serialQueue();
let active, updater;

function configureSession(ses, server) {
  ses.protocol.handle('docamole', serveDesktop(server, serial));
  const allowed = (contents, permission) => permission === 'clipboard-sanitized-write' &&
    !!contents && contents === active?.webContents && contents.getURL().split('#')[0] === HOME;
  ses.setPermissionCheckHandler(allowed);
  ses.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(details.isMainFrame && allowed(contents, permission)));
  ses.webRequest.onBeforeRequest(({ url }, respond) => {
    // Keep remote URLs out of Chromium entirely. Team imports and update
    // downloads use separate, validated HTTPS readers in the main process.
    respond({ cancel: /^(https?|wss?|ftp|file):/i.test(url) });
  });
  ses.on('will-download', (event, item, contents) => {
    const options = saveOptions(item.getURL(), item.getFilename(), app.getPath('downloads'));
    if (!options || contents !== active?.webContents) return event.preventDefault();
    item.setSaveDialogOptions(options);
  });
}

function installBridge(win) {
  const handlers = desktopActions({
    serial, team: new TeamSources(), renderFile: renderDesktopFile,
    pickFiles: async () => {
      if (smoke) return [join(app.getPath('userData'), 'check.md')];
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
      });
      return canceled ? [] : filePaths;
    },
    chooseFolder: async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openDirectory', 'createDirectory'],
      });
      return canceled ? null : filePaths[0];
    },
    pickZip: async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name: 'Docamole template', extensions: ['zip'] }],
      });
      return canceled ? null : filePaths[0];
    },
    reveal: path => shell.showItemInFolder(path),
  });

  Object.assign(handlers, updater.actions);
  if (app.isPackaged) Object.assign(handlers, mcpActions({
    pickProject: async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openDirectory', 'createDirectory'],
      });
      return canceled ? null : filePaths[0];
    },
    openExternal: url => shell.openExternal(url),
  }));

  ipcMain.handle('docamole:desktop', async (event, method, arg) => {
    if (!trustedSender(event, win.webContents) || typeof method !== 'string' || !Object.hasOwn(handlers, method)) {
      return { error: 'Request denied.' };
    }
    try {
      return { value: await handlers[method](arg) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Operation failed.' };
    }
  });
  win.once('closed', () => ipcMain.removeHandler('docamole:desktop'));
}

async function openWindow(ses) {
  if (active) {
    if (active.isMinimized()) active.restore();
    active.focus();
    return;
  }
  const win = new BrowserWindow({
    title: 'Docamole', width: 1220, height: 830, minWidth: 850, minHeight: 620,
    show: false, backgroundColor: '#fffdf4', autoHideMenuBar: true,
    icon: fileURLToPath(new URL('../assets/brand/docamole.png', import.meta.url)),
    webPreferences: {
      session: ses, preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      additionalArguments: app.isPackaged ? ['--docamole-packaged'] : [],
      sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true,
      webviewTag: false, devTools: !app.isPackaged,
    },
  });
  active = win;
  win.once('closed', () => { active = undefined; });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-redirect', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  installBridge(win);
  await win.loadURL(HOME);
  if (smoke) {
    // Exercise the packaged UI, preload, catalog and real document tools.
    const profile = app.getPath('userData');
    await writeFile(join(profile, 'check.md'), '# Docamole\n\n<!-- note -->\n\nFirst line<br>Second line.', { flag: 'wx' });
    const ok = await win.webContents.executeJavaScript(`(async () => {
      const updates = await window.docamoleDesktop.updates.status();
      if (updates.phase !== 'unsupported' || !window.docamoleDesktop.mcp?.test) return false;
      const sources = await window.docamoleDesktop.team.list();
      const templates = await (await fetch('/api/templates')).json();
      const prefs = await (await fetch('/api/preferences')).json();
      const tools = await (await fetch('/api/doctor')).json();
      if (!['pandoc', 'typst'].every(name => tools.some(tool => tool.name === name && tool.ok))) {
        throw new Error('Bundled document tools failed the startup check.');
      }
      const picker = () => document.querySelector('#root .desktop-app #files-template');
      for (let i = 0; i < 50 && !picker()?.value; i++) await new Promise(resolve => setTimeout(resolve, 100));
      const template = templates.find(item => item.id === picker()?.value);
      if (!template || !Array.isArray(sources) || !prefs.offlineRequired || typeof window.require !== 'undefined') {
        return false;
      }
      const thumbnail = await fetch('/api/templates/' + encodeURIComponent(template.id) + '/thumbnail.png');
      if (!thumbnail.ok || thumbnail.headers.get('content-type') !== 'image/png') throw new Error('No thumbnail.');
      const pasted = await fetch('/api/render', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-docamole': '1' },
        body: JSON.stringify({ markdown: 'One<br/>Two', format: 'pdf', template: template.id }),
      });
      if (!pasted.ok || (await pasted.blob()).size < 100) throw new Error('Paste to PDF failed.');
      const [input] = await window.docamoleDesktop.pickFiles();
      const result = await window.docamoleDesktop.render({
        id: input.id, template: template.id + '@' + template.revision, formats: ['pdf', 'docx'],
      });
      return result.outputs.length === 2;
    })()`);
    if (!ok) throw new Error('Desktop interface or catalog smoke test failed.');
    const pdf = await readFile(join(profile, 'check.pdf'));
    const word = await readFile(join(profile, 'check.docx'));
    if (pdf.subarray(0, 5).toString() !== '%PDF-' || word.subarray(0, 2).toString() !== 'PK') {
      throw new Error('Cannot read the packaged PDF or Word output.');
    }
    app.exit(0);
  } else {
    win.show();
  }
}

function failed(error) {
  if (smoke) console.error(error);
  else dialog.showErrorBox('Docamole could not start', error.message);
  app.exit(1);
}

if (mcp) {
  // Assistants launch a separate stdio process, even with the editor open.
  // Keep Chromium state isolated. No window, network listener or update checks.
  const releaseSession = markMcpSession(app.getPath('userData'));
  const profile = mkdtempSync(join(tmpdir(), 'docamole-stdio-'));
  app.setPath('userData', profile);
  app.dock?.hide();
  app.once('quit', () => {
    releaseSession();
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* OS locks */ }
  });
  app.whenReady().then(async () => {
    if (app.isPackaged && process.platform === 'win32') {
      // Prevent a portable Windows update during an assistant's active session.
      const marker = openSync(join(process.resourcesPath, 'DocamoleUpdate.sha256'), 'r');
      process.once('exit', () => closeSync(marker));
    }
    process.env.DOCAMOLE_MCP_ROOT = await projectRoot(process.argv);
    delete process.env.DOCAMOLE_LEGACY_CLI;
    const { startMcp } = await import('../dist/mcp/index.js');
    await startMcp();
    // Flush the final JSON-RPC response before exiting Electron.
    process.stdout.write('', () => app.exit(0));
  }).catch(() => {
    console.error('Cannot start Docamole MCP. Check the project folder.');
    app.exit(1);
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.whenReady().then(async () => {
    const server = await buildServer({ offline: true, desktop: true });
    await server.ready();
    const ses = session.fromPartition(smoke ? 'smoke' : 'persist:docamole');
    configureSession(ses, server);
    // CFBundleShortVersionString omits the preview suffix. Read the actual
    // packaged SemVer so alpha.10 can upgrade alpha.9 on every platform.
    const pkg = JSON.parse(await readFile(join(app.getAppPath(), 'package.json'), 'utf8'));
    updater = await createUpdater({
      current: pkg.version, enabled: app.isPackaged && !smoke, profile: app.getPath('userData'),
      autoUpdater, quit: () => app.quit(), openExternal: url => shell.openExternal(url),
      notify: state => {
        const contents = active?.webContents;
        if (contents && !contents.isDestroyed() && contents.getURL().split('#')[0] === HOME) {
          contents.send('docamole:update', state);
        }
      },
    });
    // Let pending file publications and catalog writes finish before exit.
    let stopping = false;
    function drain(event) {
      event.preventDefault();
      if (stopping) return;
      stopping = true;
      Promise.all([serial(() => server.close()), updater.stop()]).then(() => {
        app.off('will-quit', drain);
        app.quit();
      }).catch(failed);
    }
    app.on('will-quit', drain);
    const focus = () => { if (!stopping) void openWindow(ses).catch(failed); };
    app.on('activate', focus);
    app.on('second-instance', focus);
    await openWindow(ses);
    updater.start();
  }).catch(failed);
}
