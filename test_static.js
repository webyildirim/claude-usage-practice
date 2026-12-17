/* Static site test: the real index.html scripts with localdb.js and no network except questions.json.
 * Checks: no team tab, no report button, progress is written to localStorage, and a second visit restores it.
 * Run: npm ci, then npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep;
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');

async function visit(lang, storedKeys) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', lang);
  Object.entries(storedKeys || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
  const errors = []; w.addEventListener('error', (e) => errors.push(e.message));
  const external = []; w.fetch = (u) => { if (u !== 'questions.json') external.push(u); return Promise.resolve({ json: () => JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8')) }); };
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 400));
  return { w, d: w.document, errors, external };
}
async function main() {
  for (const lang of ['en', 'tr', 'nl']) {
    const { w, d, errors, external } = await visit(lang);
    const tabs = [...d.querySelectorAll('.tab')].length;
    if (tabs !== 2) fail(lang + ': expected 2 tabs (overview, report card), got ' + tabs);
    if (d.querySelector('link[rel=stylesheet]')) fail(lang + ': external stylesheet found, the site must not make external requests');
    d.querySelector('button.btn.primary').click();
    let reportButtons = 0;
    for (let i = 0; i < 8; i++) {
      const opts = d.querySelectorAll('.opts button'); if (opts.length !== 3) { fail(lang + ': question ' + i + ' has ' + opts.length + ' options'); break; }
      opts[i % 3].click();
      if (!d.querySelector('.verdict')) { fail(lang + ': no feedback after click ' + (i + 1)); break; }
      reportButtons += d.querySelectorAll('.actions button.link').length;
      d.querySelector('#next-btn').click();
    }
    await new Promise((r) => setTimeout(r, 50));
    if (reportButtons) fail(lang + ': report button is shown in the static site');
    if (errors.length) fail(lang + ': page errors ' + errors.join(' | '));
    if (external.length) fail(lang + ': unexpected requests ' + external.join(', '));
    const keys = {}; for (let k = 0; k < w.localStorage.length; k++) { const key = w.localStorage.key(k); if (key.startsWith('lp:db:')) keys[key] = w.localStorage.getItem(key); }
    const qKeys = Object.keys(keys).filter((k) => k.startsWith('lp:db:data/users/local/q-'));
    if (!qKeys.length) fail(lang + ': no progress stored in localStorage');
    if (!keys['lp:db:data/users/local/prefs']) fail(lang + ': prefs not stored');
    const second = await visit(lang, keys);
    if (second.errors.length) fail(lang + ': second visit errors ' + second.errors.join(' | '));
    if (second.d.querySelector('.banner.warn')) fail(lang + ': second visit shows the unsaved warning');
    console.log(lang, 'answered 8, stored', qKeys.length, 'question states, second visit ok');
  }
  if (failures) { console.log(failures + ' failure(s)'); process.exit(1); }
  console.log('static site tests passed');
}
main();
