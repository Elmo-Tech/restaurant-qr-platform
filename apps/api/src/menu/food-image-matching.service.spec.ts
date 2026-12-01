import { imageContextKey } from './food-image-matching.service';

describe('shared image context binding', () => {
  it('is insensitive to translation order, duplicate strings and surrounding whitespace', () => {
    const first = imageContextKey({ kind: 'PRODUCT', names: ['Burger', 'برجر'], categoryNames: ['Burgers'] });
    expect(imageContextKey({ kind: 'PRODUCT', names: [' برجر ', 'Burger', 'Burger'], categoryNames: ['Burgers'] })).toBe(first);
  });

  it('changes on a different name, description, category or target kind', () => {
    const original = { kind: 'PRODUCT' as const, names: ['Chicken Burger'], categoryNames: ['Burgers'], descriptions: ['Grilled'] };
    const key = imageContextKey(original);
    expect(imageContextKey({ ...original, names: ['Beef Burger'] })).not.toBe(key);
    expect(imageContextKey({ ...original, categoryNames: ['Pizza'] })).not.toBe(key);
    expect(imageContextKey({ ...original, descriptions: ['Fried'] })).not.toBe(key);
    expect(imageContextKey({ ...original, kind: 'CATEGORY' })).not.toBe(key);
  });
});
