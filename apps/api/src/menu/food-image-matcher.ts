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
  private readonly evidenceCache = new Map<string, NameEvidence>();
  private readonly aliasesByCode = new Map<string, string[]>();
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
    for (const [term, codes] of this.terms) {
      if (codes.size !== 1) continue;
      const [code] = codes;
      const aliases = this.aliasesByCode.get(code) ?? [];
      aliases.push(term);
      this.aliasesByCode.set(code, aliases);
    }
  }

  private evidence(text: string): NameEvidence {
    const cached = this.evidenceCache.get(text);
    if (cached) return cached;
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
    const evidence = { text, codes, complete, ambiguous };
    this.evidenceCache.set(text, evidence);
    return evidence;
  }

  private sameName(a: NameEvidence, b: NameEvidence): boolean {
    if (a.ambiguous || b.ambiguous) return false;
    return (
      a.text === b.text ||
      (a.complete && b.complete && a.codes.size > 0 && equalSets(a.codes, b.codes))
    );
  }

  private sameTaxonomyName(a: NameEvidence, b: NameEvidence): boolean {
    if (a.ambiguous || b.ambiguous) return false;
    if (this.sameName(a, b)) return true;
    // Only whole reviewed taxonomy labels, never stripping unknown
    // qualifiers from a product name.
    const article = (text: string) => text.replace(/^ال(?=\p{Script=Arabic}{2,})/u, '');
    if (article(a.text) === article(b.text)) return true;
    const plural = (text: string) => /^[a-z]{5,}s$/.test(text) ? text.slice(0, -1) : text;
    return plural(a.text) === plural(b.text);
  }

  private mentions(name: NameEvidence, code: string): boolean {
    const text = ' ' + name.text + ' ';
    return (this.aliasesByCode.get(code) ?? []).some((alias) => text.includes(' ' + alias + ' '));
  }

  private contextualIngredientScore(
    names: NameEvidence[],
    category: NameEvidence[],
    categoryLabels: NameEvidence[],
    subcategories: NameEvidence[],
    labels: NameEvidence[],
    tags: Set<string>,
    required: Set<string>,
  ): number {
    // E.g. Strawberry + Juices. Require the ingredient explicitly tagged,
    // an exact category and a specific reviewed subtype (not any juice).
    if (required.size !== 1 || !category.length || tags.has('RAW')) return 0;
    const [ingredient] = required;
    if (this.groups.get(ingredient) !== 'INGREDIENT' || !tags.has(ingredient) ||
        !names.every((name) => name.complete && name.codes.size === 1 && name.codes.has(ingredient)) ||
        !category.every((name) => categoryLabels.some((label) => this.sameTaxonomyName(name, label)))) return 0;
    const matchingSubtypes = subcategories.filter((subtype) =>
      !subtype.ambiguous && subtype.complete &&
      [...subtype.codes].some((code) => TYPE_GROUPS.has(this.groups.get(code) ?? '') && tags.has(code)) &&
      this.mentions(subtype, ingredient) &&
      labels.some((label) => this.sameName(subtype, label)));
    for (const subtype of matchingSubtypes) {
      const allowed = new Set([ingredient, ...subtype.codes, ...STATE_CODES]);
      for (const label of categoryLabels)
        for (const code of label.codes)
          if (TYPE_GROUPS.has(this.groups.get(code) ?? '')) allowed.add(code);
      if ([...tags].every((code) => allowed.has(code) ||
        (!DISTINCT_GROUPS.has(this.groups.get(code) ?? '') && this.groups.get(code) !== 'INGREDIENT'))) return 1;
    }
    return 0;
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
    const ingredientSensitive = !this.hasType(required) || [...required].some((code) =>
      ['DRINK', 'DESSERT'].includes(this.groups.get(code) ?? ''));
    for (const detail of details) {
      for (const code of detail.codes) {
        const group = this.groups.get(code) ?? '';
        if ((DISTINCT_GROUPS.has(group) && !STATE_CODES.has(code)) ||
            (ingredientSensitive && group === 'INGREDIENT')) required.add(code);
      }
    }
    if (![...required].every((code) => tags.has(code))) return 0;
    if (tags.has('RAW') && !required.has('RAW')) return 0;
    if (required.has('RAW') && (tags.has('COOKED') || tags.has('READY_TO_SERVE'))) return 0;

    // Known category labels are corroboration, never a replacement for
    // the product identity. Unknown restaurant-specific category names are ignored.
    const category = normalized(context.categoryNames ?? []).map((name) => this.evidence(name));
    const categoryLabels = normalized(image.categoryNames).map((name) => this.evidence(name));
    const subcategories = normalized(image.subcategoryNames).map((name) => this.evidence(name));
    const taxonomy = [...categoryLabels, ...subcategories];
    const knownCategory = category.filter((name) => name.complete && this.hasType(name.codes));
    if (knownCategory.length && !knownCategory.every((name) =>
      taxonomy.some((label) => this.sameTaxonomyName(name, label)) ||
      [...name.codes].every((code) => tags.has(code)),
    )) return 0;

    if (!this.hasType(required) && !required.has('RAW'))
      return this.contextualIngredientScore(names, category, categoryLabels, subcategories, labels, tags, required);

    // Every supplied translation must agree with a reviewed name. Exact
    // labels may include unknown qualifiers; contradictory known tags
    // are still refused. Full canonical equivalents account for every token.
    if (!names.every((name) => labels.some((label) => this.sameName(name, label)))) return 0;
    const exact = names.every((name) => labels.some((label) => name.text === label.text));
    const allowed = new Set([...required, ...STATE_CODES]);
    // A classified subtype can legitimately carry its broad parent tag,
    // e.g. MARGHERITA_PIZZA and PIZZA. Never permit a different subtype.
    if (subcategories.some((label) => [...label.codes].some((code) =>
      required.has(code) && TYPE_GROUPS.has(this.groups.get(code) ?? '')))) {
      for (const label of categoryLabels)
        for (const code of label.codes)
          if (TYPE_GROUPS.has(this.groups.get(code) ?? '')) allowed.add(code);
    }
    for (const code of tags) {
      const group = this.groups.get(code) ?? '';
      if (ingredientSensitive && group === 'INGREDIENT' &&
          names.some((name) => this.mentions(name, code))) allowed.add(code);
      if ((DISTINCT_GROUPS.has(group) || (ingredientSensitive && group === 'INGREDIENT')) &&
          !allowed.has(code)) return 0;
    }
    return exact ? 3 : 2;
  }

  private categoryScore(names: NameEvidence[], image: MatchableFoodImage): number {
    const subcategories = normalized(image.subcategoryNames).map((name) => this.evidence(name));
    const categories = normalized(image.categoryNames).map((name) => this.evidence(name));
    if (!names.every((name) =>
      [...subcategories, ...categories].some((label) => this.sameTaxonomyName(name, label)),
    )) return 0;
    return names.every((name) =>
      subcategories.some((label) => this.sameTaxonomyName(name, label)),
    ) ? 2 : 1;
  }

  /**
   * Manual picker ranking only. Do not call this from automatic suggestion
   * or use it as proof of an exact product identity. Broad category photos
   * always require an explicit operator choice.
   */
  rankAlternatives(context: ImageMatchContext, images: readonly MatchableFoodImage[]) {
    const names = normalized(context.names).map((name) => this.evidence(name));
    const section = normalized(context.kind === 'CATEGORY' ? context.names : context.categoryNames ?? [])
      .map((name) => this.evidence(name));
    const usableNames = names.length > 0 && names.every((name) => name.text.length >= 2 && !name.ambiguous);
    const sectionKnown = section.length > 0 && section.every((name) => !name.ambiguous);
    const evidenceCodes = new Set(names.flatMap((name) => [...name.codes]));
    return images.flatMap<{ image: MatchableFoodImage; tier: 'EXACT' | 'CONTEXTUAL' | 'CATEGORY'; score: number }>((image) => {
      const strict = usableNames ? (context.kind === 'CATEGORY'
        ? this.categoryScore(names, image)
        : this.productScore(context, names, image)) : 0;
      if (strict > 0) return [{ image, tier: 'EXACT' as const, score: 300 + strict }];
      if (!sectionKnown) return [];
      const taxonomy = normalized([...image.categoryNames, ...image.subcategoryNames])
        .map((name) => this.evidence(name));
      // The restaurant section must agree with the curated taxonomy.
      // Never guess a category from one unrelated word.
      if (!section.every((name) => taxonomy.some((label) => this.sameTaxonomyName(name, label)))) return [];
      if (context.kind === 'PRODUCT' && usableNames) {
        const reviewed = normalized(image.names).map((name) => this.evidence(name));
        const expanded = names.map((name) => {
          const alternatives = [
            name,
            ...section.flatMap((label) => [
              this.evidence(name.text + ' ' + label.text),
              this.evidence(label.text + ' ' + name.text),
            ]),
          ];
          return alternatives.find((candidate) =>
            reviewed.some((label) => this.sameName(candidate, label)));
        });
        if (expanded.every((name): name is NameEvidence => name !== undefined)) {
          const score = this.productScore(context, expanded, image);
          if (score > 0) return [{ image, tier: 'CONTEXTUAL' as const, score: 200 + score }];
        }
      }
      // Within the fallback tier favor overlapping reviewed identity tags,
      // without presenting a partial match as a verified product match.
      const overlap = Math.min(30, image.tagCodes.filter((code) => evidenceCodes.has(code)).length);
      return [{ image, tier: 'CATEGORY' as const, score: 100 + overlap }];
    }).sort((a, b) => b.score - a.score || a.image.id.localeCompare(b.image.id))
      .map(({ image, tier }) => ({ image, tier }));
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
