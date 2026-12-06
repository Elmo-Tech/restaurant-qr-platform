/**
 * Which text of an onboarding menu draft a restaurant actually uses. Pure: no I/O.
 *
 * Why this exists (production incident, Onboarding V2): a menu file is read in whatever languages it is written in
 * ("S / M / L" size labels, an English category name on an Arabic menu, a bilingual price list), and the draft keeps
 * every language it found. The restaurant, however, only uses the languages the operator selected. The old publish
 * validation treated every entry in a language the restaurant does not use as an error, once per entry: an
 * Arabic-only restaurant whose sizes were also written "S / M / L" showed ~45 errors, and the only way to continue
 * was to enable English, a language the restaurant never asked for.
 *
 * The rules, shared by validation and by the publishing writer so they can never disagree:
 * - Text in an active language is used. Text in a language the restaurant does not use is kept in the draft
 *   (nothing is lost, and enabling that language later brings it back) but is never published and never an error.
 * - Languages are never enabled and text is never translated or invented.
 * - Every entity needs a non-blank name in the restaurant's default language. A missing name is a blocker;
 *   the operator must enter or explicitly copy it in the draft. We never relabel text silently.
 */

export interface MenuLocales {
  defaultLocale: string;
  activeLocales: readonly string[];
}

export interface LocalizedEntry {
  locale: string;
  name: string;
}

export interface ResolvedTranslations<T extends LocalizedEntry> {
  /** Only active-language entries are published, without changing their locale. */
  entries: T[];
  /** True when the default-language name is absent and requires operator action. */
  missingDefault: boolean;
  /** Languages with usable text that the restaurant does not use (kept in the draft, never published). */
  ignoredLocales: string[];
}

export function resolveTranslations<T extends LocalizedEntry>(
  values: readonly T[],
  locales: MenuLocales,
): ResolvedTranslations<T> {
  const active = new Set(locales.activeLocales);
  const written = values.filter((entry) => entry.name.trim() !== '');
  const entries = written.filter((entry) => active.has(entry.locale));
  const ignoredLocales = written
    .filter((entry) => !active.has(entry.locale))
    .map((entry) => entry.locale);
  return {
    entries,
    missingDefault: !written.some(
      (entry) => entry.locale === locales.defaultLocale,
    ),
    ignoredLocales,
  };
}

/** What the draft contains in inactive languages and how many names need operator input. */
export interface MenuLanguageNotes {
  /** Languages found in the draft that this restaurant does not use (so their text is not published). */
  ignoredLocales: string[];
  /** Entities with no usable default-language name. */
  missingDefaultCount: number;
}

type Translated = { translations: readonly (LocalizedEntry & object)[] };

export function describeMenuLanguages(
  draft: {
    menus: (Translated & {
      categories: (Translated & {
        products: (Translated & {
          variants: Translated[];
          modifierGroups: (Translated & { options: Translated[] })[];
        })[];
      })[];
    })[];
  },
  locales: MenuLocales,
): MenuLanguageNotes {
  const ignored = new Set<string>();
  let missingDefaultCount = 0;
  const visit = (entity: Translated) => {
    const resolved = resolveTranslations(entity.translations, locales);
    resolved.ignoredLocales.forEach((locale) => ignored.add(locale));
    if (resolved.missingDefault) missingDefaultCount += 1;
  };
  for (const menu of draft.menus) {
    visit(menu);
    for (const category of menu.categories) {
      visit(category);
      for (const product of category.products) {
        visit(product);
        product.variants.forEach(visit);
        for (const group of product.modifierGroups) {
          visit(group);
          group.options.forEach(visit);
        }
      }
    }
  }
  return { ignoredLocales: [...ignored].sort(), missingDefaultCount };
}
