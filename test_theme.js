/* Skins: warm is the default, classic stays selectable and is remembered, classic values are untouched,
 * warm passes WCAG AA, and the page still makes no external request. Run: npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const DIR = __dirname + path.sep;
const raw = fs.readFileSync(DIR + 'index.html', 'utf8');
const html = raw.replace(/<script src[^>]*><\/script>/g, '');
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function visit(stored, runInline) {
  const dom = new JSDOM(runInline ? raw.replace(/<script src[^>]*><\/script>/g, '') : html, { runScripts: runInline ? 'dangerously' : 'outside-only', url: 'https://x.test/', pretendToBeVisual: true,
    beforeParse(w) { Object.entries(stored || {}).forEach(([k, v]) => w.localStorage.setItem(k, v)); } });
  const w = dom.window; const external = [];
  w.fetch = (u) => { if (u !== 'questions.json') external.push(u); return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'))) }); };
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await wait(300); return { w, d: w.document, external };
}
(async () => {
  const skin = (v) => v.d.documentElement.getAttribute('data-skin');
  let v = await visit({});
  if (skin(v) !== 'warm') fail('default skin must be warm, got ' + skin(v));
  const labels = [...v.d.querySelectorAll('.seg-btn')].map((b) => b.textContent);
  if (!labels.includes('Warm') || !labels.includes('Classic')) fail('skin picker missing: ' + labels);
  [...v.d.querySelectorAll('.seg-btn')].find((b) => b.textContent === 'Classic').click();
  if (skin(v) !== 'classic') fail('classic not applied');
  if (v.w.localStorage.getItem('lp-skin') !== 'classic') fail('skin choice not persisted');
  if (v.d.querySelector('.seg-btn[aria-pressed="true"]') === null) fail('no pressed state');
  v = await visit({ 'lp-skin': 'classic' });
  if (skin(v) !== 'classic') fail('saved classic not restored on the next visit, got ' + skin(v));
  v = await visit({ 'lp-skin': 'bogus' });
  if (skin(v) !== 'warm') fail('an unknown saved skin must fall back to warm, got ' + skin(v));
  v = await visit({ 'lp-skin': 'classic' }, true);
  if (skin(v) !== 'classic') fail('head script must apply the saved skin before first paint');
  if (v.external.length) fail('external requests: ' + v.external);
  // classic values unchanged (the original indigo look)
  const classic = ['--bg: #f6f7fa', '--accent: #3f51d6', '--ink: #1b1f2a', '--line: #dde1ea', '--bg: #0f1218; --surface: #181c25', '--accent: #8c9bff'];
  classic.forEach((c) => { if (!raw.includes(c)) fail('classic value changed or removed: ' + c); });
  // no webfont, no external stylesheet, no image/logo asset in the css
  if (/@font-face|@import|url\(|<link[^>]+stylesheet/i.test(raw)) fail('css must not load fonts, imports or images');
  // contrast gate
  try { execFileSync('node', [DIR + 'scripts/contrast.js'], { stdio: 'pipe' }); } catch (e) { fail('warm skin fails WCAG AA: ' + e.stdout); }
  console.log(failures ? failures + ' FAILED' : 'theme tests passed');
  process.exit(failures ? 1 : 0);
})();
