#!/usr/bin/env node
/* Writes STATS.md (hardest questions) from stats.json and questions.json. Used by .github/workflows/stats.yml.
 * Usage: node scripts/stats-report.js [stats.json] [questions.json] [STATS.md] */
const fs = require('fs'); const path = require('path');
const E = require('../engine.js');
const TOP = 15;

function render(stats, bank) {
  const served = bank.filter((q) => E.served(q, null, null, null));
  const byId = E.statsById(stats);
  const rows = E.hardest(stats, served.map((q) => q.id), TOP);
  const total = Object.keys(byId).reduce((n, id) => n + (byId[id].answered || 0), 0);
  const stem = (id) => bank.find((q) => q.id === id).text.en.stem.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const lines = ['# Hardest questions', '',
    'Generated daily from the anonymous community tally (see the privacy section of the README). Only questions with at least ' + E.MIN_SAMPLE + ' answers are ranked. "Missed" counts wrong answers and "I don\'t know".', '',
    'Total answers counted: ' + total, ''];
  if (!rows.length) lines.push('Not enough answers yet.');
  else {
    lines.push('| # | Question | Id | Missed | Answers |', '|---|---|---|---|---|');
    rows.forEach((r, i) => lines.push('| ' + (i + 1) + ' | ' + stem(r.id) + ' | ' + r.id + ' | ' + Math.round(100 * r.rate) + '% | ' + r.answered + ' |'));
  }
  lines.push('', 'A hard question is either hard or wrong. If one of these looks wrong or outdated, please [open an issue](https://github.com/webyildirim/claude-usage-practice/issues/new?template=wrong-answer.md).', '');
  return lines.join('\n');
}
module.exports = { render };

if (require.main === module) {
  const [sp, qp, op] = [process.argv[2] || 'stats.json', process.argv[3] || 'questions.json', process.argv[4] || 'STATS.md'];
  const stats = JSON.parse(fs.readFileSync(sp, 'utf8'));
  if (!stats || !Array.isArray(stats.questions)) { console.error('stats.json has no questions array'); process.exit(1); }
  fs.writeFileSync(op, render(stats, JSON.parse(fs.readFileSync(qp, 'utf8'))));
  console.log('wrote', path.resolve(op));
}
