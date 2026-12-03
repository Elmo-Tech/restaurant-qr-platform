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
 * - Every entity needs a name in the restaurant's default language (the Staff menu rules). When the file did not
 *   give one, the text that was read is used under the default language exactly as written, flagged for the operator
 *   to review. This is the same "as written, never translated" rule the Staff menu importer applies
 *   (`menu-import-locales.ts`).
 * - An entity with no usable text in any language is the only real error.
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
  /** What is published: active-language entries, plus the default-language fallback when the file had none. */
  entries: T[];
  /** True when the default-language entry was filled from text written in another language, as written. */
  usedFallback: boolean;
  /** Languages with usable text that the restaurant does not use (kept in the draft, never published). */
  ignoredLocales: string[];
  /** False when there is no usable (non-blank) name in any language. */
  usable: boolean;
}

export function resolveTranslations<T extends LocalizedEntry>(
  values: readonly T[],
  locales: MenuLocales,
): ResolvedTranslations<T> {
  const active = new Set(locales.activeLocales);
  const written = values.filter((entry) => entry.name.trim() !== '');
  if (written.length === 0) {
    return {
      entries: [],
      usedFallback: false,
      ignoredLocales: [],
      usable: false,
    };
  }
  const entries = written.filter((entry) => active.has(entry.locale));
  const ignoredLocales = written
    .filter((entry) => !active.has(entry.locale))
    .map((entry) => entry.locale);
  if (!active.has(locales.defaultLocale)) {
    // The default language itself is not configured: the draft cannot be published at all. The caller reports it.
    return { entries, usedFallback: false, ignoredLocales, usable: true };
  }
  if (entries.some((entry) => entry.locale === locales.defaultLocale)) {
    return { entries, usedFallback: false, ignoredLocales, usable: true };
  }
  // No default-language text: reuse what was written, as written. Another active language comes first, then any.
  const byLocale = (a: T, b: T) => a.locale.localeCompare(b.locale);
  const source =
    [...entries].sort(byLocale)[0] ?? [...written].sort(byLocale)[0];
  return {
    entries: [...entries, { ...source, locale: locales.defaultLocale }],
    usedFallback: true,
    ignoredLocales,
    usable: true,
  };
}

/** What a draft contains in languages / fallbacks, for the non-blocking notice shown next to the menu. */
export interface MenuLanguageNotes {
  /** Languages found in the draft that this restaurant does not use (so their text is not published). */
  ignoredLocales: string[];
  /** Entities whose default-language text was filled from text written in another language. */
  fallbackCount: number;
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
  let fallbackCount = 0;
  const visit = (entity: Translated) => {
    const resolved = resolveTranslations(entity.translations, locales);
    resolved.ignoredLocales.forEach((locale) => ignored.add(locale));
    if (resolved.usedFallback) fallbackCount += 1;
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
  return { ignoredLocales: [...ignored].sort(), fallbackCount };
}
