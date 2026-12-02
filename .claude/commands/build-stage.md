---
description: Build one stage of the TaxAkounting CRM (1-8) from START_PROMPT.md
argument-hint: <stage number 1-8>
---

Build stage $ARGUMENTS of the TaxAkounting CRM.

1. Read CLAUDE.md and the matching stage in START_PROMPT.md. Re-read the existing files in src/ you will touch.
2. Create a task list for the stage.
3. Implement in src/ (modular files, register new files in src/order.json). Follow every hard rule in CLAUDE.md, especially: dynamic Master Lists, escaped user text, permissions as data.
4. Run `node scripts/build.mjs`. Fix any syntax error.
5. Run `node scripts/smoke.mjs` and fix console errors.
6. Walk through the stage's features by hand in the smoke script or a short Playwright check.
7. Finish with a 5-line summary: what works, what is next, any decision I should confirm. Do not start the next stage.
