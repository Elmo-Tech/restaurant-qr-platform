import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Phase 4.2 source contracts: Handoff mode is a mode of the existing Orders workspace, not a second mutation path.
const dir = new URL('../../app/staff/restaurants/[restaurantId]/orders/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const workspace = read('OrdersWorkspace.tsx');
const handoff = read('HandoffQueue.tsx');
const page = read('page.tsx');

test('the Handoff queue is presentation only: no API, no status write, no lateness, no ready-since', () => {
  assert.doesNotMatch(handoff, /ordersApi|updateOrderStatus|apiFetch|onTransition/);
  assert.doesNotMatch(handoff, /READY_LATE_MINUTES|PENDING_LATE_MINUTES|STALE_PENDING_MINUTES|isLate|isOverdue/);
  assert.doesNotMatch(handoff, /readySince|readyAt|statusHistory/);
});

test('Handoff mode reuses the one detail surface and the one guarded transition path', () => {
  assert.equal((workspace.match(/ordersApi\.updateOrderStatus\(/g) ?? []).length, 1);
  assert.equal((workspace.match(/<OrderDetailPane /g) ?? []).length, 1);
  assert.equal((workspace.match(/<OrderDetailDialog /g) ?? []).length, 1);
  assert.match(workspace, /onTransition: \(to\) => void handleTransition\(to\)/);
  assert.match(workspace, /<HandoffQueue[\s\S]*?uncertainIds=\{uncertainIds\}/);
});

test('Handoff is a tab inside Orders, driven by a validated URL; no new route or sidebar item', () => {
  assert.match(workspace, /value: 'handoff' as const/);
  assert.match(workspace, /parseHandoffSearchParams\(searchParams\)/);
  assert.match(workspace, /window\.history\.pushState\(/);
  assert.match(workspace, /addEventListener\('popstate'/);
  assert.match(page, /parseHandoffUrl\(/);
  for (const file of ['RestaurantSidebar.tsx', 'MobileNavigation.tsx', 'StaffShell.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../../components/staff/${file}`, import.meta.url), 'utf8'), /handoff/i, file);
  }
});

test('the Branch scope is URL state in Handoff mode: validated, applied before the order, user changes push history', () => {
  assert.match(workspace, /resolveHandoffBranch\(urlState\.branchId, branches\)/);
  assert.match(workspace, /function changeBranch\(next: string\)[\s\S]*?pushHandoffUrl\(/);
  assert.match(workspace, /onBranchChange=\{changeBranch\}/);
  // The scope is applied before the order is opened, so an order never opens inside another Branch's scope.
  assert.match(workspace, /selectBranch\(wantedBranch\);[\s\S]*?void openOrder\(state\.orderId\)/);
});

test('the age on a card is labelled as order age and the queue explains it', () => {
  assert.match(handoff, /orders\.handoff\.age'/);
  assert.match(handoff, /orders\.handoff\.ageNote/);
});
