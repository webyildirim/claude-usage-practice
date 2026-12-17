# Why this exists

Claude Code changes every week and its documentation is long. Most people learn it by trial and error, and keep habits that the docs advise against, or that were true three versions ago.

Reading the docs once does not make them stick. Answering a question, getting feedback, and meeting the question again later does. That is the whole design:

- **Short rounds.** Eight questions, a few minutes.
- **Spaced repetition.** A question you got wrong comes back sooner. A question you got right three times in a row, after waiting a day and then three days, counts as mastered.
- **Real mistakes, not trivia.** The wrong options are things people actually do: putting a secret in CLAUDE.md, writing a hook entry without a type, switching models in the middle of a session and wondering why the bill jumped.
- **A source for every answer.** Each question links to the public page that settles it, so the quiz sends you to the documentation instead of replacing it.

## Why sources are mandatory

A quiz that teaches something wrong is worse than no quiz. In one review pass against the live documentation, several questions turned out to be wrong or outdated (cache behaviour, default model advice, what plan mode really guarantees) and were fixed or retired. That is why a question without a public source stays a draft, why corrections are the most valuable contribution, and why the plan is to re-check every question against the docs on a schedule.

## Principles

- Free, no accounts, no external requests. Progress stays in your browser. Without a stats endpoint nothing leaves the browser; the hosted copy keeps only an anonymous per-question tally (question id, answered and wrong counts, nothing else) so the community can see which questions are missed most; see the privacy section of the README.
- Unofficial. It is not affiliated with or endorsed by Anthropic. The documentation is the authority, the quiz is a way to read it.
- Open. Questions live in one JSON file, so a correction is a small pull request.

## Who it is for

- **Newbie:** your first sessions, what the tool does, how to start and steer it.
- **Driver:** daily users. Settings, CLAUDE.md, hooks, permissions, caching, models, sessions.
- **Master:** agents, CI, evaluation and the habits that keep automation safe.
