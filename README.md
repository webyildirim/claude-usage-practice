# Claude usage practice

A free practice quiz on Claude and Claude Code best practices: settings, CLAUDE.md, hooks, permissions, prompt caching, models, sessions, agents, CI and evals. Short rounds of eight multiple-choice questions, three levels, English, Turkish and Dutch.

**Play it:** [yildirimmustafa.com/claude-practice](https://yildirimmustafa.com/claude-practice/) · **Why I built it:** [blog post (Turkish)](https://yildirimmustafa.com/2026/12/claude-code-pratik-quiz/)

Unofficial community project. It is not affiliated with or endorsed by Anthropic. Every question links to Anthropic's public documentation, so you can check the source when an answer surprises you.

Why it exists and how questions are chosen: [MOTIVATION.md](MOTIVATION.md).

## How it works

- Static site, no build step, no tracking, no external requests (system fonts only).
- Your progress is saved in your browser (localStorage) and never sent anywhere.
- Questions you got wrong come back sooner (Leitner boxes). Answer positions are shuffled, and a repeated question never puts the right answer in the same place twice in a row.

## Run it locally

```
npm install
npm run serve        # then open http://localhost:8080
npm test             # engine, static site and question checks
npm run check-links  # every documentation link still opens (needs network)
```

Opening `index.html` directly from disk does not work because the page loads `questions.json` with `fetch`. Use any static file server.

## Contribute a question

Questions live in `questions.json`. Read [CONTRIBUTING.md](CONTRIBUTING.md): every question needs a public documentation link, exactly three options and three explanations, and text in all three languages. `npm test` checks the rules.

Found a wrong or outdated answer? Open an issue with the question id and the documentation link that contradicts it. Claude Code changes quickly, so corrections are the most valuable contribution.

## Status

- 100 questions are served, 4 are `draft` until a public source is found (see CONTRIBUTING.md), 1 is retired.
- Turkish and Dutch texts are machine translated and marked as such. Native-speaker fixes are welcome.
- Planned: a scheduled job that re-checks every question against the current docs.

## Licence

Code: MIT. Quiz content (`questions.json`): CC BY 4.0. See [LICENSE](LICENSE).
