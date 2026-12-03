import { ApiError } from '../../apps/platform/src/lib/api/errors';
import type { MenuProductDraft, OnboardingMenuDraft } from '../../apps/platform/src/lib/api/onboarding';
import { MESSAGES } from '../../apps/platform/src/lib/i18n/messages';
import { createTranslate } from '../../apps/platform/src/lib/i18n/translate';
import {
  DEFAULT_IMAGE_LIMITS,
  imageFileProblem,
  imageIssue,
  menuImagePreviewPath,
  menuSaveErrorKey,
  menuSaveProblems,
  newDraftKey,
  sameImage,
} from '../../apps/platform/src/lib/onboarding-menu-images';
import {
  buildMenuProblemIndex,
  describeMenuProblem,
  menuProblemTarget,
  parseMenuProblem,
} from '../../apps/platform/src/lib/onboarding-menu-problems';
import {
  caseLocales,
  draftKeys,
  foldSearchText,
  listProducts,
  localeStatuses,
  moveItem,
  productPriceLabel,
  resolveSelection,
  setTranslation,
  updateProduct,
} from '../../apps/platform/src/lib/onboarding-menu-workspace';

const product = (name: string, extra: Partial<MenuProductDraft> = {}): MenuProductDraft => ({
  translations: [{ locale: 'ar', name }],
  price: '10.00',
  variants: [],
  modifierGroups: [],
  ...extra,
});

const draft = (): OnboardingMenuDraft => ({
  menus: [
    {
      key: 'm1',
      translations: [{ locale: 'ar', name: 'الغداء' }],
      categories: [
        { key: 'c1', translations: [{ locale: 'ar', name: 'مقبلات' }], products: [product('فتوش', { key: 'p1' }), product('حمص', { key: 'p2', price: '6.00' })] },
        { key: 'c2', translations: [{ locale: 'ar', name: 'مشروبات' }, { locale: 'en', name: 'Drinks' }], products: [product('شاي', { key: 'p3' })] },
      ],
    },
    { key: 'm2', translations: [{ locale: 'en', name: 'Dinner' }], categories: [] },
  ],
});

describe('menu workspace: draft helpers', () => {
  it('moves one item without touching the rest and ignores out-of-range moves', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });

  it('keeps text in languages the restaurant does not use when another language is edited', () => {
    const value = [{ locale: 'ar', name: 'فتوش' }, { locale: 'fr', name: 'Fattouche' }];
    const next = setTranslation(value, 'ar', { name: 'فتوش بلدي' }, 'ar');
    expect(next).toEqual([{ locale: 'ar', name: 'فتوش بلدي' }, { locale: 'fr', name: 'Fattouche' }]);
  });

  it('drops an emptied optional language but never the default language, and never invents text', () => {
    const value = [{ locale: 'ar', name: 'فتوش' }, { locale: 'en', name: 'Fattoush' }];
    expect(setTranslation(value, 'en', { name: '' }, 'ar')).toEqual([{ locale: 'ar', name: 'فتوش' }]);
    expect(setTranslation(value, 'ar', { name: '' }, 'ar')).toEqual([{ locale: 'ar', name: '' }, { locale: 'en', name: 'Fattoush' }]);
    expect(setTranslation([{ locale: 'ar', name: 'x' }], 'en', { description: 'only text' }, 'ar')).toEqual([
      { locale: 'ar', name: 'x' },
      { locale: 'en', name: '', description: 'only text' },
    ]);
  });

  it('orders the languages default first and reports per-language states', () => {
    expect(caseLocales({ defaultLocale: 'en', additionalLocales: ['ar', 'en'] })).toEqual({ defaultLocale: 'en', enabled: ['en', 'ar'] });
    const statuses = localeStatuses([{ locale: 'ar', name: 'فتوش' }], 'ar', ['ar', 'en']);
    expect(statuses.map((s) => [s.locale, s.state, s.required])).toEqual([['ar', 'complete', true], ['en', 'missing', false]]);
    expect(localeStatuses([{ locale: 'ar', name: 'x' }, { locale: 'en', name: '', description: 'd' }], 'ar', ['ar', 'en'])[1]?.state).toBe('incomplete');
  });

  it('requires an explicit default-language name even when another language has text', () => {
    const statuses = localeStatuses([{ locale: 'en', name: 'Drinks' }], 'ar', ['ar', 'en']);
    expect(statuses).toEqual([{ locale: 'ar', required: true, state: 'missing' }, { locale: 'en', required: false, state: 'complete' }]);
  });

  it('searches every language and size, ignoring Arabic diacritics, alef and yeh variants', () => {
    expect(foldSearchText('  أَحمد ')).toBe(foldSearchText('احمد'));
    expect(foldSearchText('Crème')).toBe('creme');
    const d = draft();
    const menu = d.menus[0];
    expect(listProducts(menu, { category: null, query: 'فتوش' }).map((r) => r.value.key)).toEqual(['p1']);
    expect(listProducts(menu, { category: null, query: 'pr' }).length).toBe(0);
    expect(listProducts(menu, { category: 1, query: '' }).map((r) => r.value.key)).toEqual(['p3']);
    expect(listProducts(menu, { category: null, query: '6.00' }).map((r) => r.value.key)).toEqual(['p2']);
    expect(listProducts(menu, { category: null, query: '' }).map((r) => [r.category, r.product])).toEqual([[0, 0], [0, 1], [1, 0]]);
    expect(listProducts(undefined, { category: null, query: '' })).toEqual([]);
  });

  it('addresses items by key and recovers when a key disappears', () => {
    const d = draft();
    expect(draftKeys(d).products[0]?.[1]).toEqual(['p3']);
    expect(resolveSelection(d, { menu: 'm1', category: 'c2', product: 'p3' })).toEqual({ menu: 0, category: 1, product: { menu: 0, category: 1, product: 0 } });
    // a product found by key even while the whole menu is shown
    expect(resolveSelection(d, { menu: 'm1', category: null, product: 'p2' }).product).toEqual({ menu: 0, category: 0, product: 1 });
    expect(resolveSelection(d, { menu: 'gone', category: 'gone', product: 'gone' })).toEqual({ menu: 0, category: null, product: null });
    // keys derived like the server when a draft predates keys
    const old: OnboardingMenuDraft = { menus: [{ translations: [], categories: [{ translations: [], products: [product('a')] }] }] };
    expect(draftKeys(old)).toEqual({ menus: ['m0'], categories: [['c0_0']], products: [[['p0_0_0']]] });
  });

  it('updates exactly one product immutably and shows price ranges without adding amounts', () => {
    const d = draft();
    const next = updateProduct(d, { menu: 0, category: 0, product: 1 }, (p) => ({ ...p, price: '7.00' }));
    expect(next.menus[0]?.categories[0]?.products[1]?.price).toBe('7.00');
    expect(d.menus[0]?.categories[0]?.products[1]?.price).toBe('6.00');
    expect(productPriceLabel(product('x'))).toEqual({ from: '10.00', to: null });
    expect(productPriceLabel(product('x', { variants: [{ translations: [], price: '12' }, { translations: [], price: '8.50' }] }))).toEqual({ from: '8.50', to: '12' });
    expect(productPriceLabel(product('x', { price: '' }))).toEqual({ from: null, to: null });
  });
});

describe('menu workspace: problem messages', () => {
  const t = createTranslate('en');
  const ctx = (d: OnboardingMenuDraft | null) => ({ draft: d, defaultLocale: 'ar', number: (n: number) => String(n), language: (l: string) => (l === 'ar' ? 'Arabic' : l) });
  const strip = (text: string) => text.replace(/[\u2068\u2069]/g, '');

  it('parses draft paths and leaves codes alone', () => {
    expect(parseMenuProblem('menus[0].categories[1].products[3].variants[0].translations')).toEqual({
      position: [
        { kind: 'menus', index: 0 },
        { kind: 'categories', index: 1 },
        { kind: 'products', index: 3 },
        { kind: 'variants', index: 0 },
      ],
      translationIndex: null,
      field: 'translations',
    });
    expect(parseMenuProblem('menus[0].translations[2].name')).toMatchObject({ translationIndex: 2, field: 'name' });
    expect(parseMenuProblem('menus')).toEqual({ position: [], translationIndex: null, field: 'menus' });
    expect(parseMenuProblem('ONBOARDING_IMPORT_REVIEW_REQUIRED')).toBeNull();
    expect(parseMenuProblem('menus[x].price')).toBeNull();
  });

  it('writes where, what and how with the item names from the draft', () => {
    const d = draft();
    const text = strip(describeMenuProblem('menus[0].categories[1].products[0].price', t, ctx(d)));
    expect(text).toBe('الغداء / مشروبات / شاي: Enter a valid price with up to two decimals, for example 12.50.');
    // nameless items fall back to their ordinal, never to a raw path
    const unnamed: OnboardingMenuDraft = { menus: [{ translations: [], categories: [{ translations: [{ locale: 'ar', name: ' ' }], products: [] }] }] };
    const sentence = describeMenuProblem('menus[0].categories[0].translations', t, ctx(unnamed));
    expect(sentence).toBe('Menu 1 / Category 1: Enter a name in the default language, Arabic.');
    expect(sentence).not.toMatch(/\[|\]|menus\./);
    expect(describeMenuProblem('menuDraft', t, ctx(d))).toContain('default language');
    expect(describeMenuProblem('menus', t, ctx(d))).toBe('Add at least one menu.');
    expect(describeMenuProblem('menus[0].categories[0].products[0].image', t, ctx(d))).toContain('image');
    expect(describeMenuProblem('menus[0].something[9].weird', t, ctx(d))).toBeTruthy();
    expect(describeMenuProblem('ONBOARDING_IMPORT_REVIEW_REQUIRED', t, ctx(d))).toBe(t('onboarding.menu.error.review'));
  });

  it('indexes problems per item for field marks, counts and jumping', () => {
    const index = buildMenuProblemIndex([
      'menus[0].categories[0].products[1].price',
      'menus[0].categories[0].products[1].variants[0].translations',
      'menus[0].categories[1].translations',
      'ONBOARDING_IMPORT_REVIEW_REQUIRED',
    ]);
    const product1 = [{ kind: 'menus', index: 0 }, { kind: 'categories', index: 0 }, { kind: 'products', index: 1 }] as const;
    expect([...index.fieldsAt([...product1])]).toEqual(['price']);
    expect(index.countWithin([...product1])).toBe(2);
    expect(index.countWithin([{ kind: 'menus', index: 0 }])).toBe(3);
    expect(index.countWithin([{ kind: 'menus', index: 1 }])).toBe(0);
    expect(index.total).toBe(3);
    expect(menuProblemTarget('menus[0].categories[0].products[1].variants[0].translations')).toEqual({ menu: 0, category: 0, product: 1 });
    expect(menuProblemTarget('menus[2].categories[1].translations')).toEqual({ menu: 2, category: 1, product: null });
    expect(menuProblemTarget('menuDraft')).toBeNull();
  });

  it('has an Arabic sentence with the same placeholders for every problem message', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('onboarding.menuWorkspace.')) as (keyof typeof MESSAGES.en)[];
    expect(keys.length).toBeGreaterThan(80);
    for (const key of keys) {
      expect(MESSAGES.ar[key]).toBeTruthy();
      expect(placeholders(MESSAGES.ar[key])).toBe(placeholders(MESSAGES.en[key]));
    }
  });
});

describe('menu workspace: images', () => {
  it('pre-checks files against the API limits (type, size, empty) without trusting the extension', () => {
    expect(imageFileProblem({ size: 1000, type: 'image/png' }, DEFAULT_IMAGE_LIMITS)).toBeNull();
    expect(imageFileProblem({ size: 0, type: 'image/png' }, DEFAULT_IMAGE_LIMITS)).toBe('onboarding.menuWorkspace.image.error.empty');
    expect(imageFileProblem({ size: 10, type: 'image/svg+xml' }, DEFAULT_IMAGE_LIMITS)).toBe('onboarding.menuWorkspace.image.error.type');
    expect(imageFileProblem({ size: 5 * 1024 * 1024 + 1, type: 'image/webp' }, DEFAULT_IMAGE_LIMITS)).toBe('onboarding.menuWorkspace.image.error.size');
  });

  it('builds preview paths from ids and compares references', () => {
    expect(menuImagePreviewPath('case 1', { source: 'STAGED', imageId: 'a/b' })).toBe('/onboarding-cases/case%201/menu-images/a%2Fb/preview');
    expect(menuImagePreviewPath('c', { source: 'LIBRARY', imageId: 'x', revision: 3 })).toBe('/food-images/x/preview');
    expect(sameImage({ source: 'LIBRARY', imageId: 'x', revision: 3 }, { source: 'LIBRARY', imageId: 'x', revision: 4 })).toBe(false);
    expect(sameImage(null, undefined)).toBe(true);
  });

  it('judges only references the server reported on: changed / unavailable library images and expired uploads', () => {
    const overview = {
      staged: [{ id: 's1', expiresAt: '2026-12-10T00:00:00Z' }, { id: 's2', expiresAt: '2026-12-01T00:00:00Z' }],
      library: [
        { imageId: 'l1', revision: 1, status: 'AVAILABLE' },
        { imageId: 'l2', revision: 1, status: 'REVISION_CHANGED' },
        { imageId: 'l3', revision: 1, status: 'UNAVAILABLE' },
      ],
    };
    const now = Date.parse('2026-12-03T00:00:00Z');
    expect(imageIssue({ source: 'STAGED', imageId: 's1' }, overview, now)).toBeNull();
    expect(imageIssue({ source: 'STAGED', imageId: 's2' }, overview, now)).toBe('EXPIRED');
    expect(imageIssue({ source: 'STAGED', imageId: 'zzz' }, overview, now)).toBe('EXPIRED');
    expect(imageIssue({ source: 'LIBRARY', imageId: 'l1', revision: 1 }, overview, now)).toBeNull();
    expect(imageIssue({ source: 'LIBRARY', imageId: 'l2', revision: 1 }, overview, now)).toBe('REVISION_CHANGED');
    expect(imageIssue({ source: 'LIBRARY', imageId: 'l3', revision: 1 }, overview, now)).toBe('UNAVAILABLE');
    expect(imageIssue({ source: 'LIBRARY', imageId: 'new', revision: 1 }, overview, now)).toBeNull();
    expect(imageIssue({ source: 'STAGED', imageId: 's1' }, null, now)).toBeNull();
    expect(imageIssue(null, overview, now)).toBeNull();
  });

  it('generates keys the API accepts, unique per call', () => {
    const keys = new Set(Array.from({ length: 50 }, () => newDraftKey('p')));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(newDraftKey('c', () => 'x'.repeat(80)).length).toBe(40);
  });

  it('turns refused saves into item marks and an image-specific message', () => {
    const refused = (code: string, problems: string[], status = 400) => new ApiError(status, { error: { code, message: 'x', problems } });
    const invalid = refused('ONBOARDING_MENU_IMAGE_INVALID', ['menus[0].categories[0].products[1].image']);
    expect(menuSaveProblems(invalid)).toEqual(['menus[0].categories[0].products[1].image']);
    expect(menuSaveErrorKey(invalid)).toBe('onboarding.menuWorkspace.error.imageInvalid');
    expect(menuSaveProblems(refused('ONBOARDING_INPUT_INVALID', ['menus[0].price']))).toEqual(['menus[0].price']);
    expect(menuSaveErrorKey(refused('ONBOARDING_INPUT_INVALID', []))).toBeNull();
    expect(menuSaveErrorKey(refused('ONBOARDING_MENU_IMAGE_REPLACE_UNCONFIRMED', [], 409))).toBe('onboarding.menuWorkspace.error.replaceUnconfirmed');
    expect(menuSaveProblems(refused('ONBOARDING_INPUT_INVALID', ['x'], 500))).toEqual([]);
    expect(menuSaveProblems(new Error('x'))).toEqual([]);
  });
});
