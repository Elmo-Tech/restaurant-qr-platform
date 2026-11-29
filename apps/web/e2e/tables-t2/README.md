# Tables T2 browser regressions (Attention-first Grid)

The Staff Tables & QR grid driven in Chromium against the real Next.js app and the Tables T1 in-memory stub
API (`../tables-t1/stub-api.cjs`, no database, no real Backend). The stub only proves what the UI sends and
shows; ordering availability, sessions, permissions and branch scope remain Backend-owned.

```bash
bash apps/web/e2e/tables-t2/run.sh tables.spec.cjs
# review screenshots into the evidence folder
K2_SHOT_DIR="$PWD/docs/03-ui-ux/wayta-approved/evidence/tables-t2" bash apps/web/e2e/tables-t2/run.sh screenshots.spec.cjs
```

It reuses the Kitchen K2 harness (`../kitchen-k2/run.sh`): an env-free checkout is required and the isolated
Playwright 1.65.1 lives in `.tmp/k2-kitchen/tools`. Scenarios: crowded grids and attention order, filters,
counts and search, polling with held positions while the grid is in use, branch switching, permissions,
loading / empty / failed / stale / view-only states, and Arabic RTL / English LTR from 360 to 1920 px.

CI: the `tables-browser` job of `.github/workflows/wayta-feature-regression.yml` (after the T1 suite).
