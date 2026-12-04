# Onboarding V2 — branches, operational settings and automatic ordering configuration

Status: implemented on branch `onboarding-v2-operations` (Workstream C of the Onboarding V2 PR). No migration.

Scope: requirement 4 (automatic ordering configuration from the chosen package and the recorded WhatsApp number) and
requirement 5 (several branches and the existing operational settings prepared during onboarding).
Out of scope: order-routing semantics (unchanged), the WhatsApp Business API (not connected), delivery zones.

Code map:

| Concern | File |
| --- | --- |
| Pure sanitizer, validation, ordering decision | `apps/api/src/platform/onboarding/onboarding-operations.ts` |
| Read-side assessment + provisioning write | `apps/api/src/platform/onboarding/onboarding-operations.service.ts` |
| Hooks (small hunks) | `onboarding-details.ts`, `onboarding-cases.service.ts`, `onboarding-cases.controller.ts`, `onboarding-provisioning.service.ts`, `platform.module.ts` |
| Console | `apps/platform/src/app/(console)/onboarding/[caseId]/BranchesStep.tsx`, `HoursEditor.tsx`, `lib/onboarding-operations.ts`, `lib/i18n/onboarding-v2-branches.ts` |

## 1. Data shape

The case keeps its legacy single branch: the PRIMARY branch is still `details.restaurant.branchName` + `address`
and `provisionRestaurant` still creates exactly one ACTIVE branch from it. Everything new lives in
`details.operations`, a strictly allow-listed, bounded structure (same sanitizer pattern as `onboarding-details.ts`:
an unknown key at any depth refuses the whole write):

```jsonc
"operations": {
  "branches": [                       // ADDITIONAL branches, at most 50 stored / 20 allowed (see §4)
    { "key": "b-…",                   // client row id, 1–40 of [A-Za-z0-9_-], unique in the case; never a DB id
      "name": "Maadi",                // 1–100 (PROVISION_LIMITS), stored cap 200
      "address": null,                // ≤ 300 (same as the customer step), stored cap 500
      "phone": "+20 100 000 0000",    // normalizePhone('phone') on write to Branch.phone
      "timezone": null,               // null = restaurant timezone; else a valid IANA zone
      "hours": null }                 // null = ALWAYS_OPEN | { "mode": "SCHEDULE", "days": [{ "day": 0-6, "intervals": [{ "opens": "09:00", "closes": "23:00" }] }] }
  ],
  "primaryHours": null,               // opening hours of the primary branch, same shape; null = always open
  "ordering": {
    "destination": null,              // "DASHBOARD" | "WHATSAPP" | null  (only honoured for combined packages)
    "pickupEnabled": null,            // null = leave the database default (on)
    "deliveryEnabled": null,
    "tableOrderingEnabled": null
  }
}
```

PATCH semantics (`PATCH /platform/onboarding-cases/:id` with `details.operations`): `branches` and `primaryHours` are
replaced as a whole, `ordering` is merged key by key. A case stored before V2 has no `operations`: it reads as the
empty draft and validates clean. Single-branch data remains compatible; WhatsApp-only packages with a valid recorded
number now activate WhatsApp ordering during provisioning as requested in V2.

Settings that were chosen because they already exist and are safe to pre-configure: branch name / address / phone /
timezone (Branch columns), opening hours (the existing `BranchOpeningHour` model and `parseSchedule`, the same rules as
`UpdateBranchHoursDto` / the Staff hours screen), and the Restaurant switches `pickupEnabled`, `deliveryEnabled`,
`tableOrderingEnabled`, `whatsappOrderingEnabled`.

## 2. Case view additions (backward compatible)

- `details.operations` (above), always present.
- `operations` (additive, `null` for a DEMO): `{ limits: { maxAdditionalBranches, source: "PLATFORM_CAP" }, ordering: { state, decision } }`.
  `state` is `READY | PACKAGE_REQUIRED | PACKAGE_NOT_AVAILABLE`; `decision` (the "orderingPreview") is null unless an
  ACTIVE package is chosen. Recomputed on EVERY read from the package as it is now (a package can change or be
  archived after the draft was saved).
- `problems.operations` (additive): `[{ code, branch? }]`. The key is ABSENT while nothing is wrong, so every
  pre-V2 reader and assertion still sees `{ customer, mode, menu }`.
- Refusals (`ONBOARDING_INCOMPLETE`, 422) may carry `details.operations` and the codes in `error.problems`.

Problem codes (`apps/api/.../onboarding-operations.ts`, messages `onboarding.branches.problem.<CODE>`):
`OPS_BRANCH_LIMIT_EXCEEDED`, `OPS_BRANCH_NAME_INVALID`, `OPS_BRANCH_ADDRESS_TOO_LONG`, `OPS_BRANCH_PHONE_INVALID`,
`OPS_BRANCH_TIMEZONE_INVALID`, `OPS_BRANCH_HOURS_INVALID`, `OPS_BRANCH_HOURS_SCHEDULE_EMPTY`,
`OPS_PRIMARY_HOURS_INVALID`, `OPS_PRIMARY_HOURS_SCHEDULE_EMPTY`, `OPS_WHATSAPP_NUMBER_REQUIRED`.

Where the problems are enforced: reported in every case view (edit time), re-checked by submit-for-review and by the
provisioning claim (against the package features as they are then), and re-checked once more inside the provisioning
transaction. An EMPTY draft never blocks anything (the steps stay optional). A draft that is present but wrong does
block review / provisioning, so operator intent is never silently dropped (see §7).

## 3. Ordering decision table (product-policy default — for reviewer sign-off)

Inputs: the chosen package's authoritative `FeatureMap` (`resolveFeatures([], package feature keys)`, a new
restaurant has no overrides), the recorded `details.restaurant.whatsapp` normalized exactly as provisioning writes
`Restaurant.whatsappNumber` (`normalizePhone('whatsapp')`, international format), and the draft's `ordering`.
The guest-facing result is always computed by the existing `effectiveOrdering` — nothing is re-implemented.

Existing contract: when WhatsApp ordering is on, Pickup / Delivery orders go to WhatsApp INSTEAD of the dashboard.
So it is never switched on silently when the dashboard can already receive them.

| Package allows | Valid WhatsApp number | Operator choice | `whatsappOrderingEnabled` written | Pickup/Delivery go to |
| --- | --- | --- | --- | --- |
| DASHBOARD only | any | – | false | dashboard |
| WHATSAPP only | yes | – (automatic) | **true** | WhatsApp |
| WHATSAPP only | no / invalid | – | false | nowhere (warning `NO_ORDER_DESTINATION` + number warning) |
| DASHBOARD + WHATSAPP | yes | Dashboard (default) | false | dashboard |
| DASHBOARD + WHATSAPP | yes | WhatsApp | **true** | WhatsApp |
| DASHBOARD + WHATSAPP | no / invalid | WhatsApp | false + problem `OPS_WHATSAPP_NUMBER_REQUIRED` | dashboard |
| TABLE only / menu-only | any | – | false | nowhere |

- Table ordering is never forced: `tableOrderingEnabled` keeps its default (true) unless the operator switches it off,
  and `effectiveOrdering` ignores it unless `TABLE_ORDERING` is entitled. Pickup / Delivery switches work the same way.
- A stored WhatsApp choice for a package that no longer offers both destinations is inert (never a dead end, never a
  problem); the preview shows what will really happen.
- In the console the destination choice is shown only when both destinations are entitled; WhatsApp is disabled with
  an explanation and a link to the customer step when the number is missing or invalid.
- Preview payload (`operations.ordering.decision`): `entitlements`, `whatsappNumber` (`VALID|MISSING|INVALID`),
  `routing` (`DASHBOARD|WHATSAPP|NONE`), `choiceAvailable`, `whatsappChoiceBlocked`, `switches` (exactly what is
  written), `effective` (the `effectiveOrdering` result) and `warnings`.

## 4. Limits

No package carries a branch limit today: the `Package` model has no such field and Staff `POST /branches` has no cap.
Inventing a per-package rule is out of scope, so the console shows an honest platform bound:
`DEFAULT_ADDITIONAL_BRANCH_LIMIT = 20` additional branches (`MAX_STORED_BRANCHES = 50` is the storage cap of the
sanitizer). `branchLimitFor(features)` is the single place to read a future per-package limit from; the view already
carries `limits.source = "PLATFORM_CAP"`. Exceeding it is `OPS_BRANCH_LIMIT_EXCEEDED` at edit time, at submit and at
provisioning. More branches can always be added later in Staff.

## 5. Provisioning atomicity

All writes happen inside the existing `provision()` transaction in `onboarding-provisioning.service.ts`, right
before the case checkpoint (`restaurantId`, `restaurantProvisionedAt`, status `MENU_SETUP`) in the same transaction:

1. the case row is locked (`FOR UPDATE`) and the package is locked `FOR SHARE` (existing);
2. `provisionRestaurant` creates the tenant and the primary branch (unchanged);
3. `OnboardingOperationsService.apply` re-reads the package features in the same transaction, re-validates the draft
   (refuses with `ONBOARDING_OPERATIONS_INVALID`), requires the restaurant to hold exactly its one primary branch
   (`ONBOARDING_OPERATIONS_NOT_FRESH`), then writes the Restaurant switches, the primary hours and each additional
   branch (`createBranchPublicId`, INACTIVE as in Staff branch creation, `hoursMode` + `branch_opening_hours` rows);
4. the checkpoint is written and the transaction commits.

Consequences: a crash anywhere before commit leaves no tenant, no branches and no switches (the retry starts from the
claim again and creates exactly N); once committed, the retry paths (menu failure, trial failure, double retry, two
concurrent retries) start at `MENU_SETUP`, never call `provision()` again and never re-apply the settings, so later
owner / Staff edits (renamed or deactivated branches, changed hours, switched ordering options) are never overwritten.
Two concurrent first provisions serialize on the case lock: one creates, the other replays. Because creation and the
checkpoint are one transaction, no per-branch identity mapping or extra checkpoint column is needed; the
"exactly one branch before applying" guard is the safety net against any future code path that would re-run it.
The audit event `onboarding.restaurant_provisioned` additionally records `additionalBranches` and
`whatsappOrderingEnabled`.

## 6. Migration / rollback

None. The feature adds no column, table or index: `details` is the existing JSON column, `Restaurant` / `Branch` /
`BranchOpeningHour` already hold every written value. The reserved migration name
`20261203110000_onboarding_operations` is not used. Rollback = deploy the previous API: stored
`details.operations` is ignored by the old sanitizer's `readDetails` (unknown key dropped on the next write; it was
never read), and a restaurant provisioned with extra branches simply keeps them as ordinary Staff-managed branches.

## 7. Decisions and limitations to review

- Product-policy defaults (recommended defaults adopted for the stabilization pass, 2026-12-03; maximum 20 additional branches, delivery zones out of scope, import grant policy unchanged): (a) WhatsApp-only + valid number switches WhatsApp ordering on
  automatically; (b) combined packages default to Dashboard and need an explicit operator choice; (c) additional
  branches are created INACTIVE, matching Staff `POST /branches`, and require explicit activation — the review row says
  "created INACTIVE" and the handoff step shows a warning with the count; (d) invalid
  operations data blocks review / provisioning (an empty draft never does), avoiding silent loss of operator input.
- Not included (needs business rules that do not exist or money inputs): delivery zones, fees and minimums; a
  per-branch pickup / delivery / table switch (these switches are Restaurant-level); `temporarilyClosed` at
  creation; per-branch bilingual names; Staff accounts / branch access grants; a per-package branch limit.
- Delivery stays switched on by default but has no zones until Staff adds them (the console says so).
- Package features are read at READ COMMITTED inside the provisioning transaction; a platform edit of the package's
  features committed between the claim and the apply is honoured by the apply (the latest committed value wins).
- The preview in the console can lag the draft by the autosave delay; it shows an "updating" hint meanwhile.

## 8. Tests

Unit (`apps/api`, `npx jest src/platform/onboarding`): `onboarding-operations.spec.ts` — sanitizer (accepts, merge /
replace rules, unknown keys at every depth, caps, duplicate / malformed keys), legacy cases, validation (names, phone,
timezone, hours through `parseSchedule`, limit, WhatsApp choice), the ordering matrix (dashboard-only, WhatsApp-only
with / without / invalid number, table-only, combined default / WhatsApp / no number, menu-only, switches) checked
against `effectiveOrdering`, and re-evaluation for a changed / archived / missing package; DEMO yields no view.

Real PostgreSQL e2e: `apps/api/test/onboarding-operations.e2e-spec.ts` — edit-time validation and limits, hard cap,
unknown keys, legacy single-branch provisioning unchanged, multi-branch provisioning with settings and hours read back
through `BranchHoursService`, every matrix row through `EntitlementsService` + `effectiveOrdering`, rollback of the
extra branches with the tenant, apply failure, interruption after the checkpoint with owner changes preserved across
retry / double retry / concurrent retries, concurrent first provisions, tenant isolation, DEMO unaffected.

UI contract (`tests/contract/onboarding-operations.spec.ts`): pure draft / hours / patch helpers, explanation mapping
for every package kind against the server decision, i18n key parity and placeholder parity, problem-code coverage.
