/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Shared helpers of the unified WhatsApp management specs (not a spec itself: `testMatch` is `*.spec.cjs`).
 * UI evidence only. The page's own client calls -- `GET/PATCH .../branches`, `GET .../whatsapp-tracking/connection` --
 * are answered by `installApi` below, an in-spec fake that mirrors the DEC-078 contract the Backend documents
 * (BRANCH_WHATSAPP_ROUTING.md): effective destination = Branch number, else the primary; a changing save needs the exact
 * confirmed pair or answers 409 with the authoritative pair. The Restaurant itself (`/auth/me`, `PATCH /contact`) is the
 * Menu suite's stub. None of this says anything about the real Backend or a real Evolution device.
 */
const base = require('../menu-m0/helpers.cjs');
const { RESTAURANT_ID, expect, msg } = base;

const BASE = `/staff/restaurants/${RESTAURANT_ID}`;
const PRIMARY = '+201005550100';
const NILE = '+201112223344';
const ALEX = '+201227778899';
const NEW_PRIMARY = '+201233334444';

/** An owner-like Membership (restaurant.manage, branches.manage, ...) with Restaurant-wide scope. */
const ALL = [
  'menu.view', 'menu.manage', 'restaurant.view', 'restaurant.manage', 'branches.view', 'branches.manage',
  'tables.view', 'tables.manage', 'orders.view', 'orders.accept', 'kitchen.view', 'users.view',
];
/** A Branch-scoped manager: may see the Branches, never the Restaurant-wide WhatsApp controls (set allBranches false). */
const BRANCH_MANAGER = ['restaurant.view', 'branches.view', 'branches.manage', 'orders.view'];

const digits = (value) => (value ?? '').replace(/\D/g, '');

function routingOf(override, primary) {
  const effective = override || primary || null;
  const same = Boolean(effective && primary && digits(effective) === digits(primary));
  return {
    override: override || null,
    restaurantNumber: primary || null,
    effectiveNumber: effective,
    source: override ? 'BRANCH' : primary ? 'RESTAURANT' : 'NONE',
    matchesRestaurantNumber: same,
    tracking: !effective ? 'NONE' : same ? 'RESTAURANT_CONNECTION' : 'NOT_CONNECTED',
  };
}

function newState({ primary = PRIMARY, overrides, connection = 'verified', failBranches = 0 } = {}) {
  return {
    primary,
    connection,
    // id -> [name, Branch override]
    branches: {
      'b0000000-0000-4000-8000-000000000001': ['Maadi', null],
      'b0000000-0000-4000-8000-000000000002': ['Zamalek', PRIMARY],
      'b0000000-0000-4000-8000-000000000003': ['Nile Corniche', NILE],
      ...(overrides ?? {}),
    },
    patches: [],
    contactPatches: [],
    connectionReads: 0,
    /** When set, the next Branch PATCH answers 409 with this (authoritative) pair, once. */
    conflictOnce: null,
    forbidBranchPatch: false,
    /** How many Branch list reads answer 500 before it works. */
    failBranches,
    /** The number the fake device reports (digits) for kind 'verified'; default = the original primary number. */
    deviceNumber: digits(PRIMARY),
    /** Answers 403 (the member's authority changed) for the Branch list / the connection read. */
    denyBranches: false,
    denyConnection: false,
    /** One-shot: the NEXT connection / Branch list read is answered (with the body it had when asked) only after `release()`. */
    holdConnection: null,
    holdBranches: null,
    /** Every Branch list read is answered only after `release()` (not one-shot): proves what the screen shows meanwhile. */
    holdBranchesAll: null,
    /** How many Branch list reads (GET .../branches) the page made. */
    branchListReads: 0,
    /** Ids the Backend serves in the Branch list (the Membership's assigned Branches); null = all. */
    branchScope: null,
    /** The pairing write (POST .../connect) is answered after `release()`. */
    holdConnect: null,
    connectCalls: 0,
    /** What the next connect answer is: the connection kind the following reads return. */
    connectOutcome: 'verified-current',
  };
}

/** A gate a test opens when it wants a held answer delivered (late, after the page has moved on). */
function newGate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}
const MAADI = 'b0000000-0000-4000-8000-000000000001';
const ZAMALEK = 'b0000000-0000-4000-8000-000000000002';
const NILE_ID = 'b0000000-0000-4000-8000-000000000003';

/** The Branch list as the Backend serves it to this Membership: only the assigned Branches when a scope is set. */
function branchList(state) {
  const ids = Object.keys(state.branches).filter((id) => !state.branchScope || state.branchScope.includes(id));
  return { data: ids.map((id) => branchView(state, id)) };
}

function branchView(state, id) {
  const [name, override] = state.branches[id];
  return {
    id, name, translations: [{ locale: 'en', name }], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null,
    whatsappNumber: override, whatsappRouting: routingOf(override, state.primary),
  };
}

function connectionBody(kind, state) {
  const common = { qrCode: null, qrText: null, pairingCodeEnabled: false };
  if (kind === 'verified') return { connected: true, state: 'CONNECTED', number: state.deviceNumber, ...common };
  // A device linked for the number the Restaurant holds NOW (what the real Backend answers once it is paired).
  if (kind === 'verified-current') return { connected: true, state: 'CONNECTED', number: digits(state.primary), ...common };
  // A connected device that names no number at all.
  if (kind === 'verified-unnamed') return { connected: true, state: 'CONNECTED', number: null, ...common };
  if (kind === 'not-configured') return { connected: false, state: 'NOT_CONFIGURED', number: null, ...common };
  return { connected: false, state: 'NOT_CONNECTED', number: null, ...common };
}

async function installApi(page, state) {
  await page.route(/\/api\/v1\/restaurants\/[^/]+\/(branches|whatsapp-tracking|contact)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const origin = request.headers().origin;
    const cors = {
      'access-control-allow-origin': origin ?? '*',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] || 'content-type',
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      vary: 'Origin',
    };
    const send = (status, payload) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const fail = (status, code, details) => send(status, { error: { code, message: code, ...(details ? { details } : {}) } });

    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });

    if (url.pathname.endsWith('/contact')) {
      // The Restaurant contact belongs to the Menu suite's stub; only observe it so the fake Branch routing follows.
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON();
        state.contactPatches.push(body);
        if ('whatsapp' in body) state.primary = body.whatsapp;
      }
      return route.continue();
    }

    if (request.method() === 'POST' && url.pathname.endsWith('/whatsapp-tracking/connect')) {
      // The pairing write. Held until the test releases it; afterwards the fake device is linked as `connectOutcome` says.
      state.connectCalls += 1;
      if (state.holdConnect) await state.holdConnect.promise;
      state.connection = state.connectOutcome;
      return send(200, { data: { ...connectionBody('not-linked', state) } });
    }

    if (url.pathname.includes('/whatsapp-tracking/connection')) {
      state.connectionReads += 1;
      if (state.denyConnection) return fail(403, 'PERMISSION_DENIED');
      if (state.connection === 'unavailable') return fail(503, 'WHATSAPP_PROVIDER_UNAVAILABLE');
      const answer = { data: connectionBody(state.connection, state) };
      if (state.holdConnection) {
        const gate = state.holdConnection;
        state.holdConnection = null;
        await gate.promise;
        // The page may have given up on this read by now (aborted): delivering it late is exactly the point.
        return send(200, answer).catch(() => undefined);
      }
      return send(200, answer);
    }

    const branchMatch = /\/branches\/([^/]+)$/.exec(url.pathname);
    if (request.method() === 'GET' && !branchMatch) state.branchListReads += 1;
    if (request.method() === 'GET' && !branchMatch && state.denyBranches) return fail(403, 'PERMISSION_DENIED');
    if (request.method() === 'GET' && !branchMatch && state.holdBranches) {
      const gate = state.holdBranches;
      state.holdBranches = null;
      const answer = branchList(state);
      await gate.promise;
      return send(200, answer).catch(() => undefined);
    }
    if (request.method() === 'GET' && !branchMatch && state.holdBranchesAll) {
      const gate = state.holdBranchesAll;
      const answer = branchList(state);
      await gate.promise;
      return send(200, answer).catch(() => undefined);
    }
    if (request.method() === 'GET' && !branchMatch && state.failBranches > 0) {
      state.failBranches -= 1;
      return fail(500, 'INTERNAL_ERROR');
    }
    if (request.method() === 'GET' && !branchMatch) return send(200, branchList(state));

    if (request.method() === 'PATCH' && branchMatch) {
      const id = branchMatch[1];
      const body = request.postDataJSON();
      state.patches.push({ id, body });
      if (state.forbidBranchPatch) return fail(403, 'PERMISSION_DENIED', { field: 'whatsappNumber' });
      if (!state.branches[id]) return fail(404, 'NOT_FOUND');
      const [name, override] = state.branches[id];
      if (body.whatsappNumber === undefined) return send(200, { data: branchView(state, id) });
      const current = routingOf(override, state.primary).effectiveNumber;
      const nextOverride = body.whatsappNumber || null;
      const next = routingOf(nextOverride, state.primary).effectiveNumber;
      const changes = digits(current) !== digits(next);
      if (state.conflictOnce) {
        const pair = state.conflictOnce;
        state.conflictOnce = null;
        return fail(409, 'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED', pair);
      }
      if (changes) {
        const confirmed = body.confirmedWhatsappDestination;
        if (!confirmed || digits(confirmed.currentNumber) !== digits(current) || digits(confirmed.nextNumber) !== digits(next)) {
          return fail(409, 'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED', { currentNumber: current, nextNumber: next });
        }
      }
      state.branches[id] = [name, nextOverride];
      return send(200, { data: branchView(state, id) });
    }
    return fail(404, 'NOT_FOUND');
  });
}

/** Opens the unified screen under the fakes and waits for the Branch rows (or the empty / failed state). */
async function open(page, context, {
  locale = 'en', permissions = ALL, allBranches = true, primary = PRIMARY, ordering = true, connection = 'verified',
  features, overrides, failBranches = 0, membership, path = '/settings/whatsapp', wait = 'rows', clock = false,
} = {}) {
  const state = newState({ primary, connection, overrides, failBranches });
  await base.start(context, {
    locale, permissions, allBranches,
    ...(membership ? { membership } : {}),
    restaurant: {
      contact: { phone: null, whatsapp: primary, hotline: null },
      whatsappOrderingEnabled: ordering,
      ...(features ? { features } : {}),
    },
  });
  await installApi(page, state);
  // Fake timers (set before any page script runs) let a test move the polling window without waiting for it.
  if (clock) await page.clock.install();
  // The shared dev harness occasionally serves a page whose server-side session read or first client calls never
  // complete (a stale keep-alive socket to the previous test's stub). One reload makes that a non-event; the assertions
  // themselves are never retried or loosened.
  const ready = async () => {
    await page.goto(`${BASE}${path}`);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await page.locator('main').waitFor({ timeout: 25_000 });
    if (wait === 'rows') await page.locator('[data-testid="wa-branch-list"]').waitFor({ timeout: 25_000 });
  };
  try { await ready(); } catch { await ready(); }
  return state;
}

/** Saves a new primary number through the dialog and its confirmation, without waiting for the toast (a remount drops it). */
async function submitPrimary(page, number) {
  await page.locator('[data-testid="wa-primary-edit"]').click();
  const panel = page.getByRole('dialog');
  await panel.locator('#wa-primary-number').fill(number);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.save') }).click();
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.confirm') }).click();
}

/** Changes the primary number through the dialog and its explicit confirmation; resolves once the success toast shows. */
async function changePrimary(page, number) {
  await page.locator('[data-testid="wa-primary-edit"]').click();
  const panel = page.getByRole('dialog');
  await panel.locator('#wa-primary-number').fill(number);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.save') }).click();
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.confirm') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.primary.dialog.saved'))).toBeVisible();
}

const rowOf = (page, id) => page.locator(`[data-testid="wa-branch-${id}"]`);

module.exports = {
  ...base, newGate, BASE, ALL, BRANCH_MANAGER, PRIMARY, NILE, ALEX, NEW_PRIMARY, MAADI, ZAMALEK, NILE_ID, digits, open, changePrimary, submitPrimary, rowOf, expect, msg,
  stopStub: base.stopStub,
};
