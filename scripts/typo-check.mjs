// Typography gate. Renders the main screens in en/tr/nl at 4 widths, light and dark, in headless Chrome (CDP, no npm dependency,
// Node 22 global WebSocket/fetch) against a local server with a stub /api/stats, and fails on:
//   widow    last rendered line of a text block (p, li, h*, .note, button, ...) holds a single word, block has 3+ words
//   wrap     a short heading (<= 40 chars) wraps at >= 1024 px
//   btnwrap  a 2-word button label wraps onto two lines
//   spaceloss a .nw helper span is a direct flex/grid item (a space before it would be swallowed)
//   dangling a middle-dot separator ends a line; leading: it starts a line (at <= 800 px CSS stacks the items instead)
//   overflow horizontal overflow of the page
//   stub     (only when avoidable: the previous line's last word would fit on the last line within the box) a prose block of 2 or more lines whose last line is shorter than 50% of its longest line (35% for blocks of 7+ lines, where text-wrap: balance does nothing) (a few words dangling; the widow rule only sees one word)
//   shortline a prose block of 3 or more lines with a NON-last line under TYPO_SHORTLINE (default 0.45) of its longest line (a short penultimate line; the stub rule only sees the last line). Not enforced unless TYPO_SHORTLINE_GATE=1 (measure-only, reported as a count)
//   rhythm   inside a card (.tool, .hero, .report) the gap between consecutive blocks is not on the spacing scale (8/16/24 px, 1 px tolerance),
//            or a block does not start at the card's content left edge
//   oneline  #community-empty (the empty-state sentence) must be a single line at >= 801 px
//   btnheight the buttons of one action row (.tool-actions, .hero-actions, .actions) have unequal heights
//   emptyblock an action row (.hero-actions, .tool-actions, .actions) with no visible child
//   nwbreak  a .nw (nowrap) helper that still broke across lines (a text-wrap rule on its own selector overrides white-space: nowrap)
// Env TYPO_SHOTS=dir saves a PNG of every home, hardest, karne and walk-q5/a5 screen. TYPO_DUMP=file writes every card's block positions (left, gap) as JSON, for the layout audit.
// Usage: node scripts/typo-check.mjs [filter]   (filter is a substring of "lang-theme-width", e.g. tr-dark-1280)
// Env: CHROME=/path/to/chrome. Never point this at the live site; it serves the working tree itself.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANDIDATES = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
const CHROME = CANDIDATES.find(p => fs.existsSync(p));
if (!CHROME) { console.error('typo-check: no Chrome found; set CHROME=/path/to/chrome'); process.exit(2); }

const Q = JSON.parse(fs.readFileSync(path.join(ROOT, 'questions.json')));
const ids = Q.map(q => q.id);
let mode = 'rich';
function stats() {
  if (mode === 'low') return ids.slice(0, 3).map((id, i) => ({ id, answered: 2 + i, wrong: 1 }));
  if (mode === 'empty') return [];
  return ids.slice(0, 15).map((id, i) => ({ id, answered: 20 + (i * 37 % 61), wrong: Math.round((20 + (i * 37 % 61)) * (0.15 + ((i * 13) % 10) / 14)) }));
}
const server = http.createServer((req, res) => {
  if (req.url === '/api/stats') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ questions: stats() })); return; }
  if (req.url.startsWith('/api/a')) { res.end('{}'); return; }
  let p = req.url.split('?')[0]; if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end(); return; }
  let b = fs.readFileSync(f);
  if (p === '/index.html') b = Buffer.from(b.toString().replace('<script src="localdb.js">', '<script>window.LP_STATS_URL=\'/api\'</script><script src="localdb.js">'));
  res.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }[path.extname(f)] || 'text/plain');
  res.end(b);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const DP = 9500 + (PORT % 400);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'typo-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--mute-audio', '--remote-debugging-port=' + DP, '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function shutdown() {
  const gone = new Promise(r => chrome.once('exit', r));
  try { chrome.kill(); await Promise.race([gone, sleep(3000)]); } catch (e) { /* already gone */ }
  server.close();
  try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* temp dir, best effort */ }
}
for (let i = 0; ; i++) { try { await (await fetch(`http://127.0.0.1:${DP}/json/version`)).json(); break; } catch (e) { if (i > 60) { await shutdown(); console.error('typo-check: Chrome did not start'); process.exit(2); } await sleep(200); } }

// Runs inside the page. Returns findings for the current screen.
const MEASURE = `(() => {
  const out = [];
  const SCALE = [8, 16, 24], STUB = ${process.env.TYPO_STUB || 0.5}, STUB_LONG = ${process.env.TYPO_STUB_LONG || 0.35}, SHORTLINE = ${process.env.TYPO_SHORTLINE || 0.45}, DUMP = ${!!process.env.TYPO_DUMP};
  const W = window.innerWidth;
  const sel = el => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; else if (el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\\s+/).join('.'); return s; };
  const SKIP = 'pre,code,script,style,svg,.dots,.toast';
  const blocks = new Map();
  const walker = document.createTreeWalker(document.getElementById('app') || document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    if (!n.textContent.trim()) continue;
    let el = n.parentElement;
    if (!el || el.closest(SKIP) || el.closest('details:not([open]) > :not(summary)')) continue;
    while (el && getComputedStyle(el).display === 'inline') el = el.parentElement;
    if (!el || !el.getClientRects().length) continue;
    if (!blocks.has(el)) blocks.set(el, []);
    blocks.get(el).push(n);
  }
  const HEAD = el => /^H[1-6]$/.test(el.tagName) || el.matches('.big,.brand-name,.tool-title');
  for (const [el, nodes] of blocks) {
    const words = [], seps = [];
    for (const n of nodes) {
      const re = /\\S+/g; let m;
      while ((m = re.exec(n.textContent))) {
        if (!/[\\p{L}\\p{N}]/u.test(m[0])) {
          if (m[0] === '\u00b7' && getComputedStyle(n.parentElement).fontSize !== '0px') { const rr = document.createRange(); rr.setStart(n, m.index); rr.setEnd(n, m.index + 1); const q = rr.getClientRects(); if (q.length) seps.push({ y: q[0].top, idx: words.length, prev: words[words.length - 1] }); }
          continue;
        }
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const rects = r.getClientRects(); if (!rects.length) continue;
        words.push({ w: m[0], top: Math.round(rects[0].top / 4), y: rects[0].top, l: rects[0].left, r: rects[rects.length - 1].right });
      }
    }
    if (!words.length) continue;
    for (const sp of seps) { if (sp.prev && Math.abs(sp.prev.y - sp.y) >= 6) out.push({ kind: 'leading', sel: sel(el), text: words.map(x => x.w).join(' ').slice(0, 90) });
      const nx = words[sp.idx]; if (nx && Math.abs(nx.y - sp.y) >= 6) out.push({ kind: 'dangling', sel: sel(el), text: words.map(x => x.w).join(' ').slice(0, 90) }); }
    const text = words.map(x => x.w).join(' ');
    const lines = []; // group by vertical position (words on one line share a top within a few px)
    for (const x of words) { const l = lines.find(l => Math.abs(l.y - x.y) < 6); if (l) { l.n++; l.t += ' ' + x.w; l.l = Math.min(l.l, x.l); l.r = Math.max(l.r, x.r); } else lines.push({ y: x.y, n: 1, t: x.w, l: x.l, r: x.r }); }
    lines.sort((a, b) => a.y - b.y);
    if (words.length >= 3 && lines.length > 1 && lines[lines.length - 1].n === 1) out.push({ kind: 'widow', sel: sel(el), text: text.slice(0, 90), last: lines[lines.length - 1].t, prev: lines[lines.length - 2].t });
    if (lines.length >= 2 && lines[lines.length - 1].n > 1 && !(el.tagName === 'BUTTON' || el.matches('.btn,.chip,.seg-btn,.tab,.pill')) && !nodes.every(n => n.parentElement.closest('.nw'))) { /* a block made only of author-glued units (topic card facts) can break only between them */
      const wd = lines.map(l => l.r - l.l), last = wd[wd.length - 1], longest = Math.max(...wd);
      /* a stub is only a finding when it was avoidable: pulling the last word of the previous line down must fit the box */
      const cs0 = getComputedStyle(el), boxW = el.clientWidth - parseFloat(cs0.paddingLeft) - parseFloat(cs0.paddingRight), pl = words.filter(x => Math.abs(x.y - lines[lines.length - 2].y) < 6), pw = pl.length ? pl[pl.length - 1].r - pl[pl.length - 1].l : 0, avoidable = last + pw + 6 <= boxW;
      if (avoidable && last < (lines.length <= 6 ? STUB : STUB_LONG) * longest) out.push({ kind: 'stub', sel: sel(el), text: text.slice(0, 90), last: lines[lines.length - 1].t, prev: Math.round(100 * last / longest) + '% of the longest line' });
    }
    if (lines.length >= 3 && !(W <= 800 && el.querySelector('.sep')) /* stacked on purpose: one item per line */ && !(el.tagName === 'BUTTON' || el.matches('.btn,.chip,.seg-btn,.tab,.pill')) && !nodes.every(n => n.parentElement.closest('.nw'))) {
      const wd = lines.map(l => l.r - l.l), longest = Math.max(...wd), bad = wd.slice(0, -1).findIndex(x => x < SHORTLINE * longest);
      if (bad >= 0) out.push({ kind: 'shortline', sel: sel(el), text: text.slice(0, 90), last: lines[bad].t, prev: Math.round(100 * wd[bad] / longest) + '% of the longest line (line ' + (bad + 1) + ' of ' + lines.length + ')' });
    }
    if (W >= 801 && el.id === 'community-empty' && lines.length > 1) out.push({ kind: 'oneline', sel: sel(el), text: text.slice(0, 90), last: lines[lines.length - 1].t, prev: lines.length + ' lines' });
    if (words.length === 2 && lines.length > 1 && (el.tagName === 'BUTTON' || el.matches('.btn,.chip,.seg-btn,.tab'))) out.push({ kind: 'btnwrap', sel: sel(el), text });
    if (W >= 1024 && HEAD(el) && text.length <= 40 && lines.length > 1) out.push({ kind: 'wrap', sel: sel(el), text });
  }
  for (const row of document.querySelectorAll('#app .tool-actions, #app .hero-actions, #app .actions')) {
    const hs = [...row.querySelectorAll(':scope > .btn')].filter(b => b.getClientRects().length).map(b => Math.round(b.getBoundingClientRect().height));
    if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 1) out.push({ kind: 'btnheight', sel: sel(row), text: 'button heights ' + hs.join(' / ') + ' px' });
  }
  for (const row of document.querySelectorAll('#app .tool-actions, #app .hero-actions, #app .actions')) {
    if (![...row.children].some(c => c.getClientRects().length)) out.push({ kind: 'emptyblock', sel: sel(row), text: 'action row with nothing in it (empty bordered band)' });
  }
  for (const nw of document.querySelectorAll('#app .nw')) {
    if (nw.getClientRects().length > 1) out.push({ kind: 'nwbreak', sel: sel(nw.parentElement) + ' > .nw', text: nw.textContent.slice(0, 60) });
  }
  // card rhythm: consecutive blocks sit on the spacing scale and share the card's content left edge
  const rows = [];
  for (const card of document.querySelectorAll('#app .tool, #app .hero, #app .report')) {
    const cs = getComputedStyle(card), cr = card.getBoundingClientRect(), left = cr.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const kids = [...card.children].filter(k => k.getClientRects().length && getComputedStyle(k).position !== 'sticky');
    kids.forEach((k, i) => {
      const r = k.getBoundingClientRect(), gap = i ? Math.round((r.top - kids[i - 1].getBoundingClientRect().bottom) * 10) / 10 : null;
      rows.push({ card: sel(card), block: sel(k), left: Math.round((r.left - left) * 10) / 10, gap });
      if (Math.abs(r.left - left) > 1) out.push({ kind: 'rhythm', sel: sel(k), text: 'left edge off by ' + Math.round((r.left - left) * 10) / 10 + ' px in ' + sel(card) });
      if (gap !== null && !SCALE.some(g => Math.abs(gap - g) <= 1)) out.push({ kind: 'rhythm', sel: sel(k), text: 'gap ' + gap + ' px above it in ' + sel(card) + ' is not on the 8/16/24 scale' });
    });
  }
  const ce = document.getElementById('community-empty');
  if (ce) { const rg = document.createRange(); rg.selectNodeContents(ce); rows.push({ card: 'community-empty', block: 'widest line px / box px', left: Math.round(Math.max(...[...rg.getClientRects()].map(r => r.width))), gap: Math.round(ce.getBoundingClientRect().width) }); }
  if (DUMP) out.push({ kind: 'dump', rows });
  // a nowrap helper span that is a direct flex/grid item has swallowed the space before it ("officialAnthropic docs")
  for (const nw of document.querySelectorAll('#app .nw')) {
    if (/flex|grid/.test(getComputedStyle(nw.parentElement).display)) out.push({ kind: 'spaceloss', sel: sel(nw.parentElement), text: nw.parentElement.textContent.trim().slice(0, 90) });
  }
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) { const cw = document.documentElement.clientWidth, wide = [...document.querySelectorAll('#app *')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > cw + 0.5 && !e.closest('svg')).slice(0, 2).map(e => sel(e) + ' "' + e.textContent.trim().slice(0, 40) + '"'); out.push({ kind: 'overflow', sel: 'html', text: document.documentElement.scrollWidth + ' > ' + cw + (wide.length ? ' by ' + wide.join(', ') : '') }); }
  return out;
})()`;

async function open(lang, theme, w, seed) {
  const t = await (await fetch(`http://127.0.0.1:${DP}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const pend = {};
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; } };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  for (const d of ['Runtime', 'Page']) await send(d + '.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{let a=${seed};Math.random=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}})();try{if(!sessionStorage.getItem('init')){localStorage.clear();sessionStorage.setItem('init','1');}localStorage.setItem('lp-lang','${lang}');localStorage.setItem('lp-theme','${theme}');}catch(e){}` });
  const ev = async ex => (await send('Runtime.evaluate', { expression: ex, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const close = async () => { ws.close(); await fetch(`http://127.0.0.1:${DP}/json/close/` + t.id); };
  return { send, ev, close };
}

const WIDTHS = (process.env.TYPO_WIDTHS || '1600,1280,801,768,520,390,360').split(',').map(Number); // 320 is known not clean, see README
// Question order is random in the app, so each run is seeded (reproducible). Seed 1 covers every width; the other seeds add other question
// samples at the narrow widths (<= 390 px), where wraps are tightest. TYPO_SEEDS=1,2,3 by default.
const SEEDS = (process.env.TYPO_SEEDS || '1,2,3').split(',').map(Number);
const findings = [], dump = []; let screens = 0;
async function session(lang, theme, w, seed) {
  const { send, ev, close } = await open(lang, theme, w, seed);
  const measure = async screen => { screens++; if (process.env.TYPO_SHOTS && /^home|hardest|karne|walk-q5|walk-a5/.test(screen)) { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(process.env.TYPO_SHOTS, `${screen}-${lang}-${theme}-${w}.png`), Buffer.from(r.result.data, 'base64')); } for (const f of (await ev(MEASURE)) || []) { if (f.kind === 'dump') dump.push({ screen, lang, theme, w, rows: f.rows }); else findings.push({ screen, lang, theme, w, seed, ...f }); } };
  const nav = async () => { await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(1500); };
  const answer = kind => ev(`(async()=>{
    if(${JSON.stringify(kind)}==='dk'){document.querySelector('button.btn.ghost').click();return 'dk'}
    const Q=await (await fetch('questions.json')).json();
    const stem=document.getElementById('q-stem').textContent, lang=document.documentElement.lang;
    const q=Q.find(q=>[q.text.en,q.text[lang]].some(x=>x&&x.stem===stem));
    const tx=[q.text[lang],q.text.en].find(x=>x&&x.stem===stem), ci='abc'.indexOf(q.correct);
    const btns=[...document.querySelectorAll('.opt')], isC=b=>b.querySelector('.opt-text').textContent===tx.options[ci];
    (${JSON.stringify(kind)}==='right'?btns.find(isC):btns.find(b=>!isC(b))).click();return 'ok'})()`);
  const next = async () => { await ev(`document.getElementById('next-btn').click()`); await sleep(250); };
  for (const m of ['low', 'empty', 'rich']) { mode = m; await nav(); await measure('home-' + m); }
  // states the plain first-visit home never shows: mixed level (no misses, before and after a measured round) and a cleared weak area
  const store = (key, val) => ev(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(val))})`);
  const mixed = () => ev(`[...document.querySelectorAll('button.chip')].pop().click()`);
  mode = 'rich'; await mixed(); await sleep(300); await measure('home-mixed-new');
  await store('lp:db:data/users/local/prefs', { secTotal: 720, secN: 8 }); await nav(); await mixed(); await sleep(300); await measure('home-mixed-8');
  const qid = await ev(`fetch('questions.json').then(r => r.json()).then(Q => Q.find(q => q.status === 'live' || q.status === 'reviewed').id)`);
  await store('lp:db:data/users/local/q-' + qid, { box: 1, due: 0, hist: ['wrong', 'right'], tries: 2, right: 1, lastDay: '2026-12-15' });
  await nav(); await measure('home-cleared');
  await ev(`localStorage.removeItem('lp:db:data/users/local/prefs'); localStorage.removeItem('lp:db:data/users/local/q-' + ${JSON.stringify(qid)})`); await nav();
  await ev(`document.querySelector('.hero .btn.primary').click()`); await sleep(350);
  await measure('round-question');
  await answer('right'); await sleep(350); await measure('round-answered');
  await ev(`document.querySelector('#check-prompt summary').click()`); await sleep(200); await measure('check-card');
  await next(); await answer('wrong'); await sleep(300); await measure('round-wrong');
  await next(); await answer('dk'); await sleep(300);
  for (let k = 0; k < 5; k++) { await next(); await answer(k % 2 ? 'wrong' : 'right'); await sleep(200); }
  await next(); await sleep(300); await measure('results');
  await ev(`[...document.querySelectorAll('.btn.ghost')].pop().click()`); await sleep(400); await measure('home-after-round');
  await ev(`document.getElementById('hardest-btn').click()`); await sleep(400); await measure('hardest');
  // mistake card (karne): concepts with 1, 2, 3, 4 and 6 variants, two wrong answers each, some weak and some recovered
  await ev(`localStorage.clear()`);
  await ev(`(async () => {
    const Q = await (await fetch('questions.json')).json(), by = {};
    Q.filter(q => q.status === 'reviewed' || q.status === 'live').forEach(q => (by[q.concept] = by[q.concept] || []).push(q));
    const seenN = {}; let i = 0;
    for (const [c, qs] of Object.entries(by)) {
      seenN[qs.length] = (seenN[qs.length] || 0) + 1; if (seenN[qs.length] > 3) continue;
      localStorage.setItem('lp:db:data/users/local/q-' + qs[0].id, JSON.stringify({ box: 0, due: 0, hist: ['wrong', 'wrong'], tries: 2, right: 0, lastDay: '2026-12-15' }));
      localStorage.setItem('lp:db:data/users/local/c-' + c.replace(/[^A-Za-z0-9_-]/g, '_'), JSON.stringify({ last: [i++ % 2 ? 'right' : 'wrong'] }));
    }
  })()`);
  await nav(); await ev(`document.querySelectorAll('.tab')[1].click()`); await sleep(400); await measure('karne');
  // every question of one round, in the question and in the answered state
  await ev(`localStorage.clear()`); await nav();
  await ev(`document.querySelector('.hero .btn.primary').click()`); await sleep(350);
  for (let k = 0; k < 8; k++) { await measure('walk-q' + k); await answer(k % 3 === 2 ? 'wrong' : 'right'); await sleep(250); await measure('walk-a' + k); if (k < 7) await next(); }
  await close();
}


const only = process.argv[2];
try {
  for (const seed of SEEDS) for (const lang of ['en', 'tr', 'nl']) for (const theme of ['light', 'dark']) for (const w of WIDTHS) {
    if (seed !== SEEDS[0] && w > 390) continue;
    if (only && !`${lang}-${theme}-${w}`.includes(only)) continue;
    let timer;
    const guard = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`typo-check: session ${lang}-${theme}-${w} seed ${seed} hung for 150 s`)), 150000); });
    try { await Promise.race([session(lang, theme, w, seed), guard]); } finally { clearTimeout(timer); }
  }
} finally { await shutdown(); }

if (process.env.TYPO_DUMP) fs.writeFileSync(process.env.TYPO_DUMP, JSON.stringify(dump));
const seen = new Set(); let n = 0, short = 0;
for (const f of findings) {
  const k = [f.screen, f.lang, f.theme, f.w, f.kind, f.sel, f.text].join('|');
  if (seen.has(k)) continue; seen.add(k);
  if (f.kind === 'shortline') { short++; if (!process.env.TYPO_SHORTLINE_GATE) { if (process.env.TYPO_SHORTLINE_LIST) console.log('SHORTLINE(measure-only) ' + [f.screen, f.lang, f.theme, f.w, f.sel, JSON.stringify(f.text), f.prev].join(' ')); continue; } }
  n++;
  console.log(`${f.kind.toUpperCase().padEnd(8)} seed=${f.seed} screen=${f.screen} lang=${f.lang} theme=${f.theme} width=${f.w} selector=${f.sel} text="${f.text}"${f.last ? ` lastline="${f.last}" before="${f.prev}"` : ''}`);
}
console.log(`typo-check: ${screens} screens measured, ${n} finding(s)` + (process.env.TYPO_SHORTLINE_GATE ? '' : `, shortline measure-only: ${short} distinct`));
process.exit(n ? 1 : 0);
