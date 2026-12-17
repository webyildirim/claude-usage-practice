/* "Check my project": a button after answering copies a read-only prompt for Claude Code. Run: npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep; const E = require('./engine.js'); const I = require('./i18n.js');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const check = (c, m) => { if (!c) fail(m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SECRET_BAD = /(print|show|echo|reveal|output)\s+(the\s+)?(secret|token|password|key)s?\b(?!\s+values?:)/i;

async function visit(lang, o) {
  o = o || {};
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('lp-lang', lang);
  const copied = [];
  if (o.clipboard === 'ok') Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: (s) => { copied.push(s); return Promise.resolve(); } } });
  if (o.clipboard === 'reject') Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } });
  const errors = []; const external = []; w.addEventListener('error', (e) => errors.push(e.message));
  w.fetch = (u) => { if (u !== 'questions.json') external.push(u); return Promise.resolve({ ok: true, json: () => Promise.resolve(o.bank || bank) }); };
  for (const f of ['localdb.js', 'engine.js', 'i18n.js', 'app.js']) w.eval(fs.readFileSync(DIR + f, 'utf8'));
  await wait(400);
  return { w, d: w.document, copied, errors, external };
}
const currentQ = (d) => bank.find((x) => Object.values(x.text).some((l) => l.stem === d.querySelector('.stem').textContent));

(async () => {
  // engine: generic prompt content, override, truncation, language
  const q0 = bank.find((q) => !q.check);
  for (const lang of I.LANGS) {
    const t = I.make(lang);
    const p = E.checkPrompt(t, q0, { lang, topic: 'Topic', concept: 'Concept', fact: 'FACT TEXT' });
    check(p.includes(q0.docUrl), lang + ': prompt must contain the docUrl');
    check(p.includes('FACT TEXT') && p.includes('Topic') && p.includes('Concept'), lang + ': prompt must carry topic, concept and the explanation');
    check(p.length < 1000, lang + ': prompt too long (' + p.length + ')');
    check(!/\{\w+\}/.test(p), lang + ': unfilled placeholder in prompt');
    check(/file:line|bestand:regel|dosya:satır/.test(p), lang + ': prompt must ask for file:line findings');
    check(!SECRET_BAD.test(p), lang + ': prompt must not ask to print secrets');
    check(/never print secret|nooit geheime|asla yazdırma/i.test(p), lang + ': prompt must forbid printing secrets');
    check(/Do not edit|Pas niets aan|düzenleme/.test(p), lang + ': prompt must be read-only until approval');
    const long = E.checkPrompt(t, q0, { lang, topic: 'T', concept: 'C', fact: 'word '.repeat(400) });
    check(long.length < 1000, lang + ': long fact must be truncated, got ' + long.length);
  }
  const en = E.checkPrompt(I.make('en'), q0, { lang: 'en', topic: 'T', concept: 'C', fact: 'F' }), tr = E.checkPrompt(I.make('tr'), q0, { lang: 'tr', topic: 'T', concept: 'C', fact: 'F' });
  check(en !== tr && /Görev/.test(tr) && /Task/.test(en), 'prompt language must follow the UI language');
  const withOverride = Object.assign({}, q0, { check: { en: 'OVERRIDE EN ' + q0.docUrl } });
  check(E.checkPrompt(I.make('en'), withOverride, { lang: 'en', topic: 'T', concept: 'C', fact: 'F' }) === 'OVERRIDE EN ' + q0.docUrl, 'override must be used when present');
  check(E.checkPrompt(I.make('tr'), withOverride, { lang: 'tr', topic: 'T', concept: 'C', fact: 'F' }).includes('Görev'), 'missing override language falls back to the generic prompt');
  for (const q of bank.filter((x) => x.check)) for (const [l, p] of Object.entries(q.check)) {
    check(p.length < 1000 && p.includes(q.docUrl) && !SECRET_BAD.test(p), q.id + '.' + l + ': override must be short, cite the docUrl and not print secrets');
  }

  for (const lang of ['en', 'tr', 'nl']) {
    // button only after answering
    let v = await visit(lang, { clipboard: 'ok' });
    v.d.querySelector('button.btn.primary').click();
    check(!v.d.getElementById('check-btn'), lang + ': check button must not show before answering');
    check(!v.d.getElementById('check-text'), lang + ': prompt text must not show before answering');
    v.d.querySelectorAll('.opts button')[0].click();
    const btn = v.d.getElementById('check-btn');
    check(btn && btn.textContent === I.make(lang)('check.btn'), lang + ': check button must show after answering');
    const q = currentQ(v.d);
    // clipboard gets the prompt, with the docUrl and the read-only instruction, in the UI language
    btn.click(); await wait(20);
    check(v.copied.length === 1, lang + ': clipboard must be called once, got ' + v.copied.length);
    const p = v.copied[0] || '';
    check(p.includes(q.docUrl), lang + ': copied prompt must contain the docUrl');
    check(/Do not edit|Pas niets aan|düzenleme/.test(p) || (q.check && q.check[lang]), lang + ': copied prompt must carry the read-only instruction');
    check(/Task|Opdracht|Görev|Read-only|Alleen lezen|Salt okunur/.test(p), lang + ': copied prompt language/shape');
    check(v.d.getElementById('check-hint').textContent === I.make(lang)('check.copied'), lang + ': visible hint after copy');
    check(v.d.getElementById('check-text').textContent === p, lang + ': visible prompt must equal the copied prompt');
    check(!v.d.getElementById('check-prompt').open, lang + ': prompt block stays collapsed when copy worked');
    // English recommendation: shown outside English, with a one-click English prompt
    const enBtn = v.d.getElementById('check-en-btn');
    if (lang === 'en') check(!enBtn && !v.d.getElementById('check-en-note'), 'en: no English recommendation in English');
    else {
      check(v.d.getElementById('check-en-note') && /CLAUDE\.md/.test(v.d.getElementById('check-en-note').textContent), lang + ': English recommendation note missing');
      check(enBtn, lang + ': English prompt button missing');
      const srcs = [...v.d.querySelectorAll('#check-en-note a')].map((x) => x.href);
      check(srcs.length === 2 && srcs.every((u) => u.startsWith('https://platform.claude.com/docs/')), lang + ': English note must cite the two Anthropic pages, got ' + srcs.join(' '));
      if (enBtn) { enBtn.click(); await wait(20); const pe = v.copied[1] || '';
        check(/Task: inspect/.test(pe) && pe.includes(q.docUrl) && /Do not edit/.test(pe), lang + ': English button must copy the English prompt'); }
    }
    check(!v.errors.length, lang + ': page errors ' + v.errors.join(' | '));
    check(!v.external.length, lang + ': external requests ' + v.external.join(', '));
    // fallback: no clipboard API, and a rejecting clipboard
    for (const mode of ['none', 'reject']) {
      v = await visit(lang, { clipboard: mode });
      v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
      v.d.getElementById('check-btn').click(); await wait(20);
      check(v.d.getElementById('check-prompt').open, lang + '/' + mode + ': fallback prompt block must be open');
      check(v.d.getElementById('check-hint').textContent === I.make(lang)('check.failed'), lang + '/' + mode + ': fallback hint');
      check(v.d.getElementById('check-text').textContent.includes(currentQ(v.d).docUrl), lang + '/' + mode + ': fallback text must hold the prompt');
      check(!v.errors.length, lang + '/' + mode + ': page errors ' + v.errors.join(' | '));
    }
  }
  // override used in the page
  const ob = JSON.parse(JSON.stringify(bank)).filter((q) => q.status !== 'retired' && q.status !== 'draft');
  ob.forEach((q) => { q.check = { en: 'OVERRIDE ' + q.docUrl + ' never print secret values' }; });
  const v = await visit('en', { clipboard: 'ok', bank: ob });
  v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
  v.d.getElementById('check-btn').click(); await wait(20);
  check(/^OVERRIDE /.test(v.copied[0] || ''), 'page must copy the per-question override when present');

  if (failures) { console.log(failures + ' failure(s)'); process.exit(1); }
  console.log('check-my-project tests passed');
})();
