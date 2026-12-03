# Onboarding V2 — overview, recovery, release notes and limitations

Single PR covering six requirements. Detailed contracts live in the per-topic documents:

| Requirement | Document |
|---|---|
| 1. Menu import language validation (incident, root-cause analysis, recovery) and 2. import authorization (unchanged) | [ONBOARDING_V2_MENU_LANGUAGES.md](ONBOARDING_V2_MENU_LANGUAGES.md) |
| 3. Branding (logo / cover staging, attach, cleanup) | [ONBOARDING_V2_BRANDING.md](ONBOARDING_V2_BRANDING.md) |
| 4. Ordering configuration and 5. branches / operational settings | [ONBOARDING_V2_OPERATIONS.md](ONBOARDING_V2_OPERATIONS.md) |
| 6. Menu workspace and food image library | [ONBOARDING_V2_MENU_WORKSPACE.md](ONBOARDING_V2_MENU_WORKSPACE.md) |

## Workflow

REAL / TRIAL: Type and package → Customer details → Branding → Branches and operations → Menu management → Review →
Provisioning and handoff (step ids `mode, customer, branding, branches, menu, review, handoff`). Branding and branches are
**optional** preparation steps: they never gate review or provisioning and are ignored by progress and "first open step"
(`OPTIONAL_STEPS`, mirrored in `apps/platform/src/lib/onboarding-steps.ts`, contract-tested). DEMO keeps the short path
`mode → review → handoff`. Cases created before V2 read, validate and provision exactly as before.

## Recovery of a FAILED case whose menu was never published

Code: `canRecoverMenu` (`onboarding-transitions.ts`), `OnboardingCasesService.update`, `OnboardingMenuImportService`,
`OnboardingMenuImagesService`. View field `menuRecoverable`.

A case is *menu-recoverable* only when **all** hold: `status = FAILED`, mode REAL/TRIAL, the tenant exists
(`restaurantId` and `restaurantProvisionedAt` set), `menuPublishedAt` is null and the case is not archived. In that state
(and only that state):

- `PATCH` accepts `menuDraft` / `confirmImageReplacements` and **nothing else**; `details`, `mode` and `modeConfig` (even
  together with a menu) are refused `409 ONBOARDING_NOT_EDITABLE`. The same sanitizer, image validation, revision check and
  review invalidation apply. Status stays `FAILED`, `restaurantId` / owner / branches / package / operations / branding
  are never touched.
- The staged-image routes, `menu-import` (stage), `menu-import/review` and `DELETE menu-import` (discard) work. They keep
  `FAILED`. Import still needs an active grant and uses the existing quota, lease, retention and review; an expired
  draft is **not** extended or bypassed: `PATCH`/retry answer `ONBOARDING_IMPORT_EXPIRED`, the operator discards it
  explicitly (no grant, no attempt used) and prepares a manual menu or a newly authorized import.
- `POST …/retry` (unchanged route and contract, same provisioning key, new revision) resumes `MENU_SETUP` on the original
  tenant. Publication still refuses a non-empty tenant menu (`ONBOARDING_MENU_TARGET_NOT_EMPTY`), so a menu the customer
  created is never replaced. A concurrent repair and retry on one revision: exactly one wins (case row lock + revision
  fence); a losing retry publishes nothing.

Tests: `onboarding-cases-http.e2e-spec.ts`, block "repairing the draft menu of a FAILED case whose tenant exists"
(real PostgreSQL).

## Publication ordering for images (security)

Staged images are never reachable under the public `/media` route before the menu transaction commits. The transaction
stores the final `/media/<id>` reference; after commit the staged file is hard-linked into the media directory and
verified (fingerprint). A crash between commit and link leaves a briefly missing image (404), never an exposed staged file;
the next retry / sweep finishes it from the private staging copy, and READY is only recorded after the images are in place.
Branding follows the same commit-first order (see the branding document for its known limitation).

## Migrations and deployment

Two additive forward migrations, no data rewrite and no change to applied migrations:

- `20261203100000_onboarding_branding_assets` — `onboarding_case_assets` (+ enums, partial unique index, RLS).
- `20261203120000_onboarding_menu_workspace` — `onboarding_case_menu_images` (+ indexes, RLS).

Requirements: run `prisma migrate deploy` before the new API starts; the staging directory `.onboarding-staging` lives under
the existing upload directory on the **same filesystem** as `/media` (hard links); API instances must share the upload volume
as before. The existing mixed-version rule of the import-grant rollout (drain writers before upgrade) still applies. Rolling
the application back leaves the new tables unused; rolling back the schema is not required and must not drop in-flight
staged assets without checking cases. No production deployment, data change or provider configuration is part of this PR.

## Known limitations and risks

- **Branding publication timeout window** (see branding document §9): an I/O stall longer than the Prisma transaction
  timeout during final-file publication could leave an orphan public file after an owner replaces the logo; not guaranteed
  collectable by the sweep.
- **Missing staged menu image row**: a staged row whose file vanished before expiry is not swept early; publication refuses
  it safely and the operator re-uploads.
- **After publication, a grant change** (`setGrant`) can bump the case revision during the final readiness check; the run
  returns `MENU_SETUP` and the same provisioning key resumes it (found by code review of the guard; not exercised by a dedicated test).
- **Language fallback**: the system never copies text between languages. An entity with no default-language name is a
  blocker the operator fixes (enter or explicitly copy). The exact cause of the 45 production errors could not be proven
  without the original file; the reproduced mechanism is in the languages document.
- **Branch limit** is a platform bound (20 additional branches), not a package rule; additional branches are created
  INACTIVE like Staff-created ones. Delivery zones / fees are not prepared during onboarding.
- **Product-policy defaults to confirm** (operations document §7): WhatsApp ordering switches on automatically only when it
  is the single entitled destination and a valid number exists; for combined packages the operator chooses (default
  Dashboard).
- Local verification ran on Node v24.21.0 (re-signed copy) because the host default is Node 26; CI uses Node 24.
