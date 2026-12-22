/* Bank connection (Enable Banking), phone <-> PC sync, and their screens. Runs after the app. */
(function () {
'use strict';
const N = window.GBNative; if (!N) return;
const { DB, Sec, AI, canon, copy } = window.GBS; const G = window.__gb; const { S, C, esc, eur, toast, render, Store } = G;
const PC = N.platform === 'pc';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(x => x.toString(16).padStart(2, '0')).join('');
const iso = d => `${d.getFullYear()}-${C.pad(d.getMonth() + 1)}-${C.pad(d.getDate())}`;
const today = () => iso(new Date());
const plus = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return iso(x); };
const redraw = () => { render._keepScroll = true; render(); };
const X = { busy: '', err: '', aspsps: null, q: '', country: 'DE', form: false, qr: '', scan: false, prefs: null, test: '' };

/* ================= Enable Banking ================= */
const REDIRECT = 'https://localhost:8080/callback';
const API = 'https://api.enablebanking.com';
const SIX_H = 6 * 3600e3;
const bank = () => Object.assign({ appId: '', redirect: REDIRECT, conns: {}, map: {}, from: {}, last: {}, bal: {}, auto: true }, copy(DB.docs['meta/bank']) || {});
const saveBank = b => DB.put('meta/bank', b);
function pemToPkcs8(pem) {
  const m = String(pem || '').match(/-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]*?)-----END/);
  if (!m) throw new Error('개인 키(.pem) 파일이 아닙니다. Enable Banking에서 앱을 만들 때 내려받은 파일을 골라 주세요.');
  const der = unb64(m[2].replace(/\s/g, '')); if (m[1] === 'PRIVATE KEY') return der;
  const len = n => n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  const alg = [0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0];
  const body = [2, 1, 0, ...alg, 4, ...len(der.length), ...der];
  return Uint8Array.from([0x30, ...len(body.length), ...body]);
}
let jwtC = null;
async function jwt(appId, pem) {
  const now = Math.floor(Date.now() / 1000);
  if (jwtC && jwtC.appId === appId && jwtC.pem === pem && jwtC.exp - now > 300) return jwtC.t;
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const part = o => b64url(enc.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'RS256', kid: appId }) + '.' + part({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now - 10, exp: now + 3600 });
  const t = head + '.' + b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head)));
  jwtC = { appId, pem, exp: now + 3600, t }; return t;
}
const ERR = { EXPIRED_SESSION: '은행 연결 기간이 끝났습니다. 다시 연결해 주세요.', ASPSP_RATE_LIMIT_EXCEEDED: '은행의 하루 조회 한도를 넘었습니다. 6시간쯤 뒤에 다시 가져옵니다.', REDIRECT_URI_NOT_ALLOWED: '돌아올 주소가 Enable Banking 앱에 등록되어 있지 않습니다.' };
async function api(method, path, body, cred) {
  const b = cred || { appId: bank().appId, pem: Sec.get('ebkey') };
  const r = await N.http({ method, url: API + path, headers: Object.assign({ Authorization: 'Bearer ' + await jwt(b.appId, b.pem), Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : null });
  let j = {}; try { j = JSON.parse(r.body); } catch (e) {}
  if (r.status >= 200 && r.status < 300) return j;
  const code = typeof j.error === 'string' ? j.error : '';
  const detail = j.message || (typeof j.detail === 'string' ? j.detail : '') || 'HTTP ' + r.status;
  throw Object.assign(new Error(ERR[code] || (r.status === 401 ? '앱 ID와 키 파일이 서로 맞지 않습니다. ' + detail : r.status === 429 ? ERR.ASPSP_RATE_LIMIT_EXCEEDED : 'Enable Banking: ' + detail)), { code, status: r.status });
}
async function setup(appId, pem) {
  const a = await api('GET', '/application', null, { appId, pem });
  const b = bank(); b.appId = appId; b.appName = a.name || ''; b.env = a.environment || ''; b.active = a.active !== false;
  const urls = a.redirect_urls || []; b.redirect = urls.includes(REDIRECT) || !urls.length ? REDIRECT : (urls.find(u => /^https:/.test(u)) || urls[0]);
  await Sec.set('ebkey', pem); await saveBank(b);
}
async function loadAspsps() {
  const r = await api('GET', '/aspsps?country=' + X.country + '&psu_type=personal&service=AIS');
  X.aspsps = (r.aspsps || []).filter(a => !a.psu_types || a.psu_types.includes('personal')).map(a => ({ name: a.name, country: a.country, max: +a.maximum_consent_validity || 90 * 86400 })).sort((p, q) => p.name.localeCompare(q.name));
}
const accKey = a => a.identification_hash || (a.account_id && a.account_id.iban) || a.uid;
function guessAcc(conn, a) {
  const n = C.asciiUpper(conn.name); const kind = /N26/.test(n) ? 'n26' : /C24/.test(n) ? 'c24' : /EASYBANK|BAWAG/.test(n) ? 'easybank' : /COMMERZ/.test(n) ? 'commerzbank' : '';
  const used = new Set(Object.values(bank().map)); const open = G.st().accounts.filter(x => !x.closed && x.bank !== 'cash' && !used.has(x.name));
  const c = open.filter(x => kind && x.bank === kind);
  if (c.length === 1) return c[0].name;
  const own = c.filter(x => (S.all.find(t => t.acc === x.name) || { d: '' }).d >= plus(today(), -120)); return own.length === 1 ? own[0].name : '';
}
async function connect(a) {
  const b = bank(); const state = crypto.randomUUID();
  const until = new Date(Date.now() + Math.min(a.max, 180 * 86400) * 1000 - 60000).toISOString();
  const r = await api('POST', '/auth', { access: { valid_until: until }, aspsp: { name: a.name, country: a.country }, state, redirect_url: b.redirect, psu_type: 'personal', language: 'de' });
  const back = new URL(await N.auth(r.url, b.redirect));
  if (back.searchParams.get('error')) throw new Error('은행 연결이 취소되었습니다. ' + (back.searchParams.get('error_description') || ''));
  if (back.searchParams.get('state') !== state) throw new Error('돌아온 주소가 이 연결 요청과 맞지 않습니다. 처음부터 다시 해 주세요.');
  const s = await api('POST', '/sessions', { code: back.searchParams.get('code') });
  const nb = bank(); const id = a.country + '|' + a.name;
  const accs = (s.accounts || []).map(x => ({ hash: accKey(x), uid: x.uid, label: [x.product || x.details || x.name || a.name, ((x.account_id && x.account_id.iban) || '').slice(-4)].filter(Boolean).join(' ··'), type: x.cash_account_type || '', cur: x.currency || 'EUR' })).filter(x => x.uid);
  if (!accs.length) throw new Error('은행 로그인은 됐지만 계좌가 오지 않았습니다. Enable Banking 제어판의 앱에서 "Link accounts"로 이 은행 계좌를 먼저 등록해 주세요.');
  /* another login at the same bank (e.g. two people) is kept beside the first */
  let key = id; const old = nb.conns[id];
  if (old && !old.accounts.some(o => accs.some(n => n.hash === o.hash))) { let i = 2; while (nb.conns[id + '#' + i] && !nb.conns[id + '#' + i].accounts.some(o => accs.some(n => n.hash === o.hash))) i++; key = id + '#' + i; }
  nb.conns[key] = { name: a.name, country: a.country, max: a.max, session: s.session_id, until: (s.access && s.access.valid_until) || until, accounts: accs, err: '' };
  await saveBank(nb);
  for (const x of accs) if (!(x.hash in nb.map)) { nb.map[x.hash] = guessAcc(a, x); await saveBank(nb); }
}
function defaultFrom(acc) { const t = S.all.find(x => x.acc === acc); return t ? plus(t.d < today() ? t.d : today(), -10) : plus(today(), -89); }
async function fetchTx(uid, from) {
  const run = async f => { const out = []; let ck = '';
    for (let i = 0; i < 80; i++) { const r = await api('GET', `/accounts/${encodeURIComponent(uid)}/transactions?date_from=${f}` + (ck ? '&continuation_key=' + encodeURIComponent(ck) : '')); out.push(...(r.transactions || [])); ck = r.continuation_key; if (!ck) return out; }
    throw new Error('거래가 너무 많아 끝까지 읽지 못했습니다. 시작 날짜를 더 늦게 잡아 주세요.'); };
  try { return await run(from); } catch (e) { const lim = plus(today(), -89); if (e.code === 'WRONG_TRANSACTIONS_PERIOD' && from < lim) return run(lim); throw e; }
}
/* the sign comes ONLY from credit_debit_indicator: some banks send debits with a minus, some without */
function mapTx(x) {
  if (x.status && x.status !== 'BOOK') return null;
  const n = Math.abs(Number(x.transaction_amount && x.transaction_amount.amount)); const d = x.booking_date || x.transaction_date || x.value_date;
  if (!isFinite(n) || !n || !d) return null;
  const raw = Number(x.transaction_amount.amount); const out = x.credit_debit_indicator ? x.credit_debit_indicator === 'DBIT' : raw < 0;
  const party = out ? x.creditor : x.debtor; const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const ref = clean((x.remittance_information || []).join(' ')).replace(/^-$/, '');
  return { d: d.slice(0, 10), amt: C.r2(out ? -n : n), payee: clean(party && party.name), ref: ref.slice(0, 200), type: clean(x.bank_transaction_code && x.bank_transaction_code.description), extra: '', cur: x.transaction_amount.currency || 'EUR', er: x.entry_reference || '' };
}
async function keyed(hash, rows) {
  const n = {}; const out = [];
  for (const r of rows) { const k = r.er ? `${hash}|${r.er}|${C.cents(r.amt)}` : `${hash}|-|${r.d}|${C.cents(r.amt)}|${r.payee}|${r.ref}`; n[k] = (n[k] || 0) + 1; out.push(Object.assign({}, r, { eb: 'b' + (await sha(k + (n[k] > 1 ? '#' + n[k] : ''))).slice(0, 20) })); }
  return out;
}
/* decide what is new. Pure: returns {add, tag} */
function plan(rows, acc, from, all, seen) {
  const have = new Set(all.map(t => t.eb).filter(Boolean));
  const fresh = rows.filter(r => !have.has(r.eb) && !seen[r.eb]).map(r => ({ r, t: { acc, d: r.d, amt: r.amt, payee: r.payee, desc: C.composeDescription(r) } }));
  const pool = all.filter(t => t.acc === acc && !t.eb && t.d >= plus(from, -5));
  const dup = C.findDuplicates(fresh.map(f => f.t), pool);
  const words = t => new Set(C.tokens((t.payee || '') + ' ' + (t.desc || '')));
  const add = [], tag = [];
  fresh.forEach((f, i) => { const q = dup[i];
    if (q) { const w = words(f.t); if (q.kind === 'exact' || q.other.src === 'manual' || [...words(q.other)].some(x => w.has(x))) { tag.push([q.other, f.r.eb]); return; } }
    add.push(f); });
  return { add, tag };
}
async function importRows(hash, acc, from, raw) {
  const rows = await keyed(hash, raw.map(mapTx).filter(r => r && r.d >= from));
  await Store.q;
  const seen = copy((DB.docs['meta/bankseen'] || {}).k) || {}; const { add, tag } = plan(rows, acc, from, S.all, seen);
  const s = G.st(); const day = today(); let imp = (s.imports || []).find(h => h.auto && h.acc === acc && h.at.slice(0, 10) === new Date().toISOString().slice(0, 10));
  const impId = imp ? imp.id : 'auto-' + (await sha(hash + day)).slice(0, 10); const ctx = { settings: s, learned: S.learned };
  const txs = add.map(({ r, t }) => { const x = { id: r.eb, eb: r.eb, d: t.d, acc, desc: t.desc, payee: t.payee, bc: '', amt: t.amt, cur: r.cur, note: '', src: 'bank', imp: impId };
    const c = C.classify(x, ctx); Object.assign(x, { cat: c.cat, biz: c.biz || '', cs: c.cat ? c.cs : '', conf: c.conf, why: c.why, rv: c.cs === 'rule' }); x.h = C.txHash(x); return x; });
  const tagged = tag.map(([t, eb]) => Object.assign({}, t, { eb }));
  const touched = new Set();
  if (txs.length || tagged.length) {
    for (const ym of G.upsertTx([...txs, ...tagged])) touched.add(ym);
    if (txs.length) {
      const first = txs.map(t => t.d).sort()[0];
      for (const t of C.pairTransfers(S.all.filter(t => t.d >= plus(first, -7)), s)) touched.add(C.ymOf(t.d));
      if (s.atmToCash) { const ids = new Set(txs.map(t => t.id)); const m = C.mirrorAtm(S.all.filter(t => ids.has(t.id)), s); if (m.created.length) for (const ym of G.upsertTx([...m.created, ...m.changed])) touched.add(ym); }
      if (imp) { imp.n += txs.length; imp.at = new Date().toISOString(); }
      else s.imports = [{ id: impId, at: new Date().toISOString(), file: '은행 자동 연결', bank: (G.accByName(acc) || {}).bank || 'other', acc, n: txs.length, auto: true }, ...(s.imports || [])].slice(0, 60);
      S.settings = s; await G.saveSettings();
    }
    G.rebuild(); if (!await G.saveMonths([...touched])) throw new Error('가져온 거래를 저장하지 못했습니다.');
  }
  const cut = plus(day, -400); for (const k in seen) if (seen[k] < cut) delete seen[k];
  for (const r of rows) seen[r.eb] = r.d;
  await DB.put('meta/bankseen', { k: seen });
  return { added: txs.length, matched: tagged.length, review: txs.filter(C.needsReview).length };
}
const BAL = ['CLBD', 'ITBD', 'CLAV', 'ITAV', 'XPCD', 'OPBD', 'OTHR'];
let syncing = false;
async function bankSync(manual) {
  if (syncing || !bank().appId || !Sec.get('ebkey') || !S.gotMonths || !S.gotSettings) return; syncing = true; X.busy = 'sync'; X.err = ''; redraw();
  let added = 0, review = 0; const errs = [];
  try {
    for (const id of Object.keys(bank().conns)) {
      const conn = bank().conns[id];
      if (Date.parse(conn.until) < Date.now()) { const b = bank(); b.conns[id].err = ERR.EXPIRED_SESSION; b.conns[id].dead = true; await saveBank(b); continue; }
      for (const a of conn.accounts) {
        const acc = bank().map[a.hash]; if (!acc || acc === '-' || !G.accByName(acc)) continue;
        if (!manual && Date.now() - (bank().last[a.hash] || 0) < SIX_H) continue;
        { const b = bank(); b.last[a.hash] = Date.now(); if (!b.from[a.hash]) b.from[a.hash] = defaultFrom(acc); await saveBank(b); }
        const b0 = bank(); const done = (b0.ok || {})[a.hash]; const from = done ? [plus(done, -14), b0.from[a.hash]].sort()[1] : b0.from[a.hash];
        try {
          const r = await importRows(a.hash, acc, from, await fetchTx(a.uid, from)); added += r.added; review += r.review;
          let bal = null; try { const l = (await api('GET', `/accounts/${encodeURIComponent(a.uid)}/balances`)).balances || []; const x = l.slice().sort((p, q) => (BAL.indexOf(p.balance_type) + 99) % 99 - (BAL.indexOf(q.balance_type) + 99) % 99)[0]; if (x) bal = { v: C.r2(Number(x.balance_amount.amount)), at: Date.now() }; } catch (e) {}
          const b = bank(); b.ok = Object.assign({}, b.ok, { [a.hash]: today() }); if (bal && isFinite(bal.v)) b.bal[a.hash] = bal; if (b.conns[id]) { b.conns[id].err = ''; delete b.conns[id].dead; } await saveBank(b);
        } catch (e) {
          console.error(e); errs.push(conn.name + ': ' + e.message); const b = bank(); if (b.conns[id]) { b.conns[id].err = e.message; if (e.code === 'EXPIRED_SESSION') b.conns[id].dead = true; } await saveBank(b);
          if (e.code === 'EXPIRED_SESSION' || e.status === 429) break;
        }
      }
    }
  } catch (e) { console.error(e); errs.push(e.message); }
  finally { syncing = false; X.busy = ''; X.err = errs.join(' · '); redraw(); }
  if (added) { toast(`은행에서 ${added}건을 가져왔습니다.${review ? ` ${review}건은 분류 확인이 필요합니다.` : ''}`, review ? [['확인하기', G.goReview]] : null); if (PC && document.hidden) N.notify('우리집 가계부', `새 거래 ${added}건을 기록했습니다.`); }
  else if (manual && !errs.length) toast('새 거래가 없습니다.');
  else if (manual && errs.length) toast(errs[0]);
}

/* ================= phone <-> PC sync ================= */
const hashOf = async d => d == null ? '' : (await sha(canon(d))).slice(0, 32);
const eq = (a, b) => canon(a === undefined ? null : a) === canon(b === undefined ? null : b);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const keyName = arr => ['id', 'hash', 'name'].find(k => arr.every(x => isObj(x) && typeof x[k] === 'string') && new Set(arr.map(x => x[k])).size === arr.length);
/* three-way merge: b = state at the last sync, l = this phone, r = the PC. A deletion only wins over an untouched copy. */
function merge3(b, l, r) {
  if (eq(l, r) || eq(r, b)) return l; if (eq(l, b)) return r;
  if (l == null) return r; if (r == null) return l;
  if (isObj(l) && isObj(r)) { const o = {}; const B = isObj(b) ? b : {}; for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) { const v = merge3(B[k], l[k], r[k]); if (v !== undefined && v !== null) o[k] = v; else if (v === null && (l[k] === null || r[k] === null)) o[k] = null; } return o; }
  if (Array.isArray(l) && Array.isArray(r)) {
    const B = Array.isArray(b) ? b : []; const k = keyName([...l].length ? l : r); if (!k || !keyName(r) && r.length || (B.length && !B.every(x => isObj(x)))) return l;
    const m = a => new Map(a.map(x => [x[k], x])); const mb = m(B), ml = m(l), mr = m(r); const out = [];
    for (const id of new Set([...mr.keys(), ...ml.keys()])) { const v = merge3(mb.get(id), ml.get(id), mr.get(id)); if (v != null) out.push(v); }
    return out;
  }
  return l;
}
/* the same bank booking or the same id must not survive twice after a merge */
function dedupeMonths(docs) {
  const months = Object.keys(docs).filter(p => p.startsWith('months/') && docs[p]); const ids = new Map(), ebs = new Map(); const drop = new Set(); const changed = new Set();
  for (const p of months) for (const t of docs[p].items || []) {
    if (ids.has(t.id)) { drop.add(t); continue; } ids.set(t.id, t);
    if (t.eb) { const o = ebs.get(t.eb); if (o) { const auto = t.id === t.eb ? t : o.id === o.eb ? o : null; if (auto) { drop.add(auto); if (auto === o) ebs.set(t.eb, t); } } else ebs.set(t.eb, t); }
  }
  for (const p of months) if (docs[p].items.some(t => drop.has(t))) { const it = docs[p].items.filter(t => !drop.has(t)); docs[p] = it.length ? { items: it } : null; changed.add(p); }
  return changed;
}
const aes = raw => crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(k, o) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(k), enc.encode(JSON.stringify(o)))); const u = new Uint8Array(12 + ct.length); u.set(iv); u.set(ct, 12); return b64(u); }
async function unseal(k, s) { const u = unb64(s); return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, await aes(k), u.subarray(12)))); }
const shared = () => { const o = {}; for (const k of ['ebkey', 'gemini']) if (Sec.v[k]) o[k] = Sec.v[k]; return o; };
async function manifest() { const m = {}; for (const p of Object.keys(DB.docs)) m[p] = await hashOf(DB.docs[p]); return m; }
async function idle() { for (let i = 0; i < 200 && syncing; i++) await new Promise(r => setTimeout(r, 300)); let q; do { q = Store.q; await q; } while (q !== Store.q); }
/* memory and screen change in one go, before anything is written, so an edit made meanwhile starts from the new state */
async function applyDocs(docs) { const ps = Object.keys(docs); if (!ps.length) return; for (const p of ps) { if (docs[p] == null) delete DB.docs[p]; else DB.docs[p] = copy(docs[p]); } Store.recent.clear(); DB.emit(ps); for (const p of ps) await N.docPut(p, DB.docs[p] == null ? null : JSON.stringify(DB.docs[p])); }
/* PC side */
async function serve(body) {
  const k = Sec.get('pair'); if (!k) throw new Error('not paired');
  const q = await unseal(k, body); if (Math.abs(Date.now() - q.t) > 15 * 60e3) throw new Error('clock');
  await idle(); let out;
  if (q.op === 'pull') { const docs = {}; const mine = await manifest(); for (const p of new Set([...Object.keys(mine), ...Object.keys(q.m || {})])) if ((mine[p] || '') !== (q.m[p] || '')) docs[p] = DB.docs[p] || null; out = { docs, sec: shared() }; }
  else if (q.op === 'push') {
    const ok = {}, stale = [];
    for (const p in q.docs) { if (!/^(months|meta|receipts|offers)\/[\w.-]+$/.test(p)) continue; if (await hashOf(DB.docs[p]) === (q.exp[p] || '')) ok[p] = q.docs[p]; else stale.push(p); }
    await applyDocs(ok); await Sec.merge(q.sec); out = { ok: true, stale }; try { localStorage.setItem('gbx.phoneAt', String(Date.now())); } catch (e) {}
  } else throw new Error('op');
  return seal(k, out);
}
/* ================= Google Drive ================= */
const D = { sync: null, dir: '', sig: '', files: [], mine: false, dirty: true, on: true, f: {}, t: 0 };
const dOn = () => D.on && (PC ? !!D.dir : !!(D.f.pc && D.f.phone));
D.sync = window.GSync.Sync({ me: PC ? 'pc' : 'phone', dedupe: dedupeMonths,
  async quiet() { await idle(); return { q: Store.q }; }, same: t => t.q === Store.q, docs: async () => DB.docs, apply: applyDocs,
  async idxLoad() { try { return JSON.parse(await N.blobGet('driveidx') || '{}'); } catch (e) { return {}; } }, idxSave: b => N.blobPut('driveidx', JSON.stringify(b)), has: () => D.mine,
  async read() { if (PC) return D.files; const b = await N.driveGet(D.f.pc); D.mine = true; return b ? [{ name: 'pc', b64: b }] : []; },
  write: b => PC ? N.driveWrite(b).then(() => { D.mine = true; }) : N.drivePut(D.f.phone, b) });
async function driveSync(manual) {
  if (!D.on || D.run && !manual) return; while (D.run) await new Promise(r => setTimeout(r, 150)); D.run = true; let n = false;
  try {
    if (PC) { const r = await N.driveRead(manual || D.dirty ? '' : D.sig); D.dir = r.dir; if (!r.dir) { if (manual) toast('구글 드라이브 폴더를 찾지 못했습니다.'); return; } if (r.same && !D.dirty && r.mine) { D.sync.st.at = Date.now(); return; } D.files = r.files; D.mine = r.mine; D.next = r.sig; }
    else if (!dOn()) return;
    D.dirty = false; if (manual) redraw(); n = await D.sync.run(); if (n !== false) D.sig = D.next; else D.dirty = !D.sync.st.hold;
    if (n) toast(`드라이브에서 바뀐 기록 ${n}건을 받았습니다.`); else if (manual && n === 0) toast('드라이브와 맞췄습니다.');
  } catch (e) { D.dirty = true; D.sync.st.err = D.sync.st.err || e.message; if (manual) toast('드라이브와 맞추지 못했습니다.'); }
  finally { D.run = false; }
  if (S.view === 'set' && !S.sheet && !(document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))) redraw(); if (D.sync.st.hold && S.view !== 'set') toast(`거래 ${D.sync.st.hold}건이 한꺼번에 지워져 드라이브 동기화를 멈췄습니다.`, [['확인하기', () => { S.view = 'set'; render(); scrollTo(0, 0); }]]);
}
{ const put = DB.put; DB.put = (p, d, q) => { const r = put(p, d, q); D.dirty = true; clearTimeout(D.t); D.t = setTimeout(() => driveSync(false), 8000); return r; }; }
async function driveStart() {
  try { const c = JSON.parse(await N.blobGet('drivecfg') || '{}'); D.on = c.on !== false; D.f = c.f || {}; } catch (e) {}
  if (PC) D.dir = await N.driveDir(); setInterval(() => { if (PC || !document.hidden) driveSync(false); }, PC ? 60000 : 120000);
}
const saveCfg = () => N.blobPut('drivecfg', JSON.stringify({ on: D.on, f: D.f }));
/* phone side */
let psync = false;
async function phoneSync(manual) {
  const pair = JSON.parse(Sec.get('peer') || 'null'); if (!pair || psync) return false; psync = true; X.psync = true; if (manual) redraw();
  try {
    const call = async o => { const body = await seal(pair.k, Object.assign({ t: Date.now() }, o)); let last;
      const hosts = [...new Set([pair.h, ...(pair.hs || [])])]; for (const h of hosts) { try { const r = await N.lan(h, body); pair.h = h; return await unseal(pair.k, r); } catch (e) { last = e; } }
      const f = await N.discover().catch(() => ''); if (f) { const r = await N.lan(f, body); pair.h = f; return await unseal(pair.k, r); } throw last; };
    for (let round = 0; round < 4; round++) {
      const before = await manifest(); const res = await call({ op: 'pull', m: before }); await Sec.merge(res.sec);
      /* records travel through Drive once it is set up; two routes at once would make old copies look new */
      if (dOn()) { await call({ op: 'push', docs: {}, exp: {}, sec: shared() }); break; }
      await idle(); let base = {}; try { base = JSON.parse(await N.blobGet('syncbase') || '{}'); } catch (e) {}
      const remote = {}; for (const p of new Set([...Object.keys(DB.docs), ...Object.keys(res.docs), ...Object.keys(base)])) remote[p] = p in res.docs ? res.docs[p] : (before[p] === undefined ? null : undefined);
      /* a doc edited here while the answer was on its way: ask again */
      let moved = false; for (const p of Object.keys(remote)) if (remote[p] === undefined) { if (await hashOf(DB.docs[p]) === before[p]) remote[p] = DB.docs[p]; else moved = true; } if (moved) continue;
      const merged = {}; for (const p in remote) { const v = merge3(base[p] == null ? null : base[p], DB.docs[p] == null ? null : DB.docs[p], remote[p]); merged[p] = v == null || (p.startsWith('months/') && !(v.items || []).length) ? null : v; }
      dedupeMonths(merged);
      const local = {}; for (const p in merged) if (!eq(merged[p], DB.docs[p])) local[p] = merged[p]; await applyDocs(local);
      const push = {}, exp = {}; for (const p in merged) if (!eq(merged[p], remote[p])) { push[p] = merged[p]; exp[p] = await hashOf(remote[p]); }
      const r = await call({ op: 'push', docs: push, exp, sec: shared() });
      const nb = {}; for (const p in merged) { const v = r.stale.includes(p) ? remote[p] : merged[p]; if (v != null) nb[p] = v; } await N.blobPut('syncbase', JSON.stringify(nb));
      if (!r.stale.length) break;
    }
    await Sec.set('peer', JSON.stringify(pair)); try { localStorage.setItem('gbx.syncAt', String(Date.now())); } catch (e) {}
    X.perr = ''; if (manual) toast('PC와 맞췄습니다.'); return true;
  } catch (e) { console.warn('sync', e && e.message); X.perr = 'PC에 닿지 못했습니다. 같은 와이파이인지, PC에서 가계부가 켜져 있는지 확인해 주세요.'; if (manual) toast(X.perr); return false; }
  finally { psync = false; X.psync = false; if (manual || S.view === 'set') redraw(); }
}
async function pairWith(text) {
  const m = String(text || '').trim().match(/^GAGYEBU1\|([^|]+)\|([A-Za-z0-9+/=]{40,48})$/); if (!m) throw new Error('가계부 PC 앱의 연결 코드가 아닙니다.');
  const hs = m[1].split(','); await Sec.set('peer', JSON.stringify({ k: m[2], h: hs[0], hs })); await N.blobPut('syncbase', '{}'); X.scan = false;
  if (!await phoneSync(true)) return; startup();
}
async function scan() {
  X.scan = true; redraw(); const v = document.getElementById('gx-cam'); if (!v) return;
  try { const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); v.srcObject = st; await v.play(); const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const stop = () => st.getTracks().forEach(t => t.stop());
    const tick = async () => { if (!X.scan || !v.isConnected) { stop(); X.scan = false; return; }
      if (v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; g.drawImage(v, 0, 0); const d = g.getImageData(0, 0, c.width, c.height); const q = window.jsQR(d.data, d.width, d.height); if (q && q.data.startsWith('GAGYEBU1|')) { stop(); try { await pairWith(q.data); } catch (e) { toast(e.message); } redraw(); return; } }
      setTimeout(tick, 180); }; tick();
  } catch (e) { X.scan = false; redraw(); toast('카메라를 쓸 수 없습니다. 아래에 연결 코드를 붙여 넣어 주세요.'); }
}

/* ================= screens ================= */
const btn = (act, label, o) => `<button class="btn ${(o && o.c) || ''}" data-gx="${act}"${o && o.v != null ? ` data-v="${esc(o.v)}"` : ''}${o && o.dis ? ' disabled' : ''}>${o && o.spin ? '<span class="spin"></span> ' : ''}${label}</button>`;
const when = t => { if (!t) return '아직 없음'; const d = new Date(+t); return (iso(d) === today() ? '오늘' : iso(d).slice(5).replace('-', '.')) + ' ' + C.pad(d.getHours()) + ':' + C.pad(d.getMinutes()); };
const panel = (t, body, right) => `<section class="panel gx"><div class="panel-h"><h2>${t}</h2><span class="sp"></span>${right || ''}</div><div class="panel-b">${body}</div></section>`;
function bankPanel() {
  const b = bank(); const ready = b.appId && Sec.get('ebkey'); let h = '';
  if (!ready || X.form) {
    h = `<ol class="gx-ol"><li><button class="gx-link" data-gx="open" data-v="https://enablebanking.com/cp/applications">Enable Banking 제어판</button>에서 앱을 만듭니다. <b>Production</b>, 키는 <b>브라우저에서 생성</b>, 돌아올 주소(Redirect URL)는 <code>${REDIRECT}</code>. 이미 만든 앱이 있으면 그대로 써도 됩니다.</li>
      <li>그 앱에서 <b>Link accounts</b>를 눌러 N26, C24, 카드 계좌를 하나씩 등록합니다. 등록한 계좌만 읽을 수 있습니다.</li><li>앱을 만들 때 내려받은 <b>.pem 파일</b>을 여기서 고릅니다.</li></ol>
      <div class="form"><div class="field wide"><label for="gx-app">앱 ID</label><input class="inp" id="gx-app" value="${esc(X.appId || b.appId || '')}" placeholder="파일을 고르면 보통 자동으로 채워집니다" autocomplete="off"></div></div>
      <div class="gx-row">${btn('pem', X.pem ? '키 파일 선택됨 ✓' : '키 파일(.pem) 고르기')}${btn('saveApp', '확인하고 저장', { c: 'primary', dis: X.busy, spin: X.busy === 'app' })}${ready ? btn('formOff', '취소', { c: 'ghost' }) : ''}</div>`;
    return panel('은행 자동 연결', h + (X.err ? `<p class="gx-err">${esc(X.err)}</p>` : ''));
  }
  const names = G.st().accounts.filter(a => !a.closed && a.bank !== 'cash').map(a => a.name); const now = C.balances(G.st(), S.all);
  for (const id in b.conns) { const c = b.conns[id]; const days = Math.ceil((Date.parse(c.until) - Date.now()) / 864e5); const dead = c.dead || days <= 0;
    h += `<div class="gx-conn"><div class="gx-h"><b>${esc(c.name)}</b><span class="chip ${dead ? 'warn' : days < 15 ? 'warn' : 'ok'}">${dead ? '다시 연결 필요' : days + '일 남음'}</span><span class="sp"></span>${dead || days < 15 ? btn('again', '다시 연결', { v: id, dis: X.busy }) : ''}${btn('unlink', '끊기', { c: 'ghost', v: id })}</div>
      ${c.accounts.map(a => { const m = b.map[a.hash] || ''; const bl = b.bal[a.hash]; const diff = bl && m && m !== '-' ? C.r2(bl.v - (now[m] || 0)) : 0;
        return `<div class="gx-acc"><span>${esc(a.label)}${a.type === 'CARD' ? ' · 카드' : ''}</span><select class="inp" data-gxc="map" data-v="${esc(a.hash)}" aria-label="가계부 계좌"><option value="">— 어느 계좌인가요? —</option>${names.map(n => `<option${n === m ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="+">새 계좌로 추가</option><option value="-"${m === '-' ? ' selected' : ''}>가져오지 않기</option></select>
        ${m && m !== '-' ? `<label class="small muted">이 날짜부터 <input class="inp" type="date" data-gxc="from" data-v="${esc(a.hash)}" value="${b.from[a.hash] || defaultFrom(m)}"></label><span class="small muted">마지막 확인 ${when(b.last[a.hash])}${bl ? ` · 은행 잔액 ${eur(bl.v)}${Math.abs(diff) >= 0.01 ? ` <b class="gx-warn">가계부와 ${eur(diff, true)} 차이</b>` : ' · 가계부와 일치'}` : ''}</span>` : ''}</div>`; }).join('')}
      ${c.err ? `<p class="gx-err">${esc(c.err)}</p>` : ''}</div>`; }
  if (X.aspsps) { const q = C.asciiUpper(X.q); const hit = X.aspsps.filter(a => !q || C.asciiUpper(a.name).includes(q)).slice(0, 12);
    h += `<div class="gx-pick"><div class="gx-row"><input class="inp" id="gx-q" placeholder="은행 이름 (예: C24)" value="${esc(X.q)}" autocomplete="off"><select class="inp" data-gxc="country" aria-label="나라">${[['DE', '독일'], ['AT', '오스트리아'], ['LU', '룩셈부르크']].map(([k, l]) => `<option value="${k}"${k === X.country ? ' selected' : ''}>${l}</option>`).join('')}</select>${btn('pickOff', '닫기', { c: 'ghost' })}</div>
      <div class="gx-list">${hit.map(a => `<button class="btn" data-gx="connect" data-v="${esc(a.name)}" ${X.busy ? 'disabled' : ''}>${esc(a.name)}</button>`).join('') || '<p class="help">이 이름의 은행이 목록에 없습니다. 카드사가 없으면 지금처럼 PDF나 CSV로 올려 주세요.</p>'}</div>${X.busy === 'auth' ? '<p class="help">열린 창에서 은행 로그인과 승인을 마쳐 주세요.</p>' : ''}</div>`; }
  h += `<div class="gx-row">${btn('banks', '은행 추가', { dis: X.busy, spin: X.busy === 'list' })}${Object.keys(b.conns).length ? btn('sync', '지금 가져오기', { c: 'primary', dis: X.busy, spin: X.busy === 'sync' }) : ''}<label class="small gx-chk"><input type="checkbox" data-gxc="auto" ${b.auto ? 'checked' : ''}> 자동으로 가져오기 (6시간마다)</label></div>
    ${b.active === false ? '<p class="gx-err">Enable Banking 앱이 아직 활성 상태가 아닙니다. 제어판에서 Link accounts로 계좌를 등록하면 활성화됩니다.</p>' : ''}${/SANDBOX/i.test(b.env || '') ? '<p class="gx-err">이 앱은 연습용(Sandbox)이라 실제 은행이 나오지 않습니다. Production 앱을 만들어 주세요.</p>' : ''}${X.err ? `<p class="gx-err">${esc(X.err)}</p>` : ''}`;
  return panel('은행 자동 연결', h, btn('form', '앱 ID·키 바꾸기', { c: 'ghost' }));
}
function aiPanel() {
  const key = !!Sec.get('gemini'); const f = AI.found; let h = '';
  if (PC) h += `<div class="gx-row"><select class="inp" data-gxc="ai" aria-label="AI 선택"><option value="auto">자동 (찾은 순서대로)</option>${AI.PROVIDERS.map(([k, l]) => `<option value="${k}"${AI.pref() === k ? ' selected' : ''}>${l}${f ? (f.includes(k) ? ' ✓' : ' — 없음') : ''}</option>`).join('')}</select>${btn('aiFind', '다시 찾기', { c: 'ghost' })}${btn('aiTest', '시험해 보기', { dis: X.busy, spin: X.busy === 'ai' })}</div><p class="help small">LM Studio를 고르면 거래 내용이 이 PC 밖으로 나가지 않습니다.</p>`;
  h += `<div class="gx-row"><input class="inp" type="password" id="gx-gem" placeholder="${key ? 'Gemini 키 저장됨 — 바꾸려면 새로 입력' : 'Gemini API 키'}" autocomplete="off">${btn('gemSave', '키 저장', { c: PC ? '' : 'primary' })}${key ? btn('gemDel', '지우기', { c: 'ghost' }) : ''}${PC ? '' : btn('aiTest', '시험해 보기', { dis: X.busy || !key, spin: X.busy === 'ai' })}</div>
    <p class="help small"><button class="gx-link" data-gx="open" data-v="https://aistudio.google.com/apikey">Google AI Studio</button>에서 무료 키를 받습니다. 무료 등급에서는 Google이 보낸 내용을 제품 개선에 쓸 수 있습니다. AI 분류나 영수증 읽기를 누를 때만 보냅니다.</p>${X.test ? `<p class="help">${esc(X.test)}</p>` : ''}`;
  return panel('AI', h);
}
function syncPanel() {
  if (PC) { let at = 0; try { at = +localStorage.getItem('gbx.phoneAt'); } catch (e) {}
    const p = X.prefs || {}; return panel('휴대폰과 맞추기', `<p class="help">휴대폰 앱의 설정에서 <b>PC와 연결</b>을 누르고 이 코드를 찍으세요. 같은 와이파이에서 거래, 은행 연결, 키가 암호화되어 오갑니다.</p>${X.qr ? `<div class="gx-qr">${X.qrSvg}</div><textarea class="inp" readonly rows="2" onclick="this.select()">${esc(X.qr)}</textarea><p class="gx-err">이 코드를 가진 사람은 가계부를 읽을 수 있습니다. 다른 사람에게 보내지 마세요.</p>` : ''}<div class="gx-row">${btn('qr', X.qr ? '숨기기' : '연결 코드 보기')}${btn('qrNew', '코드 새로 만들기', { c: 'ghost' })}<span class="small muted">마지막 휴대폰 연결 ${when(at)}</span></div>`)
      + panel('PC 앱', `<label class="gx-chk"><input type="checkbox" data-gxc="tray" ${p.tray ? 'checked' : ''}> 창을 닫아도 작업 표시줄 옆에서 계속 켜 두기</label><label class="gx-chk"><input type="checkbox" data-gxc="boot" ${p.boot ? 'checked' : ''}> Windows를 켤 때 함께 시작</label><div class="gx-row">${btn('folder', '데이터 폴더 열기', { c: 'ghost' })}</div>`); }
  const paired = !!Sec.get('peer'); let at = 0; try { at = +localStorage.getItem('gbx.syncAt'); } catch (e) {}
  return panel('PC와 맞추기', `${X.scan ? '<video id="gx-cam" playsinline muted class="gx-cam"></video>' : ''}${paired ? `<p class="help">연결됨 · 마지막으로 맞춘 때 ${when(at)}</p>` : `<p class="help">PC 앱의 설정 → 휴대폰과 맞추기에 나온 코드를 찍으면 지금까지의 기록과 은행 연결이 그대로 넘어옵니다.</p>`}<div class="gx-row">${paired ? btn('psync', '지금 맞추기', { c: 'primary', dis: X.psync, spin: X.psync }) : ''}${btn(X.scan ? 'scanOff' : 'scan', X.scan ? '카메라 끄기' : paired ? '다시 연결' : 'PC와 연결 (QR 찍기)', { c: paired ? 'ghost' : 'primary' })}</div><div class="gx-row"><input class="inp" id="gx-code" placeholder="또는 연결 코드 붙여 넣기" autocomplete="off">${btn('code', '연결')}</div>${X.perr ? `<p class="gx-err">${esc(X.perr)}</p>` : ''}`);
}
function drivePanel() {
  const s = D.sync.st, ok = dOn(); const hold = s.hold ? `<p class="gx-err">거래 ${s.hold}건이 한꺼번에 지워졌습니다. 다른 앱에서도 지울까요?</p><div class="gx-row">${btn('dKeep', '지우지 말고 되살리기', { c: 'primary' })}${btn('dDel', '다른 앱에서도 지우기', { c: 'danger' })}</div>` : '';
  const foot = `<div class="gx-row">${ok || PC && D.dir ? btn('dNow', '지금 맞추기', { c: 'primary', dis: s.busy || !D.on, spin: s.busy }) : ''}<label class="small gx-chk"><input type="checkbox" data-gxc="drive" ${D.on ? 'checked' : ''}> 자동으로 맞추기</label><span class="small muted">마지막 ${when(s.at)}</span></div>${s.err ? `<p class="gx-err">${esc(s.err)}</p>` : ''}`;
  if (PC) return panel('구글 드라이브로 맞추기', (D.dir ? `<p class="help">Claude 가계부, 이 PC, 휴대폰의 기록이 <b>${esc(D.dir)}</b> 폴더를 거쳐 같아집니다.</p>` : '<p class="help">이 PC에서 구글 드라이브 폴더를 찾지 못했습니다. PC용 Google Drive를 켜거나 폴더를 직접 골라 주세요.</p>') + hold + foot, btn('dPick', '폴더 바꾸기', { c: 'ghost' }));
  const f = k => `<span class="chip ${D.f[k] ? 'ok' : 'warn'}">gagyebu-${k}.json.gz ${D.f[k] ? '✓' : '없음'}</span>`;
  return panel('구글 드라이브로 맞추기', `<p class="help">집 밖에서도 PC와 같은 기록을 봅니다. 아래 버튼을 누르고 구글 드라이브 → <b>우리집 가계부 동기화</b> 폴더에서 두 파일을 하나씩(또는 길게 눌러 함께) 골라 주세요. PC 앱을 한 번 켜면 파일이 생깁니다.</p><div class="gx-row">${f('pc')}${f('phone')}${btn('dPick', ok ? '다시 고르기' : '드라이브 파일 고르기', { c: ok ? 'ghost' : 'primary' })}</div>` + hold + foot);
}
/* ================= updates ================= */
const U = { state: 'idle', version: '', error: '' }; const VER = window.GB_VERSION || '';
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function updCheck(manual) {
  if (PC) { Object.assign(U, await N.updCheck()); if (S.view === 'set' && manual) redraw(); return; }
  try { const r = await N.updCheck(); Object.assign(U, { state: r.url && newer(r.version, VER) ? 'ready' : 'latest', version: r.version, error: '' }); } catch (e) { Object.assign(U, { state: 'error', error: e.message }); }
  if (manual || U.state === 'ready') redraw(); if (manual && U.state === 'latest') toast('최신 버전입니다.');
}
const updBar = () => U.state === 'ready' ? `<div class="gx-bar"><span>새 버전 ${esc(U.version)}이 있습니다.</span>${btn('updGo', PC ? '다시 시작하고 적용' : '업데이트', { c: 'primary', dis: U.busy, spin: U.busy })}</div>` : '';
function updPanel() { const t = { idle: '', checking: '확인하는 중…', latest: '최신 버전입니다.', loading: `새 버전 ${U.version}을 받는 중…`, ready: `새 버전 ${U.version}이 준비되었습니다.`, error: '확인하지 못했습니다: ' + U.error, off: '설치 프로그램으로 설치한 앱에서만 자동 업데이트가 됩니다.' }[U.state] || '';
  return panel('업데이트', `<p class="help">지금 버전 ${esc(VER)}${t ? ' · ' + esc(t) : ''}</p><div class="gx-row">${U.state === 'ready' ? btn('updGo', PC ? '다시 시작하고 적용' : '업데이트', { c: 'primary', dis: U.busy, spin: U.busy }) : btn('updCheck', '새 버전 확인', { dis: U.state === 'checking' || U.state === 'loading' || U.state === 'off' })}${btn('open', '바뀐 내용 보기', { c: 'ghost', v: 'https://github.com/jybs7411/gagyebu/releases' })}</div>`); }
function bar() {
  const b = bank(); const n = Object.keys(b.conns).length; const dead = Object.values(b.conns).filter(c => c.dead || Date.parse(c.until) < Date.now() + 7 * 864e5);
  if (!n) return S.all.length ? `<div class="gx-bar"><span>은행을 연결하면 거래가 자동으로 기록됩니다.</span>${btn('go', '연결하기')}</div>` : '';
  if (dead.length) return `<div class="gx-bar warn"><span>${esc(dead.map(c => c.name).join(', '))} 연결을 갱신해야 합니다.</span>${btn('go', '다시 연결')}</div>`;
  return `<div class="gx-bar"><span>은행 마지막 확인 ${when(Math.max(0, ...Object.values(b.last)))}</span>${btn('sync', '지금 가져오기', { dis: X.busy, spin: X.busy === 'sync' })}</div>`;
}
window.GBX = {
  wrap(view, html) { if (view === 'dash') return updBar() + bar() + (S.all.length ? '' : `<div class="stack" style="margin-bottom:20px">${drivePanel()}${syncPanel()}</div>`) + html; const at = view === 'imp' ? bankPanel() : view === 'set' ? bankPanel() + drivePanel() + aiPanel() + syncPanel() + updPanel() : ''; return at ? html.replace('<div class="stack">', () => '<div class="stack">' + at) : html; },
  extra() { const o = {}; for (const p in DB.docs) if (/^(receipts|offers)\/|^meta\/shop$/.test(p)) o[p] = DB.docs[p]; return o; },
  async restoreExtra(o) { const ok = {}; for (const p in (o || {})) if (/^(receipts|offers)\/[\w.-]+$|^meta\/shop$/.test(p)) ok[p] = o[p]; await applyDocs(ok); },
  back() { if (X.scan) { X.scan = false; redraw(); return true; } if (S.sheet) { G.closeSheet(); return true; } if (S.view !== 'dash') { S.view = 'dash'; render(); scrollTo(0, 0); return true; } return false; },
  resume() { startup(); }, serve, bankSync, phoneSync, driveSync, D, U, updCheck, newer,
  _t: { merge3, dedupeMonths, mapTx, plan, keyed, importRows, pemToPkcs8, jwt, seal, unseal, connect, setup, bank, saveBank, pairWith, manifest, X, loadAspsps }
};
async function guard(tag, fn) { if (X.busy) return; X.busy = tag; X.err = ''; redraw(); try { await fn(); } catch (e) { console.error(e); X.err = (e && e.message) || String(e); if (e && e.code === 'cancelled') X.err = '은행 연결을 닫았습니다.'; } X.busy = ''; redraw(); }
const ACT = {
  open: v => N.openExternal(v), go: () => { S.view = 'imp'; render(); scrollTo(0, 0); },
  form: () => { X.form = true; X.err = ''; redraw(); }, formOff: () => { X.form = false; X.pem = ''; redraw(); },
  pem: () => { const i = document.createElement('input'); i.type = 'file'; i.accept = PC ? '.pem,.key,.txt' : '*/*'; i.onchange = async () => { const f = i.files[0]; if (!f) return; X.pem = await f.text(); const m = f.name.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i); X.appId = m ? m[0] : ($v('gx-app') || ''); redraw(); }; i.click(); },
  saveApp: () => { const id = $v('gx-app').trim(); X.appId = id; const pem = X.pem || Sec.get('ebkey'); if (!id || !pem) { toast('앱 ID와 키 파일이 모두 필요합니다.'); return; } return guard('app', async () => { pemToPkcs8(pem); await setup(id, pem); X.form = false; X.pem = ''; toast('Enable Banking 앱을 확인했습니다. 이제 은행을 추가하세요.'); }); },
  banks: () => guard('list', loadAspsps), pickOff: () => { X.aspsps = null; X.q = ''; redraw(); },
  connect: v => { const a = X.aspsps.find(x => x.name === v); return guard('auth', async () => { await connect(a); X.aspsps = null; X.q = ''; toast(a.name + '을(를) 연결했습니다. 계좌를 확인한 뒤 지금 가져오기를 눌러 주세요.'); }); },
  again: v => { const c = bank().conns[v]; return guard('auth', async () => { await connect(c); toast('다시 연결했습니다.'); }); },
  updCheck: () => updCheck(true), updGo: async () => { if (PC) { await idle(); return N.updApply(); } U.busy = true; redraw(); try { await N.updInstall(); } catch (e) { toast('업데이트하지 못했습니다: ' + e.message); } U.busy = false; redraw(); },
  dNow: () => driveSync(true), dKeep: () => D.sync.decide('restore').then(redraw), dDel: () => D.sync.decide('delete').then(redraw),
  dPick: async () => { if (PC) { D.dir = await N.drivePick(); D.dirty = true; redraw(); return driveSync(true); }
    const l = await N.drivePick(); for (const x of l) { const m = x.name.match(/^gagyebu-(pc|phone).*\.gz$/); if (m) D.f[m[1]] = x.uri; else toast(x.name + '은(는) 동기화 파일이 아닙니다.'); } await saveCfg(); redraw(); if (dOn()) return driveSync(true); if (l.length) toast('나머지 파일 하나도 골라 주세요.'); },
  unlink: async v => { const b = bank(); const c = b.conns[v]; if (!c) return; if (X.unl !== v) { X.unl = v; toast('한 번 더 누르면 연결을 끊습니다. 기록된 거래는 그대로 남습니다.'); return; } X.unl = ''; try { await api('DELETE', '/sessions/' + encodeURIComponent(c.session)); } catch (e) {} delete b.conns[v]; await saveBank(b); redraw(); },
  sync: () => bankSync(true),
  aiFind: async () => { await AI.detect(); redraw(); toast(AI.found.length ? AI.found.length + '개를 찾았습니다.' : 'AI를 찾지 못했습니다.'); },
  aiTest: () => guard('ai', async () => { const t0 = Date.now(); try { const r = await window.claude.use('sample').then(s => s.json('Reply with ONLY this JSON: {"ok":true}')); X.test = r && r.ok ? `${(AI.PROVIDERS.find(p => p[0] === AI.last) || [])[1]}가 ${((Date.now() - t0) / 1000).toFixed(1)}초 만에 답했습니다.` : '답이 왔지만 형식이 달랐습니다.'; } catch (e) { X.test = '실패: ' + e.message; } }),
  gemSave: async () => { const v = $v('gx-gem').trim(); if (!v) return; await Sec.set('gemini', v); X.test = ''; await AI.detect(); redraw(); toast('키를 저장했습니다.'); }, gemDel: async () => { await Sec.set('gemini', ''); await AI.detect(); redraw(); },
  qr: async () => { if (X.qr) { X.qr = ''; redraw(); return; } if (!Sec.get('pair')) await Sec.set('pair', b64(crypto.getRandomValues(new Uint8Array(32)))); const i = await N.syncInfo(); if (!i.hosts.length) { toast('네트워크 연결을 찾지 못했습니다.'); return; } X.qr = `GAGYEBU1|${i.hosts.map(h => h + ':' + i.port).join(',')}|${Sec.get('pair')}`; const q = window.qrcode(0, 'M'); q.addData(X.qr); q.make(); X.qrSvg = q.createSvgTag({ cellSize: 5, margin: 16, scalable: true }); redraw(); },
  qrNew: async () => { await Sec.set('pair', b64(crypto.getRandomValues(new Uint8Array(32)))); X.qr = ''; await ACT.qr(); toast('이전에 연결한 휴대폰은 다시 연결해야 합니다.'); },
  scan, scanOff: () => { X.scan = false; redraw(); }, psync: () => phoneSync(true), code: async () => { try { await pairWith($v('gx-code')); } catch (e) { toast(e.message); } redraw(); }, folder: () => N.openData()
};
const $v = id => { const e = document.getElementById(id); return e ? e.value : ''; };
document.addEventListener('click', e => { const t = e.target.closest('[data-gx]'); if (t && ACT[t.dataset.gx]) { e.preventDefault(); Promise.resolve(ACT[t.dataset.gx](t.dataset.v)).catch(x => { console.error(x); toast(x.message || String(x)); }); } });
document.addEventListener('input', e => { if (e.target.id === 'gx-q') { X.q = e.target.value; redraw(); const i = document.getElementById('gx-q'); if (i) { i.focus(); i.setSelectionRange(X.q.length, X.q.length); } } if (e.target.id === 'gx-app') X.appId = e.target.value; });
document.addEventListener('change', async e => {
  const t = e.target.closest('[data-gxc]'); if (!t) return; const v = t.dataset.v; const b = bank();
  switch (t.dataset.gxc) {
    case 'map': { let n = t.value; if (n === '+') { const c = Object.values(b.conns).find(c => c.accounts.some(a => a.hash === v)); const a = c.accounts.find(a => a.hash === v); const s = G.st(); n = (c.name + ' ' + a.label.slice(-4)).trim(); while (s.accounts.some(x => x.name === n)) n += ' 2'; const u = C.asciiUpper(c.name); s.accounts.push({ name: n, bank: /N26/.test(u) ? 'n26' : /C24/.test(u) ? 'c24' : /EASYBANK|BAWAG/.test(u) ? 'easybank' : /COMMERZ/.test(u) ? 'commerzbank' : 'other', start: 0 }); S.settings = s; await G.saveSettings(); }
      b.map[v] = n; delete b.from[v]; if (b.ok) delete b.ok[v]; if (n && n !== '-') b.from[v] = defaultFrom(n); await saveBank(b); redraw(); break; }
    case 'from': if (t.value) { b.from[v] = t.value; if (b.ok) delete b.ok[v]; await saveBank(b); redraw(); } break;
    case 'auto': b.auto = t.checked; await saveBank(b); break;
    case 'country': X.country = t.value; await guard('list', loadAspsps); break;
    case 'ai': AI.setPref(t.value); break;
    case 'drive': D.on = t.checked; await saveCfg(); if (D.on) driveSync(true); redraw(); break;
    case 'tray': case 'boot': X.prefs = await N.setPref(t.dataset.gxc, t.checked); redraw(); break;
  }
});
let boot = 0;
async function startup() {
  if (Date.now() - boot < 60e3) return; boot = Date.now(); await DB.ready; await Sec.ready; for (let i = 0; i < 100 && !(S.gotMonths && S.gotSettings); i++) await new Promise(r => setTimeout(r, 100));
  await driveSync(false); if (!PC) await phoneSync(false);
  if (bank().auto && Object.keys(bank().conns).length) { await bankSync(false); await driveSync(false); if (!PC && !dOn()) await phoneSync(false); }
}
(async () => {
  await Sec.ready; await DB.ready; await driveStart();
  if (PC) { N.onSync(serve); X.prefs = await N.getPrefs(); AI.detect().then(() => { if (S.view === 'set') redraw(); }); setInterval(() => { boot = 0; startup(); }, 20 * 60e3); }
  if (PC) { N.onUpdate(s => { Object.assign(U, s); if ((S.view === 'dash' || S.view === 'set') && !S.sheet && !(document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))) redraw(); }); Object.assign(U, await N.updState()); } else { updCheck(false); setInterval(() => updCheck(false), 12 * 3600e3); }
  startup(); if (S.gotMonths) redraw();
})();
})();
