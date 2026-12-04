import type { MenuTranslation, OnboardingMenuDraft } from "./api/onboarding";
import type { MessageKey } from "./i18n/messages";
import type { Translate } from "./i18n/translate";
import { onboardingErrorKey } from "./onboarding-menu";
import { itemName } from "./onboarding-menu-workspace";

/**
 * Menu draft problems for the workspace. The API reports each problem as a path into the draft
 * (`menus[0].categories[1].products[3].variants[0].translations`); this turns it into a localized, actionable
 * sentence with the item names resolved from the draft, and into a position the screen can mark and jump to. Raw
 * paths are never shown. Adding a server code is one row in `FIELD_PROBLEM` (plus its two messages).
 */

type EntityKind = "menus" | "categories" | "products" | "variants" | "modifierGroups" | "options" | "translations";

const ENTITY_LABEL: Record<Exclude<EntityKind, "translations">, MessageKey> = {
  menus: "onboarding.menu.item.menu",
  categories: "onboarding.menu.item.category",
  products: "onboarding.menu.item.product",
  variants: "onboarding.menu.item.variant",
  modifierGroups: "onboarding.menu.item.group",
  options: "onboarding.menu.item.option",
};

/** Problem suffix → the sentence that says what is wrong and how to fix it. One row per server code. */
const FIELD_PROBLEM: Record<string, MessageKey> = {
  // The draft as a whole: the restaurant's default language is not one of its enabled languages.
  menuDraft: "onboarding.menuWorkspace.problem.defaultLanguage",
  menus: "onboarding.menuWorkspace.problem.menus",
  categories: "onboarding.menuWorkspace.problem.categories",
  products: "onboarding.menuWorkspace.problem.products",
  translations: "onboarding.menuWorkspace.problem.translations",
  name: "onboarding.menuWorkspace.problem.name",
  locale: "onboarding.menuWorkspace.problem.locale",
  description: "onboarding.menuWorkspace.problem.description",
  price: "onboarding.menuWorkspace.problem.price",
  minSelections: "onboarding.menuWorkspace.problem.selections",
  maxSelections: "onboarding.menuWorkspace.problem.selections",
  options: "onboarding.menuWorkspace.problem.options",
  image: "onboarding.menuWorkspace.problem.image",
};

const INVALID: MessageKey = "onboarding.menuWorkspace.problem.invalid";

export interface Position {
  kind: Exclude<EntityKind, "translations">;
  index: number;
}

export interface ParsedMenuProblem {
  /** The entities from the menu down to the item the problem is about (translations excluded). */
  position: Position[];
  /** Index of the translation entry the problem names, when it names one. */
  translationIndex: number | null;
  /** The last non-indexed part: `translations`, `price`, `locale`, … or `null` for a bare path. */
  field: string | null;
}

const PART = /^([A-Za-z]+)(?:\[(\d{1,4})\])?$/;

/** Parses a problem path; anything that is not a draft path (a code such as `ONBOARDING_…`) returns `null`. */
export function parseMenuProblem(path: string): ParsedMenuProblem | null {
  const position: Position[] = [];
  let translationIndex: number | null = null;
  let field: string | null = null;
  for (const part of path.split(".")) {
    const match = PART.exec(part);
    if (!match) return null;
    const name = match[1] as string;
    const index = match[2] === undefined ? null : Number(match[2]);
    if (name === "translations" && index !== null) {
      translationIndex = index;
      field = null;
    } else if (index !== null && name in ENTITY_LABEL) {
      position.push({ kind: name as Position["kind"], index });
      field = null;
    } else if (index === null) {
      field = name;
    } else {
      return null;
    }
  }
  return { position, translationIndex, field };
}

/** The key of an entity position, e.g. `menus[0]/categories[1]`; `""` is the draft itself. */
export const positionKey = (position: readonly Position[]): string => position.map((part) => `${part.kind}[${part.index}]`).join("/");

export interface MenuProblemIndex {
  /** Fields reported for exactly this entity (`translations`, `price`, …). */
  fieldsAt(position: readonly Position[]): ReadonlySet<string>;
  /** Problems on this entity or anything inside it. */
  countWithin(position: readonly Position[]): number;
  total: number;
}

const NO_FIELDS: ReadonlySet<string> = new Set();

export function buildMenuProblemIndex(problems: readonly string[]): MenuProblemIndex {
  const fields = new Map<string, Set<string>>();
  const within = new Map<string, number>();
  const bump = (key: string) => within.set(key, (within.get(key) ?? 0) + 1);
  for (const problem of problems) {
    const parsed = parseMenuProblem(problem);
    if (!parsed) continue;
    const entity = parsed.position;
    const field = parsed.field ?? (parsed.translationIndex !== null ? "translations" : "invalid");
    const key = positionKey(entity);
    const set = fields.get(key) ?? new Set<string>();
    set.add(field);
    fields.set(key, set);
    for (let depth = 0; depth <= entity.length; depth += 1) bump(positionKey(entity.slice(0, depth)));
  }
  return {
    fieldsAt: (position) => fields.get(positionKey(position)) ?? NO_FIELDS,
    countWithin: (position) => within.get(positionKey(position)) ?? 0,
    total: problems.filter((problem) => parseMenuProblem(problem)).length,
  };
}

export interface DescribeContext {
  draft: OnboardingMenuDraft | null;
  defaultLocale: string;
  number: (value: number) => string;
  /** The language's own name (`العربية`, `English`). */
  language: (locale: string) => string;
}

const BIDI_OPEN = "\u2068";
const BIDI_CLOSE = "\u2069";

function translationsAt(draft: OnboardingMenuDraft | null, position: readonly Position[]): readonly MenuTranslation[] | null {
  let cursor: unknown = draft;
  for (const part of position) {
    const list = (cursor as Record<string, unknown> | null)?.[part.kind];
    cursor = Array.isArray(list) ? list[part.index] : undefined;
    if (cursor === undefined) return null;
  }
  const translations = (cursor as { translations?: MenuTranslation[] } | null)?.translations;
  return Array.isArray(translations) ? translations : null;
}

/** "Menu: Lunch / Category: Pizza / Product: Margherita" — names from the draft, ordinals when an item has no name yet. */
export function describeMenuLocation(position: readonly Position[], t: Translate, context: DescribeContext): string {
  return position
    .map((part, depth) => {
      const name = itemName(translationsAt(context.draft, position.slice(0, depth + 1)) ?? [], context.defaultLocale);
      return name ? `${BIDI_OPEN}${name}${BIDI_CLOSE}` : t(ENTITY_LABEL[part.kind], { n: context.number(part.index + 1) });
    })
    .join(" / ");
}

/** One localized sentence: where the problem is and what to do. Codes (not paths) use the shared error messages. */
export function describeMenuProblem(path: string, t: Translate, context: DescribeContext): string {
  const parsed = parseMenuProblem(path);
  if (!parsed) {
    const codeKey = onboardingErrorKey(path);
    return t(codeKey ?? INVALID, { language: context.language(context.defaultLocale) });
  }
  const sentence = t(FIELD_PROBLEM[parsed.field ?? ""] ?? INVALID, { language: context.language(context.defaultLocale) });
  const location = describeMenuLocation(parsed.position, t, context);
  return location ? t("onboarding.menuWorkspace.problem.at", { location, description: sentence }) : sentence;
}

/** Where to take the operator for a problem: the menu/category/product that holds it (or `null` for a bare/root path). */
export function menuProblemTarget(path: string): { menu: number; category: number | null; product: number | null } | null {
  const parsed = parseMenuProblem(path);
  if (!parsed) return null;
  const find = (kind: Position["kind"]) => parsed.position.find((part) => part.kind === kind)?.index ?? null;
  const menu = find("menus");
  if (menu === null) return null;
  return { menu, category: find("categories"), product: find("products") };
}
