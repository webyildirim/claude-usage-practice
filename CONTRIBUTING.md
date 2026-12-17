# Contributing

## Rules for a question

1. **A public source.** `docUrl` must be a page on code.claude.com, platform.claude.com, docs.anthropic.com, www.anthropic.com or support.claude.com. Open the page and confirm it says what your correct answer says. A question without a source stays `"status": "draft"` and is not shown.
2. **One correct answer, two plausible wrong ones.** The correct option is always first in the file (`"correct": "a"`). The app shuffles the order at run time.
3. **Three options and three explanations**, in the same order. Each explanation says why that option is right or wrong. Wrong options should be mistakes people really make, not jokes.
4. **No opinions.** Teach what the documentation says. If advice differs by account type or setup, say so in the stem.
5. **Three languages**: `en`, `tr`, `nl`. If you cannot write all three, write English and set `"machine": true` on the others after machine translating, so reviewers know.
6. **Stand-alone stem.** A reader must understand the question without any other context. Avoid "the guidance" without saying whose.
7. **Keep it short.** One idea per question.

## Fields

```
{
  "id": "ab-01",            // two to four letters, dash, two digits, unique
  "rev": 1,                 // bump when the meaning changes
  "level": "newbie|driver|master",
  "topic": "settings",      // an existing topic
  "concept": "settings.precedence",  // one idea; several variants may share it
  "correct": "a",
  "status": "reviewed",     // or "draft" while it has no public source
  "docUrl": "https://code.claude.com/docs/en/settings",
  "text": { "en": { "stem": "", "options": ["", "", ""], "why": ["", "", ""], "basedOnRev": 1, "status": "live" }, "tr": { }, "nl": { } }
}
```

When you change a question, bump `rev` and set `basedOnRev` to the same number in each language you updated. Languages you did not update keep their old `basedOnRev`; the app then falls back to English for that question until the translation catches up.

## Before you open a pull request

```
npm install
npm test
```

CI runs the same command. If your change touches the UI, CSS or UI strings, also run `npm run typo` (local typography gate, needs Chrome; see README Development). In the pull request description, paste the documentation link and the sentence on the page that supports the correct answer.

## Code changes

Keep `app.js`, `engine.js` and `i18n.js` dependency free (plain browser JavaScript). Add or update a test for any behaviour change. New UI strings go into all three languages in `i18n.js`.
