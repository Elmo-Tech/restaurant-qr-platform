# WhatsApp management and multi-number verified tracking — design for approval

**Status:** PROPOSAL for owner approval of **multi-number tracking (M)**, which is **not implemented**. Written 2026-12-10 on
`origin/main` at `46a8847aa333a6e8801315d0a39643603cc2e180`. The **U1** slice of §3.1 (a unified management screen that uses
the existing APIs only) is implemented by the same Draft PR as this document; it changes no backend contract, schema,
migration, dependency or provider configuration. Multi-number tracking belongs to the **paused** Customer Management track
(F3.2 in [DEVELOPMENT_HANDOFF.md](../00-product/DEVELOPMENT_HANDOFF.md)) and must not start until the pre-implementation
gate in §7A is closed and the owner answers the checklist in §8. Customer Management, Loyalty, Ratings and Phase 6B stay
paused.

It **supersedes the connection shape proposed in
[BRANCH_WHATSAPP_ROUTING.md §7](../02-technical/BRANCH_WHATSAPP_ROUTING.md#7-tenant-safe-multi-number-connection-design-for-the-customer-management-work)**
(see §4.1: one connection per *distinct number*, not per Branch) only if approved.

Related: DEC-042, DEC-043, DEC-062, DEC-078 ([PROJECT_DECISIONS.md](../00-product/PROJECT_DECISIONS.md));
[EVOLUTION_WHATSAPP_TRACKING.md](../02-technical/EVOLUTION_WHATSAPP_TRACKING.md);
[RESTAURANT_SETTINGS_APPROVED_UX.md](../03-ui-ux/wayta-approved/RESTAURANT_SETTINGS_APPROVED_UX.md).
UX prototype: [prototype.html](../03-ui-ux/wayta-approved/evidence/whatsapp-management-prototype/prototype.html)
(static, sample data, EN/AR switch) and the screenshots beside it.

---

## 1. Audit of what exists today

### 1.1 DEC-078 as implemented (F1, merged, not deployed)

- A Branch has an optional `whatsapp_number` (`branches.whatsapp_number`, nullable, E.164 CHECK). Pickup / Delivery
  WhatsApp orders go to the **selected Branch's** number, else the Restaurant primary number; an unusable configured
  override fails closed (`409 WHATSAPP_DESTINATION_UNAVAILABLE`), never silently falls back.
- Changing the number needs `branches.manage` **and** all-branches scope plus an exact, pair-bound, atomic confirmation.
- **Routing is not tracking.** A *distinct* Branch number carries no `Wayta-Ref`, the provider is not called, and the
  Branch API reports `tracking: NOT_CONNECTED`. A Branch number equal (by digits) to the Restaurant number is that
  number: `tracking: RESTAURANT_CONNECTION`.
- Verified tracking (DEC-062) is unchanged: **one** Evolution session per Restaurant (`whatsapp_connections`, primary
  key `restaurant_id`), linked to the Restaurant number.

### 1.2 Where WhatsApp is managed today (actual routes)

| Concern | Where the Staff user does it | Route / component | Gate |
|---|---|---|---|
| Primary Restaurant number | Settings → Profile → Contact | `/settings/profile` `ContactCard` | restaurant settings |
| WhatsApp ordering on/off | Settings → Ordering (also Guest QR "ordering options" card) | `/settings/ordering`, `/settings/guest-qr` | `restaurant.manage` + all branches + entitlement `WHATSAPP_ORDERING` |
| Branch number (routing) | Settings → Branches → edit Branch | `/settings/branches` `BranchFormDialog` | `branches.manage` + all branches (DEC-078) |
| Pairing / connection status | **Dashboard** and Restaurant home (not Settings) | `WhatsappConnectionCard` (mounted by `OperationsDashboard.tsx` and `[restaurantId]/page.tsx`); `/settings/ordering` only shows a link to `#whatsapp-connection` | view: all branches + settings view; pair: `restaurant.manage` + all branches |
| Verified order count | Dashboard | `WhatsappOrdersPanel` → `GET .../whatsapp-tracking/today` | analytics + all branches |

Backend routes (`apps/api/src/whatsapp-tracking/whatsapp-tracking.controller.ts`): `GET .../whatsapp-tracking/connection`,
`POST .../connect`, `POST .../connect/code` (off unless `WHATSAPP_PAIRING_CODE_ENABLED`), `GET .../today`, and the
webhook `POST /whatsapp-tracking/webhook/:secret`. Branch routes: `GET/POST/PATCH /restaurants/:id/branches[/:branchId]`
with `whatsappRouting`.

### 1.3 Findings

1. **No single screen answers "what happens to a Branch's WhatsApp orders and can we verify them?"** The answer is
   spread over four pages. Branch settings show "Not tracked" for distinct numbers but the *primary* number's real state
   (linked / not linked / wrong device / provider down) is only on the Dashboard.
2. **The Branch API's `tracking` field is derived from number equality only.** `RESTAURANT_CONNECTION` means "this is the
   Restaurant's number", **not** "the connection is currently verified". Staff can read "tracked" while no device is
   linked. A truthful unified screen needs real connection state next to each effective number (§3).
3. **The signed reference does not bind the receiving number.** `WT1` signs `restaurantId | payload | message digest`
   with `branchId`, amount and order type in the payload (`signed-whatsapp-reference.ts`). With one number per tenant that
   is sufficient. With several numbers in one tenant a valid reference forwarded to a *different* linked number of the same
   tenant would verify. Multi-number needs a new reference version that binds the destination (§4.4).
4. **Ingest does not check that the Branch's effective destination equals the connection's number**; it only checks the
   Branch is ACTIVE and belongs to the tenant (`ingest`, step "branch-not-active"). Harmless today (one number), required
   with several.
5. **Changing the Restaurant number silently orphans the session.** `verified()` compares the live device owner with the
   *current* Restaurant number, so the old session just stops verifying; there is no "this link is no longer used" state
   and `connect` answers `WHATSAPP_INSTANCE_NUMBER_MISMATCH` without explanation in the UI.
6. **`whatsapp_connections.linked_number` and `.state` exist but are never read or written** (only the creating
   migration `20261122090000_evolution_whatsapp_order_tracking` mentions them). Status is computed live from two provider
   calls (`connectionState` + `fetchInstances`) on every `prepare` and every `state`; webhook ingest repeats them.
7. **Branch-scoped managers cannot see any tracking state** (all tracking routes require `AllBranchesRequiredGuard`); the
   Branch settings page shows them the routing view only.
8. `today` is a Restaurant-wide UTC-day count; there is no per-Branch / per-number breakdown although receipts store
   `branch_id`.
9. **Doc drift (not fixed here):** the header of `EVOLUTION_WHATSAPP_TRACKING.md` still says "no database migration"
   although the migration exists. Report only.

Existing contracts that must not break: `connection`/`connect`/`connect/code`/`today` request and response shapes, the
Branch `whatsappRouting` fields, `routing{source,tracking,trackingReason}` on the Guest handoff, the all-branches and
confirmation rules, and "a click or wa.me launch is never a received order".

---

## 2. Concepts shown to Staff (one vocabulary)

| Term | Meaning | Source of truth |
|---|---|---|
| **Primary (Restaurant) number** | The default destination; also the Guest "WhatsApp us" contact. Required for WhatsApp ordering. | `Restaurant.whatsappNumber` |
| **Effective number** (per Branch) | Where that Branch's WhatsApp orders go: its own number, else the primary. | `Branch.whatsappNumber` ?? `Restaurant.whatsappNumber` |
| **Routing** | *Inherited* (uses primary) or *Custom* (own number; "Custom, same as restaurant number" when equal). Says where the customer's message opens. | Branch / Restaurant records |
| **Verified tracking** | Wayta received the customer's **signed** order message on a **linked device whose number is that destination**. Never "accepted", "prepared" or "paid". Opening WhatsApp alone never counts. | Connection + receipt |
| **Connection status** (per distinct number) | `Verified`, `Not linked`, `Waiting for device`, `Wrong number linked`, `Provider unavailable`, `Not in use`; plus the Restaurant-level `WhatsApp ordering is off`. | Live provider check (as today) |

The screen states the routing/tracking distinction in two always-visible, colour-and-text-coded blocks ("1. Routing — where
the message goes", "2. Verified tracking — Wayta confirms it arrived") and never uses one badge for both.

---

## 3. UX design (prototype: `evidence/whatsapp-management-prototype/`)

**Route.** New read/pair page `/staff/restaurants/[restaurantId]/settings/whatsapp` ("WhatsApp orders"), added to the
Settings hub. Existing pages stay and link to it: Profile (number field help: "Which branches use this?"), Ordering (the
existing link to the Dashboard becomes a link here), Branches (the "Not tracked" badge becomes a link), Dashboard card
(summary line "2 of 3 numbers verified → Manage"; the full pairing card moves behind it **only after** the new page is
approved and tested — until then both work).

**Layout (top to bottom):**

1. *Two different things* explainer (routing vs verified tracking), plus "a number can route without being tracked".
2. *Restaurant number (primary)* with its connection badge and an "Edit in Profile" link (editing stays where it is).
3. *Branches* table: Branch · Receives orders on (number, **Inherited / Custom / Custom same as restaurant**, "Shared
   with N other branches") · Verified tracking badge + one-line reason · action (*Link this number* / *Re-link* /
   read-only *View*). Phones: each Branch becomes a labelled card, no horizontal scroll.
4. *Numbers and their connections* (multi-number only): one row per **distinct** number with the branches that use it and
   one connection badge/action. Shared numbers are linked once.
5. *What each status means* (eight statuses, AR/EN) and a short FAQ. Reuses the F2 Help Assistant for navigation.

**Scenarios shown in the prototype.** *Today (F1)*: distinct Branch numbers show **Not tracked** with "Orders still go to
this number, but Wayta cannot verify they arrived" — no action. *After multi-number*: the same Branches show **Not linked**
/ **Wrong number linked** with *Link this number*.

**Permissions.** Pairing keeps today's gate (`restaurant.manage` + all branches). A Branch-scoped manager sees a read-only
banner and *View* only (decision D3). The Backend stays authoritative; the UI only hides what it will refuse.

**RTL / a11y.** Logical layout, numbers in `<bdi dir="ltr">`, status = text + dot (never colour only), 44 px actions,
visible focus, `prefers-reduced-motion` respected, no motion beyond a 0.2 s badge fade. Everything is bilingual with
identical keys. Not yet validated with a screen reader, real devices or text zoom (prototype only).

### 3.1 Two delivery levels (recommended split)

- **U1 — unified management screen, no schema and no new backend contract (implemented in the Draft PR that carries this
  document).** Route `/staff/restaurants/[restaurantId]/settings/whatsapp`. Composes the existing `GET /branches`
  (`whatsappRouting`), `GET .../whatsapp-tracking/connection` and the existing pairing card for the **primary** number.
  Authorized members can edit the primary number (existing `PATCH .../contact`), set / replace a Branch override and reset a
  Branch to inherit the primary number (existing partial `PATCH .../branches/:id` with DEC-078's pair-bound confirmation).
  The real primary connection status is shown; a Branch number that equals the primary number is labelled "same number" and
  is only "verified" while the primary connection actually is. A distinct Branch number is explicitly **routing only**.
- **M — multi-number verified tracking** (this document §4–§7). Needs schema, API and provider changes. Do not start until
  approved.

Recommendation: approve **U1 now** as a normal UX slice; keep **M** gated on the decisions in §8.

---

## 4. Multi-number design

### 4.1 Identity: one connection per distinct number, per Tenant

The earlier §7 proposal keyed connections by `(restaurant, branch)`. That would link a number twice when two Branches
share it. Proposed instead: **a connection is identified by `(restaurant_id, destination_digits)`**. Any number of Branches
(and the primary) that route to the same digits use that **one** connection. Whether a connection is "primary" is
derived (digits equal `Restaurant.whatsappNumber`), not stored.

Schema sketch (additive first, not applied anywhere):

- `whatsapp_connections`: add `id UUID` (becomes the PK later), `destination_digits VARCHAR(15)` (the number this session
  must own; backfilled), keep `instance_name`, `webhook_secret_hash`, `restaurant_id`. Reuse the unused `linked_number`:
  set only when the provider check proves `ownerJid` equals `destination_digits`.
- Constraints: `UNIQUE (restaurant_id, destination_digits)`; **partial** `UNIQUE (linked_number) WHERE linked_number IS NOT NULL`
  so a number can be *verified* for only one Tenant. The claim is made when a device is proven, **not** when pairing
  starts — otherwise a Tenant could squat a number it does not own and block the real owner. The second Tenant gets a
  generic `409 WHATSAPP_NUMBER_ALREADY_CONNECTED` (no hint who) and that number simply stays untracked (routing still works).
- `whatsapp_order_receipts`: add `connection_id UUID NULL` (FK, `ON DELETE RESTRICT`, same Tenant enforced in code and by
  a composite FK if the connection gets `UNIQUE(id, restaurant_id)`). Historical rows stay `NULL` and are read as "the
  Restaurant primary connection" — **no backfill, no rewrite of history**.
- No `branch_id` on connections. Per-Branch reporting comes from the receipt's existing `branch_id`.

### 4.2 Resolution and "in use"

For a destination (digits) in a Tenant: connection = row with that `destination_digits`. A connection is **in use** only
while the Restaurant has WhatsApp ordering on and entitled **and** the Restaurant primary or an ACTIVE Branch override
equals those digits. A connection that is not in use never produces receipts and shows *Not in use* (it is kept, never
deleted, and is reused automatically if the number comes back). No provider mutation is needed for this state.

### 4.3 Pairing with the existing Evolution infrastructure

- Same provider, same endpoints, same private env (`EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `WAYTA_API_PUBLIC_URL`,
  `WHATSAPP_ORDER_SIGNING_KEY`); **no new service, no new dependency**.
- One Evolution instance per connection. Existing instance keeps its name `wayta-<restaurantIdNoDashes>`; new ones are
  `wayta-<restaurantIdNoDashes>-<first 10 hex of sha256(digits)>` (≤ 70 chars, deterministic so a retried setup finds the
  same instance; `findExactInstance` exact-match rule unchanged).
- Webhook secret keeps the existing deterministic HMAC (`restaurantId|instanceName`) — unique per instance, so
  `webhook_secret_hash` stays globally unique. Existing webhooks are untouched.
- **The number is never taken from the browser.** New action `POST .../whatsapp-tracking/numbers/connect` takes
  `{ branchId?: uuid }` (omit = primary) and the Backend derives the number from the saved Branch / Restaurant record, then
  find-or-creates the connection for those digits. Pairing keeps every guard: Auth, CSRF, `restaurant.manage`,
  all-branches, entitlement, readiness, exact-instance + webhook-ownership checks, QR first, pairing code only behind its
  existing off-by-default flag.
- **Ownership proof:** pairing is a QR scan from the phone that owns the number, and the provider's `ownerJid` must equal the
  expected digits (existing exact check, per connection). A mistyped but valid number that nobody owns simply never
  verifies — this also fixes the DEC-078 gap "no proof the Staff member owns the number".
- Safety valve: server-side cap on connections per Restaurant (env, default proposed 5; decision D4).
- Existing routes (`connection`, `connect`, `connect/code`, `today`) keep their shapes and keep meaning "the primary number".
- New read: `GET .../whatsapp-tracking/overview` → per distinct number `{ digits, branches[], inUse, status }` and per
  Branch `{ effectiveNumber, source, status }`; additive; same guards as `connection`.

### 4.4 Signed reference `WT2` (preserves `WT1`)

- `WT2` has the same token layout; the HMAC additionally covers the **destination digits**:
  `HMAC(key, restaurantId | payload | destinationDigits | digest(message))`. The verifier derives the digits from the
  connection that received the message, so a reference issued for number X does not verify on number Y even inside one Tenant.
- `prepare(restaurantId, branchId, quote, baseMessage)` resolves the Branch's effective number, finds its connection, runs
  the verified check for **that** connection, and issues `WT2`. No verified connection → no reference → ordinary
  unsigned WhatsApp order, exactly today's `NOT_VERIFIABLE` path.
- **`WT1` stays valid for in-flight messages**: for 24 h (the existing `MAX_AGE_SECONDS`) a `WT1` is accepted **only** by
  the connection that is the Restaurant's legacy primary one. After that window the `WT1` branch of the verifier is removed
  in a later cleanup release. No customer-visible change to the message text.
- Ingest additionally checks that the Branch in the reference is ACTIVE, belongs to the Tenant **and** that its effective
  destination equals the connection's number (defence in depth, cheap).
- Idempotency unchanged: `reference` unique, `(restaurant_id, provider_message_id)` unique.

### 4.5 Shared destinations

Primary + any Branches (or several Branches) using the same digits → one connection, one pairing, one webhook. Receipts
keep the originating `branch_id` from the signed reference, so per-Branch reports remain correct. A Branch number typed in
a different format but equal by digits is the same destination (same normalisation the code already uses).

### 4.6 Changes, revocation, failure

- **Number changed or cleared:** DEC-078's pair-bound confirmation stays. The old connection becomes *Not in use* and stops
  counting; it is not logged out or deleted (no provider mutation). The confirmation dialog gains one line when the old
  number was verified: "Orders to the new number are not tracked until it is linked."
- **Device logged out / wrong owner / provider down:** per-connection status as today, computed live; one connection
  failing never changes another's status or any order. Guest ordering and wa.me never depend on the provider (unchanged
  fallback: unsigned ordinary order).
- **Known limit:** an order sent in the seconds before a number change may be received on the now-unused number and not
  counted. Accepted conservative behaviour (never over-count).
- **Concurrency:** connection find-or-create is `INSERT … ON CONFLICT (restaurant_id, destination_digits) DO NOTHING`
  then select; pairing is already idempotent per instance name. Number changes keep DEC-078's row lock.
- **Privacy / logging:** unchanged policy — no message bodies, phone numbers, JIDs or tokens in Wayta storage or logs; the
  receipt stores the same minimal fields plus `connection_id`. Provider-side retention flags in
  `EVOLUTION_WHATSAPP_TRACKING.md` apply to every instance.
- **No customer identity.** This design does **not** read the sender number or create customers. Customer identity is
  F3.1/F3.3 and needs its own approval (consent, retention).

---

## 5. Migration strategy (expand → soak → contract; nothing applied)

Principles: forward-only, additive first, no provider mutation, back up PostgreSQL **and** Evolution before each production
step, one logical change per release, mixed old/new API fleet safe at every step.

| Step | Change | Safe because | Rollback |
|---|---|---|---|
| **M0** (U1, optional first) | Frontend-only unified screen | No contract change | Revert the commit |
| **M1** release A | Migration: add `id`, `destination_digits`, `connection_id` (receipts, nullable), partial unique on `linked_number`; backfill `id` and `destination_digits` (digits of the current `Restaurant.whatsapp_number`) for existing rows; **PK stays `restaurant_id`**. Code: read by `(restaurant_id, destination_digits)` with a `findFirst`, still writes one row per Restaurant; `WT2` verifier added, `WT1` kept; `overview` read endpoint | Old code ignores the new columns; one row per Restaurant still | Ignore columns; no data loss |
| **M2** release B (only after A is fully rolled out and soaked) | Migration: swap PK to `id`, add `UNIQUE (restaurant_id, destination_digits)`; code may create a second connection **behind a server flag** `WHATSAPP_MULTI_NUMBER_ENABLED` (default off, per-env like `WHATSAPP_PAIRING_CODE_ENABLED`) | The flag, not the migration, turns the behaviour on; <br>single row/Restaurant until enabled | Disable the flag. Extra rows stay dormant. A rollback to pre-A code is allowed **only** if `SELECT restaurant_id FROM whatsapp_connections GROUP BY 1 HAVING count(*)>1` is empty (verify on staging first) |
| **M3** | Enable the flag on staging with a real device, then for chosen Restaurants | Real-device evidence first | Flag off |
| **M4** cleanup | Remove `WT1` acceptance (≥ 24 h after A is the only version running) | Window already elapsed | Re-add the branch |

**Existing sessions are preserved:** no instance is created, renamed, logged out or deleted by any step; `instance_name`
and `webhook_secret_hash` are not touched; existing webhook URLs keep working. If a Restaurant changed its number after
pairing, its backfilled `destination_digits` equals the *current* number and the live owner check behaves exactly as today
(not verified until the matching device is linked). **Historical receipts are preserved:** no rewrite, `connection_id`
stays `NULL` for them and they are attributed to the primary connection in reports. **Permissions and fallback preserved:**
all existing guards stay, a missing/failed connection yields an ordinary unsigned order.

Pre-flight for M1/M2: dry-run the migration on a restored production copy; check the `HAVING count(*)>1` query; back up
Evolution's PostgreSQL volume; confirm `EVOLUTION_*` env on the target environment. Applying any migration to production is
a separate explicit approval.

---

## 6. Costs and limits

Facts from the code or repo are stated plainly; anything outside the repo is **marked "verify"** and must be confirmed
against Evolution/WhatsApp documentation or measured on staging before commitments are made.

- **Software cost.** No new service, library or per-number code licence in Wayta. Evolution API v2.3.7 is already
  deployed by the operator; **verify** its licence terms for N instances.
- **Infrastructure.** One Evolution instance (a long-lived WhatsApp Web socket + its own Postgres rows) **per distinct
  number**. Memory/CPU per instance is **not measured** — plan a staging capacity test (e.g. 10 / 25 / 50 idle instances,
  with inbound bursts) before promising numbers. Provider storage grows per instance; the retention flags in
  `EVOLUTION_WHATSAPP_TRACKING.md` must be applied and checked (`MESSAGES_UPSERT` must still emit with message persistence
  off — still an open QA item there).
- **Request cost on checkout.** Unchanged in shape: each signed handoff does today's two provider calls (connection state +
  instance lookup) for the **one** destination. Shared numbers do not multiply it. If latency matters later, a short per-
  connection status cache is a separate decision (never cache across Tenants).
- **WhatsApp-side limits (verify).** Each connection is a linked-device (companion) session of the number's own WhatsApp
  account; WhatsApp limits the number of linked devices per account, and logs a companion out if the primary phone stays
  offline too long. The Restaurant therefore must keep a phone with that number reachable. We receive only: the code never
  sends messages, which lowers (does not remove) the risk of the unofficial protocol being restricted. Evolution's
  Baileys integration is **not** the official WhatsApp Business Platform; moving to the official Cloud API would be a
  different product/cost decision (per-conversation fees, number onboarding) and is out of scope here.
- **Plan limits.** Entitlements today are booleans (`WHATSAPP_ORDERING`), there is no numeric limit mechanism. Options in D4.
- **Operational load.** More webhooks, more provider-failure surfaces, more support (a Branch manager's phone logged out).
  Mitigated by the per-number status screen and "Not in use / Wrong number" states.
- **Staff effort.** Each additional number = one QR scan by whoever holds that phone.

---

## 7. Verification plan (for the implementation slices, after approval)

- Unit: `WT1`/`WT2` sign-verify matrix (wrong destination, wrong tenant, tampered, expired, future, replay); connection
  find-or-create races; in-use derivation; digits equality across formats.
- PostgreSQL e2e: migration M1/M2 on a copy with existing rows; partial-unique number claim across two Tenants
  (second gets the generic 409, first unaffected); tenant isolation of every new route; Branch-scoped member refused
  pairing and shown read-only; shared destination reuses one connection; number change → *Not in use*; `HAVING count(*)>1`
  rollback guard.
- Provider contract tests against Evolution v2.3.7 shapes (existing mocks) **and** one real-device staging run per
  state: pair, orphan (changed number), wrong device, provider down, duplicate event, abandoned wa.me (zero receipts).
- Browser: AR/EN, phone/desktop, keyboard, reduced motion, text zoom; status never colour-only.
- Regression: all existing `branch-whatsapp-routing`, `whatsapp-tracking` and ordering suites unchanged and green;
  Guest handoff identical when no connection exists.

---

## 7A. Pre-implementation gate for multi-number tracking

Nothing in M may start until each row below is closed. "Designed" means the design position is written here and awaits owner
approval; it is **not** evidence. "Measure" rows need data this repository cannot provide.

| # | Gate item | Design position | Closing evidence | State |
|---|---|---|---|---|
| G1 | **`WT1` compatibility** | `WT1` stays verifiable for the 24 h `MAX_AGE_SECONDS` window, **only** by the legacy primary connection. The verifier supports `WT1` and `WT2` from release A; **issuing** `WT2` is gated by `WHATSAPP_MULTI_NUMBER_ENABLED` (per environment), so no server can receive a reference version its verifier does not know (mixed fleet safe). `WT1` acceptance is removed only in M4, at least 24 h after A is the only running version. | Unit matrix: WT1/WT2 × (primary, non-primary connection) × (valid, tampered, expired, future, wrong tenant, replay) | Designed |
| G2 | **`WT2` connection identity and destination binding** | Connection identity = `(restaurant_id, destination_digits)`. `WT2` signature = `HMAC(key, "WT2" ‖ restaurantId ‖ payload ‖ destinationDigits ‖ digest(message))`; the verifier derives `destinationDigits` from the connection that received the message, never from the token. Ingest also re-checks that the Branch's effective destination equals the connection's number. | Unit + PostgreSQL e2e: a reference issued for number X is rejected on number Y of the **same** tenant | Designed |
| G3 | **Cross-tenant uniqueness** | Partial `UNIQUE (linked_number) WHERE linked_number IS NOT NULL`, set only when the provider proves `ownerJid` = expected digits (claim on proof, not on request). The loser of a race gets a generic `409 WHATSAPP_NUMBER_ALREADY_CONNECTED`; no tenant is named. **Open:** how a claim is released when its tenant stops using the number (D15). | Two-tenant concurrent-claim e2e; generic error body asserted | Designed + open decision D15 |
| G4 | **Changed-number invalidation** | A connection is *in use* only while ordering is on and entitled and the primary or an ACTIVE Branch override equals its digits; otherwise it produces no receipts and shows *Not in use*. No provider mutation, no deletion. DEC-078's pair-bound confirmation is kept and its text warns when a verified number is being replaced. In-flight orders sent just before a change may go uncounted (conservative). | e2e: change primary / Branch number → old connection refuses receipts, status *Not in use*; returning to the number reuses the same connection | Designed |
| G5 | **Migration compatibility** | Expand → soak → contract (§5): M1 additive columns + backfill, PK unchanged; M2 PK swap behind a default-off flag. Old and new API versions can run together at every step; a second connection row per tenant cannot be created before B is the only version. | Rehearsal on a restored copy of production data; a check that every existing row has `destination_digits` | Designed; rehearsal pending |
| G6 | **Rollback** | Before M2: ignore the columns. After M2: switch the flag off, extra rows stay dormant. Returning to pre-A code is allowed only if `SELECT restaurant_id FROM whatsapp_connections GROUP BY 1 HAVING count(*) > 1` is empty. References in flight at rollback are uncounted (never over-counted). PostgreSQL **and** Evolution backups precede every production step. | Written runbook + the check query rehearsed on staging | Designed; runbook pending |
| G7 | **Provider capacity** | Not knowable from the repository. Required staging test: 10 / 25 / 50 / 100 idle instances, inbound bursts, restart of Evolution (all instances reconnect), Evolution database growth with the retention flags of `EVOLUTION_WHATSAPP_TRACKING.md`; record memory / CPU / reconnect time per instance. Pilot ceiling = measured safe count with at least 2× headroom. | Measured table committed to this folder | **Measure** |
| G8 | **Connection limits** | Server-side cap per Restaurant (`WHATSAPP_MAX_CONNECTIONS_PER_RESTAURANT`, proposed default 5). Over the cap: `409 WHATSAPP_CONNECTION_LIMIT_REACHED`; **existing connections are never removed** if the cap is later lowered. A numeric per-package limit needs a new entitlement mechanism (entitlements are boolean today) and is a later decision. | Unit + e2e for the cap and the lowered-cap case | Designed + owner decides D4 |

---

## 8. Decision checklist

| # | Decision | Recommendation |
|---|---|---|
| D1 | Approve **U1** (unified read-only screen, no schema/API change) as a separate UX slice? | **Yes**, first |
| D2 | Connection identity = `(Tenant, distinct number)`, shared by all Branches using it (supersedes §7 `branch_id`) | **Yes** |
| D3 | Who may pair: keep `restaurant.manage` + all branches; Branch-scoped managers read-only | **Yes** (safest); revisit per customer demand |
| D4 | Limits and pricing: server-side cap per Restaurant now (proposed 5), numeric per-package limit later; are extra numbers included in packages or an add-on? | Cap now; **owner decides pricing** |
| D5 | Signed reference `WT2` binding the destination; `WT1` accepted 24 h then removed | **Yes** |
| D6 | Two-release migration (A additive, B PK swap + flag), flag default off | **Yes** |
| D7 | "Unlink": in v1 only the derived *Not in use* state, **no provider logout/delete** | **Yes** (no provider mutation) |
| D8 | Branch-only Restaurants (no primary number) | **Out of scope**, keep primary required |
| D9 | Guest "WhatsApp us" contact stays the primary number (does not follow the Branch) | **Keep** |
| D10 | Test-message ownership step when a number is saved | **Not needed**: QR pairing + owner match is the proof |
| D11 | Per-Branch / per-number breakdown in the Dashboard verified count | After M2, separate slice (receipts already have `branch_id`) |
| D12 | Provider capacity test + licence/ToS review before enabling for customers | **Required** before M3 |
| D13 | Orders in flight during a number change: accept uncounted (conservative) | **Accept** |
| D14 | Real-device staging evidence is a release gate for M3 | **Yes** |
| D15 | **Number release.** How a tenant's verified claim on a number is released when it stops using it (a different tenant legitimately takes the number): automatic release after a not-in-use period, an explicit owner action, or a Platform-team action | Recommend explicit owner action **plus** Platform-team override; no automatic release in v1 |
| D16 | Gate G1: `WT2` issuing is flag-gated and starts only after release B; `WT1` accepted on the primary connection for 24 h | **Yes** |
| D17 | Per-restaurant connection cap default (G8) | Proposed 5; owner decides |

Not authorised by approving this document (or by the U1 screen): customer identity or Customer Management, Loyalty, Ratings, messaging, any
production migration/deploy, provider instance deletion, or Phase 6B.

## 9. Proposed slices after approval

1. **U1** — unified read-only screen + Help FAQ + copy (frontend only). 2. **M1 (release A)** — additive migration,
`WT2` verifier, `overview` endpoint, tests. 3. **M2 (release B)** — PK swap, flag-gated multi-connection pairing UI/API.
4. Staging real-device run and capacity test. 5. Per-Branch reporting. Each: one focused Draft PR, exact-head review,
explicit merge approval; production migration and deployment are separate approvals.
