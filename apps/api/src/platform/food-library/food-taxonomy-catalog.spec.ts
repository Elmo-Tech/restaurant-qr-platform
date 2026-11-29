import { FOOD_TAG_CATALOG } from './food-tag-catalog';
import {
  buildFoodTaxonomyCatalog,
  planLegacyFoodImage,
} from './food-taxonomy-catalog';

describe('Food image taxonomy catalog and legacy classification', () => {
  it('builds a multilingual seed from existing canonical tag codes without duplicates', () => {
    const groups = buildFoodTaxonomyCatalog(FOOD_TAG_CATALOG);
    expect(groups.map(({ code }) => code)).toEqual([
      'RESTAURANTS',
      'CAFES_BEVERAGES',
      'DESSERTS_BAKERY',
      'MEAT_INGREDIENTS',
    ]);
    const categories = groups.flatMap((group) => group.categories);
    const children = categories.flatMap((category) => category.subcategories);
    const all = [...groups, ...categories, ...children];
    expect(new Set(all.map(({ code }) => code)).size).toBe(all.length);
    expect(
      all.every(({ nameAr, nameEn, nameIt }) => nameAr && nameEn && nameIt),
    ).toBe(true);
  });

  it('maps an existing smoothie tag and preserves the original presentation as a new tag', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'READY_TO_SERVE',
        tagCodes: ['SMOOTHIE', 'STRAWBERRY'],
      }),
    ).toEqual({
      categoryCode: 'COLD_DRINKS',
      subcategoryCode: 'COLD_DRINKS__SMOOTHIE',
      reason: 'MATCHED',
      addPresentationTag: 'READY_TO_SERVE',
      presentationConflict: false,
    });
  });

  it('does not infer a pizza subtype from a generic pizza tag or a cheese ingredient', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'COOKED',
        tagCodes: ['PIZZA', 'MOZZARELLA'],
      }),
    ).toMatchObject({
      categoryCode: 'PIZZAS',
      subcategoryCode: null,
      reason: 'CATEGORY_ONLY',
    });
    expect(
      planLegacyFoodImage({
        presentation: 'COOKED',
        tagCodes: ['PIZZA', 'MARGHERITA_PIZZA'],
      }),
    ).toMatchObject({
      categoryCode: 'PIZZAS',
      subcategoryCode: 'PIZZAS__MARGHERITA_PIZZA',
    });
  });

  it('uses raw ingredient taxonomy only with explicit raw presentation', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'RAW',
        tagCodes: ['BEEF', 'RIBEYE'],
      }),
    ).toMatchObject({
      categoryCode: 'MEAT_CUTS',
      subcategoryCode: 'MEAT_CUTS__RIBEYE',
      addPresentationTag: 'RAW',
    });
    expect(
      planLegacyFoodImage({
        presentation: 'COOKED',
        tagCodes: ['BEEF', 'RIBEYE'],
      }),
    ).toMatchObject({ reason: 'NO_MATCH', categoryCode: null });
    expect(
      planLegacyFoodImage({
        presentation: 'READY_TO_SERVE',
        tagCodes: ['BURGER', 'BEEF'],
      }),
    ).toMatchObject({ categoryCode: 'BURGERS', subcategoryCode: null });
  });

  it('requires a human for conflicting categories or ambiguous temperature', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'READY_TO_SERVE',
        tagCodes: ['PIZZA', 'SALAD'],
      }),
    ).toMatchObject({ reason: 'AMBIGUOUS', categoryCode: null });
    expect(
      planLegacyFoodImage({
        presentation: 'READY_TO_SERVE',
        tagCodes: ['COFFEE'],
      }),
    ).toMatchObject({ reason: 'NO_MATCH', categoryCode: null });
    expect(
      planLegacyFoodImage({
        presentation: 'UNSPECIFIED',
        tagCodes: ['CHICKEN'],
      }),
    ).toMatchObject({ reason: 'NO_MATCH', addPresentationTag: null });
  });

  it('leaves several specific matches within one category at the category level', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'READY_TO_SERVE',
        tagCodes: ['ESPRESSO', 'CAPPUCCINO'],
      }),
    ).toMatchObject({
      categoryCode: 'HOT_DRINKS',
      subcategoryCode: null,
      reason: 'CATEGORY_ONLY',
    });
  });

  it('preserves manual assignments and does not duplicate a presentation tag', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'RAW',
        tagCodes: ['BEEF', 'RAW'],
        categoryCode: 'MEAT_CUTS',
        subcategoryCode: null,
      }),
    ).toMatchObject({
      reason: 'EXISTING',
      categoryCode: 'MEAT_CUTS',
      addPresentationTag: null,
    });
  });

  it('never silently replaces contradictory state metadata', () => {
    expect(
      planLegacyFoodImage({
        presentation: 'RAW',
        tagCodes: ['COOKED', 'BEEF'],
      }),
    ).toMatchObject({
      reason: 'AMBIGUOUS',
      presentationConflict: true,
      addPresentationTag: null,
    });
  });
});
