import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Tables T2 (Attention-first Grid): source contracts for what the browser suite cannot pin down cheaply.
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const workspace = read('../../app/staff/restaurants/[restaurantId]/tables/TablesWorkspace.tsx');
const card = read('../../app/staff/restaurants/[restaurantId]/tables/TableCard.tsx');
const tablesCopy = read('../i18n/messages/tables.ts');
const sessionsCopy = read('../i18n/messages/sessions.ts');

test('no new Backend capability: the grid uses only the existing table and session reads / writes', () => {
  const used = (source, ns) => new Set([...source.matchAll(new RegExp(`${ns}\\.(\\w+)\\(`, 'g'))].map((m) => m[1]));
  assert.deepEqual([...used(workspace, 'tablesApi')].sort(), ['createTable', 'getTableDetail', 'listTables', 'updateTable']);
  assert.deepEqual([...used(workspace, 'sessionsApi')].sort(), ['getBoard', 'openSession']);
  assert.doesNotMatch(card, /\bfetch\(|Api\./);
});

test('attention data comes only from the board: pending orders, never invented ready counts or payment states', () => {
  assert.match(card, /open\?\.pendingOrderCount \?\? 0/);
  const cardCode = card.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(cardCode, /READY|SERVED|PAYMENT_PENDING|PAID|paid|balance/);
  const t2Keys = [...tablesCopy.matchAll(/'tables\.(?:card\.(?:caption|reviewPending|qrOrdering|viewOnlyMenu|inactive)|attention\.[\w.]+|order\.\w+|context\.\w+|readOnly|sessionsHidden|filter\.(?:available|inactive))': '([^']+)'/g)];
  assert.ok(t2Keys.length >= 20, 'English and Arabic T2 copy present');
  for (const [, value] of t2Keys) assert.doesNotMatch(value, /paid|balance|payment|ready|مدفوع|دفع|رصيد|جاهز/i);
});

test('touched inline Arabic / English messages now live in the i18n resources', () => {
  assert.doesNotMatch(workspace, /locale === 'ar' \?/);
  for (const key of ['sessions.board.loading', 'sessions.board.refreshing', 'sessions.board.fresh', 'sessions.open.unknownOutcome']) {
    assert.equal(sessionsCopy.split(`'${key}'`).length - 1, 2, `${key} in en and ar`);
    assert.match(workspace, new RegExp(`t\\('${key.replace(/\./g, '\\.')}'\\)`));
  }
  assert.equal(tablesCopy.split("'tables.save.unknownOutcome'").length - 1, 2);
  assert.match(workspace, /t\('tables\.save\.unknownOutcome'\)/);
});

test('T1 safeguards are preserved around the new grid', () => {
  // Open is re-checked against the last fresh board inside the handler, and close intent needs a fresh board.
  assert.match(workspace, /if \(!boardFreshRef\.current \|\| !sessionCaps\.canOpen \|\| !row \|\| row\.openSession \|\| row\.ordering === 'UNAVAILABLE'\) return;/);
  assert.match(workspace, /if \(intent === 'close' && !boardFreshRef\.current\) return;/);
  // No Open / Close at all without a loaded, error-free board; merely in flight = mounted but inert.
  assert.match(workspace, /sessionCaps=\{board !== null && !boardError \? sessionCaps : \{ \.\.\.sessionCaps, canOpen: false, canClose: false \}\}/);
  assert.match(workspace, /actionsPending=\{!boardFresh\}/);
  assert.match(card, /aria-disabled=\{actionsPending \|\| undefined\}/g);
  assert.match(card, /if \(!actionsPending\) onOpenSession\(\);/);
  assert.match(card, /if \(!actionsPending\) onViewSession\(open\.id, 'close'\);/);
  // Branch switching still clears branch-scoped state and now also releases held positions.
  assert.match(workspace, /setStatusFilter\('all'\);\n    releaseOrder\(\);/);
});

test('polling never moves cards under someone using the grid', () => {
  assert.match(workspace, /const displayedIds = reconcileDisplayOrder\(heldOrder, desiredIds\);/);
  for (const handler of ['onPointerMove={noteGridActivity}', 'onPointerDown={noteGridActivity}', 'onWheel={noteGridActivity}', 'onFocus={noteGridActivity}', 'onBlur=']) {
    assert.ok(workspace.includes(handler), handler);
  }
  // Focus inside the grid holds positions; checked on the DOM at release time, not on a flag.
  assert.match(workspace, /gridRef\.current\?\.contains\(document\.activeElement\)/);
  // The held state is announced and can be applied on demand.
  assert.match(workspace, /data-testid="tables-order-held"/);
  assert.match(workspace, /onClick=\{releaseOrder\}/);
});

test('session lifecycle, QR ordering and table availability render as separate facts', () => {
  assert.match(card, /t\('sessions\.status\.OPEN'\)/);
  assert.match(card, /t\('sessions\.noOpenSession'\)/);
  assert.match(card, /t\('tables\.card\.qrOrdering'\)/);
  assert.match(card, /t\('tables\.card\.viewOnlyMenu'\)/);
  assert.match(card, /t\('tables\.card\.inactive'\)/);
  assert.match(workspace, /tableOrderingEnabled=\{tableOrderingEnabled\}/);
});
