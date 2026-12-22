/* Google Drive sync, shared by the Claude page, the PC app and the phone app.
   Every app writes only its OWN file and reads the others', so two apps never overwrite each other.
   Each record carries the time it last changed; for each record the newest change wins. */
(function (root) {
'use strict';
const canon = v => Array.isArray(v) ? '[' + v.map(x => canon(x === undefined ? null : x)).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v);
function hash(v) { const s = canon(v); let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); }
/* documents <-> single records. t: transaction, s: setting, b: bank link, n: seen bank booking, h: shopping, d: any other document */
const SPLIT = { 'meta/settings': 's:', 'meta/bank': 'b:', 'meta/bankseen': 'n:', 'meta/shop': 'h:' };
const PATH = { s: 'meta/settings', b: 'meta/bank', n: 'meta/bankseen', h: 'meta/shop' };
function flatten(docs) {
  const m = new Map();
  for (const p in docs) { const d = docs[p]; if (d == null) continue;
    if (p.startsWith('months/')) for (const t of d.items || []) m.set('t:' + t.id, t);
    else if (SPLIT[p]) { const o = p === 'meta/bankseen' ? d.k || {} : d; for (const k in o) if (o[k] !== undefined && o[k] !== null) m.set(SPLIT[p] + k, o[k]); }
    else if (/^(receipts|offers)\//.test(p)) m.set('d:' + p, d); }
  return m;
}
/* changes: Map key -> value | null. Returns only the documents that change. */
function applyTo(docs, changes) {
  const out = {}; const get = p => { if (!(p in out)) out[p] = docs[p] == null ? null : JSON.parse(JSON.stringify(docs[p])); return out[p]; };
  const where = new Map(); for (const p in docs) if (p.startsWith('months/') && docs[p]) for (const t of docs[p].items || []) where.set(t.id, p);
  for (const [k, v] of changes) { const kind = k[0], id = k.slice(2);
    if (kind === 't') { const from = where.get(id); if (from) { const d = get(from); d.items = d.items.filter(t => t.id !== id); }
      if (v && /^\d{4}-\d{2}-\d{2}$/.test(v.d)) { const p = 'months/' + v.d.slice(0, 7); if (!get(p)) out[p] = { items: [] }; out[p].items.push(v); } }
    else if (PATH[kind]) { const p = PATH[kind]; if (!get(p)) out[p] = kind === 'n' ? { k: {} } : {}; const o = kind === 'n' ? (out[p].k = out[p].k || {}) : out[p]; if (v == null) delete o[id]; else o[id] = v; }
    else if (kind === 'd' && /^(receipts|offers)\/[\w.-]+$/.test(id)) out[id] = v; }
  for (const p in out) if (p.startsWith('months/') && out[p]) { out[p].items.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0); if (!out[p].items.length) out[p] = null; }
  return out;
}
/* idx: key -> [hash, time] for a live record, ['', time] for a deleted one */
function stamp(rows, idx, now) {
  const first = !Object.keys(idx).length; const gone = []; let changed = 0;
  for (const [k, v] of rows) { const h = hash(v), e = idx[k]; if (e && e[0] === h) continue; idx[k] = [h, first ? 1 : Math.max(now, e ? e[1] + 1 : 0)]; changed++; }
  for (const k in idx) if (idx[k][0] && !rows.has(k)) gone.push(k);
  return { gone, changed };
}
const bury = (idx, keys, now) => { for (const k of keys) idx[k] = ['', Math.max(now, idx[k][1] + 1)]; };
const better = (a, b) => { if (!!a.rv !== !!b.rv) return !!a.rv; const x = canon(a), y = canon(b); return x.length !== y.length ? x.length > y.length : x > y; };
/* returns the changes this app has to make; idx is updated to match */
function merge(rows, idx, files, allow) {
  const ch = new Map(); const cur = k => ch.has(k) ? ch.get(k) : rows.get(k);
  for (const f of files) {
    for (const k in f.data || {}) { if (allow && !allow.test(k)) continue; const [ts, v] = f.data[k]; const e = idx[k]; if (v == null) continue; const h = hash(v);
      if (e && e[0] === h) { if (ts > e[1]) e[1] = ts; continue; }
      if (!e || ts > e[1] || (ts === e[1] && (!e[0] || better(v, cur(k))))) { ch.set(k, v); idx[k] = [h, ts]; } }
    for (const k in f.del || {}) { if (allow && !allow.test(k)) continue; const ts = f.del[k], e = idx[k]; if (!e || ts > e[1]) { if (e && e[0]) ch.set(k, null); idx[k] = ['', ts]; } }
  }
  return ch;
}
function pack(rows, idx, by) { const data = {}, del = {}; for (const [k, v] of rows) data[k] = [idx[k][1], v]; for (const k in idx) if (!idx[k][0]) del[k] = idx[k][1]; return { app: 'gagyebu-sync', v: 1, by, at: new Date().toISOString(), data, del }; }
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const pipe = async (u, t) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(t)).arrayBuffer());
const zip = async o => b64(await pipe(new TextEncoder().encode(JSON.stringify(o)), new CompressionStream('gzip')));
const unzip = async s => JSON.parse(new TextDecoder().decode(await pipe(Uint8Array.from(atob(String(s).replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), new DecompressionStream('gzip'))));
/* A: { me, allow, quiet(): token, same(token), docs(), apply(docs), idxLoad(), idxSave(idx), read(): [{by, at?, b64}], write(b64) } */
function Sync(A) {
  const st = { busy: false, at: 0, err: '', hold: 0, last: '' }; let choice = '';
  async function run() {
    if (st.busy) return false; st.busy = true; st.err = '';
    try {
      const files = []; for (const f of await A.read()) { try { const o = await unzip(f.b64); if (o && o.app === 'gagyebu-sync' && o.by !== A.me) files.push(o); } catch (e) { console.warn('동기화 파일을 아직 읽을 수 없음', f.name); } }
      for (let i = 0; i < 5; i++) {
        const q = await A.quiet(); const box = (await A.idxLoad()) || {}; const idx = box.idx || {}; const docs = await A.docs(); const rows = flatten(docs); if (A.allow) for (const k of [...rows.keys()]) if (!A.allow.test(k)) rows.delete(k);
        if (!A.same(q)) continue; const now = Date.now(); const { gone } = stamp(rows, idx, now);
        /* a wipe or a broken store must not empty the other apps without asking */
        const lost = gone.filter(k => k[0] === 't').length, had = [...rows.keys()].filter(k => k[0] === 't').length + lost;
        if (lost > 30 && lost > had * 0.1 && choice !== 'delete') { if (choice !== 'restore') { st.hold = lost; return false; } for (const k of gone) delete idx[k]; } else bury(idx, gone, now);
        choice = ''; st.hold = 0;
        const ch = merge(rows, idx, files, A.allow); let next = Object.assign({}, docs, applyTo(docs, ch));
        if (A.dedupe && ch.size) { const c = {}; for (const p in next) c[p] = next[p] && p.startsWith('months/') ? { items: next[p].items.slice() } : next[p]; A.dedupe(c); next = c; }
        const diff = {}; for (const p in next) if (canon(next[p]) !== canon(docs[p] == null ? null : docs[p])) diff[p] = next[p];
        if (!A.same(q)) continue;
        if (Object.keys(diff).length) await A.apply(diff);
        const rows2 = flatten(next); if (A.allow) for (const k of [...rows2.keys()]) if (!A.allow.test(k)) rows2.delete(k);
        const s2 = stamp(rows2, idx, now); bury(idx, s2.gone, now);
        const sig = hash(idx); box.idx = idx; const send = box.sent !== sig || !A.has(); await A.idxSave(box);
        if (send) { await A.write(await zip(pack(rows2, idx, A.me))); box.sent = sig; await A.idxSave(box); }
        st.at = Date.now(); st.last = files.map(f => f.by + ' ' + f.at).join(','); return ch.size;
      }
      return false;
    } catch (e) { st.err = (e && (e.message || e.code)) || String(e); console.warn('drive sync', e); throw e; } finally { st.busy = false; }
  }
  return { st, run, decide: c => { choice = c; st.hold = 0; return run(); } };
}
root.GSync = { Sync, flatten, applyTo, stamp, merge, pack, zip, unzip, hash };
})(typeof window !== 'undefined' ? window : globalThis);
