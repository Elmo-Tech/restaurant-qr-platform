# Orders P4.1 browser suite

The real Next.js Staff Orders workspace (`/staff/restaurants/<id>/orders`) runs against an in-memory API stand-in
(`stub-api.cjs`) on the shared Kitchen K2 / Tables T1 harness. This is UI evidence only, not evidence of Backend
authorization, branch enforcement or lifecycle rules (the stub mirrors the check order of
`OrdersService.updateOrderStatus` so the UI sees faithful error shapes, but the API's own tests own those rules).

```bash
bash apps/web/e2e/orders-p41/run.sh smoke.spec.cjs
```

The shared runner requires an env-free checkout (it refuses `.env`, `apps/web/.env*`) and uses isolated Playwright
1.65.1. Useful variables: `K2_WEB_PORT`, `K2_API_PORT`, `K2_SKIP_BROWSER_INSTALL=1`, `K2_CHROMIUM_EXECUTABLE`,
`K2_SHOT_DIR`. Logs and traces go to `.tmp/k2-kitchen/run.*` (`web.log`, `playwright.log`).

`stub-api.cjs` documents its controls (hold / release / parkedCount, `state.fail`, `state.mutation`,
`moveExternally`, `setPermissions`, `seed`) in its header.
