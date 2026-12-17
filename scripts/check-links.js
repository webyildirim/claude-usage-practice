/* Checks that every docUrl in questions.json still opens (HTTP 200 after redirects).
 * It needs network access, so it is not part of `npm test`. Run: npm run check-links
 * It does not check that the page still says what the question claims. See owner-notes/doc-check-prompt.md for that. */
const fs = require('fs'); const path = require('path');
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'questions.json'), 'utf8'));
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const appUrls = [...appSrc.matchAll(/\bEN_SRC_\w+\s*=\s*'(https:[^']+)'/g)].map((m) => m[1]); // pages the app links to outside questions.json
const urls = [...new Set(bank.filter((q) => q.docUrl && q.status !== 'retired').map((q) => q.docUrl.split('#')[0]).concat(appUrls))];
if (process.argv.includes('--list')) { console.log(urls.join('\n')); process.exit(0); }
(async () => {
  let bad = 0;
  for (const u of urls) {
    try {
      const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': 'claude-usage-practice-link-check' } });
      if (r.status !== 200) { bad++; console.log(r.status, u); }
    } catch (e) { bad++; console.log('ERR', u, e.message); }
  }
  console.log(urls.length + ' pages checked, ' + bad + ' problem(s)');
  process.exit(bad ? 1 : 0);
})();
