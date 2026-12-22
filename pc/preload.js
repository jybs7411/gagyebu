const { contextBridge, ipcRenderer } = require('electron');
const call = (n, ...a) => ipcRenderer.invoke('gb:' + n, ...a).then(r => { if (r && r.__err) throw Object.assign(new Error(r.__err), { code: r.code }); return r; });
const api = { platform: 'pc', onUpdate: h => ipcRenderer.on('gb:update', (e, s) => h(s)), onSync: h => ipcRenderer.on('gb:sync', async (e, id, body) => { try { ipcRenderer.send('gb:syncr', id, await h(body)); } catch (x) { ipcRenderer.send('gb:syncr', id, null); } }) };
for (const n of ['docsLoad', 'docPut', 'secretsLoad', 'secretsPut', 'http', 'auth', 'aiList', 'ai', 'save', 'openExternal', 'openData', 'syncInfo', 'getPrefs', 'setPref', 'notify', 'driveRead', 'driveDir', 'driveWrite', 'drivePick', 'blobGet', 'blobPut', 'updState', 'updCheck', 'updApply']) api[n] = (...a) => call(n, ...a);
contextBridge.exposeInMainWorld('GBNative', api);
