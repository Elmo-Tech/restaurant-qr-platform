# Tables T1 browser regressions

Recovery and branch safety for the Staff Tables & QR workspace, driven in Chromium against the real
Next.js app and the in-memory stub API in `stub-api.cjs` (no database, no real Backend). The stub only
proves what the UI sends and shows; permissions, branch scope and transitions remain Backend-owned.

```bash
bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs
```

It reuses the Kitchen K2 harness (`../kitchen-k2/run.sh`): an env-free checkout is required, the
isolated Playwright 1.65.1 lives in `.tmp/k2-kitchen/tools`, and screenshots of Arabic RTL and English
LTR at 390 px and 1365 px are written under the run's `screenshots/` folder. The first request compiles
the Tables route, which can take over a minute on a cold machine; `warm-up.cjs` does it before tests.

CI: the `tables-browser` job of `.github/workflows/wayta-feature-regression.yml`.
