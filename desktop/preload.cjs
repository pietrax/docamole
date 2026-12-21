'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(method, arg) {
  const result = await ipcRenderer.invoke('docamole:desktop', method, arg);
  if (result.error) throw new Error(result.error);
  return result.value;
}

if (process.isMainFrame && location.href.split('#')[0] === 'docamole://app/') {
  // Never expose arbitrary IPC channels, Node, or a method accepting raw paths.
  contextBridge.exposeInMainWorld('docamoleDesktop', {
    pickFiles: () => call('pickFiles'),
    dropped: async files => {
      if (!Array.isArray(files) || files.length > 200) throw new Error('Choose up to 200 Markdown files.');
      return call('dropped', Array.from(files, file => webUtils.getPathForFile(file)));
    },
    chooseFolder: () => call('chooseFolder'),
    render: options => call('render', options),
    reveal: id => call('reveal', id),
    updates: {
      status: () => call('updateStatus'),
      check: () => call('checkUpdates'),
      setAutomatic: value => call('setAutomatic', value),
      download: () => call('downloadUpdate'),
      restart: () => call('restartForUpdate'),
      openRelease: () => call('openUpdateRelease'),
      onChange: listener => {
        const receive = (_event, state) => listener(state);
        ipcRenderer.on('docamole:update', receive);
        return () => { ipcRenderer.removeListener('docamole:update', receive); };
      },
    },
    mcp: process.argv?.includes('--docamole-packaged') ? {
      chooseProject: () => call('chooseMcpProject'),
      test: () => call('testMcp'),
      openGuide: key => call('openMcpGuide', key),
    } : undefined,
    team: {
      list: () => call('list'),
      inspect: url => call('inspect', url),
      pickZip: () => call('pickZip'),
      refresh: id => call('refresh', id),
      apply: token => call('apply', token),
      forget: id => call('forget', id),
    },
  });
}
