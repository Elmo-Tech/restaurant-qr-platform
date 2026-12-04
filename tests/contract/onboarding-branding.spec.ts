import {
  BRANDING_ACCEPT,
  BRANDING_ERROR_KEYS,
  BRANDING_MAX_BYTES,
  brandingDimensionProblem,
  brandingErrorKey,
  brandingFileProblem,
  brandingSizeParts,
} from '../../apps/platform/src/lib/onboarding-branding';
import { MESSAGES } from '../../apps/platform/src/lib/i18n/messages';
import {
  brandingAr,
  brandingEn,
} from '../../apps/platform/src/lib/i18n/onboarding-v2-branding';

/**
 * UI contract of the onboarding branding step: the client-side hints mirror the server limits (the API stays
 * authoritative), and Arabic / English define exactly the same messages.
 */
describe('onboarding branding client hints (UI contract)', () => {
  it('accepts only PNG / JPEG / WebP and never offers SVG', () => {
    expect(BRANDING_ACCEPT.split(',')).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    for (const type of ['image/jpeg', 'image/png', 'image/webp'])
      expect(brandingFileProblem({ type, size: 1024 })).toBeNull();
    for (const type of ['image/svg+xml', 'image/gif', 'application/pdf', ''])
      expect(brandingFileProblem({ type, size: 1024 })).toBe('onboarding.branding.error.type');
  });

  it('enforces the 5 MB server limit and refuses an empty file', () => {
    expect(BRANDING_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(brandingFileProblem({ type: 'image/png', size: BRANDING_MAX_BYTES })).toBeNull();
    expect(brandingFileProblem({ type: 'image/png', size: BRANDING_MAX_BYTES + 1 })).toBe(
      'onboarding.branding.error.size',
    );
    expect(brandingFileProblem({ type: 'image/png', size: 0 })).toBe('onboarding.branding.error.empty');
  });

  it('applies the server cover banner rules and a size cap to every image', () => {
    expect(brandingDimensionProblem('cover', 1600, 900)).toBeNull();
    expect(brandingDimensionProblem('cover', 800, 300)).toBeNull();
    expect(brandingDimensionProblem('cover', 799, 400)).toBe('onboarding.branding.error.coverSmall');
    expect(brandingDimensionProblem('cover', 1000, 299)).toBe('onboarding.branding.error.coverSmall');
    expect(brandingDimensionProblem('cover', 1000, 1000)).toBe('onboarding.branding.error.coverRatio');
    expect(brandingDimensionProblem('cover', 3300, 1000)).toBe('onboarding.branding.error.coverRatio');
    expect(brandingDimensionProblem('cover', 6001, 3000)).toBe('onboarding.branding.error.dimensionsLarge');
    expect(brandingDimensionProblem('logo', 1000, 1000)).toBeNull();
    expect(brandingDimensionProblem('logo', 40, 40)).toBeNull();
    expect(brandingDimensionProblem('logo', 20, 6001)).toBe('onboarding.branding.error.dimensionsLarge');
    expect(brandingDimensionProblem('logo', 0, 0)).toBe('onboarding.branding.error.unreadable');
  });

  it('maps stable server codes to messages and falls back to a generic retry message', () => {
    expect(brandingErrorKey('INVALID_IMAGE_TYPE')).toBe('onboarding.branding.error.type');
    expect(brandingErrorKey('COVER_IMAGE_INVALID_ASPECT_RATIO')).toBe('onboarding.branding.error.coverRatio');
    expect(brandingErrorKey('ONBOARDING_NOT_EDITABLE')).toBe('onboarding.branding.error.locked');
    expect(brandingErrorKey('ONBOARDING_BRANDING_AVAILABLE')).toBe('onboarding.branding.error.available');
    expect(brandingErrorKey('SOMETHING_NEW')).toBe('onboarding.branding.error.generic');
    expect(brandingErrorKey(null)).toBe('onboarding.branding.error.generic');
  });

  it('formats the file size without fractions below 1 MB', () => {
    expect(brandingSizeParts(512)).toEqual({ value: 1, unit: 'KB' });
    expect(brandingSizeParts(320 * 1024)).toEqual({ value: 320, unit: 'KB' });
    expect(brandingSizeParts(1.5 * 1024 * 1024)).toEqual({ value: 1.5, unit: 'MB' });
  });
});

describe('onboarding branding messages (UI contract)', () => {
  it('Arabic defines exactly the English keys, with the same placeholders, and no empty text', () => {
    expect(Object.keys(brandingAr).sort()).toEqual(Object.keys(brandingEn).sort());
    for (const key of Object.keys(brandingEn) as (keyof typeof brandingEn)[]) {
      expect(brandingAr[key].trim()).not.toBe('');
      const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      expect(placeholders(brandingAr[key])).toEqual(placeholders(brandingEn[key]));
    }
  });

  it('is merged into both console languages and covers every error key the helper can return', () => {
    for (const locale of ['en', 'ar'] as const)
      for (const key of Object.keys(brandingEn)) expect(MESSAGES[locale]).toHaveProperty([key]);
    for (const key of BRANDING_ERROR_KEYS) expect(brandingEn).toHaveProperty([key]);
    expect(brandingEn).not.toHaveProperty(['onboarding.branding.pending']);
  });
});

describe('onboarding image recovery messages (UI contract)', () => {
  it('explains both recoverable failure codes in both languages, and the menu recovery keys have Arabic parity', () => {
    for (const locale of ['en', 'ar'] as const)
      for (const key of [
        'onboarding.final.brandingAttachFailed',
        'onboarding.final.menuImageUnavailable',
        'onboarding.branding.recovery',
        'onboarding.menuRecovery.title',
        'onboarding.menuRecovery.omit',
      ])
        expect((MESSAGES[locale] as Record<string, string>)[key]).toBeTruthy();
    const keys = (locale: 'en' | 'ar') =>
      Object.keys(MESSAGES[locale]).filter((key) => key.startsWith('onboarding.menuRecovery.')).sort();
    expect(keys('ar')).toEqual(keys('en'));
    expect(keys('en').length).toBeGreaterThan(8);
  });
});
