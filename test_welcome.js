/* Welcome, measured-pace and weak-button gates (2026-12-18 founder rulings). One predicate (E.roundDone) hides the whole progress block
 * until a round's worth of answers exists; the time-left / "at your pace" claim needs ROUND_SIZE TIMED answers (E.paceSec). */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep;
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
const served = bank.filter((q) => q.status === 'live' || q.status === 'reviewed');
const KEY = 'lp:db:data/users/local/';
const seenKeys = (n, wrong) => Object.fromEntries(served.slice(0, n).map((q) => [KEY + 'q-' + q.id, JSON.stringify({ box: 1, due: 0, hist: [wrong ? 'wrong' : 'right'], tries: 1, right: wrong ? 0 : 1, lastDay: '2026-12-15' })]));
async function visit(lang, keys) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', lang);
  Object.entries(keys || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
  w.fetch = () => Promise.resolve({ json: () => bank });
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await new Promise((r) => setTimeout(r, 300));
  return { w, d: w.document };
}
const prefs = (secN) => ({ [KEY + 'prefs']: JSON.stringify({ secTotal: secN * 90, secN }) });
const has = (d, sel) => !!d.querySelector(sel);
(async () => {
  const E = require('./engine.js');
  const I = new JSDOM('<p></p>', { runScripts: 'outside-only' }).window; I.eval(fs.readFileSync(DIR + 'i18n.js', 'utf8'));
  for (const lang of ['en', 'tr', 'nl']) {
    const t = I.I18N.make(lang);
    for (const k of ['home.welcome', 'home.welcomeSub', 'home.welcomeMixed', 'mixed.count', 'karne.retry', 'stats.privacyShort', 'stats.privacyMore']) if (t(k) === k) fail(lang + ': missing ' + k);
    if (/ilk turu|first round|eerste ronde/i.test(t('community.empty', { min: 20 }))) fail(lang + ': community.empty must not tell people to open the first round (wrong after round one)');
    if (t('home.weakNone') !== 'home.weakNone') fail(lang + ': home.weakNone must be deleted');
    // 0 answers: welcome only, number from ROUND_SIZE, no minutes, no bar, no mastered line, no hint
    let { d } = await visit(lang);
    const big = d.querySelector('.hero .big').textContent;
    const tot = (big.match(/\d+/) || [])[0]; if (!tot || big !== t('home.welcome', { total: tot })) fail(lang + ': welcome headline missing: ' + big);
    if (!d.querySelector('.hero-stat .sub').textContent.includes(String(E.ROUND_SIZE))) fail(lang + ': welcome sub must carry ROUND_SIZE');
    for (const sel of ['.bar', '.hero-meta', '.hero-hint']) if (has(d, sel)) fail(lang + ': ' + sel + ' must be hidden before a round (0 answers)');
    if (/\bmin\b|\bdk\b/.test(d.querySelector('.hero').textContent)) fail(lang + ': no minutes claim in the first-visit hero');
    if (d.querySelectorAll('.hero-actions .btn').length !== 1) fail(lang + ': first visit shows only the start button (no weak button)');
    // 7 timed answers, nothing stored per question: still hidden. 8: shown, with time-left.
    ({ d } = await visit(lang, prefs(7)));
    if (has(d, '.bar') || has(d, '.hero-meta')) fail(lang + ': 7 answers must still show the welcome only');
    ({ d } = await visit(lang, prefs(8)));
    if (!has(d, '.bar') || !has(d, '.hero-meta') || !has(d, '.hero-hint')) fail(lang + ': 8 timed answers must show bar, meta and hint');
    if (!d.querySelector('.hero-meta').textContent.includes(t('home.timeLeft', { min: 0 }).split('0')[0].trim().slice(0, 6))) fail(lang + ': 8 timed answers must show the time-left claim');
    // migrated user: stored progress on 8+ questions but secN 3: progress shows (not sent back to welcome) but NO pace claim
    ({ d } = await visit(lang, Object.assign({}, prefs(3), seenKeys(9, false))));
    if (!has(d, '.bar') || !has(d, '.hero-meta')) fail(lang + ': migrated user with history must not see the welcome');
    if (/\u00b7/.test(d.querySelector('.hero-meta').textContent) || (t('home.timeLeft', { min: 99 }).split('99')[0].length > 3 && d.querySelector('.hero-meta').textContent.includes(t('home.timeLeft', { min: 99 }).split('99')[0].slice(0, 8)))) fail(lang + ': pace claim shown with secN 3: ' + d.querySelector('.hero-meta').textContent);
    // mixed chooser: count only until 8 timed answers (no hours, no minutes, no pace words); hours + measured minutes after
    for (const [n, claim] of [[0, false], [7, false], [8, true]]) {
      ({ d } = await visit(lang, prefs(n)));
      [...d.querySelectorAll('button.chip')].pop().click();
      const txt = [...d.querySelectorAll('.grid .topic')].map((e) => e.textContent).join('|');
      const paceWords = { en: /your pace/, tr: /senin hızınla/, nl: /jouw tempo/ }[lang];
      const hourWords = { en: /hour/, tr: /saat/, nl: /uur/ }[lang];
      if (paceWords.test(txt) !== claim || hourWords.test(txt) !== claim) fail(lang + ': mixed chooser hours/pace claim at secN ' + n + ' should be ' + claim + ': ' + txt);
      if (lang === 'en' && claim && !/2 hours/.test(txt)) fail('en: plural "2 hours" expected: ' + txt);
      if (lang === 'en' && /2 hour(?!s)/.test(txt)) fail('en: "2 hour"');
      if (!claim && !new RegExp(t('mixed.count', { n: '\\d+' })).test(txt)) fail(lang + ': unmeasured chooser must show the question count: ' + txt);
      if (d.querySelector('.hero-actions')) fail(lang + ': mixed level with nothing to retry must render no empty .hero-actions band');
    }
    // weak button: absent at zero, present after a miss
    ({ d } = await visit(lang, Object.assign({}, prefs(8), seenKeys(9, false))));
    if (has(d, '.hero-actions .btn:not(.primary)')) fail(lang + ': no weak button when nothing was ever missed');
    // topic facts: one unbreakable unit per comma-separated fact
    const tf = [...d.querySelectorAll('.grid .topic span')].find((e) => e.querySelector('.nw'));
    if (!tf || tf.querySelectorAll('.nw').length < 2 || tf.textContent !== tf.textContent.replace(/\s+/g, ' ')) fail(lang + ': topic card facts must be two .nw units');
  }
  // privacy wording is true: 'wrong' includes skipped / don't know, in the short and the long text
  for (const lang of ['en', 'tr', 'nl']) {
    const t = I.I18N.make(lang), re = { en: /skipped/, tr: /boş bırakılan/, nl: /overgeslagen/ }[lang];
    if (!re.test(t('stats.privacyShort')) || !re.test(t('stats.privacy'))) fail(lang + ': privacy texts must say skipped answers count as wrong');
    if (/ IP (adresi|address)|vraag-id|IP-adres|No IP address/.test(t('stats.privacyShort'))) fail(lang + ': privacy short line has a breakable IP/id pair');
  }
  // one wording for the wrong counter in all three languages (skipped and blank answers count as wrong)
  {
    const want = { en: /wrong or skipped/, tr: /yanlış veya boş bırakılan/, nl: /foute? of overgeslagen/ };
    for (const lang of ['en', 'tr', 'nl']) {
      const t = I.I18N.make(lang);
      for (const k of ['stats.hardestDesc', 'stats.privacyShort']) if (!want[lang].test(t(k, { min: 5 }))) fail(lang + ': ' + k + ' must say "' + want[lang].source + '": ' + t(k, { min: 5 }));
      if (/geçilen/.test(t('stats.hardestDesc', { min: 5 }))) fail('tr: hardestDesc still says geçilen');
    }
  }
  // karne: single-variant concept row button is live and says "Try it again"
  const q = bank.find((x) => served.includes(x) && served.filter((y) => y.concept === x.concept).length === 1);
  const { d } = await visit('en', { [KEY + 'q-' + q.id]: JSON.stringify({ box: 0, due: 0, hist: ['wrong'], tries: 1, right: 0, lastDay: '2026-12-15' }) });
  d.querySelectorAll('.tab')[1].click();
  const rb = [...d.querySelectorAll('.teamgrid .btn.small')];
  if (!rb.length || rb.some((b) => b.disabled)) fail('karne: row buttons must not be disabled');
  if (!rb.some((b) => b.textContent === 'Try it again')) fail('karne: single-variant row must say Try it again: ' + rb.map((b) => b.textContent));
  // karne meta line: items are .sep-joined spans (CSS stacks them on narrow screens), never a plain ' · ' string
  const sub = d.querySelector('.teamrow .sub');
  if (!sub || sub.querySelectorAll('.sep').length !== 3 || sub.textContent.split(' \u00b7 ').length !== 4) fail('karne: .sub must hold 4 items joined by 3 .sep spans: ' + (sub && sub.innerHTML));
  // karne concept title takes part in the line-break glue (last words never alone)
  if (!d.querySelector('.teamrow strong .nw') && /\S+ \S+/.test(d.querySelector('.teamrow strong').textContent)) fail('karne: concept title must get a .nw tail glue');
  rb[0].click();
  const stem = d.querySelector('.stem'); if (!stem || stem.textContent !== q.text.en.stem) fail('karne: Try it again must re-ask the missed question');
  console.log(failures ? failures + ' FAILED' : 'welcome tests passed'); process.exit(failures ? 1 : 0);
})();
