---
description: Build and run the full Definition-of-Done checks for the CRM
---

1. `node scripts/build.mjs`
2. `node scripts/smoke.mjs`
3. With Playwright, run each item in the "Definition of done" list in CLAUDE.md against `dist/TaxAkounting_CRM.html` (file:// URL), using a fresh browser context for the refresh/persistence check.
4. Report a pass/fail table. For each fail, fix the code in src/, rebuild, and re-test until all pass.
