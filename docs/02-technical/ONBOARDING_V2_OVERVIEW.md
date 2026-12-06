# Onboarding V2 — overview, recovery, release notes and limitations

Single PR covering six requirements. Detailed contracts live in the per-topic documents:

| Requirement | Document |
|---|---|
| 1. Menu import language validation (incident, root-cause analysis, recovery) and 2. import authorization (unchanged) | [ONBOARDING_V2_MENU_LANGUAGES.md](ONBOARDING_V2_MENU_LANGUAGES.md) |
| 3. Branding (logo / cover staging, attach, cleanup) | [ONBOARDING_V2_BRANDING.md](ONBOARDING_V2_BRANDING.md) |
| 4. Ordering configuration and 5. branches / operational settings | [ONBOARDING_V2_OPERATIONS.md](ONBOARDING_V2_OPERATIONS.md) |
| 6. Menu workspace and food image library | [ONBOARDING_V2_MENU_WORKSPACE.md](ONBOARDING_V2_MENU_WORKSPACE.md) |
| Deployment, shared volume, mixed-version writers, rollback, operator recovery | [ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md](ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md) |
| Reproducible REAL browser journey | [ONBOARDING_V2_BROWSER_JOURNEY.md](ONBOARDING_V2_BROWSER_JOURNEY.md) |
| Final verification evidence | [ONBOARDING_V2_VERIFICATION.md](ONBOARDING_V2_VERIFICATION.md) |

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

## Recovery of unavailable images after tenant creation

Three narrow, explicit operator paths, each only in a `FAILED` case whose tenant exists (REAL / TRIAL, not archived), each with
the case lock, revision fence, Platform auth + Origin guards, audit and tenant scoping of every other onboarding action, and
each followed by the **unchanged** `/retry` (same provisioning key, no password). None recreates the tenant, edits committed
settings (`PATCH` stays refused) or overwrites a value Staff changed (compare-and-set / attach-only-if-empty).

| State | View field | Operator decision |
|---|---|---|
| menu not yet published, draft or staged image lost | `menuRecoverable` | repair the draft: replace or clear the image slot (above) |
| logo / cover lost or unpublishable (`ONBOARDING_BRANDING_ATTACH_FAILED`) | `brandingRecoverable` | `POST` (replace) / `DELETE` (omit) `/branding/:kind` — [branding §10](ONBOARDING_V2_BRANDING.md) |
| menu committed, staged image lost (`ONBOARDING_MENU_IMAGE_UNAVAILABLE`) | `menuImagesRecoverable` | `POST /menu-images/:imageId/resolve` `OMIT` / `REPLACE` — [menu workspace §4.1](ONBOARDING_V2_MENU_WORKSPACE.md) |

## Publication ordering for images (security)

Staged images are never reachable under the public `/media` route before the transaction that stores the final reference
commits. Publication of the bytes is then **publish-then-confirm**, with the publication write / link outside database transactions and locks:
decide under a short transaction, write / link the verified private bytes outside any lock, then confirm under a second short
transaction that the restaurant still references the file and retire it if not. A durable receipt keeps a late or
interrupted publication discoverable for subsequent guarded cleanup, even after its case row disappears. A healthy sweep
removes an unreferenced matching file; a storage or database failure can delay cleanup. A crash between commit and publication leaves a
briefly missing image (404), never an exposed staged file; the next retry / sweep finishes it from the private staging copy,
and READY is only recorded after the files are in place. Branding and menu images share this design (branding §5, menu
workspace §4).

## Migrations and deployment

Two additive forward migrations, no data rewrite and no change to applied migrations:

- `20261203100000_onboarding_branding_assets` — `onboarding_case_assets` (+ enums, partial unique index, RLS).
- `20261203130000_onboarding_menu_workspace` — `onboarding_case_menu_images` (+ indexes, RLS, revoked from `PUBLIC` / `anon` /
  `authenticated`; the upgrade rehearsal found the RLS block missing and it was added to this unmerged migration).

Both were rehearsed on a disposable database upgraded from main's schema with the real `prisma migrate deploy`, with
pre-existing onboarding drafts of every state (`apps/api/test/onboarding-v2-migration.e2e-spec.ts`). The full release
sequence, the **shared-volume requirements** (one filesystem, hard links, all instances, dot-directory privacy), the
**mixed-version writer restrictions**, the rollback preconditions and the schema-rollback SQL (including the mandatory
`_prisma_migrations` cleanup) are in [ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md](ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md). No production
deployment, data change or provider configuration is part of this PR.

## Known limitations and risks

- **Resolved in this pass:** the branding / menu-image publication orphan race (publish-then-confirm), the missing
  operator recovery after tenant creation, and the untested post-publication grant revision race (now covered by
  `onboarding-v2-journey.e2e-spec.ts`: the run stays in `MENU_SETUP`, the same provisioning key resumes it to READY, the
  grant policy is untouched).
- **Durable cleanup:** private publication receipts persist independently of case rows and are revisited by sweeps; no
  timeout bounds a delayed writer. Fingerprint mismatches, inaccessible storage and database failures fail closed and need
  investigation. The extra receipt files consume inodes and must not be deleted during routine cleanup.
- **Missing staged menu image row**: a staged row whose file vanished before expiry is not swept early; publication refuses
  it safely and the operator replaces or omits it (recovery above).
- **Language fallback**: the system never copies text between languages. An entity with no default-language name is a
  blocker the operator fixes (enter or explicitly copy). The exact cause of the 45 production errors could not be proven
  without the original file; the reproduced mechanism is in the languages document.
- **Branch limit** is a platform bound (20 additional branches), not a package rule; additional branches are created
  INACTIVE like Staff-created ones. Delivery zones / fees are not prepared during onboarding.
- **Policy defaults (adopted)**: WhatsApp ordering switches on automatically only when it is the single entitled destination
  and a valid number exists; for combined packages the operator chooses (default Dashboard); additional branches stay
  INACTIVE and are labelled as such in the review and the handoff.
- Local verification ran on Node 24 because the host default is Node 26; CI uses Node 24 (`ONBOARDING_V2_VERIFICATION.md`).
