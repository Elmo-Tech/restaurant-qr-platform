# Orders P4.2 browser suite (Handoff mode)

The real Next.js Staff Orders workspace in Handoff mode (`/staff/restaurants/<id>/orders?view=handoff`) against the
in-memory API stand-in of the Orders P4.1 suite (`../orders-p41/stub-api.cjs`, `../orders-p41/helpers.cjs`) on the shared
Kitchen K2 / Tables T1 harness. UI evidence only: not evidence of Backend authorization, Branch enforcement or lifecycle
rules, which the API's own tests own.

```bash
bash apps/web/e2e/orders-p42/run.sh            # whole suite
bash apps/web/e2e/orders-p42/run.sh url.spec.cjs
```

- `queue.spec.cjs` grouping, `createdAt` ordering, exact counts, identity / context, order-age wording, no lateness, existing views.
- `flow.spec.cjs` DINE_IN / PICKUP `READY -> SERVED`, DELIVERY `READY -> OUT_FOR_DELIVERY -> SERVED`, conflict and unknown-outcome recovery, double tap.
- `url.spec.cjs` validated `?view=handoff&order=` deep links, invalid ids, browser Back / Forward, Branch change.
- `history-branch.spec.cjs` Back / Forward across Branch changes: order and Branch scope stay consistent, incl. delayed detail responses and `branch=` links.
- `states.spec.cjs` loading, empty, failed, stale, read-only, permission / entitlement gates, 390 px phone, Arabic RTL.

Same runner requirements as P4.1: an env-free checkout (it refuses `.env`, `apps/web/.env*`), isolated Playwright 1.65.1,
`K2_SKIP_BROWSER_INSTALL=1`, `K2_SHOT_DIR` for screenshots (`p42-*.png`).
