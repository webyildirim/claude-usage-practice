/* Community statistics in the page: sends only when enabled, respects DNT/GPC, never breaks the quiz,
 * shows the miss rate only over the minimum sample, lists the hardest questions, links to a prefilled GitHub issue.
 * Run: npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path'); const assert = require('assert');
const DIR = __dirname + path.sep; const E = require('./engine.js');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const check = (c, m) => { if (!c) fail(m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// engine
(() => {
  const rows = [{ id: 'a', answered: 19, wrong: 19 }, { id: 'b', answered: 20, wrong: 10 }, { id: 'c', answered: 40, wrong: 20 }, { id: 'd', answered: 20, wrong: 18 }, { id: 'x', answered: 50, wrong: 50 }];
  assert.strictEqual(E.missRate(rows[0]), null, 'below the minimum sample');
  assert.strictEqual(E.missRate(rows[1]), 0.5);
  assert.strictEqual(E.missRate({ answered: 20, wrong: 21 }), null, 'wrong cannot exceed answered');
  assert.strictEqual(E.missRate(undefined), null);
  const h = E.hardest({ questions: rows }, ['a', 'b', 'c', 'd'], 3);
  assert.deepStrictEqual(h.map((r) => r.id), ['d', 'c', 'b'], 'rate desc, then bigger sample, below-minimum and unserved ids excluded');
  assert.deepStrictEqual(E.hardest(null, ['a'], 3), []);
})();

async function visit(o) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', o.lang || 'en');
  if (o.url) w.LP_STATS_URL = o.url;
  if (o.dnt) Object.defineProperty(w.navigator, 'doNotTrack', { value: '1' });
  if (o.gpc) Object.defineProperty(w.navigator, 'globalPrivacyControl', { value: true });
  const calls = []; const errors = []; w.addEventListener('error', (e) => errors.push(e.message));
  w.fetch = (u, init) => {
    calls.push({ u: String(u), init });
    if (u === 'questions.json') return Promise.resolve({ ok: true, json: () => Promise.resolve(o.bank || bank) });
    if (/\/stats$/.test(u)) return o.statsFail ? Promise.reject(new Error('down')) : Promise.resolve({ ok: true, json: () => Promise.resolve({ questions: o.rows || [] }) });
    if (/\/a$/.test(u)) { if (o.postThrows) throw new Error('sync boom'); return o.postFail ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true }); }
    return Promise.reject(new Error('unexpected ' + u));
  };
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await wait(400);
  return { w, d: w.document, calls, errors, posts: () => calls.filter((c) => /\/a$/.test(c.u)) };
}
const all = (n, wrongN) => bank.map((q) => ({ id: q.id, answered: n, wrong: wrongN }));
const currentQ = (d) => bank.find((x) => Object.values(x.text).some((l) => l.stem === d.querySelector('.stem').textContent));
async function answerFirst(v, which) {
  v.d.querySelector('button.btn.primary').click();
  const q = currentQ(v.d); const opts = [...v.d.querySelectorAll('.opts button')];
  if (which === 'dk') v.d.querySelector('button.btn.ghost').click();
  else { const good = opts.find((b) => Object.values(q.text).map((l) => l.options['abc'.indexOf(q.correct)]).includes(b.querySelector('.opt-text').textContent)); (which === 'right' ? good : opts.find((b) => b !== good)).click(); }
  await wait(30); return q;
}

(async () => {
  // off by default: the page behaves as before and never calls an api
  let v = await visit({});
  await answerFirst(v, 'wrong');
  check(v.calls.every((c) => c.u === 'questions.json'), 'disabled: only questions.json may be requested, got ' + v.calls.map((c) => c.u));
  check(!v.d.getElementById('hardest-btn'), 'disabled: hardest button must not exist');
  check(!/tally/.test(v.d.body.textContent), 'disabled: stats privacy text must not show');

  // enabled: exactly { id, correct } per answer, no cookies
  for (const [which, expected] of [['right', true], ['wrong', false], ['dk', false]]) {
    v = await visit({ url: '/claude-practice/api' });
    const q = await answerFirst(v, which);
    const p = v.posts();
    check(p.length === 1, which + ': expected one POST, got ' + p.length);
    if (p.length) {
      check(p[0].u === '/claude-practice/api/a' && p[0].init.method === 'POST', which + ': wrong url or method ' + p[0].u);
      check(JSON.stringify(JSON.parse(p[0].init.body)) === JSON.stringify({ id: q.id, correct: expected }), which + ': body was ' + p[0].init.body);
      check(p[0].init.credentials === 'omit', which + ': credentials must be omit');
    }
  }

  // DNT and GPC: nothing sent
  for (const o of [{ dnt: true }, { gpc: true }]) {
    v = await visit(Object.assign({ url: '/claude-practice/api' }, o));
    await answerFirst(v, 'wrong');
    check(v.posts().length === 0, JSON.stringify(o) + ': must not send');
  }

  // network failure or a synchronous throw never breaks the quiz
  for (const o of [{ postFail: true }, { postThrows: true }, { statsFail: true }]) {
    v = await visit(Object.assign({ url: '/claude-practice/api' }, o));
    await answerFirst(v, 'wrong');
    check(!!v.d.querySelector('.verdict'), JSON.stringify(o) + ': no feedback shown');
    check(!(v.d.getElementById('toast') || {}).textContent, JSON.stringify(o) + ': toast shown');
    check(v.errors.length === 0, JSON.stringify(o) + ': page errors ' + v.errors.join('|'));
    v.d.querySelector('#next-btn').click(); check(!!v.d.querySelector('.stem'), JSON.stringify(o) + ': cannot continue');
  }

  // miss-rate line only over the minimum sample
  v = await visit({ url: '/claude-practice/api', rows: all(19, 19) }); await answerFirst(v, 'wrong');
  check(!v.d.getElementById('miss-line'), 'below the minimum sample: no miss line');
  v = await visit({ url: '/claude-practice/api', rows: all(20, 15) }); await answerFirst(v, 'wrong');
  const line = v.d.getElementById('miss-line');
  check(line && /75%/.test(line.textContent) && /20/.test(line.textContent), 'at the minimum sample: expected 75% line, got ' + (line && line.textContent));
  v = await visit({ url: '/claude-practice/api', rows: all(20, 15), lang: 'tr' }); await answerFirst(v, 'wrong');
  check(/%75/.test((v.d.getElementById('miss-line') || {}).textContent || ''), 'tr miss line missing');

  // hardest list
  const ids = bank.filter((q) => q.status === 'live' || q.status === 'reviewed').map((q) => q.id);
  const rows = [{ id: ids[0], answered: 100, wrong: 90 }, { id: ids[1], answered: 5, wrong: 5 }, { id: ids[2], answered: 30, wrong: 20 }];
  v = await visit({ url: '/claude-practice/api', rows });
  v.d.getElementById('hardest-btn').click();
  const items = [...v.d.querySelectorAll('.hardest li')];
  check(items.length === 2, 'hardest: expected 2 rows (one is under the minimum), got ' + items.length);
  check(items[0] && items[0].textContent.includes(bank.find((q) => q.id === ids[0]).text.en.stem) && /90%/.test(items[0].textContent), 'hardest: first row wrong');
  check(items[0] && items[0].querySelector('a[href^="https://github.com/webyildirim/claude-usage-practice/issues/new"]'), 'hardest: row has no issue link');
  v = await visit({ url: '/claude-practice/api', rows: [] });
  v.d.getElementById('hardest-btn').click();
  check(!!v.d.getElementById('hardest-empty'), 'hardest: empty state missing');

  // prefilled GitHub issue link, also in the static site
  v = await visit({});
  const q = await answerFirst(v, 'wrong');
  const a = v.d.querySelector('.actions a.link');
  check(!!a, 'issue link missing');
  if (a) {
    const u = new URL(a.href);
    check(u.origin + u.pathname === 'https://github.com/webyildirim/claude-usage-practice/issues/new', 'issue url ' + a.href);
    check(u.searchParams.get('title').includes(q.id) && u.searchParams.get('title').includes('(en)'), 'issue title lacks id/lang');
    check(u.searchParams.get('body').includes(q.id) && u.searchParams.get('body').includes(q.text.en.stem.slice(0, 40)), 'issue body lacks id/stem');
    check(a.target === '_blank' && /noopener/.test(a.rel), 'issue link must open safely');
  }
  // issue link names the language of the stem that is shown: English when the translation is not live
  const noTr = bank.map((q) => Object.assign({}, q, { text: Object.assign({}, q.text, { tr: Object.assign({}, q.text.tr, { status: 'draft' }) }) }));
  v = await visit({ lang: 'tr', bank: noTr });
  await answerFirst(v, 'wrong');
  const fb = v.d.querySelector('.actions a.link');
  check(fb && new URL(fb.href).searchParams.get('body').includes('en\n') && !/\*\*Dil:\*\* tr/.test(new URL(fb.href).searchParams.get('body')), 'fallback stem: body must say Dil: en, got ' + (fb && new URL(fb.href).searchParams.get('body').slice(0, 60)));
  check(fb && /\(en\)/.test(new URL(fb.href).searchParams.get('title')), 'fallback stem: title must say (en)');
  v = await visit({ lang: 'tr' });
  await answerFirst(v, 'wrong');
  const live = v.d.querySelector('.actions a.link');
  check(live && /\(tr\)/.test(new URL(live.href).searchParams.get('title')), 'live translation: title must say (tr)');

  // STATS.md and the in-app link use one builder: same URL for the same question
  v = await visit({});
  const q2 = await answerFirst(v, 'wrong');
  const appUrl = new URL(v.d.querySelector('.actions a.link').href);
  const md2 = require('./scripts/stats-report.js').render({ questions: [{ id: q2.id, answered: 40, wrong: 30 }] }, bank);
  const mdLink = (md2.match(/\[wrong\?\]\((\S+)\)/) || [])[1];
  check(!!mdLink && !/[()]/.test(mdLink), 'STATS.md: row link missing or has raw parentheses: ' + mdLink);
  const mdUrl2 = mdLink && new URL(mdLink.replace(/%28/g, '(').replace(/%29/g, ')'));
  check(mdUrl2 && mdUrl2.origin + mdUrl2.pathname === appUrl.origin + appUrl.pathname && mdUrl2.searchParams.get('title') === appUrl.searchParams.get('title') && mdUrl2.searchParams.get('body') === appUrl.searchParams.get('body') && mdUrl2.searchParams.get('labels') === appUrl.searchParams.get('labels'), 'STATS.md link differs from the in-app link');

  // footer: English fallback in the static html, translated at runtime
  check(/Unofficial community project/.test(html) && /Source and contributions/.test(html), 'footer: english fallback missing from index.html');
  // A browser runs app.js when the parser reaches it, so every [data-i18n] element must come before it in the
  // source, or it stays untranslated (live bug 2026-12-17: the footer sat after app.js). jsdom loads the whole page
  // before the tests eval the scripts, so only this source-order check catches it.
  const raw = fs.readFileSync(DIR + 'index.html', 'utf8');
  const appAt = raw.indexOf('<script src="app.js"');
  let m, re = /data-i18n="/g, late = 0;
  while ((m = re.exec(raw))) if (m.index > appAt) late++;
  check(appAt > 0 && late === 0, 'i18n: ' + late + ' [data-i18n] element(s) come after app.js and are never translated in a browser');
  for (const lang of ['en', 'tr', 'nl']) {
    v = await visit({ lang });
    const T = require('./i18n.js').make(lang);
    const ft = v.d.querySelector('[data-i18n="foot.text"]') || {}, fl = v.d.querySelector('[data-i18n="foot.link"]') || {};
    check(ft.textContent === T('foot.text') && fl.textContent === T('foot.link'), lang + ': footer not translated');
  }
  // links: accent in every skin and mode, never the browser default
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  check(/(^|\n)a, a:visited \{ color: var\(--accent\); \}/.test(css) && /a:hover, a:active \{ color: var\(--accent\)/.test(css), 'links: accent rules for a, :visited, :hover missing');
  for (const [skin, theme] of [['warm', null], ['warm', 'dark'], ['classic', null], ['classic', 'dark']]) {
    v = await visit({});
    v.d.documentElement.setAttribute('data-skin', skin); if (theme) v.d.documentElement.setAttribute('data-theme', theme);
    const colors = ['.site-foot a'].map((sel) => v.w.getComputedStyle(v.d.querySelector(sel)).color);
    /* jsdom does not resolve var(); the cascaded value must be the accent variable, never the browser's default blue (#0000ee) */
    check(colors.every((c) => c === 'var(--accent)'), skin + '/' + theme + ': footer link colour is not the accent (browser default blue?): ' + colors);
  }

  // privacy text: README and the in-app text say the same as the Worker stores (id, answered, wrong; no day) and what DNT/GPC does
  const readme = fs.readFileSync(DIR + 'README.md', 'utf8'); const I = require('./i18n.js');
  const priv = readme.slice(readme.indexOf('## Community statistics'), readme.indexOf('## Run it locally'));
  check(priv.includes('No answers are sent when your browser sends Do Not Track or Global Privacy Control'), 'README: DNT/GPC sentence');
  check(I.DICT.en['stats.privacy'].includes('No answers are sent when your browser sends Do Not Track or Global Privacy Control'), 'i18n en: DNT/GPC sentence');
  // Mustafa 2026-12-17: with the tally on, the text must not claim "no tracking"; it names the anonymous per-question tally instead.
  check(!/no tracking|geen tracking|takip yok/i.test(['en', 'nl', 'tr'].map((l) => I.DICT[l]['stats.privacy']).join(' ')), 'stats privacy text still says no tracking');
  check(/anonymous per-question tally/.test(I.DICT.en['stats.privacy']) && /Soru bazında yalnızca anonim bir sayaç/.test(I.DICT.tr['stats.privacy']), 'stats privacy text must name the anonymous per-question tally');
  check(!/Nothing is sent when/.test(priv + I.DICT.en['stats.privacy']), 'old over-claim sentence is still there');
  check(!/UTC day|per day|finer than the day/.test(priv) && !/per day|per dag|gün bazında/.test(['en', 'nl', 'tr'].map((l) => I.DICT[l]['stats.privacy']).join(' ')), 'privacy text still mentions a per-day store');
  check(/question id, the number of answers and the number of wrong answers/.test(priv), 'README must list exactly what is stored');
  check(/unauthenticated/.test(priv), 'README: unauthenticated counts line missing');
  check(priv.includes('MIN_SAMPLE') && !new RegExp('\\b' + E.MIN_SAMPLE + ' answers').test(priv), 'README must reference MIN_SAMPLE instead of hard-coding the number');

  // daily workflow: serialised, only in the owner repo, fails loudly
  const wf = fs.readFileSync(DIR + '.github/workflows/stats.yml', 'utf8');
  check(/concurrency:\n  group: community-stats\n  cancel-in-progress: false/.test(wf), 'stats.yml: concurrency group missing');
  check(/if: github\.repository == 'webyildirim\/claude-usage-practice'/.test(wf), 'stats.yml: repository guard missing');
  check(/curl --fail/.test(wf), 'stats.yml: curl must keep --fail');

  // STATS.md generator
  const { render } = require('./scripts/stats-report.js');
  const md = render({ questions: [{ id: ids[0], answered: 100, wrong: 90 }, { id: ids[1], answered: 5, wrong: 5 }] }, bank);
  check(md.includes('| 1 |') && md.includes(ids[0]) && !md.includes('| ' + ids[1] + ' |'), 'STATS.md: ranks the sampled question only');
  check(render({ questions: [] }, bank).includes('Not enough answers yet.'), 'STATS.md: empty state');
  console.log(failures ? failures + ' FAILED' : 'stats tests passed');
  process.exit(failures ? 1 : 0);
})();
