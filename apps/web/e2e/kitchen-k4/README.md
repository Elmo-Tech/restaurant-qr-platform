# Kitchen K4 browser suite

Runs the real Kitchen UI against the K2 in-process stub, not the Backend. Covers the 1024px transition, three stage columns, crowded and long tickets, independent column scrolling, English LTR / Arabic RTL, keyboard identity across polling, a real pointer press spanning a poll, read-only permissions and guarded mutations. These are UI regressions, not proof of backend authorization or concurrency guarantees.

```sh
bash apps/web/e2e/kitchen-k4/run.sh kitchen.spec.cjs
K2_SHOT_DIR=<directory> K2_LABEL=k4 bash apps/web/e2e/kitchen-k4/run.sh screenshots.spec.cjs
```

The shared K2 runner requires an env-free worktree, Node 24 and installed workspace dependencies; see `../kitchen-k2/README.md` for Chromium and port options. It installs Playwright if absent, starts Next.js, and writes under `.tmp/k2-kitchen` and the Next.js build cache. The screenshot path is caller-selected. Avoid parallel K2/K3/K4 runs on the same ports. Traces on failure are saved in the K2 runner's per-run artifacts directory. Screenshots are viewport captures in both directions at 834, 1024, 1280 and 1920px.

The independent scroll and pointer-down safety tests describe the K4 handoff; they can fail against pre-K4 UI. They assume scrollable ticket-list descendants within labelled stage sections, retained headings/counts at a 900px viewport height, and refusal of a pointer action when a poll changes the board during the press. Exact short-height fallback and any more restrictive scroll policy are not specified here.
