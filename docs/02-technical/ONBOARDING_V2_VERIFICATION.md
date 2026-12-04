# Onboarding V2 — stabilization verification

This is verification on disposable local resources, not a deployment or a production-data inspection. The reviewed PR
started at `e900d85aaf206e8217c0ff5dd18b85357a04d7ef`, with base `origin/main` at
`f7e8f99617dbb370e3de9890360b47e848ea2674`. Node `v24.23.0`, PostgreSQL `18.7`; the system Node was not used.
The final PR head and CI results must be checked on the PR after the stabilization commit is pushed.

## PostgreSQL onboarding and migrations

With `NODE_ENV=test`, `NODE_OPTIONS=--experimental-vm-modules`, a loopback-only disposable PostgreSQL 18 database owned by
`restaurant_qr_it`, and both database URL variables pointing to that marked integration sandbox, this command completed
with **10 suites and 225 tests passed**:

```bash
npm exec --workspace=apps/api -- jest --config ./test/jest-e2e.json --runInBand --runTestsByPath \
  test/onboarding-cases-http.e2e-spec.ts test/onboarding-menu-writer.e2e-spec.ts \
  test/onboarding-operations.e2e-spec.ts test/onboarding-branding.e2e-spec.ts \
  test/onboarding-menu-workspace.e2e-spec.ts test/onboarding-v2-journey.e2e-spec.ts \
  test/onboarding-import-grants.e2e-spec.ts test/onboarding-import-grants-http.e2e-spec.ts \
  test/onboarding-import-grants-migration.e2e-spec.ts test/onboarding-v2-migration.e2e-spec.ts
```

After the receipt cleanup changes the four directly affected PostgreSQL suites were rerun: **4 suites, 88 tests
passed**; after additional concurrent replacement and missing-staging regressions, the 225-test combined run above passed.
Earlier attempts had intermittent `socket hang up` failures and one `403` in the menu-workspace food-image archive test;
the affected suite and the complete command both passed on retry. The intermittent failures are not diagnosed here. The migration rehearsal was also rerun after fixing its NodeNext
import: **17 tests passed**. It uses the real
`prisma migrate deploy` to create main's schema, seeds 13 old cases and snapshots existing rows/schema, applies both V2
migrations, tests their RLS, constraints and old-case HTTP behavior, and rehearses rollback and roll-forward. The
out-of-order branding migration applies successfully after main's `20261203120000_menu_import_image_uploads`. See the
runbook for the tested `_prisma_migrations` rollback hazard.

The post-publication grant revision race is tested by changing the grant after `markReady` reads the revision. The first
run stays `MENU_SETUP` rather than marking stale state READY; a request with the same provisioning key resumes to READY,
without a duplicate tenant, owner or menu or a grant-policy change.

## Reproducible REAL browser journey

`ONBOARDING_JOURNEY_NODE=/private/tmp/node24/bin/node UX_PLAYWRIGHT_MODULE=/private/tmp/pw-iso/node_modules/playwright-core bash scripts/release/onboarding-v2-browser-journey.sh`
passed six times against separately created disposable stacks, all four variants (`en-desktop`, `ar-desktop`, `ar-mobile`,
`en-mobile`; totals 92, 112, 100, 95, 93 and 94 seconds; the last used the final storage guards). Each covers the complete REAL journey, public images, owner login and inactive
branch labels. An earlier run was interrupted by host network suspension and timed-out screenshots: only `en-desktop`
passed. Another later run completed the interactions but `ar-mobile` reported an uncaught React hydration error `#418` on
`/login`; the runner correctly failed it. Neither run is counted as successful. The intermittent login hydration issue is
not diagnosed or fixed by this change. The runner and its prerequisites are documented in
`ONBOARDING_V2_BROWSER_JOURNEY.md`. The runs used Chrome, not Safari, a screen reader or a physical device.

## Unit, contract and static checks

In the isolated snapshot, `npm run typecheck` passed for API, Platform and Web;
`npm run test --workspace=apps/api -- --runInBand` passed 228 suites / 3,489 tests;
`npm run test:contract-ui -- --runInBand` passed 12 suites / 96 tests; and
`npm run test:db-safety --workspace=apps/api -- --runInBand` passed 3 suites / 362 tests. Focused API and Platform
ESLint commands exited 0; the API lint reported three existing `no-unsafe-argument` warnings in the branding e2e file.

## Production-mode builds

On a separate temporary source snapshot with Node 24 and locally copied dependencies, the following commands exited 0:

```bash
npm run build --workspace=apps/api
npm run build --workspace=apps/platform -- --webpack
npm run build --workspace=apps/web -- --webpack
```

`NODE_ENV=production` was set. The two Next builds also used `NEXT_OUTPUT=standalone`, a loopback dummy
`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_BASE_PATH=/api/v1`, and webpack. These are local production-mode builds, **not**
Docker image builds or evidence of deployment. The actual Dockerfiles use their default Next bundler, not the local
webpack override.

## Four reported baseline suites, clean main versus PR

The following were run **individually, in this order on the same freshly migrated sandbox database**, once on clean main
`f7e8f99617dbb370e3de9890360b47e848ea2674` and once on the PR working tree in a different newly migrated sandbox. Both
environments used Node 24.23.0, PostgreSQL 18.7, `NODE_ENV=test`, `TZ=UTC`, the sandbox marker, and
`NODE_OPTIONS=--experimental-vm-modules`:

```bash
npm exec --workspace=apps/api -- jest --config ./test/jest-e2e.json --runInBand --runTestsByPath test/platform-http.e2e-spec.ts
npm exec --workspace=apps/api -- jest --config ./test/jest-e2e.json --runInBand --runTestsByPath test/auth-me-http.e2e-spec.ts
npm exec --workspace=apps/api -- jest --config ./test/jest-e2e.json --runInBand --runTestsByPath test/whatsapp-ordering-http.e2e-spec.ts
npm exec --workspace=apps/api -- jest --config ./test/jest-e2e.json --runInBand --runTestsByPath test/database.e2e-spec.ts
```

| Suite | Clean main | PR working tree | Exact relevant failures |
|---|---|---|---|
| `platform-http` | exit 1; 3 failed, 5 passed | retry exit 1; 3 failed, 5 passed | package validation expected `422`, got `400`; view-only package creation expected `201`, got `400`; restaurant-creation test threw `Cannot read properties of undefined (reading 'id')`. |
| `auth-me-http` | exit 1; 1 failed, 19 passed | exit 1; 1 failed, 19 passed | safe Restaurant field-list assertion received 10 additional fields (`allowedTemplates`, `contact`, `deliveryEnabled`, `demoExpiresAt`, `features`, `menuTemplate`, `pickupEnabled`, `qrStyle`, `tableOrderingEnabled`, `whatsappOrderingEnabled`). |
| `whatsapp-ordering-http` | exit 1; 1 failed, 2 passed | exit 1; 1 failed, 2 passed | expected message substring `New order from the digital menu`; actual message began `*New order*`. |
| `database` | exit 1; 1 failed, 2 passed | exit 1; 1 failed, 2 passed | `restaurant.count()` expected `0`, received `9` after the preceding suites on each database. |

The database suite is order/data-sensitive: the earlier separate fresh-database runs recorded **3 passed** on both clean
main and PR. An initial concurrent PR `platform-http` run also saw `socket hang up` in the platform-team test; the retry
above did not reproduce it. These facts limit the original claim that all four always fail identically: the three stable
assertion failures reproduce on both; the database failure depends on prior test data. No baseline failure was fixed.
