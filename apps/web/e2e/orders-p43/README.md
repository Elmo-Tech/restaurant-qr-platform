# Orders P4.3 browser suite (Mobile One-task Focus)

The real Next.js Staff Orders workspace in Handoff mode on phone-sized screens (320-430 px), where one order is shown
at a time with its queue position, Previous / Next and the existing primary action. Same stub API, helpers and runner
as Orders P4.1 / P4.2 (`../orders-p41`, `../orders-p42`). UI evidence only: not evidence of Backend authorization or
lifecycle rules.

```bash
bash apps/web/e2e/orders-p43/run.sh               # whole suite
bash apps/web/e2e/orders-p43/run.sh actions.spec.cjs
```

- `focus.spec.cjs` content (identity, Branch, type, items, modifiers, notes), 48 px targets and no overflow at 320 / 360 / 390 / 430 px in English and Arabic, Previous / Next, double tap on Next, Back to queue, RTL direction.
- `actions.spec.cjs` the one guarded write, double taps, stale gestures after a step or a status change, changes made by someone else (explained before anything else is enabled), polling identity, 4.1 recovery, read-only, type-aware delivery steps.
- `stale-handlers.spec.cjs` retained React click handlers invoked after real polling updates (Kitchen K3 pattern): stale Continue, Previous / Next and primary action cannot affect a newer notice or selection.
- `history.spec.cjs` Branch-aware browser history and deep links on a phone, delayed detail reads, and the unchanged desktop split.

Same runner requirements as P4.1: an env-free checkout (it refuses `.env`, `apps/web/.env*`), isolated Playwright
1.65.1, `K2_SKIP_BROWSER_INSTALL=1`, `K2_SHOT_DIR` for screenshots (`p43-*.png`).
