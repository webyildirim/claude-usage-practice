/* Checks questions.json against the contribution rules. Run: node scripts/validate.js */
const fs = require('fs'); const path = require('path');
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'questions.json'), 'utf8'));
const LEVELS = ['newbie', 'driver', 'master'];
const STATUSES = ['live', 'reviewed', 'draft', 'retired'];
const LANGS = ['en', 'tr', 'nl'];
const DOC_HOSTS = ['code.claude.com', 'platform.claude.com', 'docs.anthropic.com', 'www.anthropic.com', 'support.claude.com'];
const errors = []; const ids = new Set();
const bad = (id, msg) => errors.push(id + ': ' + msg);
for (const q of bank) {
  const id = q.id || '(no id)';
  if (!/^[a-z]{2,4}-\d{2}$/.test(id)) bad(id, 'id must look like ab-01');
  if (ids.has(id)) bad(id, 'duplicate id'); ids.add(id);
  if (!LEVELS.includes(q.level)) bad(id, 'level must be one of ' + LEVELS.join(', '));
  if (!STATUSES.includes(q.status)) bad(id, 'status must be one of ' + STATUSES.join(', '));
  if (!q.topic || !q.concept) bad(id, 'topic and concept are required');
  if (q.correct !== 'a') bad(id, 'the correct answer is always option 0 in the file (correct: "a"); the app shuffles it');
  if (q.status !== 'draft' && q.status !== 'retired') {
    let host = ''; try { host = new URL(q.docUrl).hostname; } catch (e) { /* handled below */ }
    if (!DOC_HOSTS.includes(host)) bad(id, 'docUrl must be a page on ' + DOC_HOSTS.join(', ') + ' (a question without a public source stays status "draft")');
  }
  for (const lang of LANGS) {
    const t = q.text && q.text[lang];
    if (!t) { bad(id, 'missing ' + lang + ' text'); continue; }
    if (typeof t.stem !== 'string' || !t.stem.trim()) bad(id, lang + ': stem missing');
    if (!Array.isArray(t.options) || t.options.length !== 3) bad(id, lang + ': exactly 3 options required');
    if (!Array.isArray(t.why) || t.why.length !== 3) bad(id, lang + ': exactly 3 explanations required (one per option)');
    if (t.options && new Set(t.options).size !== t.options.length) bad(id, lang + ': duplicate options');
    if (lang === 'en' && t.basedOnRev !== q.rev) bad(id, 'en: basedOnRev (' + t.basedOnRev + ') must equal rev (' + q.rev + '); bump both when the question changes');
    if (lang !== 'en' && !(t.basedOnRev <= q.rev)) bad(id, lang + ': basedOnRev (' + t.basedOnRev + ') cannot be newer than rev (' + q.rev + ')');
  }
}
if (errors.length) { console.log(errors.join('\n')); console.log(errors.length + ' problem(s)'); process.exit(1); }
console.log('questions.json ok: ' + bank.length + ' questions, ' + bank.filter((q) => q.status === 'draft').length + ' draft');
