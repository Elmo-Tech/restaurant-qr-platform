# G7 — staging measurement plan for multi-number WhatsApp provider capacity

**Status:** PLAN ONLY. **Nothing in this document has been run, and no number below is a measurement.** Written 2026-12-10
for gate **G7** of [WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md](WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md) §7A.
Multi-number implementation stays blocked until the revised contract is approved **and** the measurements below exist.

**Hard boundaries.** Staging only. Production is not touched, not queried, not used as a data source and not reachable from
the harness (§7). No customer number, customer data or production credential is used. Applying this plan needs the owner's
approval of the resources in §8; this document is not that approval.

---

## 1. Question G7 must answer

> How many **distinct linked WhatsApp sessions** (one Evolution instance per distinct number, D2) can the Evolution
> deployment carry for the pilot, under normal load, an inbound burst and a mass reconnect, **with at least 2× resource
> headroom**, and what retention keeps its storage bounded?

The answer feeds D17 (provisional pilot cap of **5 distinct connections per Restaurant, including the primary**): the cap is
confirmed, lowered, or the number of pilot Restaurants is limited, according to §6. No commercial or pricing conclusion is
drawn from it.

## 2. Realistic instance counts

The earlier gate text listed 10 / 25 / 50 / 100 idle instances. Idle, unlinked instances say little: the cost that matters is a
**linked, connected session** (a long-lived WhatsApp Web socket with its own state). So the plan is parameterised by the pilot,
not by round numbers.

**Decided pilot (owner, 2026-12-10):** the initial pilot is **`T` = 5 Restaurants, up to `N_ceiling` = 25 connections**
(`T × 5`, everyone at the D17 cap), planned with **2× capacity headroom** (criterion 1 of §6). `d` (expected distinct numbers
per Restaurant, most will have 1–2) is still an owner input (**I1**, §8) and only sets `N_expected`.

- `N_expected = T × d` (e.g. `d` = 1.5 → ≈ 8); `N_ceiling = T × 5 = 25`.
- A pilot larger than 5 Restaurants is a new decision and a new plan (10 Restaurants → 50 sessions), not an extrapolation.

**Test counts** are therefore `N ∈ {1, 3, 5, 10}` **linked** sessions as the base ladder, extended to `N_expected`, then
`N_ceiling` = **25**, as far as the available test accounts allow (§3). Because only a count actually run with F1 sessions can
support a cap (§6), confirming 5 × 5 needs **25 linked test sessions**. A count that was not run is reported as *not measured*, never
filled in by extrapolation (§6 rule 3).

## 3. Fidelity levels (what each result can and cannot claim)

| Level | What it is | Can claim | Cannot claim |
|---|---|---|---|
| **F1 — real sessions** | Evolution v2.3.7 instances linked to **company-owned test WhatsApp accounts** (throwaway numbers, never customer numbers) | Per-session memory / CPU / socket / reconnect behaviour; real inbound latency; real WhatsApp-side behaviour (rate limits, forced logouts) | Anything beyond the number of accounts actually linked |
| **F2 — marginal-cost fit** | Linear fit of resource use against `N` from F1 points (1, 3, 5, 10, …), fixed overhead separated from per-session cost | A *projection*, with its error band, to guide what to test next | An approval basis: a cap may only rest on F1 points |
| **F3 — Wayta-side mock load** | A mock provider posts signed Evolution-shaped webhooks to staging Wayta (`ingest`) and answers the two provider calls of `prepare` | Wayta API + PostgreSQL behaviour at high webhook / checkout rates; idempotency under retry storms | Anything about Evolution or WhatsApp |

Honest limit: F1 beyond the accounts available (each real session needs its own WhatsApp account; one account can host only a
small number of linked devices — **verify** the current WhatsApp limit) is impossible, so F2/F3 are used to decide *where to
look*, not to approve a count.

## 4. Scenarios

All run on the same staging stack: Evolution API v2.3.7 with **the production configuration and the retention flags of
[EVOLUTION_WHATSAPP_TRACKING.md](../02-technical/EVOLUTION_WHATSAPP_TRACKING.md)** (record the image digest and every
`DATABASE_SAVE_*` / `CACHE_*` / `WEBHOOK_*` setting used), its own PostgreSQL, and a Wayta API/PostgreSQL staging pair.

| # | Scenario | Procedure | Record |
|---|---|---|---|
| **S1** | **Steady-state soak** | Link `N` sessions; no traffic except a keep-alive probe; run 24 h at each `N`, plus one 72 h run at the highest `N`. | RSS and CPU per instance process and aggregate, open sockets / file descriptors, Evolution and PostgreSQL connection counts, DB size growth, log volume per hour, any spontaneous disconnect |
| **S2** | **Inbound burst** | A scripted sender (company test accounts only) sends signed-format order messages to the linked numbers: 1 msg/s aggregate for 10 min; 10 msg/s for 5 min; 50 msg/s spike for 60 s; also *all messages to one instance* and *spread over all*. Each message carries a unique reference. | Send→Wayta `ingest` latency p50 / p95 / p99, messages sent vs receipts created (reconcile by reference; zero unexplained loss is the target), duplicate deliveries, Evolution CPU / RSS peak, queue or backlog symptoms, PostgreSQL write latency |
| **S3** | **Reconnect storm** | With `N` sessions connected: (a) `docker restart` the Evolution container; (b) cut egress for 60 s and restore; (c) restart Evolution **during** an S2 burst. Three repetitions each. | Time until 50 % / 95 % / 100 % of sessions are `open`, peak CPU / RSS during the storm, OOM kills or restart loops, sessions that needed a re-scan (must be zero), WhatsApp-side throttling or "temporarily banned" signals, webhook gap length |
| **S4** | **Pairing storm** | `K` concurrent QR pairing starts (K = 5, then 10 where accounts allow), as on an onboarding day. | QR generation latency, failures, effect on already-connected sessions' latency |
| **S5** | **Checkout handoff under load** | Concurrent `prepare` calls (2 provider calls each) at 5, 20, 50 req/s for 5 min against `N` connected instances; one instance deliberately down. | Added latency p50 / p95 vs the 1-instance baseline, provider-call timeouts, proof that one failing instance does not slow or fail the others, fallback to the ordinary unsigned order |
| **S6** | **Retention and storage** | Run S1 + S2 volume for 7 simulated days of traffic (accelerated), then: Evolution DB size, row counts per table, whether any message body or phone number persists, whether `MESSAGES_UPSERT` still emits with message persistence off (the open QA item in `EVOLUTION_WHATSAPP_TRACKING.md`). | Bytes per message and per instance per day; projected 30 / 90 / 365-day size; the disk headroom left; the exact cleanup / retention setting that bounds it |
| **S7** | **Failure and retry isolation** | Wayta webhook endpoint returns 5xx for 5 min, then recovers; Evolution DB paused for 60 s; one instance killed. | Evolution retry behaviour (count, spacing), duplicates reaching `ingest` and the idempotency result (`reference` and `(restaurant_id, provider_message_id)` unique), other instances unaffected |
| **S8 (F3)** | **Wayta-side saturation** | Mock provider at 100 / 500 / 1 000 webhooks/s for 5 min against staging `ingest`; separately 100 `prepare`/s against the mock. | Wayta API CPU / RSS, PostgreSQL pool saturation, p95 latency, error rate, idempotent duplicates |

Not part of G7 (no code exists yet): claim / release races, `WT2` verification, migrations. Those are implementation
verification gates V1–V9 in the design document.

## 5. Measurement method

- **Host:** record the staging host's CPU cores, RAM, swap, disk type and size, kernel, Docker version; state whether it matches
  the production server's spec (open item **I2**). A result on a smaller host is valid only for that host.
- **Containers:** `docker stats` sampled every 5 s to CSV; container memory / CPU limits recorded (an unlimited container
  proves nothing about headroom); cgroup OOM counters read before and after each run.
- **PostgreSQL:** `pg_database_size`, `pg_stat_database`, `pg_stat_activity`, table sizes, every 60 s.
- **Latency:** the scripted sender stamps the send time inside the message *reference field only* (no extra content); Wayta's
  structured request log supplies the receive time. Clock difference between hosts is measured and subtracted (NTP offset
  recorded, same host preferred).
- **Reconcile:** sent-set vs receipt-set by unique reference, per scenario.
- **No personal data:** test accounts only; message text is synthetic; raw logs are scrubbed of numbers and JIDs before anything
  is committed.
- **Repeat:** every scenario three times; report min / median / max, not a single run.

## 6. Pass criteria and how the result is used

**Provisional** — the owner confirms or changes them before the run.

1. **Headroom:** at the tested count, steady-state RSS ≤ 50 % of the container / host memory limit and CPU p95 ≤ 50 % of
   allocated cores (≥ 2× headroom), including during S2.
2. **Reconnect:** after an Evolution restart, ≥ 95 % of sessions `open` within 5 min and 100 % within 15 min; no OOM kill, no
   restart loop, **zero** sessions requiring a re-scan, no WhatsApp throttling signal.
3. **Burst:** receipts reconcile with messages sent (no unexplained loss); `ingest` latency p95 ≤ 5 s at the S2 rates.
4. **Checkout:** added `prepare` latency p95 ≤ +300 ms versus the 1-instance baseline at `N`; a failing instance never slows
   another.
5. **Storage:** projected Evolution database growth ≤ 20 % of its disk per 90 days with the chosen retention, and no message
   body or number persisted beyond what the retention policy states.

**Rules for the conclusion**

1. `C_measured` = the highest `N` **actually run with F1 sessions** that met every criterion above. `C_safe = C_measured`
   (the 2× is inside criterion 1, not applied again).
2. D17's cap of 5 is **confirmed only if** `T × 5 ≤ C_safe`. Otherwise either the cap is lowered to `⌊C_safe / T⌋` (minimum 1,
   i.e. today's behaviour) or fewer Restaurants are admitted to the multi-number pilot. The cap never exceeds a measured value.
3. A count that was extrapolated (F2) or only load-tested on the Wayta side (F3) is labelled as such and **cannot** raise `C_safe`.
4. A failed criterion is a result, not a reason to repeat until it passes: record it, state the limiting resource, decide.

## 7. Safety of the harness

- The harness refuses to start unless `EVOLUTION_API_URL`, the Wayta API URL and the database URLs resolve to an allow-listed
  **staging** host list, and refuses any host on the production list; it holds no production credential.
- Sender throttles are fixed in code (no unbounded loop); a manual stop and an automatic stop on the first sign of WhatsApp
  restriction (repeated forced logouts, rate-limit errors) are built in. Test accounts only receive messages from company
  accounts, never from unknown or bulk senders.
- Review of the current WhatsApp / Evolution terms for companion sessions and automated use precedes the run (decision D12).
- Results never include real numbers; the scrub step is part of the deliverable checklist.

## 8. Resources, inputs and deliverables

**Needs the owner's approval before anything runs**

- **I1** — expected `d` (`T` = 5 and the 25-connection ceiling are decided, §2).
- **I2** — staging host sized like production, or an explicit statement of what it is.
- **I3** — company-owned test WhatsApp accounts and SIMs: **25 for the full ceiling** (a count is measured only as far as the
  accounts reach; ≥ 10 is the useful minimum), and who holds the phones during the 72 h soak (companion sessions need the phone
  reachable).
- Staging Evolution + PostgreSQL + Wayta staging environment time (≈ 5–6 working days including the 72 h soak and repeats —
  an **estimate**, not a commitment).

### 8A. Missing today — recorded, not provisioned

As of 2026-12-10 none of the following exists or is documented as available; this plan creates none of it and **does not start
without it**. The measurement does not begin until an **isolated** environment exists and the owner has confirmed it (staging
isolation rules: [DEPLOYMENT_ARCHITECTURE.md](../02-technical/DEPLOYMENT_ARCHITECTURE.md) §8 — no shared database, secrets,
provider accounts or domains with Production).

| Missing | Requirement |
|---|---|
| Isolated staging stack | Evolution API v2.3.7 with its own PostgreSQL, plus Wayta API and PostgreSQL staging; separate hostname, volumes, secrets and network; unable to reach Production (§7 allow-list) |
| Host sizing | Same CPU / RAM / disk class as the production server, or an explicit statement of the difference (I2); container limits set |
| Test accounts | 25 company-owned WhatsApp accounts / SIMs (never customer numbers), a named holder for the phones, and a review of current WhatsApp / Evolution terms (D12) |
| Harness | The scripted sender, mock provider, allow-list guard and scrub step of §5 and §7 (not written yet) |
| Time | ≈ 5–6 working days of environment time (estimate) |

**Deliverables** (committed to `docs/05-future-proposals/evidence/g7/`, scrubbed)

1. Run record: commit SHA, Evolution image digest and full flag set, host specification, dates, who ran it.
2. Per-scenario results table (min / median / max, three runs) and the raw CSV time series.
3. The conclusion computed by §6 (`C_measured`, the resulting cap or pilot limit, the limiting resource).
4. The exact retention configuration proven to bound storage, and the answer to the `MESSAGES_UPSERT` QA item.
5. A list of anything that could not be measured and why.

**State: NOT RUN.** G7 stays open in the design until deliverables 1–5 exist and the owner has read the conclusion.
