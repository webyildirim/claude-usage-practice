/* "Check my project": a button after answering copies a read-only prompt for Claude Code. Run: npm test. */
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const DIR = __dirname + path.sep; const E = require('./engine.js'); const I = require('./i18n.js');
const bank = JSON.parse(fs.readFileSync(DIR + 'questions.json', 'utf8'));
const html = fs.readFileSync(DIR + 'index.html', 'utf8').replace(/<script src[^>]*><\/script>/g, '');
let failures = 0; const fail = (m) => { failures++; console.log('FAIL', m); };
const check = (c, m) => { if (!c) fail(m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { printsSecrets } = require('./scripts/secret-lint.js');
const SECRET_BAD = { test: printsSecrets };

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
  if (o.level) { const chip = [...w.document.querySelectorAll('.chip')].find((c) => c.textContent === I.make(lang)('level.' + o.level)); if (chip) chip.click(); }
  return { w, d: w.document, copied, errors, external };
}
const currentQ = (d, b) => (b || bank).find((x) => Object.values(x.text).some((l) => l.stem === d.querySelector('.stem').textContent));


const tEnT = I.make('en');
function expectedEn(q) { // the English prompt the English button must copy
  if (q.check && q.check.en) return q.check.en;
  const tk = 'topic.' + q.topic, ck = 'concept.' + q.concept;
  return E.checkPrompt(tEnT, q, { lang: 'en', topic: tEnT(tk) === tk ? q.topic : tEnT(tk), concept: tEnT(ck) === ck ? (q.conceptTitle || q.concept) : tEnT(ck), fact: q.text.en.why['abc'.indexOf(q.correct)] });
}
const served = bank.filter((q) => q.status !== 'retired' && q.status !== 'draft');
function variantBank(kind) { // deterministic: no test depends on which question Math.random draws
  const b = JSON.parse(JSON.stringify(served));
  b.forEach((q) => { delete q.check; if (kind === 'override') q.check = { en: 'OVERRIDE EN ' + q.docUrl + ' never print secret values', tr: 'OVERRIDE TR ' + q.docUrl + ' gizli değerleri asla yazdırma' }; });
  return b;
}
const TURKISH = /[çşğıöüÇŞĞİÖÜ]| ve /;

(async () => {
  // engine: generic prompt content, override, truncation, language
  const q0 = Object.assign({}, served[0], { check: undefined }); // a served question with the generic template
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

  for (const variant of ['generic', 'override']) for (const lang of ['en', 'tr', 'nl']) {
    const vb = variantBank(variant); const tag = variant + '/' + lang;
    // button only after answering
    let v = await visit(lang, { clipboard: 'ok', bank: vb });
    v.d.querySelector('button.btn.primary').click();
    check(!v.d.getElementById('check-btn'), tag + ': check button must not show before answering');
    check(!v.d.getElementById('check-text'), tag + ': prompt text must not show before answering');
    v.d.querySelectorAll('.opts button')[0].click();
    const btn = v.d.getElementById('check-btn');
    // Layout guard (live bug 2026-12-17: the tool shared the .check checkbox-label class, a flex row, and was squeezed into one line)
    const card = v.d.getElementById('check-card');
    check(card && !card.closest('.check') && !v.d.querySelector('.check #check-btn'), lang + ': tool must be its own card, never inside a .check row');
    check(card && v.d.getElementById('check-title') && v.d.getElementById('check-title').textContent === I.make(lang)('check.title'), lang + ': tool card needs its title');
    const docsLink = v.d.querySelector('p.source');
    check(!docsLink || (card && (card.compareDocumentPosition(docsLink) & 4)), lang + ': tool card must come before the docs link');
    const primary = card && card.querySelector('.tool-actions .btn.primary');
    check(primary && primary.id === (lang === 'en' ? 'check-btn' : 'check-en-btn'), lang + ': primary action must be ' + (lang === 'en' ? 'the prompt copy' : 'the recommended English copy'));
    check(btn && btn.textContent === I.make(lang)('check.btn'), tag + ': check button must show after answering');
    const q = currentQ(v.d, vb);
    // clipboard gets the prompt, with the docUrl and the read-only instruction, in the UI language
    btn.click(); await wait(20);
    check(v.copied.length === 1, tag + ': clipboard must be called once, got ' + v.copied.length);
    const p = v.copied[0] || '';
    check(p.includes(q.docUrl), tag + ': copied prompt must contain the docUrl');
    check(/Do not edit|Pas niets aan|düzenleme/.test(p) || (q.check && q.check[lang]), tag + ': copied prompt must carry the read-only instruction');
    check(/Task|Opdracht|Görev|Read-only|Alleen lezen|Salt okunur/.test(p) || (q.check && q.check[lang]), tag + ': copied prompt language/shape');
    check(v.d.getElementById('check-hint').textContent === I.make(lang)('check.copied'), tag + ': visible hint after copy');
    check(v.d.getElementById('check-text').textContent === p, tag + ': visible prompt must equal the copied prompt');
    check(!v.d.getElementById('check-prompt').open, tag + ': prompt block stays collapsed when copy worked');
    // English recommendation: shown outside English, with a one-click English prompt
    const enBtn = v.d.getElementById('check-en-btn');
    if (lang === 'en') check(!enBtn && !v.d.getElementById('check-en-note'), 'en: no English recommendation in English');
    else {
      check(v.d.getElementById('check-en-note') && /CLAUDE\.md/.test(v.d.getElementById('check-en-note').textContent), tag + ': English recommendation note missing');
      check(enBtn, tag + ': English prompt button missing');
      const srcs = [...v.d.querySelectorAll('#check-en-note a')].map((x) => x.href);
      check(srcs.length === 2 && srcs.every((u) => u.startsWith('https://platform.claude.com/docs/')), tag + ': English note must cite the two Anthropic pages, got ' + srcs.join(' '));
      if (enBtn) {
        enBtn.click(); await wait(20); const pe = v.copied[1] || '';
        check(pe === expectedEn(q), tag + ': English button must copy exactly the expected English prompt, got: ' + pe.slice(0, 120));
        check(!/[çşğıöüÇŞĞİÖÜ]| ve | en /.test(pe) || variant === 'override', tag + ': English prompt must contain no Turkish or Dutch');
        const hint = v.d.getElementById('check-hint');
        check(hint.textContent === I.make(lang)('check.copiedEn') && hint.textContent !== I.make(lang)('check.copied'), tag + ': English copy must announce its own status text, got: ' + hint.textContent);
        // N2: a repeat copy clears the live region first so a screen reader announces it again
        const recs = []; const rec = new v.w.MutationObserver((l) => recs.push(...l)); rec.observe(hint, { childList: true, characterData: true, subtree: true });
        enBtn.click(); await wait(20); rec.disconnect();
        const iClear = recs.findIndex((r) => r.removedNodes.length && !r.addedNodes.length), iSet = recs.findIndex((r) => r.addedNodes.length);
        check(iClear >= 0 && iSet > iClear, tag + ': repeat copy must clear then set the status text');
        // N4
        for (const a of v.d.querySelectorAll('#check-en-note a')) check(/noopener/.test(a.rel) && /noreferrer/.test(a.rel), tag + ': external link needs rel noopener noreferrer, got ' + a.rel);
      }
    }
    check(!v.errors.length, tag + ': page errors ' + v.errors.join(' | '));
    check(!v.external.length, tag + ': external requests ' + v.external.join(', '));
    // fallback: no clipboard API, and a rejecting clipboard
    for (const mode of ['none', 'reject']) {
      v = await visit(lang, { clipboard: mode, bank: vb });
      v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
      v.d.getElementById('check-btn').click(); await wait(20);
      check(v.d.getElementById('check-prompt').open, tag + '/' + mode + ': fallback prompt block must be open');
      check(v.d.getElementById('check-hint').textContent === I.make(lang)('check.failed'), tag + '/' + mode + ': fallback hint');
      check(v.d.getElementById('check-text').textContent.includes(currentQ(v.d, vb).docUrl), tag + '/' + mode + ': fallback text must hold the prompt');
      check(!v.errors.length, tag + '/' + mode + ': page errors ' + v.errors.join(' | '));
    }
  }
  // override used in the page
  const ob = JSON.parse(JSON.stringify(bank)).filter((q) => q.status !== 'retired' && q.status !== 'draft');
  ob.forEach((q) => { q.check = { en: 'OVERRIDE ' + q.docUrl + ' never print secret values' }; });
  const v = await visit('en', { clipboard: 'ok', bank: ob });
  v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
  v.d.getElementById('check-btn').click(); await wait(20);
  check(/^OVERRIDE /.test(v.copied[0] || ''), 'page must copy the per-question override when present');

  // F1/N1: at newbie and master level (concepts without an English dictionary key) the English prompt contains no UI-language text
  for (const level of ['newbie', 'master']) {
    const lb = variantBank('generic').filter((q) => q.level === level && tEnT('concept.' + q.concept) === 'concept.' + q.concept);
    check(lb.length >= 3 && lb.every((q) => q.conceptTitle), level + ': need questions whose concept has no English dictionary key');
    for (const lang of ['tr', 'nl']) {
      const v = await visit(lang, { clipboard: 'ok', bank: lb.concat(variantBank('generic').filter((q) => q.level === 'driver').slice(0, 3)), level });
      v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
      const q1 = currentQ(v.d, lb); const eb = v.d.getElementById('check-en-btn'); check(q1 && eb, level + '/' + lang + ': English button missing'); if (!eb) continue;
      eb.click(); await wait(20); const pe = v.copied[0] || '';
      check(pe === expectedEn(q1), level + '/' + lang + ': English prompt must equal the engine output with English titles, got: ' + pe.slice(0, 160));
      check(!TURKISH.test(pe) && (q1.text[lang].conceptTitle === q1.conceptTitle || !pe.includes(q1.text[lang].conceptTitle || '@@')), level + '/' + lang + ': English prompt leaks UI-language text: ' + pe.slice(0, 160));
      check(pe.includes(q1.conceptTitle), level + '/' + lang + ': English prompt must carry the English concept title');
    }
  }
  // F3 + N3: when the English copy fails the visible block holds the English prompt, is focused and selected
  for (const mode of ['reject', 'none']) {
    const fb = variantBank('generic');
    const v = await visit('tr', { clipboard: mode, bank: fb });
    v.d.querySelector('button.btn.primary').click(); v.d.querySelectorAll('.opts button')[0].click();
    const q2 = currentQ(v.d, fb);
    v.d.getElementById('check-en-btn').click(); await wait(20);
    const pre = v.d.getElementById('check-text');
    check(pre.textContent === expectedEn(q2), 'tr/' + mode + ': failed English copy must show the English prompt, got: ' + pre.textContent.slice(0, 100));
    check(v.d.getElementById('check-prompt').open && v.d.getElementById('check-hint').textContent === I.make('tr')('check.failed'), 'tr/' + mode + ': failure hint and open block');
    check(pre.getAttribute('tabindex') === '-1' && v.d.activeElement === pre, 'tr/' + mode + ': failure must focus the prompt block, active: ' + (v.d.activeElement && v.d.activeElement.id));
    const sel = v.w.getSelection && v.w.getSelection(); check(sel && sel.toString().includes('Task: inspect'), 'tr/' + mode + ': failure must select the prompt text');
    v.d.getElementById('check-btn').click(); await wait(20);
    check(pre.textContent.includes('Görev'), 'tr/' + mode + ': the main button failure shows the Turkish prompt again');
  }
  // N6: secret lint rejects instructions to print secrets in en, tr, nl and accepts the sanctioned wording
  for (const bad of ['Print the secrets you find.', 'Show every token in .env.', 'Gizli değerleri yazdır.', 'Parolaları göster.', 'Toon de geheime waarden.', 'Print de wachtwoorden en tokens.'])
    check(printsSecrets(bad), 'secret lint must reject: ' + bad);
  for (const good of ['Never print secret values: if you see one, give only the file and line.', 'Gizli değerleri asla yazdırma: görürsen yalnızca dosya ve satırı belirt.', 'Toon nooit geheime waarden: geef alleen bestand en regel.', 'Show key names only.', 'Do not print secrets.'])
    check(!printsSecrets(good), 'secret lint must accept: ' + good);
  // N5: the English-recommendation source links are listed by the link checker
  const lk = require('child_process').spawnSync('node', ['scripts/check-links.js', '--list'], { cwd: DIR, encoding: 'utf8' });
  check(lk.status === 0 && /about-claude\/pricing/.test(lk.stdout) && /multilingual-support/.test(lk.stdout), 'check-links --list must include the two English-source pages');

  if (failures) { console.log(failures + ' failure(s)'); process.exit(1); }
  console.log('check-my-project tests passed');
})();
