#!/usr/bin/env node
/* WCAG contrast of every skin/theme combination, read from the CSS in index.html. Only the warm skin is gated (the classic skin keeps its original values; its known misses are printed). Exits 1 when a warm text pair is under 4.5 or a
 * non-text pair under 3. Usage: node scripts/contrast.js [--print] */
const fs = require('fs'); const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function vars(block) { const o = {}; block.replace(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g, (m, k, v) => { o[k] = v; }); return o; }
function blockAfter(sel) { const i = css.indexOf(sel); if (i < 0) throw new Error('selector not found: ' + sel); return css.slice(i, css.indexOf('}', i)); }
const classicLight = vars(blockAfter(':root {')), classicDark = vars(blockAfter(':root[data-theme="dark"] {'));
const warmBase = vars(blockAfter(':root[data-skin="warm"] {'));
const warmLight = Object.assign({}, classicLight, warmBase);
/* Warm dark is what the page really uses: both dark blocks (auto-dark in the media query, and explicit data-theme=dark) map --x: var(--dk-x).
 * Each block is resolved against the --dk-* values and the two results must be identical, so neither can drift unseen. */
function resolveDark(block) {
  const o = Object.assign({}, classicDark);
  block.replace(/--([\w-]+):\s*var\(--dk-([\w-]+)\)/g, (m, k, dk) => { if (!warmBase['dk-' + dk]) throw new Error('--dk-' + dk + ' is not defined'); o[k] = warmBase['dk-' + dk]; });
  return o;
}
const warmDarkAuto = resolveDark(blockAfter(':root[data-skin="warm"]:not([data-theme="light"])')), warmDark = resolveDark(blockAfter(':root[data-skin="warm"][data-theme="dark"]'));
const driftKeys = Object.keys(warmDark).filter((k) => warmDark[k] !== warmDarkAuto[k]);
if (driftKeys.length) { console.log('warm auto-dark and explicit dark differ for: ' + driftKeys.join(', ')); process.exit(1); }
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// [label, foreground var, background var, minimum]
const PAIRS = [['text on page', 'ink', 'bg', 4.5], ['text on surface', 'ink', 'surface', 4.5], ['muted on page', 'muted', 'bg', 4.5], ['muted on surface', 'muted', 'surface', 4.5],
  ['button text on accent', 'accent-ink', 'accent', 4.5], ['accent text/link on page', 'accent', 'bg', 4.5], ['accent text on surface', 'accent', 'surface', 4.5],
  ['right verdict', 'ok', 'ok-bg', 4.5], ['wrong verdict', 'bad', 'bad-bg', 4.5], ['highlight text on surface', 'warm', 'surface', 4.5], ['highlight text on page', 'warm', 'bg', 4.5],
  ['accent vs line (non-text)', 'accent', 'line', 3]];
const SETS = { 'warm light': warmLight, 'warm dark': warmDark, 'classic light': classicLight, 'classic dark': classicDark };
const rows = []; let bad = 0;
for (const [name, v] of Object.entries(SETS)) for (const [label, f, b, min] of PAIRS) {
  const r = ratio(v[f], v[b]); const ok = r >= min; if (!ok && name.startsWith('warm')) bad++;
  rows.push({ set: name, label, fg: v[f], bg: v[b], ratio: Math.round(r * 100) / 100, min, ok });
}
if (process.argv.includes('--print')) rows.forEach((r) => console.log((r.ok ? 'ok  ' : r.set.startsWith('warm') ? 'LOW ' : 'low (classic, unchanged) ') + r.set.padEnd(14) + r.label.padEnd(28) + r.fg + ' on ' + r.bg + '  ' + r.ratio + ' (min ' + r.min + ')'));
module.exports = { rows };
if (require.main === module) { if (bad) { console.log(bad + ' pair(s) under the WCAG AA minimum'); process.exit(1); } console.log('contrast ok: ' + rows.length + ' pairs'); }
