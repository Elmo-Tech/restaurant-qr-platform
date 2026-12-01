# Phase 5 — Restaurant Dashboard: closure record

Status: **Phase 5 is closed for Dashboard UX scope (2026-12-01).** Nothing is deployed: merging is not deployment, and production deployment remains a separate explicit decision. Phase 6 is not started by this record.

This record preserves, and does not replace, the per-PR evidence: `dashboard-d1/TEST_EVIDENCE.md`, `dashboard-d2/TEST_EVIDENCE.md`, `dashboard-d3/TEST_EVIDENCE.md` (with their limitations).

## What was merged

| PR | Scope | Exact head merged | `main` merge commit |
| --- | --- | --- | --- |
| #113 | D1 Truthful Operational States (includes the queued-Retry fix found in review) | `1592d9699cbf5f86d5d0fbb31954540c0a15d248` | `d40d38ceea425df36bf97702396a8c940cd2e9ba` |
| #115 | D2 permission-aware Action Queue and destinations | `75edfdaaf898ec1419c123799a375d06d5e4a130` | `8cd8347698ce10474dca177bcbc2d7a67fd9a433` |
| #116 | D3 adaptive workspace, final Dashboard QA, setup-guide Retry fix | `95fc418b72a273f2a3e41b73f6b2e062efc6cde5` | `92444f031acb6ff49adbd0cf89bbf62bc9889370` |

Every PR was merged with a merge commit and an exact-head guard (`--match-head-commit`), after all 11 CI checks (`database-timezone-postgres` Africa/Cairo and UTC, `dev-launchers`, `integrated-code-qa`, `onboarding-import-grants` Africa/Cairo and UTC, `onboarding-postgres`, `postgres-and-feature-qa`, `regression`, `tables-browser`, `web-pairing`) were successful on that exact head. No backend, API, schema or dependency change in any of the three.

For #116 two non-required review integrations also reported on the ready-for-review event: CodeRabbit (skipped) and **Strix Security Review**. Strix was still running when the PR was merged, so it did not gate the merge (`main` has no branch protection; the 11 checks are a team convention). It completed afterwards with **"No security issues detected"**, after reading every changed file, explicitly including the setup-source state machine, the mutation barrier and the denied-write latch.

## Post-merge CI on `main`

`main` has no push-triggered feature CI; the 11 checks run on pull requests. The only workflow triggered by the push of the #116 merge commit `92444f03` was "Wayta Production GHCR images (manual, off-server)", which builds production images on GitHub (its own header: it never deploys): **completed successfully** (run `46666892273`). The same workflow succeeded for the #113 and #115 merge commits. Unrelated Dependabot "npm_and_yarn … glob" update runs appear on `main` (one failed on an earlier commit); they are dependency-update jobs outside this work.

## Production-build smoke (isolated environment)

Done on the merged `main` (`92444f03`) without touching any existing `.env` file or the user's npm cache:

- **Isolation.** `git archive` of the merge commit into a fresh directory under `/tmp` (no `.git`, **no `.env` anywhere**; the build log shows `injected env (0)`), `npm ci --workspace=apps/web --include-workspace-root` (the production Dockerfile's command) with a private npm cache directory, and `env -i` with only `PATH`, `HOME`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_BASE_PATH`, `NEXT_OUTPUT=standalone`, `NEXT_TELEMETRY_DISABLED`.
- **Build.** `npm run build --workspace=apps/web` with `NEXT_OUTPUT=standalone` (as `infra/docker/Dockerfile.web` does): **succeeded** (Next.js 16.4.2, Turbopack; compiled, 13 static pages generated).
- **Run.** The standalone `server.js` (with `.next/static` copied, as the image does), `NODE_ENV=production`, against the in-process stub API; the existing Dashboard browser suites were pointed at that production server instead of `next dev`. The production server log was clean (no errors or warnings).

| Suite on the production server | Result |
| --- | --- |
| D3 responsive and accessibility (80) | 80 passed |
| Dashboard→Handoff P4.4 (6) | 6 passed |
| D1 truthful states (26) | 26 passed (see caveat) |
| D2 action queue and destinations (18; 7 screenshot cases skipped by design) | 18 passed (see caveat) |

**Caveat (test harness, not product).** Run unmodified, 10 D1 and 6 D2 cases fail on the production server within ~150–390 ms with Playwright strict-mode violations ("resolved to 2 elements"). Verified cause: the production server streams the page, and in the first moments the HTML contains the real section both in place and inside React's hidden streaming template (`<div hidden id="S:0">`), which a strict locator counts. A probe showed two copies early (one with a hidden ancestor) and exactly one once the page settles, and one stays. With a `networkidle` settle wait after load / navigation added **in the temporary copy only**, D1 and D2 pass completely. The repository suites were not changed and CI runs them under `next dev`, where the race does not occur. **Follow-up (not done here):** add a settle wait to the D1 and D2 fixtures so the suites also run on a production build.

What the smoke does **not** show: a real Backend, database, authentication or authorization, real data volumes, an HTTPS / Nginx / Docker deployment, or any page outside the Dashboard and the destinations the suites navigate to (Orders, Handoff, Tables, Kitchen).

## Owner decisions recorded at closure (2026-12-01)

1. The five documented cross-layer follow-ups are **accepted as non-blocking for Dashboard UX closure**: Backend Branch-filter mismatch (`resolveOrderBranchIdFilter` returns all assigned Branch ids for an unauthorized requested Branch), API entitlement enforcement on the Orders and Table Sessions routes, Orders pagination, a dedicated READY-since timestamp, analytics timezone correctness.
2. **Backend Branch-filter correctness** and **API entitlement enforcement** are prioritized as **separate release-readiness tasks** (their own scope, review and tests; not part of Phase 5 or Phase 6).
3. The unrelated GuestHero `react-hooks/set-state-in-effect` lint errors (`GuestHeroBloom.tsx`, `GuestHeroEmber.tsx`) stay a **separate** item.
4. The shared **40 px `OpenGuestMenuButton`** is **accepted for this scope** (shared by five pages; the 24 px WCAG 2.2 floor is enforced; its label can wrap at large text sizes).

## Pending pre-production validation (NOT done, NOT claimed)

These have not been performed and must not be reported as passed:

- **Physical-device checks** on a real phone and a real tablet (touch behavior, real viewport and safe areas, real fonts).
- **Real browser page zoom** (200% and above). The D3 "200% text" test enlarges rem-based text with the viewport width unchanged; it is not page zoom.
- **Screen-reader checks** (VoiceOver, NVDA, TalkBack). Keyboard path, focus visibility and accessible names were verified programmatically only.

Also still outside what was exercised: a real Backend / database / authorization run of the Dashboard, and a production deployment rehearsal (Docker, Nginx, HTTPS).

## Closure criteria (final status)

| # | Criterion | Status |
| --- | --- | --- |
| 1 | D1 merged, 11/11 checks green on its exact head | Met (#113) |
| 2 | D2 merged, 11/11 checks green on its exact head | Met (#115) |
| 3 | D3 merged with an exact-head guard, 11/11 checks green on its exact head | Met (#116) |
| 4 | D1 setup-guide never-settling Retry resolved with regression coverage, mutation barrier and denied-write latch preserved | Met (#116) |
| 5 | Approved hierarchy preserved and asserted | Met |
| 6 | Layout verified at 320/360/390/430/768/834/1365/1920 px in English LTR and Arabic RTL with long names and large figures; 200% text, keyboard path, focus visibility, accessible names, reduced motion, touch targets verified (programmatically) | Met; real-device, page-zoom and screen-reader passes pending (above) |
| 7 | Evidence, screenshots and limitations recorded for D1, D2, D3 | Met |
| 8 | CI on the resulting `main` successful | Met (image-build workflow for `92444f03`) |
| 9 | No backend, API, schema or dependency change in D1–D3 | Met |
| 10 | Open follow-ups accepted, scheduled or declared non-blocking by the Product Owner | Met (owner decisions above) |
| 11 | Not deployed; Phase 6 not started | Met |
| 12 | Production-build smoke in an isolated environment | Met for the Dashboard surface, with the harness caveat above |

## Open items carried forward

- Release-readiness (separate tasks, prioritized): Backend Branch-filter correctness; API entitlement enforcement.
- Remaining accepted follow-ups: Orders pagination, READY-since timestamp, analytics timezone correctness.
- Pre-production validation: physical devices, real page zoom, screen reader; a real-Backend run; a deployment rehearsal.
- Test hardening: settle wait in the D1 and D2 fixtures for production-build runs.
- Separate: GuestHero lint errors; the shared `OpenGuestMenuButton` size.
