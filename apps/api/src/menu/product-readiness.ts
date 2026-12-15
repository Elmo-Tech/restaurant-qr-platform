import type { Prisma, ProductVariantStatus } from '../generated/prisma/client';

export type ProductReadinessCode =
  | 'DEFAULT_LOCALE_INACTIVE'
  | 'PRODUCT_NAME_REQUIRED'
  | 'PRODUCT_CATEGORY_INVALID'
  | 'PRODUCT_PRICE_INVALID'
  | 'SIZE_NAME_REQUIRED'
  | 'SIZE_PRICE_INVALID'
  | 'SIZE_DEFAULT_INVALID'
  | 'SIZE_BASE_PRICE_MISMATCH';

export interface ProductReadinessCheck {
  code: ProductReadinessCode;
  passed: boolean;
}

interface ActivationCandidate {
  defaultLocaleActive: boolean;
  name: string | undefined;
  categoryValid: boolean;
  basePrice: Prisma.Decimal;
  variants: {
    status: ProductVariantStatus;
    price: Prisma.Decimal;
    isDefault: boolean;
    // Only real translations matching the locked Restaurant default locale.
    translations: { name: string }[];
  }[];
}

function validPrice(price: Prisma.Decimal): boolean {
  return (
    price.isFinite() &&
    price.gte(0) &&
    price.lte('999999999999.99') &&
    price.decimalPlaces() <= 2
  );
}

/** Gate publication, not ordinary edits, availability or Guest visibility. */
export function productReadiness(candidate: ActivationCandidate) {
  const { variants, basePrice } = candidate;
  const active = variants.filter((size) => size.status === 'ACTIVE');
  const defaults = variants.filter((size) => size.isDefault);
  const pricesValid = active.every((size) => validPrice(size.price));
  // No setup intent is stored yet. All-inactive history means single price.
  const checks: ProductReadinessCheck[] = [
    { code: 'DEFAULT_LOCALE_INACTIVE', passed: candidate.defaultLocaleActive },
    { code: 'PRODUCT_NAME_REQUIRED', passed: !!candidate.name?.trim() },
    { code: 'PRODUCT_CATEGORY_INVALID', passed: candidate.categoryValid },
    { code: 'PRODUCT_PRICE_INVALID', passed: validPrice(basePrice) },
    {
      code: 'SIZE_NAME_REQUIRED',
      passed: active.every((size) => !!size.translations[0]?.name.trim()),
    },
    { code: 'SIZE_PRICE_INVALID', passed: pricesValid },
    {
      code: 'SIZE_DEFAULT_INVALID',
      passed:
        defaults.length === 0 ||
        (defaults.length === 1 && defaults[0].status === 'ACTIVE'),
    },
    {
      code: 'SIZE_BASE_PRICE_MISMATCH',
      passed:
        active.length === 0 ||
        (pricesValid &&
          active.every((size) => basePrice.lte(size.price)) &&
          active.some((size) => basePrice.eq(size.price))),
    },
  ];
  return { ready: checks.every((check) => check.passed), checks };
}

export type ProductNotReady = {
  outcome: 'notReady';
  checks: ProductReadinessCheck[];
};

export function activationFailure(
  candidate: ActivationCandidate,
): ProductNotReady | null {
  const { ready, checks } = productReadiness(candidate);
  return ready
    ? null
    : { outcome: 'notReady', checks: checks.filter((check) => !check.passed) };
}
