import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Phase 0.3: targeted error + Retry UX for Staff Orders and Tables reads.
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const alertSource = read('../../components/staff/ReadErrorAlert.tsx');
const orders = read('../../app/staff/restaurants/[restaurantId]/orders/OrdersWorkspace.tsx');
// Phase 1 PR 3: the read-failure state lives inside the one focused Order
// dialog (shared with the split pane), no longer a separate error overlay.
const errorDialog = read('../../app/staff/restaurants/[restaurantId]/orders/OrderDetailDialog.tsx');
const detailStates = read('../../app/staff/restaurants/[restaurantId]/orders/OrderDetailStates.tsx');
const orderCard = read('../../app/staff/restaurants/[restaurantId]/orders/OrderCard.tsx');
const tables = read('../../app/staff/restaurants/[restaurantId]/tables/TablesWorkspace.tsx');
const ordersCopy = read('../i18n/messages/orders.ts');
const sessionsCopy = read('../i18n/messages/sessions.ts');
const tablesCopy = read('../i18n/messages/tables.ts');

/** Body of `function name(` / `const name = useCallback(` up to the next top-level declaration. */
function block(source, startPattern) {
  const start = source.search(startPattern);
  assert.ok(start >= 0, `missing ${startPattern}`);
  const rest = source.slice(start + 1);
  const next = rest.search(/\n {2}(?:async function |function |const [a-zA-Z]+ = use|useEffect\()/);
  return source.slice(start, next === -1 ? undefined : start + 1 + next);
}

test('ReadErrorAlert retries a read once at a time and keeps Retry focusable', () => {
  assert.match(alertSource, /<Alert variant="error">/);
  // In-flight guard, plus a synchronous lock for clicks landing before the re-render.
  assert.match(alertSource, /if \(isRetrying \|\| lockRef\.current\) return;/);
  // Every click takes the lock (controlled and uncontrolled call sites alike).
  assert.match(alertSource, /return;\s*lockRef\.current = true;\s*onRetry\(\);/);
  assert.match(alertSource, /if \(!isRetrying\) lockRef\.current = false;/);
  // aria-disabled, not `disabled`: disabling would drop keyboard focus mid-retry.
  assert.match(alertSource, /aria-disabled=\{isRetrying \|\| undefined\}/);
  assert.doesNotMatch(alertSource, /\sdisabled=\{/);
  // Default-size button: no shrunken touch target.
  assert.doesNotMatch(alertSource, /size="sm"|py-1 text-xs/);
  assert.match(alertSource, /t\('common\.retry'\)/);
});

test('Orders list: initial failure and failed refresh are distinguished, loaded orders are kept', () => {
  assert.match(
    orders,
    /title=\{\s*orders === null\s*\? t\('orders\.loadFailed'\)\s*:\s*loadedAt\s*\?\s*t\('orders\.refreshFailedAt', \{ time: formatTime\(loadedAt\) \}\)\s*:\s*t\('orders\.refreshFailed'\)\s*\}/,
  );
  assert.match(orders, /isRetrying=\{isRefreshing\}/);
  const load = block(orders, /const runListRead = useCallback/);
  const catchBranch = load.slice(load.indexOf('catch (error)'), load.indexOf('finally'));
  // A failed (background) refresh never erases previously loaded Orders.
  assert.doesNotMatch(catchBranch, /setOrders\(/);
  assert.match(catchBranch, /isUnauthenticatedError\(error\)[\s\S]*redirectToLogin\(\)/);
  // Phase 4.1: every list read is bounded, and a failed read keeps the last-update time on screen.
  assert.match(load, /signal: AbortSignal\.timeout\(ORDERS_READ_TIMEOUT_MS\)/);
  assert.match(orders, /data-stale=\{ordersError \? 'true' : undefined\}/);
  // Polling frequency unchanged.
  assert.match(orders, /const POLL_INTERVAL_MS = 10_000;/);
});

test('Orders branch change clears the previous scope error so loading is visible', () => {
  const select = block(orders, /function selectBranch/);
  assert.match(select, /generationRef\.current \+= 1;/);
  assert.match(select, /setOrders\(null\);\s*setOrdersError\(null\);\s*setLoadedAt\(null\);/);
  assert.match(orders, /onBranchChange=\{selectBranch\}/);
  // The first read of the new scope is requested by the effect keyed on the Branch.
  assert.match(orders, /void requestListRead\('initial'\);[\s\S]*?\}, \[branchFilter, requestListRead\]\);/);
});

test('Order detail read failure offers Retry (a read) inside an accessible dialog', () => {
  assert.match(orders, /detailError,\s*onRetryRead: \(\) => \{\s*if \(selectedOrderId\) void openOrder\(selectedOrderId\);\s*\},/);
  assert.match(orders, /onClose: closeSelected,/); // closeDetail + the Handoff URL update (Phase 4.2)
  assert.match(errorDialog, /role="dialog"\s+aria-modal="true"/);
  assert.match(errorDialog, /phase === 'error' \? DIALOG_ERROR_TITLE_ID/);
  assert.match(errorDialog, /<OrderDetailReadError\s+titleId=\{DIALOG_ERROR_TITLE_ID\}\s+error=\{detailError\}\s+onRetry=\{onRetryRead\}\s+onClose=\{onClose\}/);
  assert.match(detailStates, /titleId=\{titleId\}\s+title=\{t\('orders\.detailLoadFailed'\)\}/);
  assert.doesNotMatch(detailStates, /updateOrderStatus|onTransition/);
});

test('detail dialog: focus moves in, Tab/Shift+Tab are trapped, Escape closes', () => {
  // Initial focus once per state (Close; the first focusable -- Retry -- on a read failure).
  assert.match(errorDialog, /panel\.querySelector<HTMLElement>\('\[data-initial-focus\]'\) \?\? focusablesIn\(panel\)\[0\] \?\? panel/);
  assert.match(errorDialog, /\}, \[phase\]\);/);
  // Escape goes through a stable ref so parent polls never re-bind the listener.
  assert.match(errorDialog, /event\.key === 'Escape'[\s\S]*?onCloseRef\.current\(\);/);
  // Wrap at both ends, and pull focus back in if it is somehow outside.
  assert.match(errorDialog, /event\.shiftKey && \(outside \|\| active === first\)[\s\S]*?last\.focus\(\);/);
  assert.match(errorDialog, /!event\.shiftKey && \(outside \|\| active === last\)[\s\S]*?first\.focus\(\);/);
  assert.match(errorDialog, /document\.removeEventListener\('keydown', handleKeyDown\)/);
});

test('closing the detail returns focus to the Order card that opened it', () => {
  assert.match(orderCard, /onClick=\{\(event\) => onOpen\(event\.currentTarget\)\}/);
  assert.match(orders, /detailTriggerRef\.current = trigger;\s*void openOrder\(order\.id\);/);
  const close = block(orders, /function closeDetail/);
  assert.match(close, /focusReturnRef\.current = \{ trigger: detailTriggerRef\.current, orderId: selectedOrderId \};/);
  // Focus moves after the detail unmounted, to the trigger while it is still in the page.
  assert.match(orders, /if \(pending\.trigger\?\.isConnected\) \{\s*pending\.trigger\.focus\(\);/);
  // Retry must not overwrite the trigger with the dialog's own button.
  const open = block(orders, /async function openOrder/);
  assert.doesNotMatch(open, /detailTriggerRef/);
});

test('both conflict codes keep their explanation and re-read without repeating the transition', () => {
  const transition = block(orders, /async function handleTransition/);
  // ORDER_STATUS_CHANGED and ORDER_INVALID_TRANSITION are both a `conflict` (see handoff-recovery tests).
  assert.match(transition, /classifyOrderActionError\(error\)/);
  assert.match(transition, /kind: failure,/);
  assert.match(transition, /void reconcileSelectedOrder\(orderId, true\);\s*void requestListRead\('reconcile'\);/);
  // Never reopens the detail from here, and exactly one write call, never retried.
  assert.doesNotMatch(transition, /openOrder\(/);
  assert.equal(transition.match(/updateOrderStatus\(/g)?.length, 1);
  assert.match(transition, /\{ expectedStatus, status: to \}/);
  assert.match(transition, /signal: AbortSignal\.timeout\(ORDERS_ACTION_TIMEOUT_MS\)/);
  // Synchronous guards: one write per order, none while a check is pending or the state is unverified.
  assert.match(transition, /locksRef\.current\.has\(orderId\) \|\| pendingRef\.current\[orderId\] \|\| syncRef\.current !== 'current'/);
  assert.match(transition, /getAvailableTransitions\(detail\.status, permissions, detail\.type\)/);

  const refresh = block(orders, /async function reconcileSelectedOrder/);
  assert.match(refresh, /commitSync\('refreshing'\);/);
  assert.match(refresh, /getOrderDetail\(/);
  assert.match(refresh, /commitDetail\(detail\);\s*setDetailError\(null\);\s*commitSync\('current'\);/);
  assert.doesNotMatch(refresh, /updateOrderStatus|commitDetail\(null\)/);
  assert.match(orders, /isTransitioning: selectedBusy \|\| !!selectedPending \|\| detailSync !== 'current',/);
});

test('a failed conflict re-read keeps stale mutating actions disabled', () => {
  const refresh = block(orders, /async function reconcileSelectedOrder/);
  assert.match(refresh, /commitSync\('unverified'\);/);
  assert.match(orders, /'orders\.transitionStaleUnverified'/);
  // The `finally` only releases the read bookkeeping: it never flips the detail back to 'current' after a failure.
  assert.doesNotMatch(refresh.slice(refresh.indexOf('} finally')), /commitSync/);
  // Only a fresh open (a full read) or closing resets it.
  const open = block(orders, /async function openOrder/);
  assert.match(open, /commitSync\('current'\);/);
  assert.match(block(orders, /function closeDetail/), /commitSync\('current'\);/);
});

test('a late transition response cannot overwrite or re-open a different Order detail', () => {
  const transition = block(orders, /async function handleTransition/);
  // The answer is applied to the detail only if THAT order is the one selected right now.
  assert.match(transition, /if \(selectedIdRef\.current === orderId\) \{\s*invalidateDetailReads\(\);\s*ownMovesRef\.current\.set\(orderId, updated\.status\);\s*commitDetail\(updated\);/);
  // The list row is still updated (it is keyed by id, never "the open Order").
  assert.match(transition, /order\.id === updated\.id \? \{ \.\.\.order, status: updated\.status \} : order/);
  // A definite refusal is attached to the order it concerns, not to whatever is open.
  assert.match(transition, /\[orderId\]: \{ kind: 'failed'/);
});

test('late Order detail responses cannot replace a closed or newer Order', () => {
  const open = block(orders, /async function openOrder/);
  assert.match(open, /const requestId = \+\+detailRequestRef\.current;/);
  assert.equal(open.match(/if \(detailRequestRef\.current !== requestId\) return;/g)?.length, 2);
  assert.match(block(orders, /function closeDetail/), /invalidateDetailReads\(\);/);
  assert.match(block(orders, /function invalidateDetailReads/), /detailRequestRef\.current \+= 1;/);
});

test('Tables board: silent refresh failure keeps the last board and labels it out of date', () => {
  const load = block(tables, /const loadBoard = useCallback/);
  // Only a non-silent (new Branch) load clears the board and its error.
  assert.match(load, /if \(!options\.silent\) \{[\s\S]*?setBoard\(null\);\s*setBoardError\(null\);[\s\S]*?\}/);
  const catchBranch = load.slice(load.indexOf('catch (error)'), load.indexOf('finally'));
  assert.doesNotMatch(catchBranch, /setBoard\(/);
  // The error clears only after a successful read.
  assert.match(load, /setBoard\(rows\);\s*setBoardError\(null\);/);
  assert.match(
    tables,
    /title=\{board === null \? t\('sessions\.boardError'\) : t\('sessions\.boardStale'\)\}/,
  );
  assert.match(tables, /isRetrying=\{isBoardLoading\}/);
  assert.match(tables, /onRetry=\{\(\) => void loadBoard\(selectedBranchId, \{ silent: true \}\)\}/);
  // 30 s poll unchanged.
  assert.match(tables, /\}, 30_000\);/);
});

test('Tables list failure keeps its Retry, now with a localized title', () => {
  assert.match(tables, /title=\{t\('tables\.loadFailed'\)\}/);
  assert.match(tables, /onRetry=\{\(\) => void loadTables\(selectedBranchId\)\}/);
});

test('Retry never targets a table-session or order write', () => {
  for (const source of [orders, tables]) {
    for (const match of source.matchAll(/onRetry=\{([^}]*\})/g)) {
      assert.doesNotMatch(
        match[1],
        /openSession|closeSession|updateOrderStatus|createTable|updateTable|handleTransition|handleOpenSession|handleSubmit/,
      );
    }
  }
});

test('new error copy exists in English and Arabic', () => {
  const cases = [
    [ordersCopy, ['orders.loadFailed', 'orders.refreshFailed', 'orders.detailLoadFailed', 'orders.transitionStaleUnverified']],
    [sessionsCopy, ['sessions.boardError', 'sessions.boardStale']],
    [tablesCopy, ['tables.loadFailed']],
  ];
  for (const [copy, keys] of cases) {
    for (const key of keys) {
      const matches = copy.match(new RegExp(`'${key.replace(/\./g, '\\.')}':`, 'g')) ?? [];
      assert.equal(matches.length, 2, `${key} must exist in en and ar`);
    }
  }
  assert.match(ordersCopy, /'orders\.refreshFailed': 'تعذّر تحديث الطلبات/);
  assert.match(sessionsCopy, /'sessions\.boardStale': 'تعذّر تحديث جلسات الطاولات/);
});
