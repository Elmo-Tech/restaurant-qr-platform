import test from 'node:test';
import assert from 'node:assert/strict';
import { contentTokens, normalizeText, searchFaq, MIN_MATCH_SCORE } from './search.ts';
import { HELP_ENTRIES, HELP_CATEGORIES } from './content/index.ts';

const top = (query, options) => searchFaq(query, HELP_ENTRIES, options)[0]?.entry.id ?? null;

test('Arabic text is normalised: marks, alef / ya / ta marbuta variants and digits fold together', () => {
  assert.equal(normalizeText('إضافة'), normalizeText('اضافه'));
  assert.equal(normalizeText('مُنتَج'), 'منتج');
  assert.equal(normalizeText('الفُروع!'), 'الفروع');
  assert.equal(normalizeText('٣ فروع'), '3 فروع');
  assert.equal(normalizeText('  Add   Product?! '), 'add product');
});

test('stop words go and plural / -ing forms fold together', () => {
  assert.deepEqual(contentTokens('How do I add a product?'), ['ad', 'product']);
  assert.deepEqual(contentTokens('adding products'), contentTokens('add product'));
  assert.deepEqual(contentTokens('الفروع'), ['فروع']);
  assert.deepEqual(contentTokens('?!'), []);
});

test('English free text finds the right answer for each F2 topic', () => {
  const cases = {
    'how do I add a product': 'products.add',
    'mark item as sold out': 'products.availability',
    'change the price of a dish': 'products.price',
    'add extras like cheese to a pizza': 'products.addons',
    'create a new branch': 'branches.add',
    'opening hours': 'branches.hours',
    'delivery fee zones': 'branches.delivery',
    'enable whatsapp ordering': 'whatsapp.ordering',
    'branch whatsapp number': 'whatsapp.branch-number',
    'what does not tracked mean': 'whatsapp.tracking',
    'how to accept an order': 'orders.flow',
    'why cant i see orders': 'orders.none',
    'download my qr code': 'qr.restaurant',
    'qr says no longer active': 'qr.inactive',
    'change my menu design template': 'design.change',
    'how do I upgrade my subscription': 'subscription.upgrade',
    'start my menu from scratch': 'menu.start-fresh',
    'import menu from excel': 'menu.import',
  };
  for (const [query, expected] of Object.entries(cases)) assert.equal(top(query), expected, query);
});

test('Arabic free text finds the right answer, with and without diacritics or hamza variants', () => {
  const cases = {
    'كيف أضيف منتج جديد': 'products.add',
    'اضافة منتج': 'products.add',
    'المنتج نفد': 'products.availability',
    'تغيير السعر': 'products.price',
    'اضافة فرع': 'branches.add',
    'مواعيد العمل': 'branches.hours',
    'تفعيل واتساب': 'whatsapp.ordering',
    'رقم واتساب للفرع': 'whatsapp.branch-number',
    'قبول الطلب': 'orders.flow',
    'تحميل رمز qr': 'qr.restaurant',
    'تغيير تصميم المنيو': 'design.change',
    'ترقية الاشتراك': 'subscription.upgrade',
    'ابدأ من جديد': 'menu.start-fresh',
  };
  for (const [query, expected] of Object.entries(cases)) assert.equal(top(query), expected, query);
});

test('a half-typed word still finds its entry (shared prefix)', () => {
  assert.equal(top('categor'), 'menu.category');
});

test('the same words give the same ranking every time', () => {
  const first = searchFaq('whatsapp number', HELP_ENTRIES).map((hit) => [hit.entry.id, hit.score]);
  for (let run = 0; run < 5; run += 1) {
    assert.deepEqual(searchFaq('whatsapp number', HELP_ENTRIES).map((hit) => [hit.entry.id, hit.score]), first);
  }
  assert.ok(first.length >= 1);
});

test('the page the user is on only breaks ties between close matches, it never creates a match', () => {
  assert.deepEqual(searchFaq('zzzz qqqq', HELP_ENTRIES, { pageTopics: ['qr'] }), []);
  const plain = searchFaq('number', HELP_ENTRIES).map((hit) => hit.entry.id);
  const onWhatsapp = searchFaq('number', HELP_ENTRIES, { pageTopics: ['whatsapp'] }).map((hit) => hit.entry.id);
  assert.deepEqual([...onWhatsapp].sort(), [...plain].sort());
});

test('no match: empty results for gibberish, stop words only, punctuation, a single stray answer word and empty input', () => {
  for (const query of ['asdkjh qwpoei', 'how do i', '???', '', '   ', 'xyzzy plugh', 'ما هو']) {
    assert.deepEqual(searchFaq(query, HELP_ENTRIES), [], JSON.stringify(query));
  }
});

test('unrelated questions do not get a confident answer (no hallucinated match)', () => {
  for (const query of ['what is the weather today', 'book a flight to paris', 'كم سعر الدولار اليوم', 'write me a poem']) {
    const hits = searchFaq(query, HELP_ENTRIES);
    assert.ok(hits.every((hit) => hit.score >= MIN_MATCH_SCORE));
    assert.deepEqual(hits, [], query);
  }
});

test('a very long input is bounded and does not throw', () => {
  const long = 'add product '.repeat(5000);
  assert.equal(top(long), 'products.add');
});

test('markup in the query is just text', () => {
  assert.deepEqual(contentTokens('<script>alert(1)</script>'), ['script', 'alert', '1', 'script']);
  assert.ok(HELP_CATEGORIES.length === 8);
});

test('a long natural question still finds its best answer; a long unrelated one does not', () => {
  const long = 'Could you please explain how I can add a brand new product to my menu so that my guests can order it';
  assert.equal(top(long), 'products.add');
  // Asking about several things at once is ambiguous: the product answer is still among the best matches.
  const ambiguous = searchFaq('How can I add a brand new product with a photo, sizes, add-ons and a custom price', HELP_ENTRIES).map((hit) => hit.entry.id);
  assert.ok(ambiguous.includes('products.add'), ambiguous.join());
  assert.equal(top('كيف يمكنني إضافة منتج جديد إلى المنيو حتى يتمكن الضيوف من طلبه'), 'products.add');
  assert.deepEqual(searchFaq('what time does the football match start tonight in the stadium near my house', HELP_ENTRIES), []);
});
