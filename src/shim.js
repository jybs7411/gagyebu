/* Runs before the app. Gives the page the same window.claude.use() it had inside Claude, backed by this device. */
(function () {
'use strict';
const N = window.GBNative;
if (!N) return;
if (N.platform === 'pc') { try { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; } catch (e) {} window.webkitSpeechRecognition = undefined; }
const copy = o => o == null ? o : JSON.parse(JSON.stringify(o));
const canon = v => {
  if (Array.isArray(v)) return '[' + v.map(x => canon(x === undefined ? null : x)).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
};

/* ---------- documents ---------- */
const DB = { docs: {}, subs: [], ready: null };
DB.ready = N.docsLoad().then(d => { DB.docs = d || {}; });
const mkSnap = p => { const d = DB.docs[p]; return { id: p.slice(p.lastIndexOf('/') + 1), exists: d != null, data: () => copy(d) }; };
const inCol = (p, c) => p.startsWith(c + '/') && p.indexOf('/', c.length + 1) < 0;
const fire = s => { try { s.cb(s.doc ? mkSnap(s.doc) : { docs: Object.keys(DB.docs).filter(p => inCol(p, s.col)).sort().map(mkSnap) }); } catch (e) { console.error(e); } };
DB.emit = paths => { for (const s of DB.subs.slice()) if (paths.some(p => s.doc ? s.doc === p : inCol(p, s.col))) fire(s); };
DB.put = async (path, data, quiet) => {
  const before = DB.docs[path];
  if (data == null) delete DB.docs[path]; else DB.docs[path] = copy(data);
  try { await N.docPut(path, data == null ? null : JSON.stringify(data)); }
  catch (e) { if (before === undefined) delete DB.docs[path]; else DB.docs[path] = before; throw e; }
  if (!quiet) DB.emit([path]);
};
const sub = s => { DB.subs.push(s); DB.ready.then(() => fire(s)); return () => { DB.subs = DB.subs.filter(x => x !== s); }; };
const db = {
  doc: p => ({ id: p.slice(p.lastIndexOf('/') + 1), onSnapshot: cb => sub({ doc: p, cb }), get: async () => { await DB.ready; return mkSnap(p); }, set: d => DB.put(p, d), delete: () => DB.put(p, null), update: async d => DB.put(p, Object.assign({}, DB.docs[p], d)) }),
  collection: c => ({ onSnapshot: cb => sub({ col: c, cb }), get: async () => { await DB.ready; return { docs: Object.keys(DB.docs).filter(p => inCol(p, c)).sort().map(mkSnap) }; }, doc: id => db.doc(c + '/' + id) })
};

/* ---------- secrets (API keys) ---------- */
const Sec = { v: {}, ready: null,
  get: k => (Sec.v[k] || {}).v || '',
  async set(k, v, at) { Sec.v[k] = { v, at: at || Date.now() }; await N.secretsPut(JSON.stringify(Sec.v)); },
  async merge(o) { let ch = false; for (const k in (o || {})) if (!Sec.v[k] || (o[k].at || 0) > (Sec.v[k].at || 0)) { Sec.v[k] = o[k]; ch = true; } if (ch) await N.secretsPut(JSON.stringify(Sec.v)); return ch; } };
Sec.ready = N.secretsLoad().then(s => { try { Sec.v = JSON.parse(s || '{}') || {}; } catch (e) { Sec.v = {}; } });

/* ---------- AI ---------- */
function parseJson(text) {
  let s = String(text || '').replace(/^\uFEFF/, '').trim();
  const f = s.match(/```(?:json)?\s*([\s\S]*?)```/i); if (f) s = f[1].trim();
  try { return JSON.parse(s); } catch (e) {}
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '[' && s[i] !== '{') continue;
    let depth = 0, q = false;
    for (let k = i; k < s.length; k++) {
      const ch = s[k];
      if (q) { if (ch === '\\') k++; else if (ch === '"') q = false; }
      else if (ch === '"') q = true;
      else if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') { depth--; if (!depth) { try { return JSON.parse(s.slice(i, k + 1)); } catch (e) { break; } } }
    }
  }
  throw Object.assign(new Error('AI 답을 해석하지 못했습니다.'), { code: 'bad_json' });
}
async function imgB64(f) {
  const bmp = await createImageBitmap(f); const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}
const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
async function gemini(prompt, img, json) {
  const key = Sec.get('gemini'); if (!key) throw Object.assign(new Error('Gemini API 키가 없습니다. 설정에서 넣어 주세요.'), { code: 'no_key' });
  let last;
  for (const m of GEMINI_MODELS) {
    const parts = []; if (img) parts.push({ inline_data: { mime_type: 'image/jpeg', data: img } }); parts.push({ text: prompt });
    const r = await N.http({ method: 'POST', url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts }], generationConfig: json ? { responseMimeType: 'application/json' } : {} }) });
    let b = {}; try { b = JSON.parse(r.body); } catch (e) {}
    if (r.status === 200) {
      const t = (((b.candidates || [])[0] || {}).content || {}).parts; const out = (t || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (out) return out; last = Object.assign(new Error('Gemini가 빈 답을 보냈습니다.'), { code: 'empty' }); continue;
    }
    const msg = (b.error && b.error.message) || ('HTTP ' + r.status);
    last = Object.assign(new Error('Gemini: ' + msg), { code: r.status === 429 ? 'rate_limited' : 'ai_error', status: r.status });
    if (r.status === 400 || r.status === 401 || r.status === 403) break;
  }
  throw last;
}
const AI = { PROVIDERS: [['claude', 'Claude Code'], ['codex', 'Codex (ChatGPT)'], ['geminicli', 'Gemini CLI'], ['lmstudio', 'LM Studio (이 PC 안에서만)'], ['gemini', 'Gemini API (무료 키)']], found: null, last: '',
  pref: () => { try { return localStorage.getItem('gbx.ai') || 'auto'; } catch (e) { return 'auto'; } },
  setPref: v => { try { localStorage.setItem('gbx.ai', v); } catch (e) {} },
  async detect() { AI.found = N.platform === 'pc' ? await N.aiList() : []; if (Sec.get('gemini')) AI.found = AI.found.concat('gemini'); return AI.found; },
  async text(prompt, opt) {
    opt = opt || {}; await Sec.ready;
    const img = opt.images ? await imgB64(Array.isArray(opt.images) ? opt.images[0] : opt.images) : null;
    if (N.platform !== 'pc') { AI.last = 'gemini'; return gemini(prompt, img, opt.json); }
    const found = await AI.detect(); const p = AI.pref();
    const order = p === 'auto' ? AI.PROVIDERS.map(x => x[0]).filter(x => found.includes(x)) : [p];
    if (!order.length) throw Object.assign(new Error('이 PC에서 AI를 찾지 못했습니다. 설정 → AI에서 확인해 주세요.'), { code: 'no_ai' });
    let last;
    for (const id of order) {
      try { const t = id === 'gemini' ? await gemini(prompt, img, opt.json) : await N.ai(id, prompt, img); if (t && t.trim()) { AI.last = id; return t; } last = new Error('빈 답'); }
      catch (e) { console.warn('AI', id, e && e.message); last = e; }
    }
    throw last;
  } };
const sample = {
  json: async (p, o) => parseJson(await AI.text(p, Object.assign({ json: true }, o))),
  text: (p, o) => AI.text(p, o), complete: (p, o) => AI.text(p, o),
  limits: async () => ({ images: true })
};

/* ---------- files ---------- */
const downloads = { async save({ filename, data }) {
  const blob = data instanceof Blob ? data : new Blob([data]);
  const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const ok = await N.save(filename, b64); if (!ok) throw { code: 'declined' };
} };

/* ---------- Android speech: system dialog -> the page's SpeechRecognition ---------- */
if (N.platform === 'android') {
  window.SpeechRecognition = class { constructor() { this.lang = 'ko-KR'; }
    start() { N.speech(this.lang).then(t => { if (t && this.onresult) this.onresult({ results: [Object.assign([{ transcript: t }], { isFinal: true })] }); if (this.onend) this.onend(); }, e => { if (this.onerror) this.onerror({ error: 'failed' }); if (this.onend) this.onend(); }); }
    stop() {} };
}
window.claude = { use: async n => { if (n === 'db') { await DB.ready; return db; } if (n === 'sample') return sample; if (n === 'downloads') return downloads; return null; } };
window.GBS = { DB, Sec, AI, gemini, canon, copy, parseJson };
})();
