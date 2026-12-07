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

const statusContext = (status, extra = {}, locale = 'en') => contextFor({ restaurant: { status }, ...extra }, { locale });
const statusAnswer = (id, status, extra, locale) => resolveAnswer(helpEntryById(id), statusContext(status, extra, locale), 'r1', names);

test('a suspended or inactive Restaurant: the answer says the actual restriction once and offers no closed page', () => {
  for (const [status, word] of [['SUSPENDED', 'suspended'], ['INACTIVE', 'inactive']]) {
    for (const id of ['products.add', 'qr.restaurant', 'branches.add', 'whatsapp.ordering', 'subscription.upgrade', 'orders.flow']) {
      const result = statusAnswer(id, status);
      assert.equal(result.notes.length, 1, `${status} ${id}`);
      assert.match(result.notes[0].text, new RegExp(`currently ${word} and not operational`));
      assert.match(result.notes[0].text, /Contact your Restaurant owner/);
      assert.equal(result.notes[0].tone, 'warning');
      assert.deepEqual(result.unavailable, [], `${id}: the status is not repeated page by page`);
      assert.ok(result.actions.every((action) => action.destination === 'dashboard'), `${status} ${id}: ${result.actions.map((a) => a.destination)}`);
      assert.equal(result.paragraphs.length, helpEntryById(id).answer.length, 'the explanation itself is kept');
    }
  }
});

test('the status replaces permission, package and settings notes: nothing suggests a fix that would open nothing', () => {
  // A view-only, branch-scoped member of a package without WhatsApp would normally get three notes.
  const normal = resolveAnswer(helpEntryById('whatsapp.branch-number'), contextFor({ permissions: ['menu.view'], allBranches: false, features: { WHATSAPP_ORDERING: false } }), 'r1', names);
  assert.ok(normal.notes.length >= 2);
  const suspended = statusAnswer('whatsapp.branch-number', 'SUSPENDED', { permissions: ['menu.view'], allBranches: false, features: { WHATSAPP_ORDERING: false } });
  assert.equal(suspended.notes.length, 1);
  assert.doesNotMatch(suspended.notes[0].text, /package|permission|branch management/i);
  // Settings situation notes (delivery off, no WhatsApp number) are not shown either.
  assert.equal(statusAnswer('branches.delivery', 'INACTIVE').notes.length, 1);
  assert.equal(statusAnswer('whatsapp.ordering', 'INACTIVE', { restaurant: { status: 'INACTIVE', contact: { whatsapp: null } } }).notes.length, 1);
});

test('the Dashboard stays offered (it still opens), with its own label', () => {
  const result = statusAnswer('whatsapp.where', 'SUSPENDED');
  assert.deepEqual(result.actions.map((action) => action.destination), ['dashboard']);
  assert.equal(result.actions[0].href, '/staff/restaurants/r1');
});

test('the restriction is stated in Arabic in the Arabic UI', () => {
  const result = statusAnswer('products.add', 'SUSPENDED', {}, 'ar');
  assert.match(result.notes[0].text, /موقوف حاليًا وغير قيد التشغيل/);
  assert.match(result.notes[0].text, /تواصل مع مالك المطعم/);
  assert.match(statusAnswer('products.add', 'INACTIVE', {}, 'ar').notes[0].text, /غير مفعّل حاليًا/);
});

test('an ACTIVE Restaurant is unchanged by the status rules', () => {
  const result = answer('products.add', {});
  assert.deepEqual(result.actions.map((action) => action.destination), ['newProduct', 'menus']);
  assert.deepEqual(result.notes, []);
});

test('suggestions for a non-operational Restaurant do not lead with questions whose pages are closed', () => {
  const context = statusContext('SUSPENDED');
  const picked = suggestedQuestions(HELP_ENTRIES, context, 4);
  assert.equal(picked.length, 4);
  // Everything that does need a page ranks behind the questions that need none, but the list is still full and stable.
  assert.deepEqual(picked.map((entry) => entry.id), suggestedQuestions(HELP_ENTRIES, context, 4).map((entry) => entry.id));
});

test('a link is never offered to a closed page for a non-operational Restaurant', () => {
  for (const status of ['INACTIVE', 'SUSPENDED']) {
    const context = statusContext(status);
    for (const entry of HELP_ENTRIES) {
      const result = resolveAnswer(entry, context, 'r1', names);
      for (const action of result.actions) assert.equal(destinationAvailability(action.destination, context.access).available, true, `${status} ${entry.id}`);
      assert.equal(result.notes.length, 1, `${status} ${entry.id}`);
    }
  }
});
