import { Prisma } from '../generated/prisma/client';
import { activationFailure, productReadiness } from './product-readiness';

const zero = new Prisma.Decimal('0');
const single = {
  defaultLocaleActive: true,
  name: 'Sample',
  categoryValid: true,
  basePrice: zero,
  variants: [],
};
const size = {
  status: 'ACTIVE' as const,
  isDefault: false,
  price: zero,
  translations: [{ name: 'Small' }],
};
const inactive = { ...size, status: 'INACTIVE' as const, translations: [] };

describe('Product activation readiness', () => {
  it('evaluates the complete ordered checklist, returning only failures on rejection', () => {
    const codes = [
      'DEFAULT_LOCALE_INACTIVE',
      'PRODUCT_NAME_REQUIRED',
      'PRODUCT_CATEGORY_INVALID',
      'PRODUCT_PRICE_INVALID',
      'SIZE_NAME_REQUIRED',
      'SIZE_PRICE_INVALID',
      'SIZE_DEFAULT_INVALID',
      'SIZE_BASE_PRICE_MISMATCH',
    ];
    expect(productReadiness(single)).toEqual({
      ready: true,
      checks: codes.map((code) => ({ code, passed: true })),
    });
    expect(
      activationFailure({
        defaultLocaleActive: false,
        name: ' \t ',
        categoryValid: false,
        basePrice: new Prisma.Decimal('-1'),
        variants: [
          {
            ...size,
            translations: [{ name: '  ' }],
            price: new Prisma.Decimal('NaN'),
          },
          { ...inactive, isDefault: true },
        ],
      }),
    ).toEqual({
      outcome: 'notReady',
      checks: codes.map((code) => ({ code, passed: false })),
    });
  });

  it.each(['0', '0.00', '0.01', '999999999999.99'])(
    'allows %s for single price, ties and optional defaults',
    (value) => {
      const price = new Prisma.Decimal(value);
      const base = { ...single, basePrice: price };
      expect(activationFailure(base)).toBeNull();
      expect(activationFailure({ ...base, variants: [inactive] })).toBeNull();
      for (const isDefault of [false, true]) {
        expect(
          activationFailure({
            ...base,
            variants: [
              { ...size, price },
              { ...size, price, isDefault },
              inactive,
            ],
          }),
        ).toBeNull();
      }
    },
  );

  it.each(['NaN', 'Infinity', '-Infinity', '-0.01', '0.001', '1000000000000'])(
    'rejects invalid Decimal %s without rounding',
    (value) => {
      const price = new Prisma.Decimal(value);
      expect(
        activationFailure({ ...single, basePrice: price })?.checks,
      ).toEqual([{ code: 'PRODUCT_PRICE_INVALID', passed: false }]);
      expect(
        activationFailure({ ...single, variants: [size, { ...size, price }] })
          ?.checks,
      ).toEqual([
        { code: 'SIZE_PRICE_INVALID', passed: false },
        { code: 'SIZE_BASE_PRICE_MISMATCH', passed: false },
      ]);
    },
  );

  it('checks the minimum, not the default, and rejects two defaults or an inactive default', () => {
    const large = {
      ...size,
      price: new Prisma.Decimal('12.01'),
      isDefault: true,
    };
    const variants = [large, size];
    expect(activationFailure({ ...single, variants })).toBeNull();
    expect(
      activationFailure({ ...single, variants, basePrice: large.price })
        ?.checks,
    ).toEqual([{ code: 'SIZE_BASE_PRICE_MISMATCH', passed: false }]);
    for (const other of [size, inactive]) {
      expect(
        activationFailure({
          ...single,
          variants: [size, large, { ...other, isDefault: true }],
        })?.checks,
      ).toEqual([{ code: 'SIZE_DEFAULT_INVALID', passed: false }]);
    }
  });
});
