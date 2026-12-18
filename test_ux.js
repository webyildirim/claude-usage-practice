/* UX layout tests (2026-12-17 pass): answer feedback order, sticky next bar, header preferences disclosure, tap targets,
 * topic grid, hardest rows, first-visit mastery hint, singular karne label, machine-translation notice.
 * jsdom has no layout, so structure is checked in the DOM and the CSS rules are checked in index.html's text. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep;
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const rawHtml = fs.readFileSync(DIR + 'index.html', 'utf8');
const html = rawHtml.replace(/<script src[^>]*><\/script>/g, '');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));

async function visit(lang, o) {
  o = o || {};
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', lang);
  Object.entries(o.keys || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
  w.__mq = [];
  if (o.narrow != null) w.matchMedia = (q) => ({ matches: /min-width:\s*640px/.test(q) ? !o.narrow : false, media: q, addEventListener(_t, fn) { w.__mq.push(fn); }, removeEventListener() {} });
  if (o.stats) w.LP_STATS_URL = '/api';
  w.fetch = (u) => {
    if (/\/stats$/.test(u)) return Promise.resolve({ ok: true, json: () => Promise.resolve({ questions: bank.slice(0, 12).map((q, i) => ({ id: q.id, answered: 30 + i, wrong: 5 + i })) }) });
    if (/\/a$/.test(u)) return Promise.resolve({});
    return Promise.resolve({ json: () => bank });
  };
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 400));
  return { w, d: w.document };
}
async function rotateCheck() {
  // review FIX 2026-12-17: render narrow (closed), then widen without a re-render: the disclosure must open
  const { w, d } = await visit('en', { narrow: true });
  const det = d.querySelector('details.prefs');
  if (!det || det.open) return 'rotate: precondition (closed on narrow) not met';
  w.__mq.forEach((fn) => fn({ matches: true }));
  return d.querySelector('details.prefs').open ? null : 'rotate: Appearance stays closed after widening (skin and theme unreachable)';
}
const PREFS = 'lp:db:data/users/local/prefs';
const experienced = { [PREFS]: JSON.stringify({ secTotal: 720, secN: 8 }) }; // one full round of timed answers: hero progress shows
const before = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & 4)); // a precedes b
const mobileBlock = (() => { const m = rawHtml.match(/\/\* mobile tap targets \*\/\s*@media \(max-width: 640px\) \{([\s\S]*?)\n\}/); return m ? m[1] : ''; })();

/* glueTails (lone-word class fix) must keep the text intact: spaces survive even inside links that the mobile CSS makes flex boxes,
 * textContent is unchanged by the wrapper spans, and the middle-dot separator travels with the word after it. */
async function glueCheck() {
  const out = [];
  for (const lang of ['en', 'tr']) {
    const { w, d } = await visit(lang, { stats: true });
    const st = d.createElement('style'); st.textContent = '.link, .source a { display: inline-flex; align-items: center; }'; d.head.appendChild(st); // the <= 640px rule, jsdom ignores media queries
    d.getElementById('hardest-btn').click();
    const root = d.getElementById('app');
    if (!root.querySelector('.nw')) out.push(lang + ': glueTails produced no .nw span on the hardest view');
    root.querySelectorAll('.nw').forEach((nw) => {
      const par = nw.parentElement;
      if (/flex|grid/.test(w.getComputedStyle(par).display)) out.push(lang + ': .nw is a direct flex/grid item (space before it is swallowed): ' + par.textContent.slice(0, 50));
    });
    // empty text nodes: none left behind by the wrapper
    const tw = d.createTreeWalker(root, 4); let n;
    while ((n = tw.nextNode())) if (n.parentElement.closest('.nw, p, li') && n.data === '') { out.push(lang + ': empty text node left behind'); break; }
    // textContent is unchanged by unwrapping: every .nw replaced by its own text gives the same string
    const before = root.textContent; root.querySelectorAll('.nw').forEach((nw) => nw.replaceWith(d.createTextNode(nw.textContent)));
    if (root.textContent !== before) out.push(lang + ': textContent changed by unwrapping .nw');
  }
  // separators: a .sep span (textContent keeps " · "), and CSS that stacks the items on narrow screens
  const { d: hd } = await visit('en', { stats: true, keys: experienced });
  const tot = hd.getElementById('community-totals');
  if (!tot || !tot.querySelector('.sep') || !/ \u00b7 /.test(tot.textContent)) out.push('en: community totals need a .sep span and keep " · " in the text');
  const hm = hd.querySelector('.hero-meta');
  if (!hm || !hm.querySelector('.sep') || !/\S \u00b7 \S/.test(hm.textContent)) out.push('en: hero stats need a .sep span and keep " · " in the text');
  if (!/@media \(max-width: 800px\) \{ \.sep \{[^}]*display: block/.test(rawHtml)) out.push('css: .sep must become a block (line break) at <= 800px');
  if (!/@media \(min-width: 521px\) and \(max-width: 800px\) \{ \.teamrow \.sub \.sep \{[^}]*display: inline/.test(rawHtml)) out.push('css: the karne meta line must stay inline between 521 and 800px (stacked it left a tablet card 186 px tall with 600 px empty)');
  return out;
}

async function main() {
  for (const m of await glueCheck()) fail(m);
  { const r = await rotateCheck(); if (r) fail(r); }
  for (const lang of ['en', 'tr', 'nl']) {
    const { d } = await visit(lang, { keys: experienced });
    if (!/\S\s\u00b7\s\S/.test(d.querySelector('.hero-meta').textContent)) fail(lang + ': hero stats need a real separator between mastered and time left (text reads run together): ' + d.querySelector('.hero-meta').textContent);
    d.querySelector('.hero .btn.primary').click();
    d.querySelectorAll('.opts button')[0].click();
    if (!before(d.querySelector('.verdict'), d.querySelector('.opts'))) fail(lang + ': the verdict must come before the options so it is visible without scrolling');
    const nb = d.getElementById('next-btn');
    if (!nb || !nb.parentElement.classList.contains('nextbar')) fail(lang + ': #next-btn must sit in a .nextbar (sticky bar)');
    const tags = d.querySelectorAll('.opt .opt-tag');
    if (!tags.length) fail(lang + ': answer tags (correct / your answer) must be their own .opt-tag element');
    d.querySelectorAll('.opt-why').forEach((el) => { if (/^[a-zà-ÿ]+,\s/.test(el.textContent) && /(correct|doğru|goed)/i.test(el.textContent.slice(0, 12))) fail(lang + ': tag text is glued into the explanation: ' + el.textContent.slice(0, 30)); });
    if (before(d.getElementById('check-card'), nb) === false) fail(lang + ': the check card must stay above the next bar');
  }
  if (!/\.nextbar\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/.test(rawHtml)) fail('css: .nextbar must be position: sticky; bottom: 0');

  // header: language always visible, skin + theme in a disclosure that is closed on narrow screens, open on wide ones
  for (const narrow of [true, false]) {
    const { d } = await visit('en', { narrow });
    const det = d.querySelector('details.prefs');
    if (!det) { fail('header: details.prefs missing (narrow=' + narrow + ')'); continue; }
    if (det.open === narrow) fail('header: details.prefs open=' + det.open + ' but narrow=' + narrow);
    if (!det.querySelector('[aria-label="Theme"]') || !det.querySelector('[aria-label="Style"]')) fail('header: skin and theme must live inside details.prefs');
    if (det.querySelector('[aria-label="Language"]') || !d.querySelector('.top [aria-label="Language"]')) fail('header: the language switch must stay outside the disclosure');
    if (narrow) {
      det.open = true; det.dispatchEvent(new d.defaultView.Event('toggle'));
      [...det.querySelectorAll('.seg-btn')].find((b) => /dark/i.test(b.textContent)).click();
      if (!d.querySelector('details.prefs').open) fail('header: choosing a theme must not close the disclosure');
    }
  }
  if (!/summary[^{]*\{[^}]*display:\s*none/.test(rawHtml.split('@media (min-width: 640px)')[1] || '')) fail('css: the prefs summary must be hidden on wide screens');

  // first visit: only the welcome until a full round; see test_welcome.js for the pace/progress gates
  {
    const { d } = await visit('en');
    if (/Mastered means/.test(d.body.textContent)) fail('home: the mastery explanation must not show before a round is done');
  }

  // karne singular
  {
    const q = bank.find((x) => bank.filter((y) => y.concept === x.concept).length === 1);
    const keys = { ['lp:db:data/users/local/q-' + q.id]: JSON.stringify({ box: 0, due: 0, hist: ['wrong'], tries: 1, right: 0, lastDay: '2026-12-15' }) };
    for (const [lang, re] of [['en', /\b1 questions\b/], ['nl', /\b1 vragen\b/]]) {
      const { d } = await visit(lang, { keys });
      d.querySelectorAll('.tab')[1].click();
      const txt = d.querySelector('.teamgrid') ? d.querySelector('.teamgrid').textContent : '';
      if (!txt) fail(lang + ': karne seed produced no rows'); else if (re.test(txt)) fail(lang + ': karne says "1 questions" (plural for one)');
    }
  }

  // topic cards: singular for one question
  for (const [lang, re] of [['en', /(^|\D)1 questions/], ['nl', /(^|\D)1 vragen/]]) {
    const { d } = await visit(lang);
    if (re.test(d.querySelector('.grid').textContent)) fail(lang + ': a topic card says "1 questions" (plural for one)');
  }

  // hardest rows: the stats and the improve link are their own meta row, not inline after the stem
  {
    const { d } = await visit('en', { stats: true });
    await new Promise((r) => setTimeout(r, 300));
    d.getElementById('hardest-btn').click();
    const li = d.querySelector('ol.weaklist li');
    if (!li || !li.querySelector('.hq-meta') || !li.querySelector('.hq-meta a') || !/missed/.test(li.querySelector('.hq-meta').textContent)) fail('hardest: each row needs a .hq-meta row with the miss rate and the improve link');
  }

  // machine-translation notice must not point at a button the static site does not have
  const I = new JSDOM('<p></p>', { runScripts: 'outside-only' }).window; I.eval(fs.readFileSync(DIR + 'i18n.js', 'utf8'));
  for (const l of ['en', 'tr', 'nl']) {
    const t = I.I18N.make(l);
    if (/Report\b|Bildir\b|Bildir'|Melden\b/.test(t('round.machine'))) fail(l + ': round.machine names a Report button that the static site does not show: ' + t('round.machine'));
    if (t('karne.variantsOne') === 'karne.variantsOne') fail(l + ': karne.variantsOne missing');
  }

  // CSS: tap targets and topic grid on small screens
  if (!mobileBlock) fail('css: "/* mobile tap targets */ @media (max-width: 640px)" block missing');
  for (const sel of ['.chip', '.link', '.seg-btn', '.btn.small', '.tool summary', '.source a']) {
    const re = new RegExp(sel.replace(/\./g, '\\.') + '[^{]*\\{[^}]*min-height:\\s*44px');
    if (!re.test(mobileBlock)) fail('css: ' + sel + ' needs min-height: 44px on small screens');
  }
  if (!/@media \(max-width: 520px\)[^{]*\{[^}]*\.grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/.test(rawHtml)) fail('css: .grid must be two columns at <= 520px');

  if (failures) { console.log(failures + ' failure(s)'); process.exit(1); }
  console.log('ux tests passed');
}
main();
