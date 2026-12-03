import { normalizeExtraction } from '../../menu-import/menu-import-extraction';
import { rowsToExtraction } from '../../menu-import/menu-import-sheet';
import {
  describeMenuLanguages,
  resolveTranslations,
} from './onboarding-menu-locales';
import {
  sanitizeOnboardingMenuDraft,
  validateOnboardingMenuDraft,
  type OnboardingMenuDraft,
} from './onboarding-menu';
import {
  extractionToMenu,
  languageHintFor,
} from './onboarding-menu-import.service';

/** Entry order follows the platform's locale order, not the file's: compare by locale. */
const sorted = <T extends { locale: string }>(entries: T[]) =>
  [...entries].sort((a, b) => a.locale.localeCompare(b.locale));

const ARABIC_ONLY = { defaultLocale: 'ar', activeLocales: ['ar'] };
const ENGLISH_ONLY = { defaultLocale: 'en', activeLocales: ['en'] };
const BILINGUAL = { defaultLocale: 'ar', activeLocales: ['ar', 'en'] };

/**
 * The production incident: the original menu contained no English, but the imported draft produced 45 validation
 * errors, mostly on size (variant) translations, and the only way forward was to enable English.
 *
 * Reproduced failure mechanism: a draft may contain inactive-language labels and validation used to reject each
 * one. This fixture demonstrates that mechanism; the original production file and extraction output were not
 * available, so it does not establish exactly how that incident's labels arose.
 */
function arabicMenuWithLatinSizes(products = 15) {
  return {
    schemaVersion: 1,
    status: 'EXTRACTED',
    languages: ['ar', 'en'],
    categories: [
      {
        translations: { ar: { name: 'بيتزا' } },
        products: Array.from({ length: products }, (_, i) => ({
          translations: { ar: { name: `بيتزا ${i + 1}`, description: null } },
          price: '100',
          priceOptions: [
            {
              translations: { ar: { label: 'صغير' }, en: { label: 'S' } },
              price: '100',
            },
            {
              translations: { ar: { label: 'كبير' }, en: { label: 'L' } },
              price: '150',
            },
          ],
          confidence: 'high',
        })),
      },
    ],
  };
}

function draftFrom(raw: unknown, defaultLocale: string): OnboardingMenuDraft {
  const normalized = normalizeExtraction(raw);
  if (!normalized.ok) throw new Error(normalized.code);
  const result = sanitizeOnboardingMenuDraft(
    extractionToMenu(normalized.data, 'Menu', defaultLocale),
  );
  if (!result.ok) throw new Error(result.problems.join());
  return result.value;
}

describe('menu language handling (Arabic-only, English-only and bilingual restaurants)', () => {
  it('reproduces the incident shape and no longer blocks an Arabic-only restaurant', () => {
    const draft = draftFrom(arabicMenuWithLatinSizes(), 'ar');
    // The file really did contribute English size labels: 15 products x 2 sizes = 30 entries (plus the menu name).
    const englishEntries = draft.menus[0].categories[0].products.flatMap((p) =>
      p.variants.flatMap((v) =>
        v.translations.filter((t) => t.locale === 'en'),
      ),
    );
    expect(englishEntries).toHaveLength(30);
    // Previously every one of them was an error for a restaurant that does not use English.
    expect(validateOnboardingMenuDraft(draft, ARABIC_ONLY)).toEqual([]);
  });

  it('keeps the text in the draft but never publishes a language the restaurant does not use', () => {
    const draft = draftFrom(arabicMenuWithLatinSizes(2), 'ar');
    const [variant] = draft.menus[0].categories[0].products[0].variants;
    const published = resolveTranslations(variant.translations, ARABIC_ONLY);
    expect(published.entries).toEqual([{ locale: 'ar', name: 'صغير' }]);
    expect(published.ignoredLocales).toEqual(['en']);
    expect(published.missingDefault).toBe(false);
    // Enabling English later brings the text back: nothing was lost and nothing was enabled by us.
    expect(
      sorted(resolveTranslations(variant.translations, BILINGUAL).entries),
    ).toEqual([
      { locale: 'ar', name: 'صغير' },
      { locale: 'en', name: 'S' },
    ]);
    expect(describeMenuLanguages(draft, ARABIC_ONLY)).toEqual({
      ignoredLocales: ['en'],
      missingDefaultCount: 0,
    });
  });

  it('keeps a size in its original language and requires explicit default-language input', () => {
    const raw = arabicMenuWithLatinSizes(1);
    raw.categories[0].products[0].priceOptions = [
      { translations: { en: { label: 'Large' } } as never, price: '150' },
    ];
    const draft = draftFrom(raw, 'ar');
    const [variant] = draft.menus[0].categories[0].products[0].variants;
    expect(validateOnboardingMenuDraft(draft, ARABIC_ONLY)).toEqual([
      'menus[0].categories[0].products[0].variants[0].translations',
    ]);
    const published = resolveTranslations(variant.translations, ARABIC_ONLY);
    expect(published.entries).toEqual([]);
    expect(published.missingDefault).toBe(true);
    expect(variant.translations).toEqual([{ locale: 'en', name: 'Large' }]);
    variant.translations.push({ locale: 'ar', name: 'Large' });
    expect(validateOnboardingMenuDraft(draft, ARABIC_ONLY)).toEqual([]);
  });

  it('supports an English-only restaurant with Arabic text in the file', () => {
    const raw = {
      schemaVersion: 1,
      status: 'EXTRACTED',
      languages: ['en', 'ar'],
      categories: [
        {
          translations: { en: { name: 'Pizza' }, ar: { name: 'بيتزا' } },
          products: [
            {
              translations: {
                en: { name: 'Margherita', description: 'Tomato' },
              },
              price: '90',
              priceOptions: [
                {
                  translations: {
                    en: { label: 'Small' },
                    ar: { label: 'صغير' },
                  },
                  price: '90',
                },
              ],
              confidence: 'high',
            },
          ],
        },
      ],
    };
    const draft = draftFrom(raw, 'en');
    expect(validateOnboardingMenuDraft(draft, ENGLISH_ONLY)).toEqual([]);
    const category = draft.menus[0].categories[0];
    expect(
      resolveTranslations(category.translations, ENGLISH_ONLY).entries,
    ).toEqual([{ locale: 'en', name: 'Pizza' }]);
  });

  it('keeps both languages for a bilingual restaurant and reports a missing default name', () => {
    const raw = {
      schemaVersion: 1,
      status: 'EXTRACTED',
      languages: ['ar', 'en'],
      categories: [
        {
          translations: { ar: { name: 'مشروبات' }, en: { name: 'Drinks' } },
          products: [
            {
              translations: { ar: { name: 'شاي' }, en: { name: 'Tea' } },
              price: '10',
              priceOptions: [],
              confidence: 'high',
            },
            {
              translations: { en: { name: 'Espresso' } },
              price: '20',
              priceOptions: [],
              confidence: 'high',
            },
          ],
        },
      ],
    };
    const draft = draftFrom(raw, 'ar');
    expect(validateOnboardingMenuDraft(draft, BILINGUAL)).toEqual([
      'menus[0].categories[0].products[1].translations',
    ]);
    const [tea, espresso] = draft.menus[0].categories[0].products;
    expect(
      sorted(resolveTranslations(tea.translations, BILINGUAL).entries),
    ).toEqual([
      { locale: 'ar', name: 'شاي' },
      { locale: 'en', name: 'Tea' },
    ]);
    const resolved = resolveTranslations(espresso.translations, BILINGUAL);
    expect(resolved.missingDefault).toBe(true);
    expect(resolved.entries).toEqual([{ locale: 'en', name: 'Espresso' }]);
    expect(describeMenuLanguages(draft, BILINGUAL).missingDefaultCount).toBe(1);
  });

  it('still reports a genuinely unusable entity, and an unconfigured default language', () => {
    const draft = draftFrom(arabicMenuWithLatinSizes(1), 'ar');
    const [product] = draft.menus[0].categories[0].products;
    product.variants[0].translations = [{ locale: 'ar', name: '   ' }];
    expect(validateOnboardingMenuDraft(draft, ARABIC_ONLY)).toEqual([
      'menus[0].categories[0].products[0].variants[0].translations',
    ]);
    expect(
      validateOnboardingMenuDraft(
        draftFrom(arabicMenuWithLatinSizes(1), 'ar'),
        {
          defaultLocale: 'ar',
          activeLocales: [],
        },
      ),
    ).toContain('menuDraft');
  });

  it('does not invent an English category for an Arabic-only Excel sheet without a category column', () => {
    const extraction = rowsToExtraction([
      ['Name AR', 'Price'],
      ['شاي', 10],
      ['قهوة', 20],
    ]);
    expect(extraction?.categories).toHaveLength(1);
    expect(Object.keys(extraction?.categories[0].translations ?? {})).toEqual([
      'ar',
    ]);
    expect(extraction?.languages).toEqual(['ar']);
  });

  it("tells the reader the restaurant's single language, and never forbids others", () => {
    expect(languageHintFor(ARABIC_ONLY)).toBe('ar');
    expect(languageHintFor(ENGLISH_ONLY)).toBe('en');
    expect(languageHintFor(BILINGUAL)).toBe('auto');
    expect(languageHintFor({ activeLocales: [] })).toBe('auto');
  });
});
