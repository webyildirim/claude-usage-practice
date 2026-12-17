/* App test with a fake db that behaves like the real one: every object it returns is deeply frozen
 * (read-only). Run: npm i jsdom (once, anywhere), then NODE_PATH=<its node_modules> node test_app.js
 * It plays rounds in EN, TR and NL with saved progress already in the db and fails if a click does not
 * show feedback, if the page throws, or if progress is not written. Run it before every publish. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep;
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
let failures = 0;
const fail = (m) => { failures++; console.log('FAIL', m); };

async function play(lang, withSavedProgress) {
  const dom = new JSDOM(fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, ''),
    { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', lang);
  const writes = {}; const errors = [];
  const docs = (list) => list.map(([id, data]) => ({ id, data: () => deepFreeze(JSON.parse(JSON.stringify(data))) }));
  const userDocs = withSavedProgress ? [
    ['prefs', { shard: 'abc', lang, share: true, secTotal: 300, secN: 5, tot: { settings: { n: 4, c: 2 }, hooks: { n: 2, c: 1 } } }],
    ['q-set-01', { box: 2, due: 0, hist: ['wrong', 'right'], tries: 2, right: 1, lastDay: '2026-12-15' }],
    ['c-settings_policy', { last: ['wrong'] }]] : [];
  const collections = { questions: bank.map((q) => [q.id, q]), flags: [], ['data/users/u1']: userDocs };
  const db = {
    collection: (p) => ({ get: () => Promise.resolve({ docs: docs(collections[p] || []) }) }),
    doc: (p) => ({ get: () => Promise.resolve({ exists: false, data: () => ({}) }), set: (d) => { writes[p] = d; return Promise.resolve(); }, delete: () => Promise.resolve() })
  };
  w.claude = { use: (k) => Promise.resolve(k === 'db' ? db : { id: () => 'u1', canEdit: () => false, can: () => true }) };
  w.fetch = () => Promise.reject(new Error('bundle must not be needed when the db has questions'));
  w.addEventListener('error', (e) => errors.push(e.message));
  for (const f of ['engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 500));
  const d = w.document; let answered = 0;
  const start = d.querySelector('button.btn.primary'); if (!start) { fail(lang + ': no start button'); return; }
  start.click();
  for (let i = 0; i < 8; i++) {
    const opts = d.querySelectorAll('.opts button'); if (opts.length !== 3) { fail(lang + ': question ' + i + ' has ' + opts.length + ' options'); break; }
    opts[i % 3].click(); answered++;
    if (!d.querySelector('.verdict')) { fail(lang + ': no feedback after click ' + (i + 1) + ' (' + (d.getElementById('toast') || {}).textContent + ')'); break; }
    d.querySelector('#next-btn').click();
  }
  await new Promise((r) => setTimeout(r, 50));
  if (errors.length) fail(lang + ': page errors ' + errors.join(' | '));
  const toast = (d.getElementById('toast') || {}).textContent; if (toast) fail(lang + ': toast shown: ' + toast);
  if (!Object.keys(writes).some((k) => k.startsWith('data/users/u1/q-'))) fail(lang + ': no progress written');
  Object.keys(writes).filter((k) => k.startsWith('data/users/u1/q-')).forEach((k) => {
    if (![0, 1, 2].includes(writes[k].lastPos)) fail(lang + ': ' + k + ' did not store the position of the correct answer (lastPos)');
  });
  console.log(lang, withSavedProgress ? '(saved progress)' : '(new user)', 'answered', answered, 'writes', Object.keys(writes).length);
}
async function syncTest() {
  const dom = new JSDOM(fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, ''), { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', 'en');
  const writes = {}; const old = JSON.parse(JSON.stringify(bank));
  old[0].text.tr.stem = 'OLD TEXT'; old[1].status = 'retired'; old[1].text.en.stem = 'OLD TEXT 2'; old.pop(); // one changed, one changed and retired, one missing
  const rev = (v) => Array.isArray(v) ? v.map(rev) : (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().reverse().map((k) => [k, rev(v[k])])) : v);
  const docs = (list) => list.map((q) => ({ id: q.id, data: () => deepFreeze(rev(JSON.parse(JSON.stringify(q)))) }));
  const db = { collection: (p) => ({ get: () => Promise.resolve({ docs: p === 'questions' ? docs(old) : [] }) }),
    doc: (p) => ({ get: () => Promise.resolve({ exists: false, data: () => ({}) }), set: (d) => { writes[p] = d; return Promise.resolve(); }, delete: () => Promise.resolve() }) };
  w.claude = { use: (k) => Promise.resolve(k === 'db' ? db : { id: () => 'e1', canEdit: () => true, can: () => true }) };
  w.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(bank) });
  for (const f of ['engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 500));
  const d = w.document; const tab = [...d.querySelectorAll('button.tab')].pop(); tab.click();
  d.getElementById('seed-btn').click(); await new Promise((r) => setTimeout(r, 300));
  const k0 = 'questions/' + bank[0].id, k1 = 'questions/' + bank[1].id, kl = 'questions/' + bank[bank.length - 1].id;
  if (!writes[k0] || writes[k0].text.tr.stem === 'OLD TEXT') fail('sync: changed text not rewritten');
  if (!writes[k1] || writes[k1].status !== 'retired' || writes[k1].text.en.stem === 'OLD TEXT 2') fail('sync: status must stay, text must update');
  if (!writes[kl]) fail('sync: missing question not added');
  const qw = Object.keys(writes).filter((k) => k.startsWith('questions/'));
  if (qw.length !== 3) fail('sync: expected 3 question writes, got ' + qw.length);
  console.log('sync test question writes', qw.length);
}
async function improvementTest() {
  // a topic with wrong answers: answering its weak concept correctly in a weak round must raise the topic percentage
  const dom = new JSDOM(fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, ''), { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', 'en');
  const ids = bank.filter((q) => q.topic === 'settings' && q.status !== 'retired' && q.concept === 'settings.policy').map((q) => q.id);
  const first = ids[0];
  const docs = (list) => list.map(([id, data]) => ({ id, data: () => deepFreeze(JSON.parse(JSON.stringify(data))) }));
  const user = [['prefs', { shard: 'abc', share: false }],
    ['q-' + first, { box: 1, due: 0, hist: ['wrong', 'wrong'], tries: 2, right: 0, lastDay: '2026-12-01' }],
    ['c-settings_policy', { last: ['wrong', 'wrong'] }]];
  const collections = { questions: bank.map((q) => [q.id, q]), flags: [], 'data/users/u1': user };
  const db = { collection: (p) => ({ get: () => Promise.resolve({ docs: docs(collections[p] || []) }) }),
    doc: () => ({ get: () => Promise.resolve({ exists: false, data: () => ({}) }), set: () => Promise.resolve(), delete: () => Promise.resolve() }) };
  w.claude = { use: (k) => Promise.resolve(k === 'db' ? db : { id: () => 'u1', canEdit: () => false, can: () => true }) };
  w.fetch = () => Promise.reject(new Error('no bundle'));
  for (const f of ['engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 500));
  const d = w.document;
  const stat = () => { const b = [...d.querySelectorAll('button.topic')].find((x) => /Settings/i.test(x.textContent)); const m = b && b.textContent.match(/(\d+)% right/); return m ? +m[1] : null; };
  const before = stat();
  const weakBtn = [...d.querySelectorAll('button.btn')].find((b) => /weak areas \(/i.test(b.textContent) && !b.disabled);
  if (!weakBtn) { fail('improve: weak round button missing; buttons: ' + [...d.querySelectorAll('button')].map((b) => b.textContent.trim().slice(0, 30)).join(' / ')); return; }
  weakBtn.click();
  let n = 0;
  for (let i = 0; i < 20; i++) {
    const stem = d.querySelector('.stem'); if (!stem) break;
    const q = bank.find((x) => x.text.en.stem === stem.textContent); if (!q) { fail('improve: unknown question'); return; }
    const right = [...d.querySelectorAll('.opts button')].find((b) => b.querySelector('.opt-text').textContent === q.text.en.options[0]);
    right.click(); n++;
    const nx = d.querySelector('#next-btn'); if (!nx) break; nx.click();
  }
  const done = [...d.querySelectorAll('button')].find((b) => /home|back/i.test(b.textContent)); if (done) done.click();
  const after = stat();
  const label = [...d.querySelectorAll('button.btn')].map((b) => b.textContent).join('|');
  if (!/Weak areas cleared/.test(label)) fail('improve: after clearing the weak concept the button should say it is cleared; buttons: ' + label);
  // another level where nothing was ever answered must not say "cleared"
  const master = [...d.querySelectorAll('button.chip')].find((b) => /^Master$/.test(b.textContent.trim())); master.click();
  const label2 = [...d.querySelectorAll('button.btn')].map((b) => b.textContent).join('|');
  if (/cleared/.test(label2) || !/Weak areas found \(0\)/.test(label2)) fail('improve: untouched level must say "Weak areas found (0)"; buttons: ' + label2);
  console.log('improve test: weak round length', n, ', settings accuracy', before, '->', after);
  if (n < 1 || n > 3) fail('improve: weak round should have 1-3 questions, had ' + n);
  if (!(after > before)) fail('improve: accuracy did not rise (' + before + ' -> ' + after + ')');
}
(async () => {
  await syncTest();
  await improvementTest();
  for (const lang of ['en', 'tr', 'nl']) for (const saved of [false, true]) await play(lang, saved);
  console.log(failures ? failures + ' FAILED' : 'app tests passed');
  process.exit(failures ? 1 : 0);
})();
