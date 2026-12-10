# WhatsApp management and multi-number verified tracking — design for approval

**Status:** PROPOSAL, **revision 2 (2026-12-10)**, for owner approval of the **revised multi-number contract (M)**, which is
**not implemented and stays blocked** until (a) the owner approves this revised contract (§8) and (b) the G7 capacity evidence
exists (§7A, [G7 plan](WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md); the plan is written, **not run**). Written on
`origin/main` at `46a8847aa333a6e8801315d0a39643603cc2e180`. The **U1** slice of §3.1 (a unified management screen that uses
the existing APIs only) is implemented by the same Draft PR as this document; it changes no backend contract, schema,
migration, dependency or provider configuration. Multi-number tracking belongs to the **paused** Customer Management track
(F3.2 in [DEVELOPMENT_HANDOFF.md](../00-product/DEVELOPMENT_HANDOFF.md)). Customer Management, Loyalty, Ratings and Phase 6B
stay paused. No production migration, deployment or provider change is requested or implied.

**What revision 2 changes** (everything else in the document is unchanged):

1. One connection per distinct number per Tenant (§4.1, unchanged in substance) **plus** an explicit *number claim* with an
   immutable *generation* (§4.1A).
2. **D15 decided as a design position:** release only by an explicit, authorized Restaurant OWNER action or an audited Platform
   override; **never automatic**; atomic claim and revocation, fresh ownership proof, no stale receipt acceptance (§4.1A).
3. **D17:** provisional pilot cap of **5 distinct connections including the primary**, subject to measured capacity (G7). No
   commercial or pricing decision is made here (§6, §8).
4. `WT2` binds **destination, connection identity and generation** (§4.4).
5. `WT1` is retired by a rule based on its **last possible issuance** plus its full validity window and clock skew, not "24 h
   after release A" (§4.4).
6. Migration and rollback guarantees corrected, and the **point of no return** made explicit (§5).
7. **Design gates** (G1–G8, what the owner approves) are separated from **implementation verification gates** (V1–V9, what each
   implementation PR must prove) (§7, §7A).
8. G7 now has a staging measurement plan: [WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md](WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md).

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

- `whatsapp_connections`: add `id UUID` (becomes the PK only at the point of no return, §5), `destination_digits VARCHAR(15)`
  (the number this session must own; backfilled), keep `instance_name`, `webhook_secret_hash`, `restaurant_id`.
  `UNIQUE (restaurant_id, destination_digits)`.
- **Cross-tenant uniqueness and ownership live in a claim, not in `linked_number`** (§4.1A). The unused `linked_number` /
  `state` columns are left alone (not read, not written, not relied on).
- `whatsapp_order_receipts`: add `connection_id UUID NULL` and `claim_id UUID NULL` (FKs, `ON DELETE RESTRICT`; same Tenant
  enforced in code and by composite FKs). Historical rows stay `NULL` and are read as "the Restaurant primary connection" —
  **no backfill, no rewrite of history**.
- No `branch_id` on connections. Per-Branch reporting comes from the receipt's existing `branch_id`.

### 4.1A Number claims, generation and release (D15)

**Why.** Two Tenants must never both be *verified* for one number, a number must be able to move legitimately to another
Tenant, and a message that belongs to a past period of ownership must never count for the present one.

**Model (append-only).** `whatsapp_number_claims`: `id UUID` (this *is* the generation identity; immutable), `connection_id`,
`restaurant_id`, `destination_digits`, `generation INT` (monotonic per connection, never reused), `state`
`ACTIVE | RELEASED | REVOKED`, `proof_at`, `claimed_at`, `ended_at`, `ended_by_kind` (`OWNER | PLATFORM`), `ended_by_ref`.
A claim row is **never updated except by the one terminal transition** `ACTIVE → RELEASED|REVOKED`, done as a compare-and-set
(`UPDATE … WHERE id = :claim AND state = 'ACTIVE'`); `claimed_at`, `generation`, `destination_digits` are never edited. Constraints:
**partial `UNIQUE (destination_digits) WHERE state = 'ACTIVE'`** (cross-tenant uniqueness), `UNIQUE (connection_id, generation)`.
`whatsapp_number_claim_audit`: append-only (claim id, action `CLAIMED | RELEASED | REVOKED | OVERRIDE_REQUESTED | OVERRIDE_APPROVED`,
actor kind and id, bounded reason text and code, request id, time). Audit rows are internal; no Tenant can read another's.

**Generation (immutable).** A *generation* is one uninterrupted period of one Tenant's proven ownership of one number. Release,
revocation, or any new claim — even by the **same** Tenant for the **same** number — creates a **new** generation. Nothing
issued, signed or stored under an ended generation is ever valid again.

**Atomic claim.**
1. *Fresh ownership proof.* After the QR scan, the Backend runs the existing live provider check (`ownerJid` digits =
   `destination_digits`, exact instance, webhook ownership) and records `proof_at`. The proof is bound to **this** pairing
   attempt (Tenant, connection, attempt id) and is valid for **≤ 60 s** before the claim commits; an older proof, a proof from an
   earlier generation, or a proof for another attempt is never reused.
2. *One transaction* (no provider call inside it): lock the connection row `FOR UPDATE`; re-check that the number is still wanted
   (primary or ACTIVE Branch override, ordering on, entitled) and the cap (D17) is not exceeded; `INSERT … ON CONFLICT` on the
   partial unique index `DO NOTHING RETURNING`. **Zero rows = another Tenant holds the number** → roll back →
   generic `409 WHATSAPP_NUMBER_ALREADY_CONNECTED` (no Tenant is named, nothing is revealed about the holder). The number simply stays
   routing-only for the loser. Two simultaneous claims: exactly one row is inserted.
3. A claim is made when ownership is **proven**, never when pairing starts, so a Tenant cannot squat a number it does not own.

**Release (explicit, never automatic).**
- *Owner release.* Allowed only to a Restaurant **OWNER** membership (approved role) with all-branches scope, valid session, CSRF,
  and a typed confirmation of the **exact number and the generation the screen showed** (`expectedGeneration`, pair-bound in the
  spirit of DEC-078). A stale screen therefore cannot release a number that was re-claimed meanwhile. Precondition: the number is
  **not in use** (not the primary, not an ACTIVE Branch override) — otherwise `409 WHATSAPP_NUMBER_IN_USE`: change routing first.
- *Platform override.* From the Platform console (DEC-045) by a named Platform role (a dedicated permission; the role mapping is an
  implementation approval), **requires** the exact number, the current generation, a reason code and free-text reason, and an
  external verification reference (support ticket). **Decided (D18): two distinct, authorized Platform actors** — a requester and
  an approver, different accounts, both holding the dedicated permission; one actor can never perform both steps, and an approval
  by the requester is refused. The audit evidence is **complete and immutable**: requester and approver ids and roles, request
  and approval timestamps, reason code, free-text reason, ticket reference, the exact number (as stored, access-restricted),
  the generation, the outcome, the request id, and the provider-cleanup result when it completes. A request that lacks any of
  these, or whose generation is stale at approval time, is refused. The override is audited, and the former holder's OWNER sees an in-app notice that the number was released by the Platform, without
  any information about who asked. The requesting party is never told who held the number.
- *Never automatic.* Not-in-use time, inactivity, a lowered package, a suspended or archived Restaurant, a lowered cap, an
  Evolution logout, or a provider outage **never** release or revoke a claim. A claim ends only by an owner release or an audited
  Platform override.
- *Atomic revocation (D7).* One transaction: lock the connection row; re-check inside it that the number is **not in use** by the
  primary or any ACTIVE Branch override (so a connection another Branch still uses is never released or disrupted); compare-and-set
  the claim to `RELEASED|REVOKED` (0 rows → `409` stale generation); insert the audit row; commit. Revocation is **durable
  before** anything touches the provider. Only **after** commit, outside any transaction: best-effort, idempotent, retried
  provider cleanup that **disables that one instance's webhook** and nothing else. It never logs out, never deletes the
  instance (deletion remains a manual operator step), and never touches another connection. Webhook disabling is accepted as
  done only when the committed claim state shows the revocation. **Historical receipts and sessions are preserved**: no receipt,
  order or Table/Guest Session row is deleted or rewritten by a release; only new acceptance stops. The committed claim state,
  not the cleanup, is the authority: a cleanup failure cannot make a receipt valid.
- *After release.* The number can be claimed by anyone, including the former holder, only through a **new** pairing and a new
  fresh proof, which creates generation + 1.

**No stale receipt acceptance.** Ingest accepts a message only if, **inside the transaction that inserts the receipt**, a
`SELECT … FROM whatsapp_number_claims WHERE connection_id = :c AND state = 'ACTIVE' FOR SHARE` returns a claim whose `id` equals
the claim named by the (signed) reference, and the receipt stores that `claim_id`. A concurrent release takes the row for update
or compare-and-sets it, so either the receipt commits **before** the revocation (it was received while the Tenant owned the
number) or it is **rejected** (`generation-stale`). Acceptance time is the Backend's commit time, never the provider's message
timestamp; a message sent before a release but delivered after it is rejected (conservative, never over-counted). Late webhooks
from a released generation are rejected and counted in a low-cardinality metric, never stored.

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
  expected digits (existing exact check, per connection). The proof is **fresh** (§4.1A: bound to this pairing attempt, ≤ 60 s old
  at claim) and is repeated live at every `prepare` and every `ingest`. A mistyped but valid number that nobody owns simply never
  verifies — this also fixes the DEC-078 gap "no proof the Staff member owns the number".
- Server-side cap on **distinct connections per Restaurant, including the primary**: provisional pilot value **5** (D17), subject
  to the measured capacity of G7; an env setting, not an entitlement, and not a pricing statement.
- Existing routes (`connection`, `connect`, `connect/code`, `today`) keep their shapes and keep meaning "the primary number".
- New read: `GET .../whatsapp-tracking/overview` → per distinct number `{ digits, branches[], inUse, status }` and per
  Branch `{ effectiveNumber, source, status }`; additive; same guards as `connection`.

### 4.4 Signed reference `WT2` and the retirement of `WT1`

**`WT2` binds destination, connection identity and generation.**
- Token: `WT2.<issued>.<nonce>.<branch>.<cents>.<currency>.<kind>.<generation>.<mac>`; the existing fields keep their meaning.
- MAC: `HMAC(key, "WT2" ‖ restaurantId ‖ payload ‖ destinationDigits ‖ connectionId ‖ claimId ‖ digest(message))`. `destinationDigits`,
  `connectionId` and `claimId` are **not** carried in the token and are **never read from it**: the verifier derives them from the
  connection that **received** the message (webhook secret → instance → connection → its ACTIVE claim) and recomputes the MAC.
  The token carries only the public `generation` number, which must equal the receiving connection's ACTIVE claim generation
  (`generation-stale` otherwise). A reference issued for number X therefore fails on number Y of the **same** Tenant
  (`signature-mismatch`), and a reference from an ended generation fails even on the same number (`generation-stale`). New static,
  low-cardinality reject reasons: `generation-stale`, `destination-mismatch`; no token, number or message text is ever logged.
- `prepare(restaurantId, branchId, quote, baseMessage)` resolves the Branch's effective number, finds its connection and ACTIVE
  claim, runs the live verified check **for that connection**, and issues `WT2`. No verified connection or no ACTIVE claim → no
  reference → an ordinary unsigned WhatsApp order, exactly today's `NOT_VERIFIABLE` path. The message text is unchanged.
- Ingest additionally checks the Branch in the reference is ACTIVE, belongs to the Tenant **and** that its effective destination
  equals the connection's number, then applies the transactional claim check of §4.1A. Idempotency unchanged: `reference` unique,
  `(restaurant_id, provider_message_id)` unique.

**`WT1` during the overlap.** A `WT1` has no destination or generation, so it is accepted **only** (a) on the Restaurant's legacy
primary connection, (b) while no other Tenant holds an ACTIVE claim on the same digits, and (c) if the connection's current
ACTIVE claim has `claimed_at` ≤ the token's signed `issued` time (a `WT1` issued before the present ownership began is never
accepted). Before the first claim row exists for a legacy connection (it is created lazily by the first fresh proof after release
A), (c) is skipped and (a)+(b) apply, which is today's single-number behaviour.

**Retirement rule (replaces "24 h after release A").** Let
- `T_last_issue` = the moment after which **no process can issue `WT1` any more**: the later of (i) every API process, replica,
  blue/green standby, canary and any image that could be started by a rollback having been stopped or drained, and (ii) the
  `WT2`-issuing setting being in effect on every process of every environment. A rollback to a `WT1`-issuing build **resets**
  `T_last_issue`.
- `W` = the full validity window enforced by the verifier: `MAX_AGE_SECONDS` = **24 h** (a token is rejected when
  `issued < now − 24 h` on the **verifier's** clock).
- `S` = the clock-skew allowance: issuer ahead is bounded by `MAX_FUTURE_SKEW_SECONDS` = **60 s**; verifier behind is assumed
  ≤ **300 s** unless host clock monitoring shows a larger bound.

`WT1` acceptance may be removed **no earlier than `T_last_issue + W + S + one deploy cycle`**, and only with evidence: the deploy
records for `T_last_issue` **and** a counter `whatsapp_reference_issued_total{version}` (no personal data) showing zero `WT1`
issuance for at least `W + S` before the removal release. "24 h after release A" is wrong because release A still issues `WT1`
until the issuing setting flips. After removal, a rollback to a `WT1`-issuing build yields **uncounted** orders (never
over-counted) and restarts the clock; that is documented, not prevented.

### 4.5 Shared destinations

Primary + any Branches (or several Branches) using the same digits → one connection, one pairing, one webhook. Receipts
keep the originating `branch_id` from the signed reference, so per-Branch reports remain correct. A Branch number typed in
a different format but equal by digits is the same destination (same normalisation the code already uses).

### 4.6 Changes, revocation, failure

- **Number changed or cleared:** DEC-078's pair-bound confirmation stays. The old connection becomes *Not in use* and stops
  counting; its **claim stays ACTIVE** (§4.1A: a number is released only by an explicit owner or Platform action, never by a
  change) and nothing is logged out or deleted at the provider. The confirmation dialog gains one line when the old number was
  verified: "Orders to the new number are not tracked until it is linked."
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

Principles: forward-only, additive first, no provider mutation except the post-commit cleanup of a release (§4.1A), PostgreSQL
**and** Evolution backed up before each production step, one logical change per release, a mixed old/new API fleet safe at every
step. "Safe" means **fail-safe**: the worst outcome of a mismatch is an order that is *not counted*, never one that is counted
wrongly. The earlier text promised more than the schema can deliver; the corrected guarantees are below.

| Step | Change | Why it is safe | Rollback — what is and is not guaranteed |
|---|---|---|---|
| **M0** (U1) | Frontend-only unified screen | No contract change | Revert the commit |
| **M1** release A (expand) | Additive migration: `id`, `destination_digits` (backfilled from the current Restaurant number), receipts `connection_id` / `claim_id` (nullable), `whatsapp_number_claims`, `whatsapp_number_claim_audit`. **PK stays `restaurant_id` and `UNIQUE (restaurant_id)` stays.** Code: `WT2` verifier, claim-enforcing ingest (claim created lazily by the first fresh proof), `overview` read, `WT1` still **issued**; no release endpoint, no second connection | Old code ignores new columns/tables; still exactly one connection per Tenant | Back to pre-A code is supported (extra schema is ignored). Caveat: pre-A code does not enforce claims, which is acceptable **only because** no release is possible and only one connection per Tenant exists at this step |
| **M2** release B (issue `WT2`) | Setting `WHATSAPP_WT2_ISSUE_ENABLED` (per environment, default off) switches **issuance** to `WT2`, enabled only after every API process in that environment verifies `WT2` (build-info check) | Verifier everywhere first, issuer second. A `WT2` reaching an old verifier is `token-malformed` → uncounted, not miscounted | Setting off → `WT1` issuance resumes (and **restarts the `WT1` retirement clock**, §4.4) |
| **M3** release C (dark code) | Multi-number code: connect-by-number, owner release, Platform override, per-number overview; flag `WHATSAPP_MULTI_NUMBER_ENABLED` default off; migration adds only `UNIQUE (restaurant_id, destination_digits)` | Uniqueness on `restaurant_id` is still in place, so a second connection **cannot physically exist yet** | Back to release B/pre-C is supported |
| **M4 — point of no return** (separate approval) | Migration: drop `UNIQUE (restaurant_id)` / make `id` the PK, so more than one connection per Tenant can exist. Only after G7 evidence, a real-device staging run (V5) and a staging rollback drill (V8) | Flag still off; nothing changes until the flag is on | **After M4, rolling back to any build older than release C is NOT supported**: those builds upsert on `restaurant_id`, which needs a unique index that no longer exists. Recovery is *forward-fix with the flag off* (extra rows stay dormant; a flag-off release-C build is the floor), or a database restore that **loses every receipt, claim and audit row written after the backup**. The earlier "rollback allowed if `count(*) > 1` is empty" check is **withdrawn**: it does not address the unique index |
| **M5** | Enable the flag on staging with real devices, then for named Restaurants | Real-device evidence first | Flag off |
| **M6** | Remove `WT1` acceptance **per the retirement rule of §4.4** (not before `T_last_issue + W + S + a deploy cycle`, with counter evidence) | The window has provably elapsed | Re-add the branch |

**Preserved:** no instance is created, renamed, logged out or deleted by any step; `instance_name` and `webhook_secret_hash` are
untouched; existing webhook URLs keep working. If a Restaurant changed its number after pairing, its backfilled
`destination_digits` equals the *current* number and the live owner check behaves as today. **Historical receipts** are not
rewritten (`connection_id` / `claim_id` stay `NULL`; attributed to the primary connection in reports). **Permissions, the
all-branches rule and the unsigned-order fallback** are unchanged.

**Not guaranteed (stated plainly):** order messages in flight during a release switch, a rollback, or a release/revocation may go
uncounted; a rollback after M4 below release C; a database restore preserves nothing written after its backup.

Pre-flight for M1 and M4: dry-run the migration on a restored production copy; confirm `EVOLUTION_*` env on the target
environment; back up the Evolution PostgreSQL volume. Applying any migration to production is a separate explicit approval.

---

## 6. Costs and limits

Facts from the code or repo are stated plainly; anything outside the repo is **marked "verify"** and must be confirmed
against Evolution/WhatsApp documentation or measured on staging before commitments are made.

- **Software cost.** No new service, library or per-number code licence in Wayta. Evolution API v2.3.7 is already
  deployed by the operator; **verify** its licence terms for N instances.
- **Infrastructure.** One Evolution instance (a long-lived WhatsApp Web socket + its own Postgres rows) **per distinct
  number**. Memory/CPU per instance is **not measured**; the measurement plan is
  [WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md](WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md) (not run) and no number is promised before it runs. Provider storage grows per instance; the retention flags in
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
- **Limits.** Entitlements today are booleans (`WHATSAPP_ORDERING`); there is no numeric entitlement mechanism and this document
  adds none. The only limit proposed is the technical, provisional cap of D17 (5 distinct connections per Restaurant, including
  the primary), confirmed or lowered by G7. **No commercial or pricing decision is made or implied here** (packages, add-ons and
  prices are not in scope).
- **Operational load.** More webhooks, more provider-failure surfaces, more support (a Branch manager's phone logged out).
  Mitigated by the per-number status screen and "Not in use / Wrong number" states.
- **Staff effort.** Each additional number = one QR scan by whoever holds that phone.

---

## 7. Implementation verification gates (what each implementation PR must prove, after approval)

These are **not** design gates. They are evidence each implementation slice must produce before its own review and merge
approval. None can be satisfied by this document, and none has been run.

| # | Gate | Evidence |
|---|---|---|
| V1 | `WT1`/`WT2` matrix | Unit: sign/verify × (legacy primary, other connection) × (valid, tampered, expired, future, wrong tenant, wrong destination, wrong connection, **ended generation**, replay); `WT1` rules (a)–(c) of §4.4 |
| V2 | Claim concurrency | PostgreSQL e2e: two Tenants claiming one number concurrently → exactly one row, loser gets the generic 409 with no holder hint; claim vs release vs receipt races (receipt before revocation commits; after is rejected `generation-stale`) |
| V3 | Release authorization | e2e: only OWNER + all-branches + CSRF + exact number + `expectedGeneration`; MANAGER / Branch-scoped / stale generation refused; in-use number refused; Platform override requires reason, reference and (D18) second approver; audit rows written; former holder notified without the requester's identity; **no automatic release** under inactivity, suspension, lowered package or lowered cap |
| V4 | Tenant isolation | Every new route: cross-tenant ids collapse to not-found; Branch-scoped member refused pairing and shown read-only |
| V5 | Provider contract + real device | Contract tests against Evolution v2.3.7 shapes; one **real-device staging run** per state: pair, orphan (changed number), wrong device, provider down, duplicate event, abandoned `wa.me` (zero receipts), release then re-claim (generation + 1) |
| V6 | Migration rehearsal | M1 and M4 on a restored production copy (never production): every existing row has `destination_digits`; claims created lazily; existing sessions untouched |
| V7 | Browser | AR/EN, phone/desktop, keyboard, reduced motion, text zoom; status never colour-only; the stale / pending / wrong-number states of U1 for every new screen |
| V8 | Rollback drill | On staging: each rollback of §5 performed as stated, including the **unsupported** one after M4 shown to fail as documented, and the flag-off forward-fix |
| V9 | Regression | All existing `branch-whatsapp-routing`, `whatsapp-tracking`, ordering and U1 suites unchanged and green; Guest handoff identical when no connection exists |

---

## 7A. Design gates for multi-number tracking

**A design gate is closed when its written position is approved by the owner** (and, for G7, when measurements exist). Nothing in
M may start until all eight are closed. "Designed" = the position is written here and awaits approval; it is **not** evidence that
anything works. Evidence of working belongs to the verification gates V1–V9 (§7).

| # | Design gate | Design position | Closes when | State |
|---|---|---|---|---|
| G1 | **`WT1` compatibility and retirement** | `WT1` stays verifiable, only under rules (a)–(c) of §4.4, from release A; **issuing** `WT2` is a separate per-environment setting (M2), turned on only after every process verifies `WT2`. `WT1` acceptance is removed only by the retirement rule `T_last_issue + W + S + a deploy cycle` with counter evidence, not 24 h after release A | Owner approves the rule | Designed, awaiting approval |
| G2 | **`WT2` binds destination, connection identity and generation** | MAC covers destination digits, connection id and claim id, all derived from the receiving connection; the token carries only the public generation, which must equal the ACTIVE claim's (§4.4) | Owner approves the construction | Designed, awaiting approval |
| G3 | **Cross-tenant uniqueness, claim and release (D15)** | Atomic claim on proof (partial unique index), immutable generation, explicit OWNER release or audited Platform override, **no automatic release**, atomic revocation, transactional claim check at ingest (§4.1A) | Owner approves D15 and D18 | Designed, awaiting approval |
| G4 | **Changed-number invalidation** | A connection is *in use* only while ordering is on, entitled, and the primary or an ACTIVE Branch override equals its digits; otherwise it produces no receipts and shows *Not in use*. Its **claim stays ACTIVE** (G3). DEC-078 confirmation kept | Owner approves | Designed, awaiting approval |
| G5 | **Migration compatibility** | Expand → soak → contract with the corrected guarantees and the explicit point of no return at M4 (§5) | Owner approves §5 | Designed, awaiting approval |
| G6 | **Rollback** | The supported / unsupported matrix of §5; backups precede every production step; in-flight references at a switch are uncounted, never over-counted | Owner approves the matrix | Designed, awaiting approval |
| G7 | **Provider capacity** | Plan: [WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md](WHATSAPP_G7_STAGING_MEASUREMENT_PLAN.md). Initial pilot of **5 restaurants, up to 25 connections, 2× capacity headroom** (reconnect storms, inbound bursts, retention, F1/F2/F3 fidelity). The cap may never exceed a **measured** count | The measurements and conclusion of that plan exist and the owner has read them | **Plan written; NOT RUN — blocked: no isolated staging environment or test accounts yet (plan §8A)** |
| G8 | **Connection limit (D17)** | Provisional pilot cap **5 distinct connections per Restaurant, including the primary**, env-configured; over the cap → `409 WHATSAPP_CONNECTION_LIMIT_REACHED`; existing connections are never removed if the cap is later lowered; confirmed or lowered by G7. No pricing | Owner approves D17 and G7 confirms | Designed (provisional), awaiting G7 |

---

## 8. Decision checklist

| # | Decision | Recommendation |
|---|---|---|
| D1 | Approve **U1** (unified screen on existing APIs) as a separate UX slice? | **Yes**, first (it is the Draft PR carrying this document, stabilised) |
| D2 | Connection identity = `(Tenant, distinct number)`, shared by all Branches using it | **Yes** |
| D3 | Who may pair: `restaurant.manage` + all branches; Branch-scoped managers read-only | **Yes** |
| D4 | Limit **mechanism**: server-side env cap now; no numeric entitlement, **no pricing or packaging decision in this document** | **Yes** |
| D5 | `WT2` binds destination, connection identity and generation; `WT1` retired by the last-issuance rule of §4.4 | **Yes** |
| D6 | Migration M0–M6 with the point of no return at M4 and the corrected rollback matrix (§5) | **Yes** |
| D7 | Provider side of a release: **accepted — disable that instance's webhook only after a durable, atomic revocation has committed**; no logout, no deletion (deletion stays a manual operator step); sessions and historical receipts preserved; a connection still used by another Branch is never disrupted (§4.1A). Replaces the earlier "no provider mutation at all" | **Accepted** |
| D8 | Branch-only Restaurants (no primary number) | **Out of scope**, primary stays required |
| D9 | Guest "WhatsApp us" contact stays the primary number | **Keep** |
| D10 | Test-message ownership step when a number is saved | **Not needed**: QR pairing + fresh owner proof |
| D11 | Per-Branch / per-number breakdown in the Dashboard count | After M4, separate slice |
| D12 | Provider capacity test (G7) and a licence / terms review before enabling for customers | **Required** before M5 |
| D13 | Orders in flight during a number change, a release or a setting switch: uncounted (conservative) | **Accept** |
| D14 | Real-device staging evidence (V5) is a release gate for M5 | **Yes** |
| D15 | **Number release:** explicit release by an authorized Restaurant OWNER, **plus** an audited Platform override; **no automatic release**; atomic claim and revocation, fresh ownership proof, immutable generation, no stale receipt acceptance (§4.1A) | **Yes** — this is the position to approve |
| D16 | `WT2` issuance is a separate per-environment setting, on only after every process verifies `WT2` | **Yes** |
| D17 | **Provisional pilot cap: 5 distinct connections per Restaurant including the primary** (retained), confirmed or lowered by G7 measurements; no commercial pricing | **Retained, provisional** |
| D18 | Platform override requires **two distinct, authorized Platform actors** (requester + approver), a reason code, a free-text reason, a ticket reference and the full audit evidence of §4.1A | **Accepted** |

Not authorised by approving this document (or by the U1 screen): implementation of anything in §4–§5, customer identity or
Customer Management, Loyalty, Ratings, messaging, any production migration/deploy, provider instance deletion, any pricing or
packaging, or Phase 6B.

## 9. Proposed slices after approval

1. **U1** — unified screen (this Draft PR; frontend only). 2. **M1 (release A)** — expand schema, `WT2` verifier, claim-enforcing
ingest, `overview`. 3. **M2** — `WT2` issuance setting. 4. **M3 (release C)** — dark multi-number code incl. release flows.
5. G7 run and staging real-device run (V5, V8). 6. **M4** point-of-no-return migration, then M5 enablement. 7. **M6** `WT1`
retirement per §4.4. 8. Per-Branch reporting. Each: one focused Draft PR, exact-head review, explicit merge approval;
production migration and deployment are separate approvals. **All of this stays blocked pending approval of this revised
contract and the G7 evidence.**
