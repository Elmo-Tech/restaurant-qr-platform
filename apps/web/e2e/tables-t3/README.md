# Tables T3 browser regressions (split session detail)

Runs the real Staff Tables workspace in Chromium against the Tables T1 in-memory stub API and the T2 crowded
board fixture. It checks browser-visible UI behavior, not Backend authorization or business rules.

```bash
bash apps/web/e2e/tables-t3/run.sh tables.spec.cjs
```

The runner reuses the Kitchen K2 harness and T1 route warm-up. It needs an env-free checkout; the harness keeps
its isolated Playwright and artifacts under `.tmp/k2-kitchen`. Scenarios cover desktop split details, mobile
modal focus and nested Escape, resize transitions, Arabic RTL / English LTR, cross-branch deep links and history,
and polling that intersects pointer or keyboard gestures. The actual split decision depends on available
workspace width, not the viewport width alone.
