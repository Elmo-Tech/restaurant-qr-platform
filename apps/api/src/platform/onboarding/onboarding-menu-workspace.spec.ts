import {
  sanitizeOnboardingMenuDraft,
  type OnboardingMenuDraft,
} from './onboarding-menu';
import {
  assignDraftKeys,
  collectImageSlots,
  unconfirmedReplacements,
} from './onboarding-menu-workspace';

const en = (name: string) => ({ locale: 'en', name });
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const product = (extra: Record<string, unknown> = {}) => ({
  translations: [en('Coffee')],
  price: '12.50',
  variants: [],
  modifierGroups: [],
  ...extra,
});
const raw = (
  product0: Record<string, unknown> = {},
  category: Record<string, unknown> = {},
  menu: Record<string, unknown> = {},
) => ({
  menus: [
    {
      translations: [en('Menu')],
      categories: [
        {
          translations: [en('Drinks')],
          products: [product(product0), product({ key: 'second' })],
          ...category,
        },
      ],
      ...menu,
    },
  ],
});
const ok = (input: unknown): OnboardingMenuDraft => {
  const result = sanitizeOnboardingMenuDraft(input);
  if (!result.ok) throw new Error(`rejected ${result.problems.join(',')}`);
  return result.value;
};
const problem = (input: unknown) => {
  const result = sanitizeOnboardingMenuDraft(input);
  return result.ok ? null : result.problems[0];
};
const P0 = 'menus[0].categories[0].products[0]';

describe('draft keys', () => {
  it('keeps valid unique keys and leaves absent keys absent in the sanitized draft', () => {
    const value = ok(raw({ key: 'k-1' }, { key: 'cat_1' }, { key: 'm' }));
    expect(value.menus[0].key).toBe('m');
    expect(value.menus[0].categories[0].key).toBe('cat_1');
    expect(value.menus[0].categories[0].products[0].key).toBe('k-1');
    expect(ok(raw()).menus[0].categories[0].products[0].key).toBeUndefined();
  });

  it.each([
    ['too long', 'x'.repeat(41)],
    ['blank', ''],
    ['punctuation', 'a.b'],
    ['space', 'a b'],
    ['not a string', 7],
  ])('rejects a %s key with its path', (_name, key) => {
    expect(problem(raw({ key }))).toBe(`${P0}.key`);
  });

  it('rejects a key reused anywhere in the draft (one namespace)', () => {
    expect(problem(raw({ key: 'dup' }, { key: 'dup' }))).toBe(`${P0}.key`);
    expect(problem(raw({ key: 'second' }))).toBe(
      'menus[0].categories[0].products[1].key',
    );
  });

  it('assigns deterministic positional keys without touching existing ones, avoiding collisions', () => {
    const value = ok(raw({ key: 'p1_1_2' }));
    const first = assignDraftKeys(value);
    expect(assignDraftKeys(value)).toEqual(first);
    const menu = first.menus[0];
    expect(menu.key).toBe('m1');
    expect(menu.categories[0].key).toBe('c1_1');
    expect(menu.categories[0].products[0].key).toBe('p1_1_2');
    expect(menu.categories[0].products[1].key).toBe('second');
    const unkeyed = assignDraftKeys(ok(raw()));
    expect(unkeyed.menus[0].categories[0].products[0].key).toBe('p1_1_1');
    const keys = [
      unkeyed.menus[0].key,
      unkeyed.menus[0].categories[0].key,
      ...unkeyed.menus[0].categories[0].products.map((p) => p.key),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    // A client key that equals the preferred positional key forces a suffix, never a duplicate.
    const clash = assignDraftKeys(ok(raw({}, { key: 'p1_1_1' })));
    expect(clash.menus[0].categories[0].products[0].key).toBe('p1_1_1_2');
  });
});

describe('draft image references', () => {
  it('accepts staged and library references on products and categories, normalizing ids', () => {
    const value = ok(
      raw(
        { image: { source: 'LIBRARY', imageId: A.toUpperCase(), revision: 3 } },
        { image: { source: 'STAGED', imageId: B } },
      ),
    );
    expect(value.menus[0].categories[0].image).toEqual({
      source: 'STAGED',
      imageId: B,
    });
    expect(value.menus[0].categories[0].products[0].image).toEqual({
      source: 'LIBRARY',
      imageId: A,
      revision: 3,
    });
  });

  it('treats null and absent as no image', () => {
    expect(
      ok(raw({ image: null })).menus[0].categories[0].products[0],
    ).not.toHaveProperty('image');
  });

  it.each([
    ['unknown source', { source: 'URL', imageId: A }, `${P0}.image.source`],
    [
      'path in place of id',
      { source: 'STAGED', imageId: '/media/a.png' },
      `${P0}.image.imageId`,
    ],
    [
      'staged with revision',
      { source: 'STAGED', imageId: A, revision: 1 },
      `${P0}.image.revision`,
    ],
    [
      'library without revision',
      { source: 'LIBRARY', imageId: A },
      `${P0}.image.revision`,
    ],
    [
      'library negative revision',
      { source: 'LIBRARY', imageId: A, revision: -1 },
      `${P0}.image.revision`,
    ],
    [
      'library fractional revision',
      { source: 'LIBRARY', imageId: A, revision: 1.5 },
      `${P0}.image.revision`,
    ],
    [
      'extra field (assetPath)',
      { source: 'STAGED', imageId: A, assetPath: '/media/x.png' },
      `${P0}.image`,
    ],
    ['string', 'abc', `${P0}.image`],
    ['array', [], `${P0}.image`],
  ])('rejects %s', (_name, image, path) => {
    expect(problem(raw({ image }))).toBe(path);
  });

  it('rejects one staged image used by two slots but allows a shared library image', () => {
    const staged = { source: 'STAGED', imageId: A };
    expect(problem(raw({ image: staged }, { image: staged }))).toBe(
      'menus[0].categories[0].products[0].image',
    );
    const library = { source: 'LIBRARY', imageId: A, revision: 1 };
    expect(
      sanitizeOnboardingMenuDraft(raw({ image: library }, { image: library }))
        .ok,
    ).toBe(true);
  });

  it('does not accept an image on a menu', () => {
    expect(
      problem(raw({}, {}, { image: { source: 'STAGED', imageId: A } })),
    ).toBe('menus[0]');
  });
});

describe('workspace helpers', () => {
  const withImage = (imageId: string, key = 'one') =>
    assignDraftKeys(
      ok(
        raw({
          key,
          image: { source: 'LIBRARY', imageId, revision: 1 },
        }),
      ),
    );

  it('lists image slots with entity paths and keys', () => {
    const slots = collectImageSlots(withImage(A));
    expect(slots.map((slot) => slot.path)).toEqual([
      'menus[0].categories[0]',
      P0,
      'menus[0].categories[0].products[1]',
    ]);
    expect(slots[1]).toMatchObject({ key: 'one', kind: 'PRODUCT' });
    expect(slots[0].kind).toBe('CATEGORY');
  });

  it('requires confirmation only when a saved image is replaced by a different one', () => {
    const saved = withImage(A);
    expect(unconfirmedReplacements(null, withImage(B), [])).toEqual([]);
    expect(unconfirmedReplacements(saved, withImage(A), [])).toEqual([]);
    expect(unconfirmedReplacements(saved, withImage(B), [])).toEqual(['one']);
    expect(unconfirmedReplacements(saved, withImage(B), ['one'])).toEqual([]);
    expect(unconfirmedReplacements(saved, withImage(B), ['other'])).toEqual([
      'one',
    ]);
    // Clearing and adding to an empty slot are free.
    const cleared = assignDraftKeys(ok(raw({ key: 'one' })));
    expect(unconfirmedReplacements(saved, cleared, [])).toEqual([]);
    expect(unconfirmedReplacements(cleared, withImage(B), [])).toEqual([]);
    // Same library image at a new revision is a refresh, not a replacement.
    const refreshed = assignDraftKeys(
      ok(
        raw({
          key: 'one',
          image: { source: 'LIBRARY', imageId: A, revision: 9 },
        }),
      ),
    );
    expect(unconfirmedReplacements(saved, refreshed, [])).toEqual([]);
    // Different source with the same id is a different image.
    const staged = assignDraftKeys(
      ok(raw({ key: 'one', image: { source: 'STAGED', imageId: A } })),
    );
    expect(unconfirmedReplacements(saved, staged, [])).toEqual(['one']);
  });
});
