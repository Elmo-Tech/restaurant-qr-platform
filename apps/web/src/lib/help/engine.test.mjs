import test from 'node:test';
import assert from 'node:assert/strict';
import { entriesOfCategory, resolveAnswer, suggestedQuestions } from './engine.ts';
import { HELP_ENTRIES, helpEntryById } from './content/index.ts';
import { destinationAvailability } from './destinations.ts';
import { contextFor } from './test-fixtures.mjs';

const names = (key) => `[${key}]`;
const answer = (id, options, locale = 'en') =>
  resolveAnswer(helpEntryById(id), contextFor(options, { locale }), 'r1', names);

test('an owner gets the buttons to the pages that answer the question', () => {
  const result = answer('products.add', {});
  assert.deepEqual(result.actions.map((action) => action.destination), ['newProduct', 'menus']);
  assert.equal(result.actions[0].href, '/staff/restaurants/r1/menu/products/new');
  assert.equal(result.actions[0].isPageName, false, 'a custom label is shown as written');
  assert.equal(result.actions[1].label, '[menuHub.menus]');
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.unavailable, []);
});

test('permission-aware navigation: a view-only member gets no Add-product button and is told why', () => {
  const result = answer('products.add', { permissions: ['menu.view'] });
  assert.deepEqual(result.actions.map((action) => action.destination), ['menus']);
  assert.ok(result.notes.some((note) => /not change it|بدون تعديله/.test(note.text)));
  assert.ok(result.notes.every((note) => note.tone === 'warning'));
});

test('Branch scope: menu.manage on assigned branches only is explained as a branch limit, not a missing role', () => {
  const result = answer('products.add', { allBranches: false });
  assert.deepEqual(result.actions.map((action) => action.destination), ['menus']);
  const text = result.notes.map((note) => note.text).join(' ');
  assert.match(text, /specific branches/);
  assert.match(text, /whole restaurant/);
});

test('no access to the page: no button, and the reason is stated once (as a note, or as a line, never both)', () => {
  const lacksWrite = answer('qr.restaurant', { permissions: ['tables.view'] });
  assert.deepEqual(lacksWrite.actions, []);
  assert.equal(lacksWrite.notes.length, 1);
  assert.equal(lacksWrite.unavailable.length, 0);

  const lacksPage = answer('qr.restaurant', { permissions: ['tables.manage'] });
  assert.deepEqual(lacksPage.actions, []);
  assert.equal(lacksPage.notes.length, 0);
  assert.equal(lacksPage.unavailable.length, 1);
  assert.match(lacksPage.unavailable[0].text, /permissions/);
});

test('package entitlements: a feature the package lacks is explained and its page is not offered', () => {
  const result = answer('menu.offers', { features: { OFFERS: false } });
  assert.deepEqual(result.actions, []);
  assert.ok(result.notes[0].text.includes('not included in your package'));
  assert.equal(result.unavailable.length, 0, 'the package note already says it');
});

test('package notes come before permission notes', () => {
  const result = answer('whatsapp.branch-number', { features: { WHATSAPP_ORDERING: false }, allBranches: false });
  assert.ok(result.notes.length >= 2);
  assert.match(result.notes[0].text, /not included in your package/);
  assert.match(result.notes[1].text, /branch/i);
});

test('Restaurant settings shape the answer: delivery off, WhatsApp number missing, table ordering off', () => {
  assert.ok(answer('branches.delivery', {}).notes.some((note) => /Delivery is currently switched off/.test(note.text)));
  const delivery = answer('branches.delivery', { restaurant: { deliveryEnabled: true } });
  assert.ok(!delivery.notes.some((note) => /switched off/.test(note.text)));
  const noNumber = answer('whatsapp.ordering', { restaurant: { contact: { whatsapp: null } } });
  assert.ok(noNumber.notes.some((note) => /no WhatsApp number yet/.test(note.text)));
  const tableOff = answer('qr.table-view-only', { restaurant: { tableOrderingEnabled: false } });
  assert.ok(tableOff.notes.some((note) => /currently off/.test(note.text)));
});

test('menu import: demo and missing feature each give their own explanation', () => {
  assert.match(answer('menu.import', { features: { MENU_IMPORT: false } }).notes[0].text, /not turned on/);
  assert.match(answer('menu.import', { restaurant: { demoExpiresAt: '2030-01-01T00:00:00Z' } }).notes[0].text, /demo/);
  assert.deepEqual(answer('menu.import', {}).actions.map((action) => action.destination), ['menuImport']);
});

test('the Arabic locale resolves every text in Arabic', () => {
  const result = answer('products.add', { permissions: ['menu.view'] }, 'ar');
  for (const text of [result.question, ...result.paragraphs, ...result.notes.map((note) => note.text)]) {
    assert.match(text, /[\u0600-\u06FF]/);
  }
  assert.equal(result.actions[0].isPageName, true);
});

test('a link is NEVER offered to a page the user could not open, for any account', () => {
  const accounts = [
    {}, { permissions: [] }, { permissions: ['orders.view'] }, { permissions: ['menu.view'] }, { allBranches: false },
    { permissions: ['restaurant.view', 'branches.view'], allBranches: false },
    { features: { OFFERS: false, PROMOTIONS: false, MENU_IMPORT: false, TABLE_ORDERING: false, KITCHEN: false } },
    { restaurant: { demoExpiresAt: '2030-01-01T00:00:00Z' } },
  ];
  for (const options of accounts) {
    const context = contextFor(options);
    for (const entry of HELP_ENTRIES) {
      const result = resolveAnswer(entry, context, 'r1', names);
      for (const action of result.actions) {
        assert.equal(destinationAvailability(action.destination, context.access).available, true, `${entry.id} -> ${action.destination}`);
      }
    }
  }
});

test('an answer never loses its explanation: every account still gets the full text', () => {
  for (const options of [{ permissions: [] }, { allBranches: false }]) {
    for (const entry of HELP_ENTRIES) {
      assert.equal(resolveAnswer(entry, contextFor(options), 'r1', names).paragraphs.length, entry.answer.length, entry.id);
    }
  }
});

test('suggestions follow the page: the Menu page leads with menu and product questions', () => {
  const onProducts = suggestedQuestions(HELP_ENTRIES, contextFor({}, { topics: ['products', 'menu'] })).map((entry) => entry.category);
  assert.ok(onProducts.slice(0, 2).every((category) => category === 'products' || category === 'menu'), onProducts.join());
  const onSubscription = suggestedQuestions(HELP_ENTRIES, contextFor({}, { topics: ['subscription'] }));
  assert.equal(onSubscription[0].category, 'subscription');
  assert.equal(suggestedQuestions(HELP_ENTRIES, contextFor({}, { topics: [] })).length, 4);
});

test('suggestions prefer questions the user can act on', () => {
  const view = contextFor({ permissions: ['menu.view'] }, { topics: ['products'] });
  const picked = suggestedQuestions(HELP_ENTRIES, view, 4);
  assert.ok(picked.every((entry) => (entry.actions ?? []).length === 0 || destinationAvailability(entry.actions[0].destination, view.access).available));
  assert.ok(!picked.some((entry) => entry.id === 'products.add'), 'Add product is not a starter for a view-only member');
  assert.ok(!picked.some((entry) => entry.id === 'menu.import'));
});

test('suggestions are deterministic', () => {
  const context = contextFor({}, { topics: ['whatsapp', 'orders'] });
  assert.deepEqual(
    suggestedQuestions(HELP_ENTRIES, context).map((entry) => entry.id),
    suggestedQuestions(HELP_ENTRIES, context).map((entry) => entry.id),
  );
});

test('a category lists only its own questions, ones the user can act on first', () => {
  const context = contextFor({ permissions: ['tables.view', 'restaurant.view'] });
  const list = entriesOfCategory(HELP_ENTRIES, 'qr', context);
  assert.ok(list.length >= 2 && list.every((entry) => entry.category === 'qr'));
  assert.equal(list[0].id, 'qr.restaurant');
});
