# Tables T4 browser regressions

The real Next.js Tables UI runs against the T1 in-memory API fixture with T2 crowded tables. This is UI evidence only, not evidence of Backend authorization, branch enforcement or lifecycle rules. It covers READY versus SERVED, Orders permission and entitlement, a session switch during an uncertain write and authoritative recovery, the session drawer's order transition recovery (`order-transition-recovery.spec.cjs`: unchanged early reads never release an unknown outcome, a late commit is confirmed, both conflict codes, session switching / reopening, and the 20-second settle window as a heuristic), RTL/LTR and responsive screenshots.

```bash
bash apps/web/e2e/tables-t4/run.sh tables.spec.cjs
```

The shared Kitchen K2 runner requires an env-free checkout and uses isolated Playwright 1.65.1. Screenshots and traces are written under `.tmp/k2-kitchen/run.*`; set `K2_SHOT_DIR` to choose another output directory. The standard `tables-browser` CI job runs this suite and uploads its artifacts.
