import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Phase 4.3 source contracts: One-task Focus is a presentation + guard layer over the existing Handoff queue,
// order detail and single guarded write -- no second mutation path, no Kitchen coupling, desktop split untouched.
const ordersDir = new URL('../../app/staff/restaurants/[restaurantId]/orders/', import.meta.url);
const read = (name) => readFileSync(new URL(name, ordersDir), 'utf8');
const workspace = read('OrdersWorkspace.tsx');
const bar = read('HandoffFocusBar.tsx');
const dialog = read('OrderDetailDialog.tsx');
const focusLib = readFileSync(new URL('../orders/handoff-focus.ts', import.meta.url), 'utf8');

test('the focus bar and the focus rules send no request, change no status and know nothing of the Kitchen', () => {
  for (const [name, source] of [['HandoffFocusBar.tsx', bar], ['handoff-focus.ts', focusLib]]) {
    assert.doesNotMatch(source, /ordersApi|updateOrderStatus|apiFetch|fetch\(/, name);
    assert.doesNotMatch(source, /lib\/kitchen|Kitchen[A-Z]|KitchenStatus|KitchenTicket/, name);
  }
});

test('one write path: the focus reuses handleTransition and adds only a tap-time hold and a shown-state check', () => {
  assert.equal((workspace.match(/ordersApi\.updateOrderStatus\(/g) ?? []).length, 1);
  assert.match(workspace, /async function handleTransition\(to: OrderStatus, shown\?: \{ orderId: string; status: OrderStatus \}\)/);
  assert.match(workspace, /shown\.orderId !== orderId \|\| shown\.status !== detail\.status/);
  assert.match(workspace, /focusModeRef\.current && actionHold\(focusGuardRef\.current, orderId, Date\.now\(\)\) !== null/);
  assert.match(workspace, /void handleTransition\(to, orderDetail \? \{ orderId: orderDetail\.id, status: orderDetail\.status \} : undefined\)/);
});

test('desktop split is untouched: every focus behaviour is gated on Handoff mode below the split width', () => {
  assert.match(workspace, /focusModeRef\.current = handoff && !isSplit;/);
  assert.match(workspace, /if \(focusModeRef\.current && selectedIdRef\.current !== orderId\) \{\s*setFocusNotice\(null\);\s*beginSettling\(orderId\);/);
  assert.match(workspace, /if \(focusModeRef\.current && previous && next && previous\.id === next\.id/);
  assert.match(workspace, /<OrderDetailPane selectedOrderId=\{selectedOrderId\} \{\.\.\.detailProps\} \/>/);
});

test('someone else\'s change is explained on the SAME order; only an explicit Previous / Next / Continue moves on', () => {
  assert.match(workspace, /own,\s*hasAction:/);
  // No automatic selection change anywhere in the focus code: stepping goes through stepFocus only.
  assert.equal((workspace.match(/stepFocus\(/g) ?? []).length, 3);
  // Previous / Next and Continue are bound to what was displayed: the focused order, and the notice's order + generation.
  assert.match(workspace, /function stepFocus\(fromOrderId: string, generation: number, direction: 'previous' \| 'next'\)/);
  assert.match(workspace, /selectedIdRef\.current !== fromOrderId/);
  assert.match(workspace, /selectionGenerationRef\.current !== generation/);
  assert.match(workspace, /function continueFocus\(expected: \{ orderId: string; generation: number \}\)/);
  assert.match(workspace, /continueFocus\(\{ orderId: focusNotice\.orderId, generation: focusNotice\.generation \}\)/);
  assert.match(workspace, /current\.orderId === expected\.orderId && current\.generation === expected\.generation \? null : current/);
  assert.match(workspace, /window\.history\.replaceState\(null, '', next\)/); // a step replaces the entry; Back goes to the queue
});

test('48px touch targets: Back, Previous, Next, Continue and the large primary action', () => {
  assert.equal((bar.match(/min-h-12/g) ?? []).length, 4);
  assert.match(read('OrderDetailContent.tsx'), /largePrimaryAction \? 'min-h-12 w-full' : ''/);
  assert.match(workspace, /largePrimaryAction: true,/);
});

test('the focus view is the existing focused dialog with a header slot, not a second overlay', () => {
  assert.match(dialog, /focus\?: \{ bar: ReactNode; closeLabel: string \}/);
  assert.equal((dialog.match(/role="dialog"/g) ?? []).length, 1);
});
