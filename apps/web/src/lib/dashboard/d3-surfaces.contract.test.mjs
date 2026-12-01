import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const root = '../../app/staff/restaurants/[restaurantId]/dashboard/';
const files = Object.fromEntries(['AttentionPanel', 'LiveTables', 'RecentOrders', 'PeriodNumbers', 'Analysis', 'StatusStrip', 'QuickActions', 'OperationsDashboard']
  .map((name) => [name, read(`${root}${name}.tsx`)]));

test('every Dashboard animation honours reduced motion', () => {
  for (const [name, source] of Object.entries(files)) {
    for (const match of source.matchAll(/animate-(pulse|spin)/g)) {
      const around = source.slice(Math.max(0, match.index - 80), match.index + 80);
      assert.match(around, /motion-reduce:animate-none/, `${name}: ${match[0]} without motion-reduce`);
    }
  }
});

test('long names and large figures wrap instead of being cut to a few characters or clipped', () => {
  assert.doesNotMatch(files.RecentOrders, /\btruncate\b/);
  assert.doesNotMatch(files.LiveTables, /\btruncate\b/);
  assert.doesNotMatch(files.Analysis, /\btruncate\b|\bw-24\b|\bmin-w-24\b/);
  assert.match(files.RecentOrders, /line-clamp-2/);
  assert.match(files.LiveTables, /line-clamp-2/);
  assert.match(files.PeriodNumbers, /\[overflow-wrap:anywhere\]/);
  assert.doesNotMatch(files.PeriodNumbers, /whitespace-nowrap">\s*\{metrics/);
  assert.match(files.Analysis, /notation: 'compact'/);
  assert.match(files.Analysis, /tickFormatter=\{formatTick\}/);
});

test('touch controls reach 44px below desktop, using the design system\'s own sizes', () => {
  assert.match(files.PeriodNumbers, /size="lg"/);
  assert.match(files.OperationsDashboard, /h-11 min-w-0 max-w-full flex-1/);
  assert.match(files.OperationsDashboard, /max-lg:h-11 max-lg:w-11/);
  assert.match(files.RecentOrders, /max-lg:min-h-11/);
  assert.match(files.LiveTables, /max-lg:min-h-11/);
  assert.match(files.QuickActions, /min-h-11/);
});

test('layout adapts to the visible sections and keeps the approved order', () => {
  assert.match(files.OperationsDashboard, /liveSectionsGrid\(access\.sessions, access\.orders\)/);
  assert.match(files.StatusStrip, /tileLayout\(/);
  assert.match(files.AttentionPanel, /lg:\[&>li:last-child:nth-child\(odd\)\]:col-span-2/);
  const order = ['<AttentionPanel', '<QuickActions', '<StatusStrip', '<LiveTables', '<RecentOrders', '<PeriodNumbers'].map((tag) => files.OperationsDashboard.indexOf(tag));
  assert.ok(order.every((index) => index > 0), 'every level is rendered');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'urgent work, state, recent items, analytics');
});

test('D1 and D2 contracts are untouched by the layout work', () => {
  assert.match(files.OperationsDashboard, /buildActionQueue\(/);
  assert.match(files.OperationsDashboard, /dashboardDestinations\(/);
  assert.match(files.OperationsDashboard, /isUncertain\(ordersSource\.state, ordersSource\.busy\)/);
  assert.doesNotMatch(files.OperationsDashboard, /handoffSearch\(|status=PENDING/);
});

test('the setup source keeps its mutation barrier, denied-write latch and single physical read', () => {
  const source = read('../staff/setup-d1-source.ts');
  assert.match(source, /let inFlight = false/);
  assert.match(source, /if \(inFlight\) \{/);
  assert.match(source, /beginMutation\(\)/);
  assert.match(source, /if \(disposed \|\| mutating \|\| mutationDenied\) return null/);
  assert.match(source, /clearQueueTimer\(\); controller\?\.abort\(\)/);
});
