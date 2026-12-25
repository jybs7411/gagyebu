'use strict';
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, safeStorage, Tray, Menu, Notification, session } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), dgram = require('dgram'), { spawn } = require('child_process');
if (process.env.GAGYEBU_DATA) app.setPath('userData', process.env.GAGYEBU_DATA); else app.setPath('userData', path.join(app.getPath('appData'), 'Gagyebu'));
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('de.jukwang.gagyebu');
protocol.registerSchemesAsPrivileged([{ scheme: 'gagyebu', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const DATA = path.join(app.getPath('userData'), 'data'), BACK = path.join(app.getPath('userData'), 'backups'), WWW = path.join(__dirname, 'www');
const PORT = 47826; let win = null, tray = null, quitting = false, hinted = false;
const prefsFile = path.join(app.getPath('userData'), 'prefs.json');
let prefs = { tray: true, boot: false }; try { prefs = Object.assign(prefs, JSON.parse(fs.readFileSync(prefsFile, 'utf8'))); } catch (e) {}
const atomic = (f, s) => { const t = f + '.tmp'; const fd = fs.openSync(t, 'w'); fs.writeSync(fd, s); fs.fsyncSync(fd); fs.closeSync(fd); fs.renameSync(t, f); };
const DOC = /^(months|meta|receipts|offers)\/[\w.-]+$/;
const docFile = p => { if (!DOC.test(p) || p.includes('..')) throw new Error('bad path'); return path.join(DATA, p.replace('/', '__') + '.json'); };

function loadDocs() {
  fs.mkdirSync(DATA, { recursive: true }); const out = {};
  for (const f of fs.readdirSync(DATA)) { if (!f.endsWith('.json')) continue; out[f.slice(0, -5).replace('__', '/')] = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); }
  /* one snapshot a day, the newest 14 are kept */
  try { if (Object.keys(out).length) { fs.mkdirSync(BACK, { recursive: true }); const f = path.join(BACK, new Date().toISOString().slice(0, 10) + '.json'); if (!fs.existsSync(f)) { const tx = Object.keys(out).filter(k => k.startsWith('months/')).flatMap(k => out[k].items || []); const extra = {}; for (const k in out) if (/^(receipts|offers)\/|^meta\/shop$/.test(k)) extra[k] = out[k]; atomic(f, JSON.stringify({ app: 'gagyebu', v: 1, at: new Date().toISOString(), settings: out['meta/settings'] || {}, tx, extra })); for (const old of fs.readdirSync(BACK).filter(x => /^\d{4}-.*\.json$/.test(x)).sort().slice(0, -14)) fs.unlinkSync(path.join(BACK, old)); } } } catch (e) { console.error(e); }
  return out;
}
const secFile = path.join(app.getPath('userData'), 'secrets.bin');
const HOSTS = new Set(['api.enablebanking.com', 'generativelanguage.googleapis.com']);

/* ---------- AI programs on this PC ---------- */
function run(cmd, args, input, cwd, ms) {
  return new Promise((res, rej) => {
    const c = spawn(cmd, args, { shell: process.platform === 'win32', windowsHide: true, cwd }); let o = '', e = '';
    const t = setTimeout(() => { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/t', '/f'], { windowsHide: true }); else c.kill(); rej(new Error('시간이 너무 오래 걸립니다.')); }, ms || 240000);
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d);
    c.on('error', x => { clearTimeout(t); rej(x); }); c.on('close', code => { clearTimeout(t); code === 0 ? res(o) : rej(new Error((e || o || 'exit ' + code).trim().slice(-300))); });
    c.stdin.on('error', () => {}); c.stdin.end(input || '');
  });
}
const which = n => run(process.platform === 'win32' ? 'where' : 'which', [n], '', os.homedir(), 8000).then(() => true, () => false);
async function lmModel() { try { const r = await fetch('http://127.0.0.1:1234/v1/models', { signal: AbortSignal.timeout(2500) }); const m = ((await r.json()).data || []).map(x => x.id).filter(x => !/embed/i.test(x)); return m[0] || ''; } catch (e) { return ''; } }
async function ai(id, prompt, img) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gagyebu-')); /* args are fixed words; the prompt only ever goes through stdin */
  try {
    if (img) fs.writeFileSync(path.join(dir, 'receipt.jpg'), Buffer.from(img, 'base64'));
    if (id === 'claude') return await run('claude', ['-p', '--output-format', 'text', '--no-session-persistence', '--strict-mcp-config', '--model', 'sonnet', '--tools', img ? 'Read' : '""', ...(img ? ['--allowedTools', 'Read'] : [])].map(a => process.platform !== 'win32' && a === '""' ? '' : a), (img ? 'The image is the file receipt.jpg in the current folder. Read it first.\n' : '') + prompt, dir);
    if (id === 'codex') { await run('codex', ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-o', 'answer.txt', ...(img ? ['-i', 'receipt.jpg'] : []), '-'], prompt, dir); return fs.readFileSync(path.join(dir, 'answer.txt'), 'utf8'); }
    if (id === 'geminicli') { if (img) throw new Error('사진은 읽을 수 없습니다.'); return await run('gemini', ['--approval-mode', 'plan', '--output-format', 'text', '-p', process.platform === 'win32' ? '"Follow the instructions above."' : 'Follow the instructions above.'], prompt, dir); }
    if (id === 'lmstudio') {
      const model = await lmModel(); if (!model) throw new Error('LM Studio에서 모델을 켜고 로컬 서버를 시작해 주세요.');
      const content = img ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + img } }] : prompt;
      const r = await fetch('http://127.0.0.1:1234/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature: 0.1 }), signal: AbortSignal.timeout(300000) });
      const j = await r.json(); if (!r.ok) throw new Error('LM Studio: ' + ((j.error && (j.error.message || j.error)) || r.status)); return String(j.choices[0].message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    }
    throw new Error('알 수 없는 AI');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* ---------- bank sign-in window ---------- */
function auth(url, redirect) {
  if (!/^https:\/\//.test(url)) throw new Error('bad url');
  return new Promise((res, rej) => {
    const s = session.fromPartition('bank-' + Date.now()); const w = new BrowserWindow({ width: 560, height: 820, parent: win, title: '은행 연결', autoHideMenuBar: true, webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    let done = false; const hit = (e, u) => { if (done || !(u === redirect || u.startsWith(redirect + '?') || u.startsWith(redirect + '#'))) return; done = true; if (e && e.preventDefault) e.preventDefault(); res(u); setImmediate(() => { if (!w.isDestroyed()) w.destroy(); }); };
    w.webContents.on('will-redirect', (e, u) => hit(e, u)); w.webContents.on('will-navigate', (e, u) => hit(e, u)); w.webContents.on('did-start-navigation', (e, u) => hit(null, u || e.url));
    w.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:/.test(u)) w.loadURL(u); return { action: 'deny' }; });
    s.setPermissionRequestHandler((wc, p, cb) => cb(false));
    w.webContents.on('page-title-updated', e => { e.preventDefault(); try { w.setTitle('은행 연결 — ' + new URL(w.webContents.getURL()).host); } catch (x) {} });
    w.on('closed', () => { if (!done) { done = true; rej(Object.assign(new Error('은행 연결 창을 닫았습니다.'), { code: 'cancelled' })); } });
    w.loadURL(url).catch(() => {});
  });
}

/* ---------- phone sync: opaque encrypted messages, handled by the page ---------- */
const waiting = new Map(); let seq = 0;
const hosts = () => Object.entries(os.networkInterfaces()).flatMap(([n, l]) => (l || []).filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => ({ n, a: a.address }))).sort((p, q) => /vethernet|wsl|virtual|vmware|docker|tailscale|vpn/i.test(p.n) - /vethernet|wsl|virtual|vmware|docker|tailscale|vpn/i.test(q.n)).map(x => x.a).slice(0, 4);
function startSync() {
  const srv = http.createServer((q, r) => {
    if (q.method !== 'POST' || q.url !== '/sync' || q.headers.origin || !win) { r.writeHead(404); return r.end(); }
    let n = 0; const parts = []; q.on('data', d => { n += d.length; if (n > 40e6) q.destroy(); else parts.push(d); });
    q.on('end', () => { const id = ++seq; const t = setTimeout(() => fin(null), 90000); const fin = b => { clearTimeout(t); waiting.delete(id); r.writeHead(b ? 200 : 403, { 'Content-Type': 'text/plain' }); r.end(b || ''); }; waiting.set(id, fin); win.webContents.send('gb:sync', id, Buffer.concat(parts).toString('utf8')); });
  }); srv.on('error', e => console.error('sync port', e.message)); srv.listen(PORT, '0.0.0.0');
  const u = dgram.createSocket({ type: 'udp4', reuseAddr: true }); u.on('error', e => console.error(e.message)); u.on('message', (m, from) => { if (m.toString() === 'GAGYEBU?') u.send('GAGYEBU!' + PORT, from.port, from.address); }); u.bind(PORT);
}
ipcMain.on('gb:syncr', (e, id, b) => { const f = waiting.get(id); if (f && win && e.sender === win.webContents) f(b); });

/* ---------- Google Drive: the folder that Drive for desktop keeps in step ---------- */
const SYNCDIR = '우리집 가계부 동기화', MYDRIVE = ['내 드라이브', 'My Drive', 'Meine Ablage'], FP = fs.promises;
function driveDir() {
  if (prefs.drive && fs.existsSync(path.dirname(prefs.drive))) return prefs.drive;
  const roots = process.env.GAGYEBU_DRIVE ? [process.env.GAGYEBU_DRIVE] : process.platform === 'win32' ? [...'GHIJKLMNOPQRSTUVWXYZDEF'].map(l => l + ':\\').concat(os.homedir()) : [os.homedir()];
  for (const r of roots) for (const m of MYDRIVE) { try { if (fs.existsSync(path.join(r, m))) return path.join(r, m, SYNCDIR); } catch (e) {} }
  return '';
}
async function driveRead(sig) {
  const dir = driveDir(); if (!dir) return { dir: '' }; await FP.mkdir(dir, { recursive: true });
  const names = (await FP.readdir(dir)).filter(n => /^gagyebu-(claude|phone|pc).*\.gz$/.test(n)); const claude = names.filter(n => n.startsWith('gagyebu-claude')).sort().slice(-2), phone = names.filter(n => n.startsWith('gagyebu-phone')); const pick = [...claude, ...phone]; const files = [], parts = [];
  for (const n of pick) { try { const s = await FP.stat(path.join(dir, n)); parts.push(n + s.size + ':' + s.mtimeMs); } catch (e) {} } const now = parts.join('|');
  if (now !== sig) for (const n of pick) { try { files.push({ name: n, b64: (await FP.readFile(path.join(dir, n))).toString('base64') }); } catch (e) { console.error(n, e.message); } }
  /* the phone can only be given files that already exist */
  if (!phone.length) await FP.writeFile(path.join(dir, 'gagyebu-phone.json.gz'), require('zlib').gzipSync(JSON.stringify({ app: 'gagyebu-sync', v: 1, by: 'phone', data: {}, del: {} })));
  return { dir, sig: now, same: now === sig, files, mine: names.includes('gagyebu-pc.json.gz') };
}
const blobFile = n => path.join(app.getPath('userData'), 'blob-' + String(n).replace(/\W/g, ''));
/* ---------- updates from GitHub Releases ---------- */
const upd = { state: 'idle', version: '', error: '' }; let updater = null;
function setUpd(o) { Object.assign(upd, o); if (win) win.webContents.send('gb:update', upd); }
function startUpdates() {
  if (!app.isPackaged || process.platform !== 'win32' || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) { upd.state = 'off'; return; }
  updater = require('electron-updater').autoUpdater; updater.autoDownload = true; updater.autoInstallOnAppQuit = true; updater.logger = null;
  updater.on('checking-for-update', () => setUpd({ state: 'checking', error: '' })); updater.on('update-not-available', () => setUpd({ state: 'latest' })); updater.on('update-available', i => setUpd({ state: 'loading', version: i.version }));
  updater.on('update-downloaded', i => { setUpd({ state: 'ready', version: i.version }); H.notify('우리집 가계부 ' + i.version, '새 버전을 받았습니다. 앱을 다시 시작하면 적용됩니다.'); }); updater.on('error', e => { if (upd.state !== 'ready') setUpd({ state: 'error', error: String((e && e.message) || e).slice(0, 200) }); });
  const check = () => { if (upd.state !== 'ready' && upd.state !== 'loading') updater.checkForUpdates().catch(() => {}); }; setTimeout(check, 8000); setInterval(check, 6 * 3600e3);
}
const H = {
  updState: () => upd, updCheck: () => { if (updater && upd.state !== 'ready') updater.checkForUpdates().catch(() => {}); return upd; },
  updApply: () => { if (!updater || upd.state !== 'ready') return false; quitting = true; setImmediate(() => updater.quitAndInstall(true, true)); return true; },
  driveRead, driveDir,
  /* written in place: replacing the file would give it a new identity in Drive and cut the phone off */
  driveWrite: async b => { const dir = driveDir(); if (!dir) throw new Error('구글 드라이브 폴더를 찾지 못했습니다.'); await FP.mkdir(dir, { recursive: true }); await FP.writeFile(path.join(dir, 'gagyebu-pc.json.gz'), Buffer.from(b, 'base64')); return true; },
  drivePick: async () => { const r = await dialog.showOpenDialog(win, { title: '구글 드라이브의 "' + SYNCDIR + '" 폴더', properties: ['openDirectory', 'createDirectory'] }); if (!r.canceled && r.filePaths[0]) { prefs.drive = r.filePaths[0]; atomic(prefsFile, JSON.stringify(prefs)); } return driveDir(); },
  blobGet: n => { try { return fs.readFileSync(blobFile(n), 'utf8'); } catch (e) { return ''; } }, blobPut: (n, s) => { atomic(blobFile(n), s); return true; },
  docsLoad: loadDocs,
  docPut: (p, s) => { const f = docFile(p); if (s == null) fs.rmSync(f, { force: true }); else { JSON.parse(s); atomic(f, s); } return true; },
  secretsLoad: () => { try { const b = fs.readFileSync(secFile); return safeStorage.decryptString(b); } catch (e) { return ''; } },
  secretsPut: s => { if (!safeStorage.isEncryptionAvailable()) throw new Error('이 PC에서 키를 안전하게 보관할 수 없습니다.'); atomic(secFile, safeStorage.encryptString(s)); return true; },
  http: async o => { const u = new URL(o.url); if (u.protocol !== 'https:' || !HOSTS.has(u.host)) throw new Error('blocked host'); const r = await net.fetch(o.url, { method: o.method, headers: o.headers, body: o.body || undefined, signal: AbortSignal.timeout(120000), credentials: 'omit' }); return { status: r.status, body: await r.text() }; },
  auth, ai,
  aiList: async () => { const [c, x, g, l] = await Promise.all([which('claude'), which('codex'), which('gemini'), lmModel()]); return [c && 'claude', x && 'codex', g && 'geminicli', l && 'lmstudio'].filter(Boolean); },
  save: async (name, b) => { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), path.basename(name)) }); if (r.canceled) return false; fs.writeFileSync(r.filePath, Buffer.from(b, 'base64')); return true; },
  openExternal: u => { if (/^https:\/\//.test(u)) shell.openExternal(u); return true; }, openData: () => { shell.openPath(app.getPath('userData')); return true; },
  syncInfo: () => ({ hosts: hosts(), port: PORT }), getPrefs: () => prefs,
  setPref: (k, v) => { if (k !== 'tray' && k !== 'boot') return prefs; prefs[k] = !!v; atomic(prefsFile, JSON.stringify(prefs)); if (k === 'boot') app.setLoginItemSettings({ openAtLogin: !!v, args: ['--hidden'] }); return prefs; },
  notify: (t, b) => { const n = new Notification({ title: t, body: b }); n.on('click', show); n.show(); return true; }
};
for (const n in H) ipcMain.handle('gb:' + n, async (e, ...a) => { if (!win || e.sender !== win.webContents || !e.senderFrame || !e.senderFrame.url.startsWith('gagyebu://app/')) return { __err: 'denied' }; try { return await H[n](...a); } catch (x) { return { __err: String((x && x.message) || x), code: x && x.code }; } });

function show() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function open() {
  win = new BrowserWindow({ width: 1280, height: 880, minWidth: 380, minHeight: 560, show: !process.argv.includes('--hidden'), title: '우리집 가계부', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, u) => { if (!u.startsWith('gagyebu://app/')) { e.preventDefault(); if (/^https:\/\//.test(u)) shell.openExternal(u); } });
  win.on('close', e => { if (!quitting && prefs.tray && tray) { e.preventDefault(); win.hide(); if (!hinted) { hinted = true; H.notify('우리집 가계부', '작업 표시줄 옆에서 계속 켜져 있습니다. 끝내려면 아이콘을 오른쪽 클릭하세요.'); } } });
  win.on('closed', () => { win = null; if (!quitting) app.quit(); });
  win.loadURL('gagyebu://app/index.html');
}
app.on('second-instance', show); app.on('before-quit', () => { quitting = true; });
app.whenReady().then(() => {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
  protocol.handle('gagyebu', async q => { const u = new URL(q.url); const f = path.normalize(path.join(WWW, decodeURIComponent(u.pathname))); if (u.host !== 'app' || !f.startsWith(WWW + path.sep) || !fs.existsSync(f)) return new Response('', { status: 404 }); return new Response(fs.readFileSync(f), { headers: { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' } }); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: '편집', submenu: [{ role: 'undo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }, { label: '보기', submenu: [{ role: 'reload' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'toggleDevTools' }] }]));
  try { tray = new Tray(path.join(__dirname, 'tray.png')); tray.setToolTip('우리집 가계부'); tray.setContextMenu(Menu.buildFromTemplate([{ label: '열기', click: show }, { label: '끝내기', click: () => { quitting = true; app.quit(); } }])); tray.on('click', show); } catch (e) { tray = null; }
  open(); startSync(); startUpdates();
});
