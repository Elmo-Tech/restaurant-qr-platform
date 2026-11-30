import { normalizeFoodText } from '../platform/food-library/food-tag-matcher';

export interface ImageMatchTag {
  code: string;
  group: string;
  aliases: readonly string[];
}

export interface ImageMatchContext {
  kind: 'PRODUCT' | 'CATEGORY';
  names: readonly string[];
  categoryNames?: readonly string[];
  descriptions?: readonly string[];
}

export interface MatchableFoodImage {
  id: string;
  revision: number;
  assetPath: string;
  names: readonly string[];
  categoryNames: readonly string[];
  subcategoryNames: readonly string[];
  tagCodes: readonly string[];
}

interface NameEvidence {
  text: string;
  codes: Set<string>;
  complete: boolean;
  ambiguous: boolean;
}

const TYPE_GROUPS = new Set(['DISH', 'HOME', 'DESSERT', 'DRINK', 'BAKERY']);
const DISTINCT_GROUPS = new Set([
  ...TYPE_GROUPS,
  'PROTEIN',
  'CUT',
  'PREPARATION',
  'SAUCE',
  'PORTION',
]);
const STATE_CODES = new Set(['COOKED', 'READY_TO_SERVE']);

function normalized(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeFoodText).filter(Boolean))];
}

function equalSets(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((code) => b.has(code));
}

/**
 * All evidence comes from the current reviewed dictionary and image metadata.
 * Longest complete phrases win over their component aliases. Unknown words
 * cannot be dropped to obtain a broad match (e.g. seafood pizza -> pizza).
 */
export class FoodImageMatcher {
  private readonly terms = new Map<string, Set<string>>();
  private readonly groups = new Map<string, string>();
  private readonly maxWords: number;

  constructor(tags: readonly ImageMatchTag[]) {
    let maxWords = 1;
    for (const tag of tags) {
      this.groups.set(tag.code, tag.group);
      for (const term of normalized(tag.aliases)) {
        if (term.length < 2) continue;
        const codes = this.terms.get(term) ?? new Set<string>();
        codes.add(tag.code);
        this.terms.set(term, codes);
        maxWords = Math.max(maxWords, term.split(' ').length);
      }
    }
    this.maxWords = maxWords;
  }

  private evidence(text: string): NameEvidence {
    const words = text.split(' ');
    const codes = new Set<string>();
    let complete = true;
    let ambiguous = false;
    for (let index = 0; index < words.length; ) {
      let found = false;
      for (
        let size = Math.min(this.maxWords, words.length - index);
        size > 0;
        size--
      ) {
        const matched = this.terms.get(words.slice(index, index + size).join(' '));
        if (!matched) continue;
        if (matched.size === 1) codes.add([...matched][0]);
        else ambiguous = true;
        index += size;
        found = true;
        break;
      }
      if (!found) {
        complete = false;
        index++;
      }
    }
    return { text, codes, complete, ambiguous };
  }

  private sameName(a: NameEvidence, b: NameEvidence): boolean {
    if (a.ambiguous || b.ambiguous) return false;
    return (
      a.text === b.text ||
      (a.complete && b.complete && a.codes.size > 0 && equalSets(a.codes, b.codes))
    );
  }

  private hasType(codes: Set<string>): boolean {
    return [...codes].some((code) =>
      TYPE_GROUPS.has(this.groups.get(code) ?? ''),
    );
  }

  private productScore(
    context: ImageMatchContext,
    names: NameEvidence[],
    image: MatchableFoodImage,
  ): number {
    const tags = new Set(image.tagCodes);
    const labels = normalized(image.names).map((name) => this.evidence(name));
    const required = new Set(names.flatMap((name) => [...name.codes]));
    const details = normalized(context.descriptions ?? []).map((name) => this.evidence(name));
    if (details.some((name) => name.ambiguous)) return 0;
    for (const detail of details) {
      for (const code of detail.codes) {
        if (DISTINCT_GROUPS.has(this.groups.get(code) ?? '') && !STATE_CODES.has(code)) {
          required.add(code);
        }
      }
    }
    if (![...required].every((code) => tags.has(code))) return 0;
    if (tags.has('RAW') && !required.has('RAW')) return 0;
    if (required.has('RAW') && (tags.has('COOKED') || tags.has('READY_TO_SERVE'))) return 0;

    // Known category labels are corroboration, never a replacement for
    // the product identity. Unknown restaurant-specific category names are ignored.
    const category = normalized(context.categoryNames ?? []).map((name) => this.evidence(name));
    const taxonomy = normalized([...image.categoryNames, ...image.subcategoryNames])
      .map((name) => this.evidence(name));
    const knownCategory = category.filter((name) => name.complete && this.hasType(name.codes));
    if (knownCategory.length && !knownCategory.every((name) =>
      taxonomy.some((label) => this.sameName(name, label)) ||
      [...name.codes].every((code) => tags.has(code)),
    )) return 0;

    // Every supplied translation must agree with a reviewed name. Exact
    // labels can include a meaningful qualifier not in the dictionary.
    // Canonical-equivalent matches must account for every token.
    if (!names.every((name) => labels.some((label) => this.sameName(name, label)))) return 0;
    const exact = names.every((name) => labels.some((label) => name.text === label.text));
    if (!this.hasType(required) && !required.has('RAW')) {
      // Permit a verified named ingredient only with an explicit raw state.
      // Unknown marketing titles and ingredient-only names have no fallback.
      return 0;
    }
    // A generic complete name must not introduce an unrequested protein,
    // preparation, subtype or portion. More detailed exact reviewed names
    // may contain unknown qualifiers, but never contradictory known tags.
    if (names.every((name) => name.complete)) {
      for (const code of tags) {
        if (
          DISTINCT_GROUPS.has(this.groups.get(code) ?? '') &&
          !STATE_CODES.has(code) &&
          !required.has(code)
        ) return 0;
      }
    }
    return exact ? 2 : 1;
  }

  private categoryScore(names: NameEvidence[], image: MatchableFoodImage): number {
    const subcategories = normalized(image.subcategoryNames).map((name) => this.evidence(name));
    const categories = normalized(image.categoryNames).map((name) => this.evidence(name));
    if (!names.every((name) =>
      [...subcategories, ...categories].some((label) => this.sameName(name, label)),
    )) return 0;
    return names.every((name) =>
      subcategories.some((label) => this.sameName(name, label)),
    ) ? 2 : 1;
  }

  /** Stable ordering and a hard maximum of three suitable choices. */
  match(context: ImageMatchContext, images: readonly MatchableFoodImage[]): MatchableFoodImage[] {
    const names = normalized(context.names).map((name) => this.evidence(name));
    if (!names.length || names.some((name) => name.text.length < 2 || name.ambiguous)) return [];
    return images
      .map((image) => ({
        image,
        score: context.kind === 'CATEGORY'
          ? this.categoryScore(names, image)
          : this.productScore(context, names, image),
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.image.id.localeCompare(b.image.id))
      .slice(0, 3)
      .map(({ image }) => image);
  }
}
