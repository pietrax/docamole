import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useBundledTools } from '../dist/core/exec.js';
import { renderDesktopFile } from '../dist/core/desktop-render.js';
import { TeamSources } from '../dist/core/team-sources.js';
import { buildServer } from '../dist/server/app.js';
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

const smoke = process.argv.includes('--smoke-test');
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
let active;

function configureSession(ses, server) {
  ses.protocol.handle('docamole', serveDesktop(server, serial));
  const allowed = (contents, permission) => permission === 'clipboard-sanitized-write' &&
    !!contents && contents === active?.webContents && contents.getURL().split('#')[0] === HOME;
  ses.setPermissionCheckHandler(allowed);
  ses.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(details.isMainFrame && allowed(contents, permission)));
  ses.webRequest.onBeforeRequest(({ url }, respond) => {
    // Keep remote URLs out of Chromium entirely. Team imports go through the
    // separate, validated HTTPS reader in the main process.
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

if (!app.requestSingleInstanceLock()) {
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
    // Let pending file publications and catalog writes finish before exit.
    let stopping = false;
    function drain(event) {
      event.preventDefault();
      if (stopping) return;
      stopping = true;
      serial(() => server.close()).then(() => {
        app.off('will-quit', drain);
        app.quit();
      }).catch(failed);
    }
    app.on('will-quit', drain);
    const focus = () => { if (!stopping) void openWindow(ses).catch(failed); };
    app.on('activate', focus);
    app.on('second-instance', focus);
    await openWindow(ses);
  }).catch(failed);
}
