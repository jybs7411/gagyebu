/* ---------- Google Drive sync with the PC and phone apps ---------- */
const GD_SHEET = '';
const GD = { FOLDER: '우리집 가계부 동기화', S: 'Google Drive', dir: '', mine: [], old: [], seen: '', sync: null, code: '', on: true, box: null };
async function gdCall(tool, input) { return mcpObj((await S.mcp.callTool(GD.S, tool, input, { cache: false })).payload) || {}; }
async function gdList(query) { const out = []; let tok = ''; for (let i = 0; i < 4; i++) { const q = { query, excludeContentSnippets: true, pageSize: 50, orderBy: 'modifiedTime desc' }; if (tok) q.pageToken = tok; const r = await gdCall('search_files', q); out.push(...(r.files || [])); tok = r.nextPageToken || ''; if (!tok) break; } return out; }
/* a gzip file in base64 always starts with H4sI. It is looked for anywhere in the reply, because the connector wraps files differently for a page */
function gdFind(o, n) {
  if (o == null || n > 12) return null;
  if (typeof o === 'string') { const s = o.trim(); if (/^H4sI[A-Za-z0-9+\/=_\-\s]+$/.test(s)) return s; if (/^[\[{"]/.test(s)) { try { return gdFind(JSON.parse(s), n + 1); } catch (e) { const m = s.match(/"(H4sI[A-Za-z0-9+\/=_\-]+)"/); return m ? m[1] : null; } } return null; }
  if (typeof o === 'object') for (const k of Object.keys(o)) { const r = gdFind(o[k], n + 1); if (r) return r; }
  return null;
}
/* only the outline of an unknown reply, never its content */
const gdShape = (o, n) => o == null ? 'null' : typeof o === 'string' ? 'text' + o.length : typeof o !== 'object' ? typeof o : n > 5 ? '…' : Array.isArray(o) ? '[' + o.slice(0, 3).map(x => gdShape(x, n + 1)).join() + ']' : '{' + Object.keys(o).slice(0, 8).map(k => k + ':' + gdShape(o[k], n + 1)).join() + '}';
async function gdDir() {
  if (GD.dir) return GD.dir;
  const f = (await gdList(`title = '${GD.FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and owner = 'me'`)).sort((a, b) => a.createdTime < b.createdTime ? -1 : 1)[0];
  GD.dir = f ? f.id : (await gdCall('create_file', { title: GD.FOLDER, contentMimeType: 'application/vnd.google-apps.folder' })).id; if (!GD.dir) throw new Error('드라이브 폴더를 만들지 못했습니다.'); return GD.dir;
}
function gdStart() {
  if (GD.sync || !S.mcp || !Store.db || S.mode !== 'cloud') return;
  const doc = Store.db.doc('sync/state');
  GD.sync = window.GSync.Sync({
    me: 'claude', allow: /^[tshd]:/,
    async quiet() { let q; do { q = Store.q; await q; } while (q !== Store.q); return { q }; }, same: t => t.q === Store.q,
    /* the stored copy, not the screen's: another device may have this page open too */
    async docs() { const o = {}; for (const c of ['months', 'receipts', 'offers', 'meta']) for (const d of (await Store.db.collection(c).get()).docs) o[c + '/' + d.id] = clone(d.data() || {});
      /* what only this page holds, for the apps: the weekly offers and the photo sheet */
      const em = embOffers(); for (const k in em) if (!o['offers/' + k]) o['offers/' + k] = clone(em[k]); const sh = document.querySelector('.shop-sheet a'); GD.sheet = GD.sheet || (sh && sh.href) || GD_SHEET; o['meta/shop'] = Object.assign({}, o['meta/shop'], { sheetUrl: GD.sheet }); return o; },
    async idxLoad() { const s = await doc.get(); GD.box = s.exists ? (s.data() || {}) : {}; const b = GD.box.z ? await window.GSync.unzip(GD.box.z) : {}; return b; },
    async idxSave(b) { await doc.set({ on: GD.on, z: await window.GSync.zip(b) }); },
    async apply(docs) { const r = await Promise.all(Object.keys(docs).map(p => Store.write(p, docs[p]))); if (!r.every(Boolean)) throw new Error('드라이브에서 온 기록을 저장하지 못했습니다.'); },
    has: () => GD.mine.length > 0,
    async read() {
      GD.readErr = ''; const l = (await gdList(`parentId = '${await gdDir()}' and title contains 'gagyebu'`)).filter(f => /^gagyebu-(pc|phone|claude).*\.gz$/.test(f.title) && !f.trashed);
      GD.mine = l.filter(f => f.title.startsWith('gagyebu-claude')); GD.old = GD.mine.slice(); const out = [];
      for (const f of l) if (!f.title.startsWith('gagyebu-claude') && +f.fileSize > 0) { const r = await S.mcp.callTool(GD.S, 'download_file_content', { fileId: f.id }, { cache: false }); const b = gdFind(r, 0); if (b) out.push({ name: f.title, b64: b }); else if (+f.fileSize > 400) GD.readErr = f.title + ' 파일의 내용을 받지 못했습니다. (' + gdShape(r, 0).slice(0, 300) + ')'; }
      return out;
    },
    /* the connector cannot overwrite a file, so a new one is added and the previous ones go to the trash */
    async write(b) {
      const n = await gdCall('create_file', { title: `gagyebu-claude-${Date.now()}.json.gz`, parentId: await gdDir(), base64Content: b, contentMimeType: 'application/gzip', disableConversionToGoogleType: true });
      if (!n.id) throw new Error('드라이브에 저장하지 못했습니다.'); for (const f of GD.old) if (f.id !== n.id) await gdCall('trash_file', { fileId: f.id }).catch(() => {}); GD.old = GD.mine = [n];
    }
  });
  doc.get().then(s => { GD.on = !(s.exists && (s.data() || {}).on === false); if (GD.on) gdRun(false); }).catch(() => {});
  setInterval(() => { if (GD.on && !document.hidden && !GD.code) gdRun(false); }, 180000);
  document.addEventListener('visibilitychange', () => { if (GD.on && !document.hidden && !GD.code && Date.now() - GD.sync.st.at > 60000) gdRun(false); });
  /* after an edit here */
  const w = Store.write.bind(Store); Store.write = (p, d) => { const r = w(p, d); if (GD.on && !GD.code && GD.sync && !GD.sync.st.busy) { clearTimeout(GD.t); GD.t = setTimeout(() => gdRun(false), 20000); } return r; };
}
async function gdRun(manual) {
  if (!GD.sync || GD.sync.st.busy && !manual) return; while (GD.sync.st.busy) await new Promise(r => setTimeout(r, 150)); if (S.view === 'set') { render._keepScroll = true; setTimeout(() => { if (!S.sheet) { render._keepScroll = true; render(); } }, 0); }
  try { const n = await GD.sync.run(); GD.code = ''; if (GD.readErr) { GD.sync.st.err = GD.readErr; if (manual) toast(GD.readErr); } else if (n) toast(`드라이브에서 바뀐 기록 ${n}건을 받았습니다.`); else if (manual) toast(GD.sync.st.hold ? '확인이 필요합니다.' : '드라이브와 맞췄습니다.'); }
  catch (e) { GD.code = (e && e.code) || ''; if (GD.code === 'server_unavailable' || GD.code === 'upstream_error') GD.code = ''; if (manual) toast(gdErr()); }
  if (S.view === 'set' && !S.sheet) { render._keepScroll = true; render(); }
}
function gdErr() { const c = GD.code; return c === 'needs_reauth' ? 'Claude 설정 → 커넥터에서 Google Drive를 다시 연결해 주세요.' : c === 'server_not_connected' ? 'Claude 설정 → 커넥터에서 Google Drive를 추가해 주세요.' : c === 'not_in_manifest' || c === 'consent_required' || c === 'not_granted' ? '이 페이지에서 Google Drive 사용이 허용되지 않았습니다. 지금 맞추기를 눌러 허용해 주세요.' : '드라이브와 맞추지 못했습니다: ' + ((GD.sync && GD.sync.st.err) || c); }
function gdPanel() {
  if (S.mode !== 'cloud') return ''; const st = GD.sync && GD.sync.st; const d = st && st.at ? new Date(st.at) : null;
  return `<section class="panel"><div class="panel-h"><h2>PC·휴대폰 앱과 맞추기 (구글 드라이브)</h2></div><div class="panel-b"><p class="help" style="margin-bottom:10px">거래, 계좌, 규칙, 영수증이 내 구글 드라이브의 "${GD.FOLDER}" 폴더를 거쳐 PC 앱, 휴대폰 앱과 같아집니다. 같은 거래를 두 곳에서 고치면 나중에 고친 쪽이 남습니다.</p>
    ${!GD.sync ? '<p class="help">이 화면에서는 구글 드라이브를 쓸 수 없습니다.</p>' : `${st.hold ? `<div class="callout"><p>거래 ${st.hold}건이 한꺼번에 지워졌습니다. 다른 앱에서도 지울까요?</p><button class="btn" data-act="gdKeep">지우지 말고 되살리기</button><button class="btn danger" data-act="gdDelete">다른 앱에서도 지우기</button></div>` : ''}
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><button class="btn primary" data-act="gdNow" ${st.busy ? 'disabled' : ''}>${st.busy ? '<span class="spin"></span> 맞추는 중' : '지금 맞추기'}</button><label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-chg="gdOn" ${GD.on ? 'checked' : ''}> 자동으로 맞추기</label><span class="small muted">${d ? `마지막 ${C.pad(d.getHours())}:${C.pad(d.getMinutes())}` : ''}</span></div>${st.err ? `<p class="help" style="margin-top:8px;color:var(--exp)">${esc(gdErr())}</p>` : ''}`}</div></section>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-act^="gd"]'); if (!b || !GD.sync) return; const a = b.dataset.act; if (a === 'gdNow') { GD.code = ''; gdRun(true); } else if (a === 'gdKeep' || a === 'gdDelete') { GD.sync.decide(a === 'gdKeep' ? 'restore' : 'delete').then(() => { render._keepScroll = true; render(); }, () => toast(gdErr())); } });
document.addEventListener('change', async e => { if (e.target.dataset && e.target.dataset.chg === 'gdOn') { GD.on = e.target.checked; try { await Store.db.doc('sync/state').set(Object.assign({}, GD.box, { on: GD.on })); } catch (x) {} if (GD.on) gdRun(true); } });
(function gdBoot(n) { if (S.mcp && Store.db && S.gotMonths && S.gotSettings) gdStart(); else if (n < 80) setTimeout(() => gdBoot(n + 1), 500); })(0);

