# Branch-Level WhatsApp Routing With Restaurant Fallback

**Status:** **Merged, not deployed** (F1). PR #133, merge commit `5a614b855a6431355a8ecf9b0be9f2269685f13a` (parents:
`95a53729…` and the approved head `341238ae18d3676e35133b18034bdde03cd112bf`). The migration
`20261207130000_branch_whatsapp_number` is merged; applying it to production, like any release, needs a backup and a
separate, explicit approval. The behavior below is recorded as
**DEC-078** in `PROJECT_DECISIONS.md` (owner-approved decisions). The multi-number connection design in section 7 is
**deferred to the Customer Management work** and is not approved for implementation.

Related: DEC-042 (WhatsApp ordering), DEC-043 (entitlements), DEC-062 (verified receipt tracking), DEC-078 (this
feature), `EVOLUTION_WHATSAPP_TRACKING.md`.

## 1. What changed

A Branch may have an optional **WhatsApp order number**. For Pickup and Delivery orders sent through WhatsApp:

1. the Backend reads the **authoritative selected Branch** (ACTIVE, belonging to the QR's own Restaurant);
2. if that Branch has a number, the order message is addressed to it;
3. otherwise it is addressed to the Restaurant's primary WhatsApp number (unchanged behavior);
4. if neither is usable the Guest gets an explicit `409 WHATSAPP_DESTINATION_UNAVAILABLE` and nothing is sent.

The destination is never taken from the client. A body-supplied number, Restaurant id or Branch number is ignored.
A Branch number that exists but is unusable is **never** silently replaced by the Restaurant number (that would
misroute an order to the wrong location).

## 2. Routing is not tracking

| | Routing (this change) | Tracking (DEC-062, unchanged) |
|---|---|---|
| Question | Which WhatsApp number does the Guest's message open? | Can the Platform verify that WhatsApp received it? |
| Source of truth | `Branch.whatsappNumber`, else `Restaurant.whatsappNumber` | `WhatsappConnection` (one Evolution session per Restaurant, linked to the **Restaurant** number) |
| Branch number | Routable | **Never trackable**: no connection exists for it |
| Restaurant number | Routable | Trackable only while the connection is linked, `open` and its owner number equals `Restaurant.whatsappNumber` |

Consequences, all explicit in the code and the UI:

- A message to a Branch number carries **no** `Wayta-Ref` signed reference and the Evolution provider is not called
  for it. The order works as an ordinary WhatsApp order. Nothing is counted as a verified receipt.
- `POST /public/qr/:publicCode/whatsapp-order` returns `routing: { source, tracking, trackingReason }`:
  `source` = `BRANCH` | `RESTAURANT`; `tracking` = `VERIFIABLE` | `NOT_VERIFIABLE`;
  `trackingReason` = `null` | `DESTINATION_NOT_CONNECTED` (a Branch number) | `CONNECTION_NOT_VERIFIED`
  (Restaurant number, but the connection is not currently verified). `VERIFIABLE` only means a signed reference was
  attached; **it never means the order was received**. Only a verified inbound message creates a receipt.
- Branch settings show the effective number, its source and a "Not tracked" badge for Branch numbers.
- The Dashboard "Verified WhatsApp orders" count is Restaurant-connection-only by construction. Orders sent to Branch
  numbers are intentionally absent from it. (Section 7 describes how to include them.)
- **Same number.** A Branch number that equals the Restaurant primary number (compared by digits) *is* the connected
  number. It is stored on the Branch (`source: BRANCH`) but reported `matchesRestaurantNumber: true` and
  `tracking: RESTAURANT_CONNECTION`; Staff see "Same as the restaurant number" and no "Not tracked" badge, and the
  Guest response attempts a signed reference exactly as for the fallback. Only a **distinct** Branch number is
  `NOT_CONNECTED` and untracked.
- `WhatsappConnection.connect`, `verified`, `state`, `today` and `ingest` are untouched. Connecting still derives its
  expected number only from the Restaurant contact, so a Branch number can never be paired by accident.
- Nothing claims a WhatsApp order as received: the Guest handoff still says opening the chat does not place an order,
  and no `Order` row is created.

## 3. Contract

### Schema (additive, nullable)

`branches.whatsapp_number TEXT NULL` plus `CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^\+[0-9]{6,15}$')`.
Migration `20261207130000_branch_whatsapp_number`. No default, no backfill, no rewrite, no new index: every existing
Branch is `NULL` and behaves exactly as before. Existing restaurants and onboarding are untouched: provisioning and
the onboarding wizard never write the column. Rollback: the previous application version ignores the column; the
column can stay in place. Dropping it is only needed to fully revert and only after no code reads it.

### Staff API (existing routes, additive field)

- `POST/PATCH /restaurants/:restaurantId/branches[/:branchId]` accept `whatsappNumber`:
  omitted = unchanged; string = normalized with the existing `normalizePhone('whatsapp', ...)` (international, `+`,
  6-15 digits); `null` or blank = clear (reset to the Restaurant number). Invalid input is
  `400 VALIDATION_ERROR` with `details.fields = [{ field: 'whatsappNumber', code: 'INVALID_PHONE' }]`.
- `GET /restaurants/:restaurantId/branches` (and create/update responses) add `whatsappNumber` and
  `whatsappRouting { override, restaurantNumber, effectiveNumber, source: BRANCH|RESTAURANT|NONE,
  tracking: RESTAURANT_CONNECTION|NOT_CONNECTED|NONE }`.
- **Authority (DEC-078).** Setting, changing or clearing the number needs `branches.manage` **and** all-branches scope.
  Create already required it (`AllBranchesRequiredGuard`). On `PATCH`, any request carrying `whatsappNumber` (or a
  confirmation) from a Branch-scoped Membership is answered `403 PERMISSION_DENIED`
  (`details.field = whatsappNumber`) before any work, even if the value is unchanged. A Branch-scoped manager keeps
  every other field of their assigned Branches (`BranchManagementAccessGuard` and the route Branch id behaviour are
  unchanged; another Tenant gets 403/404). The UI hides the field and reset for those users and shows the effective
  number read-only with an explanation; an unedited form never sends the field.
- **Explicit, pair-bound, atomic confirmation (DEC-078).** A save that changes or clears the Branch's *effective*
  destination is answered `409 WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED` with
  `details { currentNumber, nextNumber }` (the AUTHORITATIVE pair, null = no destination) unless the request carries
  `confirmedWhatsappDestination: { currentNumber, nextNumber }` that equals it (digits compare; both keys required;
  the earlier boolean flag no longer exists and is ignored). Applies to set, replace and reset on update, and to
  create with a number that differs from the inherited one. No change (same number in any format, the Restaurant
  number typed on a Branch already using it, clearing an override equal to the Restaurant number, omitting the field)
  asks nothing and ignores any supplied confirmation.
  - **Atomicity.** The comparison and the write share one transaction. Update takes
    `SELECT ... FROM branches b JOIN restaurants r ... WHERE b.id = :branch AND b.restaurant_id = :restaurant
    FOR UPDATE OF b FOR SHARE OF r` before any write: a concurrent editor of the same Branch waits and then sees our
    result (so its stale confirmation is refused), and a Restaurant contact edit waits for us (so the fallback
    compared against is the one current at the write). Create locks the Restaurant row `FOR SHARE` the same way and
    inserts in the same transaction. The returned routing view uses the locked Restaurant number. No migration, no
    new table. A Branch of another Restaurant cannot be read (both ids in the statement).
  - **Binding.** If the Branch's current effective number or the resulting one differs from what was confirmed, the
    save is refused with the fresh pair and nothing is written; confirming that pair is a new, explicit action.
  - **Form.** The form shows from -> to and needs a second "Confirm and save". While a pair is pending (set by its own
    check or by a Backend 409) the next submit confirms exactly that pair; a Backend 409 replaces the pending pair with
    the Backend's (with a "changed while you were editing" note), nothing is re-sent automatically, and editing or
    resetting withdraws the pending pair. A form that believed "no change" but gets a 409 is confirmed once, not
    looped.

### Guest API

- `409 WHATSAPP_DESTINATION_UNAVAILABLE` with `details { reason: MISSING|INVALID, source }`. Guest copy (AR/EN):
  "This branch cannot receive WhatsApp orders right now. Nothing was sent."
- Unchanged: `WHATSAPP_ORDERING_UNAVAILABLE`, `ORDER_VIA_WHATSAPP_ONLY`, `PICKUP_BRANCH_INVALID`, `BRANCH_CLOSED`,
  idempotency, pricing, promotions, delivery fee/minimum, price-changed handling, opening hours.

### Server-side resolution

Inside the existing dry-run transaction, the Branch is re-read with `status = ACTIVE` and `restaurantId = QR's
restaurant` and the Restaurant's `whatsappOrderingEnabled`/`whatsappNumber` are re-read; a Branch deactivated or a
switch turned off after the first eligibility check never receives a message (`PICKUP_BRANCH_INVALID` /
`WHATSAPP_ORDERING_UNAVAILABLE`). The pure resolver is `apps/api/src/restaurants/whatsapp-destination.ts`.

### Intentional limits

- WhatsApp ordering still requires the Restaurant primary number (`WHATSAPP_NUMBER_REQUIRED`, clearing it switches
  ordering off, setup readiness requires it). A Branch number does not satisfy or enable it, and restaurants with
  branch numbers only are out of scope. If the primary number is cleared the override is retained but unused
  (verified by e2e).
- The Branch number routes only while WhatsApp ordering is on (Settings > Ordering) and entitled. With ordering off
  the app takes Pickup/Delivery orders exactly as before.
- The Guest "WhatsApp us" contact button (`GuestContact`) is a contact channel, not order routing. It continues to use
  the Restaurant contact number (verified by e2e: it never exposes a Branch number). Showing a Branch number there
  would be a separate product decision.

## 4. Entry-point and readiness audit

| # | Entry point / check | File | Result |
|---|---|---|---|
| 1 | `POST /public/qr/:publicCode/whatsapp-order` (the only place a wa.me link is built) | `public-orders.controller.ts` | Changed: destination from Branch, routing view, tracking only for the connected number |
| 2 | WhatsApp dry-run pricing and eligibility | `public-orders.service.ts` | Changed: ACTIVE Branch re-read, destination resolution, new refusal. GENERIC QR only (Table QR stays `QR_NOT_FOUND`) |
| 3 | App `POST /public/qr/:publicCode/orders` with WhatsApp on | same | Unchanged: `ORDER_VIA_WHATSAPP_ONLY` still blocks Pickup/Delivery in the app |
| 4 | `effectiveOrdering` (menu + order endpoint share it) | `effective-ordering.ts` | Unchanged: entitlement `WHATSAPP_ORDERING` + switch + primary number |
| 5 | Public menu `context.ordering.whatsapp` | `public-menu.service.ts` | Unchanged; no number is exposed in the menu |
| 6 | `ordering-options` switch (needs entitlement + primary number) | `restaurant-profile.service.ts` | Unchanged |
| 7 | Clearing the primary number switches ordering off | same | Unchanged |
| 8 | Restaurant setup readiness (`whatsapp` channel needs a primary number) | `restaurant-setup.service.ts` | Unchanged; a Branch number does not satisfy it |
| 9 | Onboarding V2 `decideOrdering` / provisioning writes `Restaurant.whatsappNumber` | `onboarding-operations.ts`, `onboarding-provisioning.service.ts` | Unchanged; never writes `Branch.whatsappNumber` |
| 10 | Tracking `connect`, `connect/code`, `state` | `whatsapp-tracking.service.ts` | Unchanged; Restaurant number only |
| 11 | Tracking `prepare` (signs a reference) | same | Unchanged; already refuses any number other than the connected one. Controller no longer calls it for a Branch number |
| 12 | Tracking webhook `ingest` and receipts | same | Unchanged; branch id in a signed reference must be an ACTIVE Branch of the connected Restaurant |
| 13 | Tracking `today` / Dashboard panel | same + `WhatsappOrdersPanel` | Unchanged; counts only receipts (Restaurant connection) |
| 14 | Guest contact "WhatsApp us" | `GuestContact.tsx` | Unchanged (contact, not routing) |
| 15 | Dev/demo seeders (`demo.service`, `dev-set-feature`) | | Unchanged; Branch column stays `NULL` |
| 16 | Staff Branch create / update (`whatsappNumber`) | `branches.controller.ts`, `branches.service.ts`, `BranchFormDialog.tsx` | New: all-branches authority (403 otherwise), explicit confirmation of a changed/cleared effective destination (409), same-number labelling (DEC-078) |

## 5. Verification

Backend unit (`whatsapp-destination`, `branches.service/controller/dto`, `whatsapp-tracking`), real-PostgreSQL
e2e (`test/branch-whatsapp-routing-http.e2e-spec.ts`: column/CHECK, set/normalize/reset, all-branches authority and
tenancy, explicit pair-bound confirmation, deterministic concurrent-editor and stale-fallback races (forced with held row locks), same-number labelling, Pickup/Delivery routing and fallback, inactive/foreign Branch,
missing/unusable numbers, primary-number requirement and Guest contact preserved, APP ordering preserved, tracking
untouched), web contract test, and a disposable browser-to-API suite (`apps/web/e2e/whatsapp-routing/run.sh`: Staff
EN/AR settings with the confirmation step, reset, same-number, all-branches-only authority and tenancy, Guest
Pickup/Delivery handoff, explicit unusable destination, inactive Branch). Exact commands and results are in the Draft PR.

Not verified here: a live Evolution/WhatsApp device, production data, manual accessibility review, real device
RTL screenshots.

## 6. Risks

- A Branch number is **untracked**: restaurants that rely on the verified count will not see orders sent to Branch
  numbers. This is displayed in settings but is a product trade-off until section 7 ships.
- (Resolved by DEC-078) A Branch-scoped manager can no longer choose the destination; only all-branches managers can.
- The Branch settings API response shape gained two fields (additive; four existing exact-shape e2e assertions were
  updated).
- A mistyped but valid-looking number routes orders to a stranger. Mitigations: strict international validation,
  explicit, pair-bound confirmation of every change/clear (DEC-078), visible effective number, one-click reset. No test-message
  confirmation exists; the confirmation is read-and-confirm, not proof of ownership of the number.
- Under concurrent editing the pair binding can ask a Staff member to confirm again (by design); the Branch row is
  locked only for the duration of one short transaction.

## 7. Tenant-safe multi-number connection design (for the customer-management work)

> **2026-12-10 update (proposal, not approved).** A refined design supersedes the per-Branch connection shape below
> (one verified connection per *distinct number* per Tenant, shared destinations reuse it, `WT2` destination binding, a
> pre-implementation gate and the D1-D17 checklist):
> [WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md](../05-future-proposals/WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md).
> The Staff screen `/settings/whatsapp` (existing APIs only) now shows routing and the real primary connection status in one
> place; distinct Branch numbers stay routing-only.

Today `whatsapp_connections` has `restaurant_id` as its primary key: exactly one Evolution session per Restaurant,
bound to the Restaurant number. To track Branch numbers the connection must become one-per-number while staying
tenant-safe. Proposed (not implemented, needs owner approval; expand/contract migrations, additive first):

1. **Shape.** `whatsapp_connections.id UUID PK`; keep `restaurant_id NOT NULL`; add `branch_id UUID NULL`
   (NULL = the Restaurant primary connection) and `destination_digits VARCHAR(15) NOT NULL` (the number this session
   must own). Constraints:
   - composite FK `(branch_id, restaurant_id) -> branches(id, restaurant_id)` (the `@@unique([id, restaurantId])` on
     `Branch` already exists for this pattern, as `promotion_branches`), so a connection can never point at another
     Tenant's Branch;
   - partial unique `(restaurant_id) WHERE branch_id IS NULL` and `(restaurant_id, branch_id) WHERE branch_id IS NOT NULL`;
   - global unique `destination_digits` for linked connections, so a number can never be claimed by two Tenants;
   - `instance_name` and `webhook_secret_hash` stay globally unique; instance name `wayta-<restaurantId>-<branchId|r>`.
2. **Resolution.** `prepare(restaurantId, destinationNumber)` looks up the connection by
   `(restaurant_id, destination_digits)` instead of assuming one. A destination with no verified connection stays
   `NOT_VERIFIABLE` (this change already models it).
3. **Receipts.** Add `connection_id` (FK, same tenant) to `whatsapp_order_receipts`; include it in the signed reference
   payload; ingest resolves webhook secret -> connection -> Tenant, and verifies provider `ownerJid` equals that
   connection's `destination_digits` (the existing exact-number check, per connection). Reports gain a per-Branch /
   per-number breakdown; the Dashboard count stays "received only".
4. **Connecting.** The expected number is still derived server-side (never from the browser): the Restaurant number
   for the primary connection, `Branch.whatsappNumber` for a Branch connection. Pairing keeps its guards
   (auth, CSRF, `restaurant.manage`, entitlement, readiness). Whether a Branch-scoped manager may pair their own
   Branch's number (vs `allBranches` only) is an open decision.
5. **Entitlements.** `WHATSAPP_ORDERING` remains the gate. A limit or sub-feature for the number of connections
   (provider cost, quota) needs a decision.
6. **Migration.** Expand: add nullable columns and backfill `id`, `destination_digits` from the Restaurant number for
   existing rows with `branch_id NULL`; dual-read; contract: switch the PK and drop the old assumption. Never delete a
   provider instance to fix a mapping; back up Evolution and PostgreSQL first.
7. **Changing or clearing a Branch number** must disconnect or re-verify its connection (a stale link to a number the
   Branch no longer uses must not keep producing receipts).

Deferred to Customer Management by DEC-078 (nothing here is implemented). Open decisions: who may pair a Branch
number (authority for changing the number is already all-branches only), connection limits and pricing, whether
Branch-only restaurants (no primary number) are supported, whether the Guest "WhatsApp us" contact should follow the
Branch number, and whether a test-message confirmation step is required when a number is saved.
