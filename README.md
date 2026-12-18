# Claude usage practice

A free practice quiz on Claude and Claude Code best practices: settings, CLAUDE.md, hooks, permissions, prompt caching, models, sessions, agents, CI and evals. Short rounds of eight multiple-choice questions, three levels, English, Turkish and Dutch.

**Play it:** [yildirimmustafa.com/claude-practice](https://yildirimmustafa.com/claude-practice/) · **Why I built it:** [blog post (Turkish)](https://yildirimmustafa.com/2026/12/claude-code-pratik-quiz/)

Unofficial community project. It is not affiliated with or endorsed by Anthropic. Every question links to Anthropic's public documentation, so you can check the source when an answer surprises you.

Why it exists and how questions are chosen: [MOTIVATION.md](MOTIVATION.md).

## How it works

- Static site, no build step, no accounts, no external requests (system fonts only). Without a stats endpoint nothing leaves the browser; the hosted copy keeps an anonymous per-question tally (see Community statistics and privacy).
- Your progress is saved only in your own browser (localStorage). It is never sent anywhere.
- Questions you got wrong come back sooner (Leitner boxes). Answer positions are shuffled, and a repeated question never puts the right answer in the same place twice in a row.

## Community statistics and privacy

Statistics are off in this repository. They are only on when the hosting page sets `window.LP_STATS_URL`, as the hosted copy at https://yildirimmustafa.com/claude-practice/ does. When on:

- Each answer sends one request to the same site: `{ "id": "<question id>", "correct": true|false }` ("I don't know" counts as not correct). The server adds one to two counters for that question. What is stored per question: the question id, the number of answers and the number of wrong answers. Nothing else.
- Not stored and not read: IP address, user agent, cookies, account, language, device, session, answer position, or any date or time. Unknown ids and unknown fields are dropped.
- No answers are sent when your browser sends Do Not Track or Global Privacy Control (the page may still load the public totals). If the request fails, the quiz carries on.
- Your learning progress is not part of this. It stays in your browser.
- The totals are public: the page shows "N% of players missed this one" (once a question has the minimum sample, `MIN_SAMPLE` in `engine.js`) and a "Hardest questions" list, and a daily GitHub Action commits [stats.json](stats.json) and [STATS.md](STATS.md). A question that most people miss is either hard or wrong, so the list is also a to-do list for contributors.

The counts are unauthenticated: anyone can inflate them with scripted requests, so treat them as a rough signal, not a measurement.

The Worker and the schema live in the site repository, not here. Every question also has a "Wrong or outdated? Open a GitHub issue" link that opens a prefilled issue (question id, language, stem). Nothing is sent until you submit the issue on GitHub.

## Run it locally

```
npm install
npm run serve        # then open http://localhost:8080
npm test             # engine, static site and question checks
npm run check-links  # every documentation link still opens (needs network)
```

Opening `index.html` directly from disk does not work because the page loads `questions.json` with `fetch`. Use any static file server.

## Development

Run `npm run typo` before every push that touches the UI, CSS or UI strings. It is a typography gate (not part of `npm test` or CI because it needs a local Chrome, set `CHROME=/path` if it is not found). It serves the working tree with a stub stats endpoint, renders home (rich, low and empty stats), a round, the check card, results and the hardest view in en, tr and nl at 1600, 1280, 768, 390 and 360 px (`TYPO_WIDTHS=320 npm run typo` tries 320, which is known not clean: narrow-phone headings and notes still end on a lone word) in light and dark, and fails on a widow (last line of a text block is a single word), a short heading that wraps on desktop, a dangling middle-dot separator, a nowrap helper that swallowed a space, a stub (a text block of two or more lines whose last line is under 50% of its longest line, 35% for blocks of 7 or more lines where the browser cannot balance; `TYPO_STUB` and `TYPO_STUB_LONG` override), card rhythm (inside a card the gap between blocks must be 8, 16 or 24 px and every block must start at the card's left edge) and horizontal overflow. It also walks the karne (mistake card: concepts with 1, 2, 3, 4 and 6 variants, weak and recovered) and every one of the 8 questions of a round in both the question and the answered state. A stub is reported only when it was avoidable (the previous line's last word would fit on the last line within the box; a 21-character token cannot be pulled down). Known limit, measured not gated: the `shortline` check (a non-last line of a block of 3 or more lines under 45% of its longest line, `TYPO_SHORTLINE` overrides, `TYPO_SHORTLINE_LIST=1` prints each row, `TYPO_SHORTLINE_GATE=1` makes it fail) reports 38 distinct rows on the full matrix (3 languages, light and dark, 5 widths, 3 seeds; all at 360 and 390 px, mostly nl and tr; about 9 different texts, each repeated per theme and per screen). They come from long unbreakable tokens (CLI flags, camelCase names) and from the 3-word tail glue that prevents lone last words; the glue exists to prevent lone last words and stubs, so no fix was made that loosens it (not re-measured without it) and the count is printed on every run. Blocks stacked on purpose (`.sep` items at 800 px and below) are exempt. `TYPO_SHOTS=dir` also saves a PNG of each home, hardest, karne and question-5 screen. Seed 1 runs every width; seeds 2 and 3 add other question samples at 390 and 360 px (`TYPO_SEEDS=1` for a quick run). `npm run typo -- tr-dark-1280` limits it to one combination. No extra npm dependency.

## Contribute a question

Questions live in `questions.json`. Read [CONTRIBUTING.md](CONTRIBUTING.md): every question needs a public documentation link, exactly three options and three explanations, and text in all three languages. `npm test` checks the rules.

Found a wrong or outdated answer? Open an issue with the question id and the documentation link that contradicts it. Claude Code changes quickly, so corrections are the most valuable contribution.

## Status

- 100 questions are served, 4 are `draft` until a public source is found (see CONTRIBUTING.md), 1 is retired.
- Turkish and Dutch texts are machine translated and marked as such. Native-speaker fixes are welcome.
- Planned: a scheduled job that re-checks every question against the current docs.

## Licence

Code: MIT. Quiz content (`questions.json`): CC BY 4.0. See [LICENSE](LICENSE).
