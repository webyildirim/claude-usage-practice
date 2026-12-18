/* Community statistics in the page: sends only when enabled, respects DNT/GPC, never breaks the quiz,
 * shows the miss rate only over the minimum sample, lists the hardest questions, links to a prefilled GitHub issue.
 * Run: npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path'); const assert = require('assert');
const DIR = __dirname + path.sep; const E = require('./engine.js');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const check = (c, m) => { if (!c) fail(m); };
const I18N_DICT = (l) => require('./i18n.js').DICT[l];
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
  if (o.dnt) Object.defineProperty(w.navigator, 'doNotTrack', { value: o.dnt === 'yes' ? 'yes' : '1' });
  if (o.gpc) Object.defineProperty(w.navigator, 'globalPrivacyControl', { value: true });
  const calls = []; const errors = []; w.addEventListener('error', (e) => errors.push(e.message));
  w.fetch = (u, init) => {
    calls.push({ u: String(u), init });
    if (u === 'questions.json') return Promise.resolve({ ok: true, json: () => Promise.resolve(o.bank || bank) });
    if (/\/stats$/.test(u)) {
      if (o.statsFail) return Promise.reject(new Error('down'));
      const res = { ok: true, json: () => Promise.resolve({ questions: o.rows || [] }) };
      return o.statsDelay ? new Promise((r) => setTimeout(() => r(res), o.statsDelay)) : Promise.resolve(res);
    }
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
  for (const o of [{ dnt: true }, { dnt: 'yes' }, { gpc: true }]) {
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

  // community card (Mustafa 2026-12-17): attention, not just a sentence
  const served = bank.filter((q) => q.status === 'live' || q.status === 'reviewed').map((q) => q.id);
  const stem = (id) => bank.find((q) => q.id === id).text.en.stem;
  assert.deepStrictEqual(E.communityTotals({ questions: [{ id: served[0], answered: 7, wrong: 1 }, { id: served[1], answered: 0, wrong: 0 }, { id: served[2], answered: 5, wrong: 5 }, { id: 'unserved-x', answered: 99, wrong: 0 }] }, served), { answers: 12, questions: 2 }, 'totals: sum of answers, questions with >=1 answer, served only');
  v = await visit({});
  check(!v.d.getElementById('community-card'), 'no STATS_URL: community card must not exist');
  check(!!v.d.querySelector('.privacy p'), 'no STATS_URL: home privacy paragraph must stay');
  const crows = [{ id: served[0], answered: 100, wrong: 90 }, { id: served[1], answered: 20, wrong: 18 }, { id: served[2], answered: 30, wrong: 20 }, { id: served[3], answered: 40, wrong: 10 }, { id: served[4], answered: 5, wrong: 5 }];
  v = await visit({ url: '/claude-practice/api', rows: crows });
  const card = v.d.getElementById('community-card');
  check(card && card.classList.contains('tool'), 'community card missing or not class tool');
  if (card) {
    check(card.querySelector('#community-totals').textContent === require('./i18n.js').make('en')('community.totals', { answers: 195, questions: 5 }), 'totals line: ' + card.querySelector('#community-totals').textContent);
    check([...card.querySelectorAll('#community-totals strong')].map((e) => e.textContent).join(',') === '195,5', 'totals numbers are bold');
    check(card.querySelector('#hardest-btn').classList.contains('btn') && !card.querySelector('#hardest-btn').classList.contains('primary'), 'card button is plain btn');
    const top = [...card.querySelectorAll('#community-top li')];
    check(top.length === 3, 'top 3 expected, got ' + top.length);
    check(top[0] && /90%/.test(top[0].textContent) && top[0].textContent.includes(stem(served[0]).slice(0, 40)), 'top row 1');
    check(top[1] && /90%/.test(top[1].textContent) && top[1].textContent.includes(stem(served[1]).slice(0, 40)), 'top row 2 (tie: 20 answers at 90%)');
    check(top[2] && /67%/.test(top[2].textContent), 'top row 3');
    check(!top.some((li) => li.textContent.includes(stem(served[4]).slice(0, 40)) && stem(served[4]) !== stem(served[0])), 'under-MIN_SAMPLE question must not rank');
    check(top.every((li) => li.querySelector('strong').textContent.length <= 90), 'stems truncated to 90');
    check(top.every((li) => li.querySelector('.pct')), 'every row has the pct label in its own block');
    check(!card.querySelector('#community-empty'), 'no empty state when there are rows');
    const help = card.querySelector('#community-help');
    check(help && help.href === 'https://github.com/webyildirim/claude-usage-practice/blob/main/CONTRIBUTING.md' && help.target === '_blank' && /noopener/.test(help.rel) && /noreferrer/.test(help.rel), 'help link');
    check(help.tagName === 'A' && help.classList.contains('btn') && !help.classList.contains('primary') && card.querySelector('#hardest-btn').classList.contains('btn'), 'external help link is an <a> in the .btn family, same weight as the hardest button');
    const arrow = help.querySelector('.ext'); check(arrow && arrow.getAttribute('aria-hidden') === 'true' && arrow.textContent === '\u2197' && help.title === require('./i18n.js').make('en')('common.newTab'), 'external arrow is aria-hidden and the title says it opens in a new tab');
    check(card.querySelector('#community-privacy').textContent === require('./i18n.js').make('en')('stats.privacyShort'), 'privacy short line inside card');
    const pm = card.querySelector('details#community-privacy-more'); check(pm && pm.querySelector('summary').textContent === require('./i18n.js').make('en')('stats.privacyMore') && pm.querySelector('p').textContent === require('./i18n.js').make('en')('stats.privacy') && !pm.open, 'full privacy text inside closed details');
  }
  check(v.d.querySelectorAll('#hardest-btn').length === 1, 'exactly one hardest button');
  check(v.d.querySelectorAll('.privacy p').length === 0 && !/anonymous per-question tally/.test([...v.d.querySelectorAll('main > *:not(#community-card)')].map((e) => e.textContent).join(' ')), 'old bottom privacy paragraph must not duplicate the card footnote');
  check(!!v.d.getElementById('community-card') && v.d.getElementById('community-card').compareDocumentPosition(v.d.querySelector('.topics')) & 4, 'card sits before the topic grid');
  // empty / low data: invite, totals still shown
  for (const lang of ['en', 'tr', 'nl']) {
    v = await visit({ url: '/claude-practice/api', rows: [{ id: served[0], answered: 3, wrong: 1 }, { id: served[1], answered: 2, wrong: 2 }], lang });
    const c = v.d.getElementById('community-card'); const T = require('./i18n.js').make(lang);
    check(c && c.querySelector('#community-empty') && c.querySelector('#community-empty').textContent === T('community.empty', { min: E.MIN_SAMPLE }), lang + ': invite text');
    check(c && c.querySelector('#community-totals').textContent === T('community.totals', { answers: 5, questions: 2 }), lang + ': totals shown in low-data state');
    check(c && !c.querySelector('#community-top') && c.querySelector('#community-title').textContent === T('community.title'), lang + ': title / no list');
  }
  check(/İlk cevaplar toplanıyor/.test(require('./i18n.js').make('tr')('community.empty', { min: 20 })), 'tr invite wording');
  // after answering: count-only below MIN_SAMPLE, percent at/above
  v = await visit({ url: '/claude-practice/api', rows: all(7, 3) }); await answerFirst(v, 'wrong');
  check(!v.d.getElementById('miss-line') && /Answered 7 times so far/.test((v.d.getElementById('count-line') || {}).textContent || ''), 'below MIN_SAMPLE: count-only line, got ' + (v.d.getElementById('count-line') || {}).textContent);
  check(v.d.getElementById('count-line') && v.d.getElementById('count-line').previousElementSibling === v.d.querySelector('.verdict') && v.d.getElementById('count-line').nextElementSibling === v.d.querySelector('.opts'), 'count line sits right under the verdict (feedback block above the options, moved 2026-12-17 UX pass)');
  v = await visit({ url: '/claude-practice/api', rows: all(1, 0) }); await answerFirst(v, 'wrong');
  check(/Answered once so far/.test((v.d.getElementById('count-line') || {}).textContent || ''), 'singular count line');
  v = await visit({ url: '/claude-practice/api', rows: all(0, 0) }); await answerFirst(v, 'wrong');
  check(!v.d.getElementById('count-line') && !v.d.getElementById('miss-line'), 'zero answers: nothing shown');
  v = await visit({ url: '/claude-practice/api', rows: all(20, 15) }); await answerFirst(v, 'wrong');
  check(!v.d.getElementById('count-line') && !!v.d.getElementById('miss-line'), 'at MIN_SAMPLE: percent line, no count line');
  v = await visit({}); await answerFirst(v, 'wrong');
  check(!v.d.getElementById('count-line'), 'no STATS_URL: no count line');
  // hardest view: issue link per row from Engine.issueUrl, CTA on top
  v = await visit({ url: '/claude-practice/api', rows: crows });
  v.d.getElementById('hardest-btn').click();
  const hrow = v.d.querySelector('.hardest li');
  const wantUrl = E.issueUrl(require('./i18n.js').make('en'), { id: served[0], lang: 'en', stem: stem(served[0]) });
  const imp = hrow && [...hrow.querySelectorAll('a')].find((a) => a.href === wantUrl);
  check(!!imp && imp.textContent === require('./i18n.js').make('en')('hardest.improve'), 'hardest row: "Improve this question" link must equal Engine.issueUrl output');
  const cta = v.d.getElementById('hardest-cta');
  check(cta && cta.querySelector('a') && cta.querySelector('a.btn') && cta.querySelector('a').href.endsWith('/blob/main/CONTRIBUTING.md') && /noopener/.test(cta.querySelector('a').rel) && cta.querySelector('a .ext') && cta.compareDocumentPosition(v.d.querySelector('.hardest ol') || cta) & 4, 'hardest view: CTA to CONTRIBUTING above the list');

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
  // community card review fixes (2026-12-17)
  const TT = (l) => require('./i18n.js').make(l);
  v = await visit({ url: '/claude-practice/api', rows: crows, statsDelay: 150 });
  check(v.d.getElementById('community-totals') && v.d.getElementById('community-totals').textContent === TT('en')('community.totals', { answers: 195, questions: 5 }) && !v.d.getElementById('community-empty'), 'stats arriving after questions: home must re-render with real totals, got ' + (v.d.getElementById('community-totals') || {}).textContent);
  v = await visit({ url: '/claude-practice/api', statsFail: true });
  check(!!v.d.getElementById('community-card') && !v.d.getElementById('community-totals') && !v.d.getElementById('community-empty'), 'stats failed: no false zero totals and no invite');
  v.d.getElementById('hardest-btn').click(); await new Promise((r) => setTimeout(r, 20));
  check(!v.d.getElementById('hardest-empty') && !!v.d.getElementById('hardest-pending'), 'stats failed: hardest view must not claim not enough answers');
  v = await visit({ url: '/claude-practice/api', statsDelay: 5000, rows: crows });
  check(!v.d.getElementById('community-totals') && !v.d.getElementById('community-empty'), 'stats pending: no totals and no invite');
  for (const lang of ['en', 'tr', 'nl']) {
    const T = TT(lang);
    check(!/\b(people|kişi|mensen|persoon)\b/.test(T('stats.count', { n: 5 }) + T('stats.countOne')), lang + ': count lines count answers, not people');
    check(!/contribut|katkı|bijdrage/i.test(I18N_DICT(lang)['stats.hardestDesc']), lang + ': hardestDesc must not carry the invite (hardest-cta does)');
    check(T('hardest.improveTitle').length > 10, lang + ': improve link title');
    v = await visit({ url: '/claude-practice/api', rows: [{ id: served[0], answered: 1, wrong: 0 }], lang });
    const tl = v.d.getElementById('community-totals');
    check(tl && tl.textContent === T('community.totals', { answers: 1, questions: 1 }) && !/1 (answers|antwoorden|cevaplar)\b/.test(tl.textContent) && !/1 (questions|vragen)\b/.test(tl.textContent), lang + ': singular totals: ' + (tl || {}).textContent);
  }
  assert.ok(E.REPO_URL && E.ISSUES_URL === E.REPO_URL + '/issues/new' && E.CONTRIBUTING_URL === E.REPO_URL + '/blob/main/CONTRIBUTING.md', 'urls derive from one REPO_URL');
  check(!/github\.com\/webyildirim/.test(fs.readFileSync(DIR + 'app.js', 'utf8')), 'app.js must not hardcode the repo url');
  check(!/github\.com\/webyildirim/.test(fs.readFileSync(DIR + 'scripts/stats-report.js', 'utf8')), 'stats-report.js must not hardcode the repo url');
  assert.strictEqual(E.truncate('short', 90), 'short');
  { const o = E.truncate('a'.repeat(5) + ' ' + '\u{1F600}'.repeat(100), 20);
    assert.ok(Array.from(o).length <= 20 && o.endsWith('\u2026') && !/[\ud800-\udbff]\u2026/.test(o) && !/[\ud800-\udbff]$/.test(o.slice(0, -1)), 'truncate by code points: ' + o);
    const w = E.truncate('alpha beta gamma delta epsilon', 18); assert.strictEqual(w, 'alpha beta gamma\u2026', 'word boundary: ' + w); }
  v = await visit({ url: '/claude-practice/api', rows: crows }); v.d.getElementById('hardest-btn').click();
  { const imp = v.d.querySelector('.hardest li a.link'); const T = TT('en');
    check(imp && imp.getAttribute('title') === T('hardest.improveTitle') && imp.getAttribute('aria-label') === T('hardest.improve') + '. ' + T('hardest.improveTitle') && /GitHub/.test(T('hardest.improveTitle')), 'improve link names GitHub and the new tab'); }
  const idx = fs.readFileSync(DIR + 'index.html', 'utf8');
  check(/\.weaklist \.pct\s*\{[^}]*display:\s*block/.test(idx), 'css: pct label is a block');
  check(/\.tool-actions \.link\s*\{[^}]*margin-left:\s*0/.test(idx), 'css: tool-actions link is left aligned');
  console.log(failures ? failures + ' FAILED' : 'stats tests passed');
  process.exit(failures ? 1 : 0);
})();
