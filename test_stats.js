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
    if (u === 'questions.json') return Promise.resolve({ ok: true, json: () => Promise.resolve(bank) });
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
  // STATS.md generator
  const { render } = require('./scripts/stats-report.js');
  const md = render({ questions: [{ id: ids[0], answered: 100, wrong: 90 }, { id: ids[1], answered: 5, wrong: 5 }] }, bank);
  check(md.includes('| 1 |') && md.includes(ids[0]) && !md.includes('| ' + ids[1] + ' |'), 'STATS.md: ranks the sampled question only');
  check(render({ questions: [] }, bank).includes('Not enough answers yet.'), 'STATS.md: empty state');
  console.log(failures ? failures + ' FAILED' : 'stats tests passed');
  process.exit(failures ? 1 : 0);
})();
