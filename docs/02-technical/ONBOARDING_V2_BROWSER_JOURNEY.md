# Onboarding V2 — reproducible REAL browser journey

The committed runner exercises a REAL case against a disposable loopback stack; it never connects to production. It
snapshots the tracked working tree into a temporary directory, starts its own PostgreSQL 18 container on an ephemeral
loopback port, applies migrations with `prisma migrate deploy`, creates a throwaway Platform operator, builds the API and
Platform, runs the browser tests, and tears down the container and processes. It does not build over the checkout's
`dist` or `.next` directories. Screenshots and logs are retained in a separate temporary output directory printed by the
runner. An isolated Playwright package and an installed Chrome are required; it does not install or upgrade dependencies.

Prerequisites: Docker daemon and the `postgres:18` image, Node 24, the repository's `npm ci` dependencies, Google Chrome,
and an isolated `playwright-core` package. Example (replace the paths with your own):

```bash
ONBOARDING_JOURNEY_NODE=/path/to/node24/bin/node \
UX_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright-core \
bash scripts/release/onboarding-v2-browser-journey.sh
```

The runner fails closed if prerequisites are missing. `UX_BROWSER_CHANNEL` defaults to `chrome`; an empty value selects
Playwright's bundled Chromium if installed. `ONBOARDING_JOURNEY_OUT` can select a log and screenshot directory outside the
repository. `ONBOARDING_JOURNEY_VARIANTS` may select a subset, but release verification must run all four defaults.

Each of `en-desktop`, `ar-desktop`, `ar-mobile`, and `en-mobile` covers login, REAL and package selection, customer
information, logo/cover upload and replacement/removal, additional branch and ordering choice, menu/category/product/price
and staged product image, review, provisioning and handoff. It verifies READY through the API, owner sign-in, the public
branding and product image, the additional branch's `INACTIVE` state and its label on review/handoff. It checks layout
orientation and horizontal overflow at multiple steps. The terminal summary reports a separate PASS/FAIL for each variant;
a failure is nonzero and identifies its screenshot and log. A run that tests a subset or skips an assertion is not the full
journey. This test does not cover Safari, screen readers or physical devices.
