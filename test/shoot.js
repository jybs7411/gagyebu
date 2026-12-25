/* screenshots of every view: node shoot.js <page.html> <outdir> [dark] */
const { chromium } = require('/opt/npm-tools/node_modules/playwright'); const fs = require('fs'), path = require('path');
const [,, file, out, theme] = process.argv; fs.mkdirSync(out, { recursive: true }); const docs = JSON.parse(fs.readFileSync(__dirname + '/docs.json'));
module.exports = (async () => {
  const br = await chromium.launch(); const errs = [];
  for (const [n, w, h] of [['pc', 1280, 860], ['ph', 412, 915]]) {
    const cx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: n === 'ph', colorScheme: theme === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' }); const pg = await cx.newPage();
    pg.on('pageerror', e => errs.push(n + ' ' + e.message)); pg.on('console', m => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) errs.push(n + ' ' + m.text()); });
    const src = fs.readFileSync(file, 'utf8').replace('window.__gb = { S, C };', 'window.__gb = { S, C, render, openSheet: typeof openSheet === "function" ? openSheet : null };');
    await cx.route('http://x.test/', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: src }));
    await cx.route('https://cdn.jsdelivr.net/npm/pretendard@1.3.9/**', r => { const f = '/tmp/f/package/' + new URL(r.request().url()).pathname.split('@1.3.9/')[1]; r.fulfill({ path: f, headers: { 'access-control-allow-origin': '*', 'content-type': f.endsWith('.css') ? 'text/css' : 'font/woff2' } }); });
    await pg.addInitScript(docs => { const c = o => JSON.parse(JSON.stringify(o)); const subs = []; const sn = p => ({ id: p.split('/').pop(), exists: docs[p] != null, data: () => docs[p] && c(docs[p]) }); const col = n => ({ docs: Object.keys(docs).filter(p => p.startsWith(n + '/')).map(sn) }); const fire = () => setTimeout(() => subs.forEach(f => f()), 5);
      const db = { doc: p => ({ get: async () => sn(p), set: async v => { docs[p] = c(v); fire(); }, delete: async () => { delete docs[p]; fire(); }, onSnapshot: f => { subs.push(() => f(sn(p))); f(sn(p)); } }), collection: n => ({ get: async () => col(n), onSnapshot: f => { subs.push(() => f(col(n))); f(col(n)); } }) };
      const T = new Date('2026-12-12T10:00:00').getTime() - Date.now(); const D = Date; window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + T); } static now() { return D.now() + T; } };
      window.claude = { use: async n => n === 'db' ? db : null }; }, docs);
    await pg.goto('http://x.test/'); await pg.waitForFunction(() => window.__gb && window.__gb.S.gotMonths); await pg.waitForTimeout(700);
    for (const v of ['dash', 'tx', 'imp', 'rep', 'ana', 'sav', 'shop', 'set']) { await pg.evaluate(v => { __gb.S.view = v; __gb.render(); scrollTo(0, 0); }, v); await pg.waitForTimeout(250); const o = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) errs.push(n + ' ' + v + ' overflow ' + o); await pg.screenshot({ path: `${out}/${n}-${v}.jpg`, type: 'jpeg', quality: 80, fullPage: ['dash', 'rep', 'ana', 'sav'].includes(v) }); }
    await pg.evaluate(() => { __gb.S.view = 'tx'; __gb.render(); }); for (const b of [await pg.$(n === 'ph' ? '.bottombar .plus' : '.addbtn')]) { await b.click(); await pg.waitForTimeout(400); await pg.screenshot({ path: `${out}/${n}-add.jpg`, type: 'jpeg', quality: 80 });
      await pg.evaluate(() => { document.querySelector('.scrim').click(); __gb.S.month = '2026-11'; __gb.S.fopen = true; __gb.render(); }); await pg.screenshot({ path: `${out}/${n}-tx2.jpg`, type: 'jpeg', quality: 80 });
      await pg.evaluate(() => { __gb.S.fopen = false; __gb.S.view = 'dash'; __gb.render(); document.querySelector('[data-act=mpick]').click(); }); await pg.screenshot({ path: `${out}/${n}-dash2.jpg`, type: 'jpeg', quality: 80 });
      if (n === 'ph') { await pg.click('.bottombar [data-act="more"]'); await pg.waitForTimeout(300); await pg.screenshot({ path: `${out}/${n}-more.jpg`, type: 'jpeg', quality: 80 }); await pg.evaluate(() => document.querySelector('.scrim').click()); }
      await pg.evaluate(() => { __gb.S.view = 'set'; __gb.render(); document.querySelector('.fold-b').click(); document.querySelector('.accset summary').click(); }); await pg.waitForTimeout(150); await pg.screenshot({ path: `${out}/${n}-set2.jpg`, type: 'jpeg', quality: 80 });
      await pg.evaluate(() => { __gb.S.view = 'dash'; __gb.render(); document.querySelector('.home .panel .mrow').click(); }); await pg.waitForTimeout(300); await pg.screenshot({ path: `${out}/${n}-edit.jpg`, type: 'jpeg', quality: 80 }); }
  }
  console.log('errors', errs); await br.close();
})();
