import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const root = '../../app/staff/restaurants/[restaurantId]';
const dashboard = read(`${root}/dashboard/OperationsDashboard.tsx`);
const quick = read(`${root}/dashboard/QuickActions.tsx`);
const attention = read(`${root}/dashboard/AttentionPanel.tsx`);
const recent = read(`${root}/dashboard/RecentOrders.tsx`);
const live = read(`${root}/dashboard/LiveTables.tsx`);
const strip = read(`${root}/dashboard/StatusStrip.tsx`);
const page = read(`${root}/page.tsx`);
const ordersPage = read(`${root}/orders/page.tsx`);
const tablesPage = read(`${root}/tables/page.tsx`);
const ordersWorkspace = read(`${root}/orders/OrdersWorkspace.tsx`);
const tablesWorkspace = read(`${root}/tables/TablesWorkspace.tsx`);
const ops = read('../i18n/messages/ops.ts');

test('the Dashboard builds every link from the destinations module, never from hand-written paths', () => {
  assert.match(dashboard, /dashboardDestinations\(/);
  assert.match(dashboard, /buildActionQueue\(/);
  assert.match(dashboard, /buildQuickActions\(/);
  for (const [name, source] of Object.entries({ dashboard, quick, attention, recent, live, strip })) {
    assert.doesNotMatch(source, /\/orders\?status=PENDING/, `${name} hand-writes the pending link`);
    assert.doesNotMatch(source, /handoffSearch\(/, `${name} hand-builds a Handoff link`);
    assert.doesNotMatch(source, /basePath\}\/(?:orders|tables|kitchen)/, `${name} hand-writes a destination`);
  }
  assert.doesNotMatch(dashboard, /access\.sessions \|\| access\.tables/, 'sessions.view must not open the Tables page');
});

test('the page derives access through the shared function, from the Membership only', () => {
  assert.match(page, /deriveDashboardAccess\(membership\)/);
  assert.match(page, /dashboardChannels\(membership\)/);
  const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const file of ['./access.ts', './destinations.ts', './action-queue.ts']) {
    assert.doesNotMatch(code(file), /\.role\b|roleName/, `${file} reads a role`);
  }
});

test('Quick actions do not repeat pending orders and show no Kitchen figure', () => {
  assert.doesNotMatch(quick, /pendingCount|reviewPending|status=PENDING/);
  assert.match(quick, /ops\.actions\.kitchen/);
  // The Kitchen button carries no count badge.
  const kitchenBlock = quick.slice(quick.indexOf("action.key === 'kitchen'"), quick.indexOf("action.key === 'soldOut'"));
  assert.doesNotMatch(kitchenBlock, /count|badge|\{.*\}\s*<\/span>/i);
  assert.match(quick, /if \(actions\.length === 0\) return null/);
});

test('an entry without a destination renders as a plain row: no link, no call to action', () => {
  assert.match(attention, /href: string \| null/);
  assert.match(attention, /\{item\.href \? \(\s*<Link/);
  assert.match(attention, /data-testid=\{`attention-\$\{item\.key\}`\}/);
  assert.match(live, /tablesHref: string \| null/);
  assert.match(live, /data-testid="live-table-row"/);
  assert.match(dashboard, /\{access\.sessions \? \(\s*<LiveTables/);
});

test('read-only wording: only a member who can accept is told to open the table to accept', () => {
  assert.match(dashboard, /item\.canAccept \? t\('ops\.attention\.tablesPendingHint'\) : t\('ops\.attention\.tablesPendingReadOnly'\)/);
});

test('the Branch entry parameter is validated on the server page and re-checked by the workspace', () => {
  assert.match(ordersPage, /readBranchParam\(rawSearch\.branch, membership\.branches\)/);
  assert.match(tablesPage, /readBranchParam\(branch, membership\.branches\)/);
  assert.match(ordersWorkspace, /resolveHandoffBranch\(initialFilters\.branchId \?\? null, branches\)/);
  assert.match(tablesWorkspace, /branches\.some\(\(branch\) => branch\.id === initialBranchId\)/);
});

test('D1 safeguards are untouched: bounded sources, scope-keyed reads, stale and uncertain handling', () => {
  assert.match(dashboard, /useDashboardSource\(access\.orders \? scopedKey : null/);
  assert.match(dashboard, /isUncertain\(ordersSource\.state, ordersSource\.busy\)/);
  assert.match(dashboard, /const scopedKey = JSON\.stringify\(\[restaurantId, scope\]\)/);
  assert.match(dashboard, /setupVisible,\s*\}\);/);
});

test('restaurant-wide controls keep their gate and label', () => {
  assert.match(dashboard, /canManage=\{access\.manageRestaurant\}/);
  assert.match(strip, /ops\.status\.viewOnly/);
  assert.match(strip, /ops\.status\.scope/);
});

test('every new D2 copy key exists in English and Arabic', () => {
  for (const key of ['ops.attention.tablesPendingReadOnly', 'ops.attention.tablesPendingBranches', 'ops.actions.kitchen']) {
    assert.equal(ops.split(`'${key}'`).length - 1, 2, key);
  }
});
