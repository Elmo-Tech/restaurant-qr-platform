/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
/**
 * Menu & Products M0 browser fixture: a small in-memory stand-in for the Backend routes the Staff Menu workspace
 * and Product editor use. It exists only so the real Next.js UI can be driven in a browser without a database.
 * It is NOT evidence about the Backend: it mirrors the response SHAPES of `apps/api/src/menu/*` and a few
 * documented rules (DEC-041: the Product price follows the cheapest active size; `ORDER_MISMATCH` on a stale
 * reorder; `PRODUCT_NOT_FOUND` / `CATEGORY_NOT_FOUND`), while the API and its own unit / HTTP suites stay the
 * authority on those rules.
 *
 * Routes (all under `/api/v1/restaurants/:id`; envelopes `{data}` / `{error:{code,message,details?}}`):
 *   GET   /auth/me                                  permissions, allBranches, restaurant fields are configurable
 *   GET   /locales                                  { defaultLocale, locales[] }
 *   GET   /menus, /categories[?menuId], /products[?categoryId]          read (needs `menu.view`)
 *   POST  /menus, /categories                        create (Phase 6A-6 first-use journey)
 *   PATCH /categories/:id, GET /categories/:id/translations   edit (name / description / status / displayOrder / menuId); the translations answer is empty (Phase 6A-8 stabilization)
 *   PUT   /categories/order                      { menuId, categoryIds }; 409 ORDER_MISMATCH when stale (Phase 6A-7)
 *   POST  /menus/start-fresh                         { expectedPrimaryMenuId, confirmation } -> { menuId, changed }
 *   POST  /products                                 create
 *   PATCH /products/:id                             update (name / description write the default translation)
 *   PATCH /products/:id/availability                { availability } -> { id, availability }
 *   PUT   /products/order                           { categoryId, productIds }; 409 ORDER_MISMATCH when stale
 *   GET/PUT/DELETE /products/:id/translations[/:locale]
 *   POST  /products/:id/image, DELETE /products/:id/image
 *   GET/POST /products/:id/variants, PATCH/DELETE /variants/:vid, PUT /variants/order,
 *   GET/PUT/DELETE /variants/:vid/translations[/:locale]
 *   GET   /products/:id/modifier-groups, /modifier-presets          always empty (not under test here)
 *   GET   /suggestions, GET/PUT /products/:id/suggestions
 *   POST  /food-image-suggestions                   answers with `state.foodImageCandidates` (none by default); PUT /food-image-suggestions/PRODUCT|CATEGORY/:id assigns one.
 *                                                   Smart Image Matching itself is not under test; only the Staff UI's staged choice is.
 *   GET   /menu-imports, /menu-imports/:id, /menu-imports/:id/draft        Menu Import (Phase 6A-8): jobs come from `seedImport(stub, options)`
 *   PATCH /menu-imports/:id/categories/:cid, /products/:pid               edit the draft (names, price, included, useExisting)
 *   POST  /menu-imports/:id/suggest-images, /approve, /discard            approve: 409 IMPORT_ALREADY_APPROVED / IMPORT_NOT_READY, 422 IMPORT_DRAFT_INCOMPLETE
 *   PATCH /contact, /ordering-options               Restaurant settings (F2 stabilization): the stored values are what the NEXT `GET /auth/me` returns,
 *                                                   so a test can prove that a save is visible without a full page reload. Needs `restaurant.manage` AND `allBranches`.
 *   Every other route answers 404 NOT_FOUND and is recorded in `state.unknown`.
 *   Writes need `menu.manage` AND `allBranches` (answered 403 PERMISSION_DENIED otherwise), like the Backend guards.
 *
 * Controls (every call is recorded in `state.calls` as {method,path,query,body,at,answer}):
 *   fail(method, pattern, { status, code, message, times, after, query })   answer matching requests with an error, applying NO write
 *                                                              (`after`: let that many matching requests through first)
 *   hold(method, pattern, { query })                           park matching requests until `rule.release()`; the whole
 *                                                              request is processed at release time (like the Orders fixture).
 *                                                              Set `rule.failOnRelease = { status, code, message }` before the
 *                                                              release to answer the parked requests with that error instead
 *                                                              (no write applied): a request that was in flight when it failed.
 *   delayResponse(method, pattern, { query })                  process the first matching request at once, answer it only on `rule.release()`
 *   (every rule matches the request PATH with `pattern`; the optional `query` regexp is also tested against the query string,
 *    e.g. `{ query: /categoryId=/ }` selects the per-Category Product reads and leaves the whole-catalogue read alone)
 *   afterWrite(method, pattern, { status, code, times })  process the request FULLY (the write is applied), then answer with an error:
 *                                                              a response that was lost after the commit
 *   clearRules()                                               drop every fail / hold rule (parked requests are released)
 *   setPermissions / setAllBranches / setRestaurant           change the member's authority
 *   product(id), variants(id)                                  read the stored rows (a test's source of truth for "what was saved")
 *   writes()                                                   recorded POST / PUT / PATCH / DELETE calls
 *   reads(pattern)                                             recorded GET calls whose `path + query` match the regexp
 *   moveExternally(productId, patch)                           another user changed the row: no call recorded
 *   category(id), moveCategoryExternally(categoryId, patch)    the same for a Category row
 */
const http = require('node:http');
const { authContext, RESTAURANT_ID } = require('../kitchen-k2/stub-api.cjs');

const BASE = `/api/v1/restaurants/${RESTAURANT_ID}`;
const MONEY = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;

const MENU_VIEW_ONLY = ['menu.view'];
const MENU_MANAGE = ['menu.view', 'menu.manage'];

const LOCALES = {
  defaultLocale: 'en',
  locales: [
    { locale: 'en', isDefault: true, isActive: true },
    { locale: 'ar', isDefault: false, isActive: true },
  ],
};

/* ------------------------------------------------------------------ money (integer minor units only) */

function toMinor(value) {
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
}
function fromMinor(minor) {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

/** The Staff-visible discount: `discountedPrice` is the Guest unit price right now (null unless ACTIVE). */
function discountView(input, basePrice) {
  if (!input) return null;
  const base = toMinor(basePrice);
  let off = 0;
  if (input.type === 'PERCENTAGE') off = Math.round((base * Math.round(Number(input.value) * 100)) / 10_000);
  else off = Math.min(base, toMinor(input.value));
  return {
    enabled: input.enabled, type: input.type, value: input.value, startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null,
    state: input.enabled ? 'ACTIVE' : 'DISABLED', discountedPrice: input.enabled ? fromMinor(base - off) : null,
  };
}

/* ------------------------------------------------------------------ default catalogue */

const ID = {
  menuMain: 'aaaaaaaa-0000-4000-8000-000000000001',
  menuBrunch: 'aaaaaaaa-0000-4000-8000-000000000002',
  catBurgers: 'bbbbbbbb-0000-4000-8000-000000000001',
  catDrinks: 'bbbbbbbb-0000-4000-8000-000000000002',
  catBrunch: 'bbbbbbbb-0000-4000-8000-000000000003',
};
const pid = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

function product({ n, categoryId, name, description = null, price, status = 'ACTIVE', availability = 'AVAILABLE', order, featured = false, discount = null, ar = null }) {
  return {
    id: pid(n), publicId: `pub_${n}`, categoryId, status, availability, basePrice: price, primaryImageAssetPath: null,
    displayOrder: order, allowCustomerNotes: false, featured,
    discount: discountView(discount, price), translation: { locale: 'en', name, description },
    // secondary-locale rows live beside the row, like the Backend's translation table
    translations: ar ? { ar: { locale: 'ar', name: ar.name, description: ar.description ?? null } } : {},
  };
}

/**
 * Default catalogue (ids are stable; product ids are `pid(n)`):
 *   Main Menu (primary, ACTIVE)   Burgers: 1 Classic Burger 120.00 (featured), 2 Spicy Chicken Burger 95.50,
 *                                          3 Veggie Burger 85.00 (INACTIVE), 4 Double Smash 150.00 (SOLD_OUT)
 *                                 Drinks:  5 Mint Lemonade 45.00, 6 Cola 30.00 (10% discount),
 *                                          7 Iced Coffee 40.00 = from 3 sizes: Small 40.00, Medium 55.00, Large 70.00
 *   Brunch Menu (ACTIVE)          Brunch Plates: 8 Shakshuka 110.00
 */
function seedCatalogue() {
  const menus = [
    { id: ID.menuMain, nameInternal: 'main', status: 'ACTIVE', displayOrder: 0, isPrimary: true, translation: { locale: 'en', name: 'Main Menu', description: null } },
    { id: ID.menuBrunch, nameInternal: 'brunch', status: 'ACTIVE', displayOrder: 1, isPrimary: false, translation: { locale: 'en', name: 'Brunch Menu', description: null } },
  ];
  const category = (id, menuId, name, order) => ({ id, menuId, status: 'ACTIVE', displayOrder: order, imageAssetPath: null, translation: { locale: 'en', name, description: null } });
  const categories = [
    category(ID.catBurgers, ID.menuMain, 'Burgers', 0),
    category(ID.catDrinks, ID.menuMain, 'Drinks', 1),
    category(ID.catBrunch, ID.menuBrunch, 'Brunch Plates', 0),
  ];
  const products = [
    product({ n: 1, categoryId: ID.catBurgers, name: 'Classic Burger', description: 'Beef patty with cheddar', price: '120.00', order: 0, featured: true, ar: { name: 'برجر كلاسيك' } }),
    product({ n: 2, categoryId: ID.catBurgers, name: 'Spicy Chicken Burger', description: 'Crispy chicken, chili mayo', price: '95.50', order: 1 }),
    product({ n: 3, categoryId: ID.catBurgers, name: 'Veggie Burger', description: null, price: '85.00', status: 'INACTIVE', order: 2 }),
    product({ n: 4, categoryId: ID.catBurgers, name: 'Double Smash', description: 'Two smashed patties', price: '150.00', availability: 'SOLD_OUT', order: 3 }),
    product({ n: 5, categoryId: ID.catDrinks, name: 'Mint Lemonade', description: 'Fresh mint, lemon', price: '45.00', order: 0 }),
    product({ n: 6, categoryId: ID.catDrinks, name: 'Cola', price: '30.00', order: 1, discount: { enabled: true, type: 'PERCENTAGE', value: '10.00', startsOn: null, endsOn: null } }),
    product({ n: 7, categoryId: ID.catDrinks, name: 'Iced Coffee', description: 'Cold brew over ice', price: '40.00', order: 2 }),
    product({ n: 8, categoryId: ID.catBrunch, name: 'Shakshuka', description: 'Eggs in spiced tomato', price: '110.00', order: 0 }),
  ];
  const variantRows = [
    ['Small', '40.00', true], ['Medium', '55.00', false], ['Large', '70.00', false],
  ].map(([name, price, isDefault], index) => ({
    id: `dddddddd-0000-4000-8000-00000000000${index + 1}`, status: 'ACTIVE', name, price, displayOrder: index, isDefault, discountApplies: true, canDelete: true,
  }));
  return { menus, categories, products, variants: { [pid(7)]: variantRows } };
}

/**
 * A larger catalogue for the performance measurements (Phase 6A-7): `count` Products spread evenly over
 * `categoryCount` Categories of one Menu. The ids never collide with the default catalogue (the default uses
 * `pid(1..8)`, the generated ones start at 1000).
 */
function seedLargeCatalogue({ count = 50, categoryCount = 4, menuName = 'Main Menu' } = {}) {
  const menu = {
    id: 'aaaaaaaa-0000-4000-8000-0000000000f1', nameInternal: 'large', status: 'ACTIVE', displayOrder: 0,
    isPrimary: true, translation: { locale: 'en', name: menuName, description: null },
  };
  const categories = [];
  for (let c = 0; c < categoryCount; c += 1) {
    categories.push({
      id: `bbbbbbbb-0000-4000-8000-0000000001${String(c).padStart(2, '0')}`,
      menuId: menu.id, status: 'ACTIVE', displayOrder: c, imageAssetPath: null,
      translation: { locale: 'en', name: `Category ${c + 1}`, description: null },
    });
  }
  const products = [];
  for (let p = 0; p < count; p += 1) {
    const category = categories[p % categoryCount];
    products.push(product({
      n: 1000 + p, categoryId: category.id, name: `Product ${String(p + 1).padStart(3, '0')}`,
      price: '10.00', order: Math.floor(p / categoryCount),
    }));
  }
  return { menus: [menu], categories, products, variants: {} };
}

/* ------------------------------------------------------------------ Menu Import fixtures (Phase 6A-8) */

const IMPORT_ID = 'f1000000-0000-4000-8000-000000000001';
const importRowId = (n) => `f2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Adds one import job to `stub` and returns its public id. Default draft (every row valid, English + Arabic names):
 *   Starters: Hummus 25.00, Falafel 18.00    Mains: Grilled Chicken 95.00, Kofta Platter 120.00
 * `categories` replaces it: [{ names: { en, ar? }, products: [{ en, ar?, price, description? }] }].
 */
function seedImport(stub, { status = 'READY_FOR_REVIEW', fileName = 'menu.pdf', categories = null, publicId = IMPORT_ID } = {}) {
  const plan = categories ?? [
    { names: { en: 'Starters', ar: 'مقبلات' }, products: [{ en: 'Hummus', ar: 'حمص', price: '25.00' }, { en: 'Falafel', ar: 'فلافل', price: '18.00' }] },
    { names: { en: 'Mains', ar: 'أطباق رئيسية' }, products: [{ en: 'Grilled Chicken', ar: 'دجاج مشوي', price: '95.00' }, { en: 'Kofta Platter', ar: 'طبق كفتة', price: '120.00' }] },
  ];
  let n = 0;
  const draft = {
    categories: plan.map((category) => ({
      id: importRowId(++n), included: true, names: { ...category.names }, matchedCategoryId: null, useExisting: false,
      products: category.products.map((product) => ({
        id: importRowId(++n), included: true, names: { en: product.en, ...(product.ar ? { ar: product.ar } : {}) },
        descriptions: product.description ? { en: product.description } : {}, price: product.price ?? null, sizes: [],
        confidence: 'HIGH', matchedProductId: null,
      })),
    })),
  };
  const job = {
    publicId, status, sourceType: 'PDF', sourceFileName: fileName, targetMenuId: ID.menuMain, detectedLocales: ['en', 'ar'],
    errorCode: null, warnings: [], startedAt: new Date().toISOString(), finishedAt: null, approvedAt: null,
  };
  stub.state.imports.push({ job, draft, approveBodies: [] });
  return publicId;
}

/* ------------------------------------------------------------------ the stub */

/** The four ordering switches of a Restaurant, only those that are present and boolean. */
function pickBooleans(source) {
  const out = {};
  for (const key of ['pickupEnabled', 'deliveryEnabled', 'tableOrderingEnabled', 'whatsappOrderingEnabled']) if (typeof source[key] === 'boolean') out[key] = source[key];
  return out;
}

/**
 * @param {{ permissions?: string[], allBranches?: boolean, restaurant?: object, membership?: object, locales?: object, catalogue?: object }} options
 */
function createStub({ permissions = MENU_MANAGE, allBranches = true, restaurant = {}, membership = {}, locales = LOCALES, catalogue = seedCatalogue() } = {}) {
  const state = {
    permissions: [...permissions], allBranches, restaurant, membership, locales,
    menus: catalogue.menus, categories: catalogue.categories, products: catalogue.products,
    variantsByProduct: catalogue.variants ?? {}, variantTranslations: {}, suggestionsByProduct: {},
    calls: [], unknown: [], rules: [], nextId: 1000, auth: { status: 200 }, foodImageCandidates: [],
    imports: [], importSuggestionRows: 3,
  };
  const newId = (prefix) => `${prefix}-0000-4000-8000-${String(++state.nextId).padStart(12, '0')}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const findProduct = (id) => state.products.find((row) => row.id === id);
  const variantsOf = (productId) => (state.variantsByProduct[productId] ??= []);
  const pub = (row) => {
    const copy = clone(row);
    delete copy.translations; // secondary-locale rows are served by the translations routes only
    return copy;
  };

  /** DEC-041: while a Product has active sizes its price is the cheapest of them. */
  const syncPriceFromSizes = (productId) => {
    const row = findProduct(productId);
    const active = variantsOf(productId).filter((variant) => variant.status === 'ACTIVE');
    if (!row || active.length === 0) return;
    row.basePrice = fromMinor(Math.min(...active.map((variant) => toMinor(variant.price))));
    if (row.discount) row.discount = discountView({ ...row.discount }, row.basePrice);
  };

  const fail = (method, pattern, { status = 503, code = 'SERVICE_UNAVAILABLE', message = 'Temporarily unavailable', times = Infinity, after = 0, query = null } = {}) => {
    const rule = { kind: 'fail', method, pattern, query, status, code, message, left: times, pass: after };
    state.rules.push(rule);
    return rule;
  };
  const hold = (method, pattern, { query = null } = {}) => {
    const rule = { kind: 'hold', method, pattern, query, parked: [], failOnRelease: null, release() {
      state.rules = state.rules.filter((candidate) => candidate !== rule);
      const parked = rule.parked.splice(0);
      parked.forEach((run) => run());
    } };
    state.rules.push(rule);
    return rule;
  };
  /** Processes the first matching request NOW (the write and the response snapshot are taken at arrival) but parks the answer until `rule.release()`: a slow network, not a slow server. */
  const delayResponse = (method, pattern, { query = null } = {}) => {
    const rule = { kind: 'delay', method, pattern, query, used: false, parked: [], release() {
      state.rules = state.rules.filter((candidate) => candidate !== rule);
      rule.parked.splice(0).forEach((run) => run());
    } };
    state.rules.push(rule);
    return rule;
  };
  /** The write is applied, the answer is lost (an error answer, or a dropped connection): the outcome the caller cannot see. */
  const afterWrite = (method, pattern, { status = 503, code = 'SERVICE_UNAVAILABLE', message = 'Temporarily unavailable', times = 1, query = null } = {}) => {
    const rule = { kind: 'afterWrite', method, pattern, query, status, code, message, left: times };
    state.rules.push(rule);
    return rule;
  };
  const clearRules = () => {
    const holds = state.rules.filter((rule) => rule.kind === 'hold' || rule.kind === 'delay');
    state.rules = [];
    holds.forEach((rule) => rule.parked.splice(0).forEach((run) => run()));
  };

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const type = String(req.headers['content-type'] || '');
      let body = null;
      if (type.includes('application/json')) {
        try { body = raw.length ? JSON.parse(raw.toString('utf8')) : null; } catch { body = { malformed: true }; }
      } else if (raw.length) body = { multipart: true, bytes: raw.length };
      handle(req, res, body);
    });
  });

  function handle(req, res, body) {
    const url = new URL(req.url, 'http://stub');
    const call = { method: req.method, path: url.pathname, query: url.search, body, at: Date.now() };
    state.calls.push(call);
    const send = (status, payload) => {
      // The answer is recorded with its size: the performance measurements compare how much a step transfers,
      // not only how many requests it makes.
      const body = status === 204 ? '' : JSON.stringify(payload);
      call.answer = { status, code: payload?.error?.code ?? null, at: Date.now(), bytes: Buffer.byteLength(body) };
      if (res.destroyed || res.headersSent) return;
      if (status === 204) { res.writeHead(204).end(); return; }
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body);
    };
    const data = (value, status = 200) => send(status, { data: value });
    const error = (status, code, message, details) => send(status, { error: { code, message, ...(details ? { details } : {}) } });
    const denied = () => error(403, 'PERMISSION_DENIED', 'You do not have permission to perform this action.');

    // Rules decide at ARRIVAL; a held request is processed (checks and write) when it is released.
    const rule = state.rules.find((candidate) => candidate.method === req.method && candidate.pattern.test(url.pathname) && (!candidate.query || candidate.query.test(url.search)) && (candidate.kind === 'hold' || (candidate.kind === 'delay' ? !candidate.used : candidate.left > 0)));
    if (rule?.kind === 'fail' && rule.pass > 0) {
      rule.pass -= 1; // let the first `after` matching requests through
    } else if (rule?.kind === 'fail') {
      rule.left -= 1;
      return error(rule.status, rule.code, rule.message);
    }
    if (rule?.kind === 'afterWrite') {
      rule.left -= 1;
      const lost = () => error(rule.status, rule.code, rule.message);
      // A refusal is answered as it is (nothing was committed); only a success is replaced by the lost answer.
      return route(url, req, body, { send: lost, data: lost, error, denied });
    }
    if (rule?.kind === 'hold') {
      rule.parked.push(() => (rule.failOnRelease
        ? error(rule.failOnRelease.status ?? 503, rule.failOnRelease.code ?? 'SERVICE_UNAVAILABLE', rule.failOnRelease.message ?? 'Temporarily unavailable')
        : route(url, req, body, { send, data, error, denied })));
      return undefined;
    }
    if (rule?.kind === 'delay') {
      rule.used = true;
      const parkedSend = (status, payload) => { rule.parked.push(() => send(status, payload)); };
      return route(url, req, body, {
        send: parkedSend,
        data: (value, status = 200) => parkedSend(status, { data: value }),
        error: (status, code, message, details) => parkedSend(status, { error: { code, message, ...(details ? { details } : {}) } }),
        denied,
      });
    }
    return route(url, req, body, { send, data, error, denied });
  }

  /** Menu Import routes. The job and draft come from `seedImport`; the rules below mirror `MenuImportService` only as far as the UI needs. */
  function importApi(id, tail, method, body, { data, error }) {
    const jobView = (entry) => clone(entry.job);
    if (!id) return method === 'GET' ? data(state.imports.map(jobView)) : error(404, 'NOT_FOUND', 'No stub route');
    const entry = state.imports.find((candidate) => candidate.job.publicId === id);
    if (!entry) return error(404, 'IMPORT_NOT_FOUND', 'Import not found.');
    const isReady = () => entry.job.status === 'READY_FOR_REVIEW';
    const blockersOf = (product) => [
      ...(product.price === null && product.sizes.length < 2 ? ['MISSING_PRICE'] : []),
      ...(!product.names.en ? ['MISSING_NAME'] : []),
    ];
    const draftView = () => {
      let blockerCount = 0;
      const categories = entry.draft.categories.map((category) => ({
        ...clone(category),
        flags: category.names.en ? [] : ['MISSING_NAME'],
        products: category.products.map((product) => {
          const flags = blockersOf(product);
          if (category.included && product.included) blockerCount += flags.length;
          return { ...clone(product), flags };
        }),
      }));
      return { job: jobView(entry), defaultLocale: 'en', activeLocales: ['en', 'ar'], categories, blockerCount, stagedUploads: [] };
    };
    if (tail === '' && method === 'GET') return data(jobView(entry));
    if (tail === 'draft' && method === 'GET') return isReady() ? data(draftView()) : error(409, 'IMPORT_NOT_READY', 'This import is not waiting for review.');
    const edit = tail.match(/^(categories|products)\/([^/]+)$/);
    if (edit && method === 'PATCH') {
      if (!isReady()) return error(409, 'IMPORT_NOT_READY', 'This import is not waiting for review.');
      const input = body ?? {};
      const rows = edit[1] === 'categories' ? entry.draft.categories : entry.draft.categories.flatMap((category) => category.products);
      const row = rows.find((candidate) => candidate.id === edit[2]);
      if (!row) return error(404, 'IMPORT_NOT_FOUND', 'Row not found.');
      if ('included' in input) row.included = Boolean(input.included);
      if ('useExisting' in input) row.useExisting = Boolean(input.useExisting);
      if ('price' in input) row.price = input.price;
      for (const key of ['names', 'descriptions']) {
        if (!input[key]) continue;
        for (const [locale, text] of Object.entries(input[key])) {
          if (text === null || text === '') delete row[key][locale]; else row[key][locale] = text;
        }
      }
      return data({ ok: true });
    }
    if (tail === 'suggest-images' && method === 'POST') {
      if (!isReady()) return error(409, 'IMPORT_NOT_READY', 'This import is not waiting for review.');
      const rows = [];
      for (const category of entry.draft.categories) {
        if (!category.included || !category.products.some((product) => product.included)) continue;
        for (const product of category.products.filter((candidate) => candidate.included)) rows.push(product.id);
      }
      return data(rows.slice(0, state.importSuggestionRows).map((rowId, index) => {
        const imageId = `eeeeeeee-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
        return { rowId, contextKey: (rowId.replace(/[^0-9a-f]/g, '') + 'a'.repeat(64)).slice(0, 64), candidates: [{ imageId, expectedRevision: 1, assetPath: `/media/${imageId}.png` }] };
      }));
    }
    if (tail === 'approve' && method === 'POST') {
      entry.approveBodies.push(body);
      if (entry.job.status === 'APPROVED') return error(409, 'IMPORT_ALREADY_APPROVED', 'This import was already approved.');
      if (!isReady()) return error(409, 'IMPORT_NOT_READY', 'This import is not waiting for review.');
      if (draftView().blockerCount > 0) return error(422, 'IMPORT_DRAFT_INCOMPLETE', 'Some items still need a name or a price.');
      const included = entry.draft.categories.filter((category) => category.included);
      const productsCreated = included.reduce((sum, category) => sum + category.products.filter((product) => product.included).length, 0);
      entry.job.status = 'APPROVED';
      entry.job.approvedAt = new Date().toISOString();
      return data({ categoriesCreated: included.filter((category) => !category.useExisting).length, productsCreated });
    }
    if (tail === 'discard' && method === 'POST') {
      if (!isReady()) return error(409, 'IMPORT_NOT_READY', 'This import is not waiting for review.');
      entry.job.status = 'DISCARDED';
      return data({ discarded: true });
    }
    return error(404, 'NOT_FOUND', `No stub route for ${method} imports/${id}/${tail}`);
  }

  function route(url, req, body, { send, data, error, denied }) {
    const path = url.pathname;
    const method = req.method;
    const mayView = state.permissions.includes('menu.view');
    const mayWrite = state.permissions.includes('menu.manage') && state.allBranches;

    if (path === '/api/v1/auth/me') {
      if (state.auth.status !== 200) return error(state.auth.status, state.auth.status === 401 ? 'UNAUTHENTICATED' : 'SERVICE_UNAVAILABLE', 'Auth failed');
      const context = authContext(state.permissions, []);
      Object.assign(context.memberships[0], { allBranches: state.allBranches }, state.membership);
      const { features, ...rest } = state.restaurant;
      Object.assign(context.memberships[0].restaurant, rest);
      if (features) context.memberships[0].restaurant.features = { ...context.memberships[0].restaurant.features, ...features };
      return data(context);
    }
    if (!path.startsWith(`${BASE}/`)) return error(404, 'NOT_FOUND', `No stub route for ${method} ${path}`);
    const rest = path.slice(BASE.length);

    // ---- locales (read by the workspace and the editor)
    if (method === 'GET' && rest === '/locales') return mayView ? data(clone(state.locales)) : denied();

    // ---- menus & categories
    if (method === 'POST' && rest === '/menus/start-fresh') {
      if (!mayWrite) return denied();
      const expectedPrimary = state.menus.find((menu) => menu.id === body?.expectedPrimaryMenuId && menu.isPrimary && menu.status === 'ACTIVE');
      if (!expectedPrimary || body?.confirmation !== 'ARCHIVE_AND_START_FRESH') {
        return error(409, 'MENU_CHANGED', 'The current primary menu changed. Reload and try again.');
      }
      state.menus.forEach((menu) => {
        if (menu.status === 'ACTIVE') menu.status = 'INACTIVE';
        menu.isPrimary = false;
      });
      const fresh = {
        id: newId('aaaaaaaa'), nameInternal: 'fresh-menu', status: 'ACTIVE', displayOrder: 0, isPrimary: true,
        translation: { locale: 'en', name: 'New Menu', description: null },
      };
      state.menus.push(fresh);
      return data({ menuId: fresh.id, changed: true });
    }
    if (method === 'GET' && rest === '/menus') return mayView ? data(clone(state.menus)) : denied();
    if (method === 'POST' && rest === '/menus') {
      if (!mayWrite) return denied();
      if (typeof body?.nameInternal !== 'string' || typeof body?.name !== 'string' || body.name.trim() === '') {
        return error(400, 'VALIDATION_ERROR', 'A menu name is required.');
      }
      const created = {
        id: newId('aaaaaaaa'), nameInternal: body.nameInternal, status: body.status, displayOrder: body.displayOrder,
        isPrimary: state.menus.length === 0,
        translation: { locale: 'en', name: body.name.trim(), description: body.description ?? null },
      };
      state.menus.push(created);
      return data(clone(created), 201);
    }
    if (method === 'GET' && rest === '/categories') {
      if (!mayView) return denied();
      const menuId = url.searchParams.get('menuId');
      return data(clone(state.categories.filter((row) => !menuId || row.menuId === menuId).sort((a, b) => a.displayOrder - b.displayOrder)));
    }
    if (method === 'PUT' && rest === '/categories/order') {
      if (!mayWrite) return denied();
      const inMenu = state.categories.filter((row) => row.menuId === body?.menuId);
      const sent = body?.categoryIds ?? [];
      const same = sent.length === inMenu.length && inMenu.every((row) => sent.includes(row.id));
      if (!same) return error(409, 'ORDER_MISMATCH', 'The list changed. Reload and try again.');
      sent.forEach((id, index) => {
        const row = state.categories.find((candidate) => candidate.id === id);
        if (row) row.displayOrder = index;
      });
      return data({ categoryIds: sent });
    }
    if (method === 'POST' && rest === '/categories') {
      if (!mayWrite) return denied();
      if (!state.menus.some((menu) => menu.id === body?.menuId) || typeof body?.name !== 'string' || body.name.trim() === '') {
        return error(400, 'VALIDATION_ERROR', 'A category name and menu are required.');
      }
      const created = {
        id: newId('bbbbbbbb'), menuId: body.menuId, status: body.status, displayOrder: body.displayOrder,
        imageAssetPath: null, translation: { locale: 'en', name: body.name.trim(), description: body.description ?? null },
      };
      state.categories.push(created);
      return data(clone(created), 201);
    }

    const categoryRoute = rest.match(/^\/categories\/([^/]+)(\/translations)?$/);
    if (categoryRoute && categoryRoute[1] !== 'order') {
      const row = state.categories.find((candidate) => candidate.id === categoryRoute[1]);
      if (categoryRoute[2]) {
        if (method === 'GET') return !mayView ? denied() : row ? data([]) : error(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
      } else if (method === 'PATCH') {
        if (!mayWrite) return denied();
        if (!row) return error(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
        if (typeof body?.name === 'string') row.translation.name = body.name;
        if (body && 'description' in body) row.translation.description = body.description;
        if (body?.status) row.status = body.status;
        if (Number.isInteger(body?.displayOrder)) row.displayOrder = body.displayOrder;
        if (body?.menuId) row.menuId = body.menuId;
        return data(clone(row));
      }
    }

    // ---- products
    if (method === 'GET' && rest === '/products') {
      if (!mayView) return denied();
      const categoryId = url.searchParams.get('categoryId');
      const rows = state.products
        .filter((row) => !categoryId || row.categoryId === categoryId)
        .sort((a, b) => a.displayOrder - b.displayOrder || (a.id < b.id ? -1 : 1));
      return data(rows.map(pub));
    }
    if (method === 'POST' && rest === '/products') {
      if (!mayWrite) return denied();
      const input = body ?? {};
      if (typeof input.name !== 'string' || input.name.trim() === '' || !MONEY.test(String(input.basePrice))) {
        return error(400, 'VALIDATION_ERROR', 'Invalid product.');
      }
      if (!state.categories.some((row) => row.id === input.categoryId)) return error(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
      const n = ++state.nextId;
      const row = {
        id: pid(n), publicId: `pub_${n}`, categoryId: input.categoryId, status: input.status, availability: input.availability,
        basePrice: input.basePrice, primaryImageAssetPath: null, displayOrder: input.displayOrder,
        allowCustomerNotes: Boolean(input.allowCustomerNotes), featured: Boolean(input.featured),
        discount: discountView(input.discount ?? null, input.basePrice),
        translation: { locale: 'en', name: input.name.trim(), description: input.description ?? null }, translations: {},
      };
      state.products.push(row);
      return data(pub(row), 201);
    }
    if (method === 'PUT' && rest === '/products/order') {
      if (!mayWrite) return denied();
      const inCategory = state.products.filter((row) => row.categoryId === body?.categoryId);
      const sent = body?.productIds ?? [];
      const same = sent.length === inCategory.length && inCategory.every((row) => sent.includes(row.id));
      if (!same) return error(409, 'ORDER_MISMATCH', 'The list changed. Reload and try again.');
      sent.forEach((id, index) => { findProduct(id).displayOrder = index; });
      return data({ productIds: sent });
    }
    const productRoute = rest.match(/^\/products\/([^/]+)(\/.*)?$/);
    if (productRoute) {
      const [, productId, tail = ''] = productRoute;
      const row = findProduct(productId);
      const mayRead = mayView;

      if (tail === '' && method === 'PATCH') {
        if (!mayWrite) return denied();
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        const input = body ?? {};
        if ('basePrice' in input && !MONEY.test(String(input.basePrice))) return error(400, 'VALIDATION_ERROR', 'Invalid price.');
        if ('categoryId' in input && !state.categories.some((candidate) => candidate.id === input.categoryId)) {
          return error(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
        }
        for (const key of ['categoryId', 'status', 'basePrice', 'displayOrder', 'allowCustomerNotes', 'featured']) {
          if (key in input) row[key] = input[key];
        }
        if ('name' in input) row.translation.name = String(input.name).trim();
        if ('description' in input) row.translation.description = input.description;
        if ('discount' in input) row.discount = discountView(input.discount, row.basePrice);
        else if (row.discount) row.discount = discountView(row.discount, row.basePrice);
        return data(pub(row));
      }
      if (tail === '/availability' && method === 'PATCH') {
        if (!mayWrite) return denied();
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        if (!['AVAILABLE', 'SOLD_OUT'].includes(body?.availability)) return error(400, 'VALIDATION_ERROR', 'Invalid availability.');
        row.availability = body.availability;
        return data({ id: row.id, availability: row.availability });
      }
      if (tail === '/image' && method === 'POST') {
        if (!mayWrite) return denied();
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        row.primaryImageAssetPath = `/media/${row.id}.png`;
        return data({ primaryImageAssetPath: row.primaryImageAssetPath }, 201);
      }
      if (tail === '/image' && method === 'DELETE') {
        if (!mayWrite) return denied();
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        row.primaryImageAssetPath = null;
        return send(204);
      }

      // translations
      const translation = tail.match(/^\/translations(?:\/([^/]+))?$/);
      if (translation) {
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        if (method === 'GET' && !translation[1]) return mayRead ? data(Object.values(row.translations).map(clone)) : denied();
        if (method === 'PUT' && translation[1]) {
          if (!mayWrite) return denied();
          if (typeof body?.name !== 'string' || body.name.trim() === '') return error(400, 'VALIDATION_ERROR', 'Name is required.');
          row.translations[translation[1]] = { locale: translation[1], name: body.name, description: body.description ?? null };
          return data(clone(row.translations[translation[1]]));
        }
        if (method === 'DELETE' && translation[1]) {
          if (!mayWrite) return denied();
          delete row.translations[translation[1]];
          return send(204);
        }
      }

      // sizes (variants)
      const variantsRoute = tail.match(/^\/variants(?:\/([^/]+))?(?:\/(order|translations)(?:\/([^/]+))?)?$/);
      if (variantsRoute) {
        if (!row) return error(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        const list = variantsOf(productId);
        const [, variantId, sub, locale] = variantsRoute;
        // `PUT /variants/order` parses as variantId = 'order'
        if (method === 'GET' && !variantId) return mayRead ? data(clone(list)) : denied();
        if (method === 'POST' && !variantId) {
          if (!mayWrite) return denied();
          const input = body ?? {};
          if (typeof input.name !== 'string' || input.name.trim() === '' || !MONEY.test(String(input.price))) return error(400, 'VALIDATION_ERROR', 'Invalid size.');
          if (input.isDefault) list.forEach((variant) => { variant.isDefault = false; });
          const created = {
            id: newId('dddddddd'), status: input.status ?? 'ACTIVE', name: input.name.trim(), price: input.price,
            displayOrder: input.displayOrder ?? list.length, isDefault: Boolean(input.isDefault), discountApplies: input.discountApplies ?? true, canDelete: true,
          };
          list.push(created);
          syncPriceFromSizes(productId);
          return data(clone(created), 201);
        }
        if (method === 'PUT' && variantId === 'order') {
          if (!mayWrite) return denied();
          const ids = body?.variantIds ?? [];
          ids.forEach((id, index) => { const found = list.find((variant) => variant.id === id); if (found) found.displayOrder = index; });
          list.sort((a, b) => a.displayOrder - b.displayOrder);
          return data({ variantIds: ids });
        }
        const variant = list.find((candidate) => candidate.id === variantId);
        if (variantId && !sub) {
          if (!variant) return error(404, 'VARIANT_NOT_FOUND', 'Size not found.');
          if (method === 'PATCH') {
            if (!mayWrite) return denied();
            const input = body ?? {};
            if ('price' in input && !MONEY.test(String(input.price))) return error(400, 'VALIDATION_ERROR', 'Invalid price.');
            if (input.isDefault) list.forEach((other) => { other.isDefault = false; });
            for (const key of ['name', 'status', 'price', 'displayOrder', 'isDefault', 'discountApplies']) {
              if (key in input) variant[key] = input[key];
            }
            syncPriceFromSizes(productId);
            return data(clone(variant));
          }
          if (method === 'DELETE') {
            if (!mayWrite) return denied();
            state.variantsByProduct[productId] = list.filter((candidate) => candidate !== variant);
            syncPriceFromSizes(productId);
            return send(204);
          }
        }
        if (variantId && sub === 'translations') {
          if (!variant) return error(404, 'VARIANT_NOT_FOUND', 'Size not found.');
          const bucket = (state.variantTranslations[variantId] ??= {});
          if (method === 'GET' && !locale) return data(Object.values(bucket).map(clone));
          if (method === 'PUT' && locale) {
            if (!mayWrite) return denied();
            bucket[locale] = { locale, name: body?.name ?? '' };
            return data(clone(bucket[locale]));
          }
          if (method === 'DELETE' && locale) {
            if (!mayWrite) return denied();
            delete bucket[locale];
            return send(204);
          }
        }
      }

      // sections that are not under test: present and empty, so the editor renders completely
      if (method === 'GET' && tail === '/modifier-groups') return mayRead ? data([]) : denied();
      if (method === 'GET' && tail === '/suggestions') return mayRead ? data({ productIds: state.suggestionsByProduct[productId] ?? [] }) : denied();
      if (method === 'PUT' && tail === '/suggestions') {
        if (!mayWrite) return denied();
        state.suggestionsByProduct[productId] = body?.productIds ?? [];
        return data({ productIds: state.suggestionsByProduct[productId] });
      }
    }
    if (method === 'GET' && rest === '/modifier-presets') return mayView ? data([]) : denied();
    if (method === 'GET' && rest === '/suggestions') {
      return mayView ? data({ mode: 'OFF', automatic: { servedOrders: 0, minimumOrders: 20, windowDays: 30, ready: false } }) : denied();
    }
    if (method === 'POST' && rest === '/food-image-suggestions') {
      return mayWrite ? data({ rowId: 'row-1', contextKey: 'ctx-1', candidates: clone(state.foodImageCandidates) }) : denied();
    }
    const assign = rest.match(/^\/food-image-suggestions\/(PRODUCT|CATEGORY)\/([^/]+)$/);
    if (method === 'PUT' && assign) {
      if (!mayWrite) return denied();
      const isCategory = assign[1] === 'CATEGORY';
      const target = isCategory ? state.categories.find((row) => row.id === assign[2]) : findProduct(assign[2]);
      if (!target) return error(404, 'MENU_IMAGE_TARGET_NOT_FOUND', 'Menu item not found.');
      const imageKey = isCategory ? 'imageAssetPath' : 'primaryImageAssetPath';
      const chosen = state.foodImageCandidates.find((candidate) => candidate.imageId === body?.imageId);
      if (!chosen) return error(409, 'FOOD_IMAGE_SELECTION_CHANGED', 'The image changed.');
      // The Backend's precondition: the image the caller saw must still be the current one.
      if ((body?.expectedCurrentImageAssetPath ?? null) !== target[imageKey]) return error(409, 'FOOD_IMAGE_SELECTION_CHANGED', 'The image changed.');
      target[imageKey] = chosen.assetPath;
      return data({ assetPath: chosen.assetPath });
    }

    // ---- Menu Import (Phase 6A-8)
    const importRoute = rest.match(/^\/menu-imports(?:\/([^/]+)(?:\/(.*))?)?$/);
    if (importRoute) {
      if (!mayWrite) return denied();
      return importApi(importRoute[1], importRoute[2] ?? '', method, body, { data, error });
    }

    // ---- Restaurant settings (F2): the saved values come back through /auth/me
    const settingsRoute = /^\/(contact|ordering-options)$/.exec(rest);
    if (method === 'PATCH' && settingsRoute) {
      if (!state.permissions.includes('restaurant.manage') || !state.allBranches) return denied();
      const NO_CONTACT = { phone: null, whatsapp: null, hotline: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null, telegramUrl: null, youtubeUrl: null, xUrl: null, snapchatUrl: null, mapsUrl: null, websiteUrl: null };
      if (settingsRoute[1] === 'contact') {
        state.restaurant = { ...state.restaurant, contact: { ...NO_CONTACT, ...(state.restaurant.contact ?? {}), ...(body ?? {}) } };
        return data(clone(state.restaurant.contact));
      }
      const current = { pickupEnabled: true, deliveryEnabled: true, tableOrderingEnabled: true, whatsappOrderingEnabled: false, ...pickBooleans(state.restaurant) };
      const next = { ...current, ...pickBooleans(body ?? {}) };
      state.restaurant = { ...state.restaurant, ...next };
      return data(next);
    }

    state.unknown.push(`${method} ${path}`);
    return error(404, 'NOT_FOUND', `No stub route for ${method} ${path}`);
  }

  return {
    state, fail, hold, delayResponse, afterWrite, clearRules,
    importEntry: (id) => state.imports.find((candidate) => candidate.job.publicId === id),
    setImportStatus: (id, status, errorCode = null) => {
      const entry = state.imports.find((candidate) => candidate.job.publicId === id);
      entry.job.status = status;
      entry.job.errorCode = errorCode;
    },
    setPermissions: (list) => { state.permissions = [...list]; },
    setAllBranches: (value) => { state.allBranches = value; },
    setRestaurant: (value) => { state.restaurant = value; },
    product: (id) => findProduct(id),
    variants: (id) => variantsOf(id),
    moveExternally: (id, patch) => { Object.assign(findProduct(id), patch); },
    category: (id) => state.categories.find((row) => row.id === id),
    moveCategoryExternally: (id, patch) => { Object.assign(state.categories.find((row) => row.id === id), patch); },
    writes: () => state.calls.filter((call) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(call.method)),
    reads: (pattern) => state.calls.filter((call) => call.method === 'GET' && pattern.test(call.path + call.query)),
    listen: (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () => new Promise((resolve) => { clearRules(); server.close(resolve); server.closeAllConnections(); }),
  };
}

module.exports = { createStub, seedImport, IMPORT_ID, importRowId, seedCatalogue, seedLargeCatalogue, makeProduct: product, pid, ID, RESTAURANT_ID, MENU_MANAGE, MENU_VIEW_ONLY, LOCALES, toMinor, fromMinor };
