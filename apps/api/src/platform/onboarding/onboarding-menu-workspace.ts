import type { DraftImageRef, OnboardingMenuDraft } from './onboarding-menu';

/** One image slot (product or category) of a sanitized draft. `path` is the entity path, like problem paths. */
export type ImageSlot = {
  path: string;
  key?: string;
  kind: 'PRODUCT' | 'CATEGORY';
  image?: DraftImageRef;
};

export const ONBOARDING_MENU_IMAGE_LIMITS = {
  maxImages: 60,
  maxTotalBytes: 100 * 1024 * 1024,
  maxDimension: 6000,
  maxPixels: 40_000_000,
  retentionMs: 7 * 24 * 60 * 60_000,
  unreferencedMs: 24 * 60 * 60_000,
} as const;

/**
 * Gives every menu/category/product without a key a deterministic one (positional, suffixed on collision).
 * Pure: the same draft always yields the same keys, so reading an old stored draft is stable without writing it.
 */
export function assignDraftKeys(
  draft: OnboardingMenuDraft,
): OnboardingMenuDraft {
  const taken = new Set<string>();
  for (const menu of draft.menus) {
    if (menu.key) taken.add(menu.key);
    for (const category of menu.categories) {
      if (category.key) taken.add(category.key);
      for (const product of category.products) {
        if (product.key) taken.add(product.key);
      }
    }
  }
  function claim(preferred: string): string {
    let candidate = preferred;
    for (let n = 2; taken.has(candidate); n++) candidate = `${preferred}_${n}`;
    taken.add(candidate);
    return candidate;
  }
  return {
    menus: draft.menus.map((menu, i) => ({
      ...menu,
      key: menu.key ?? claim(`m${i + 1}`),
      categories: menu.categories.map((category, j) => ({
        ...category,
        key: category.key ?? claim(`c${i + 1}_${j + 1}`),
        products: category.products.map((product, k) => ({
          ...product,
          key: product.key ?? claim(`p${i + 1}_${j + 1}_${k + 1}`),
        })),
      })),
    })),
  };
}

export function collectImageSlots(draft: OnboardingMenuDraft): ImageSlot[] {
  const slots: ImageSlot[] = [];
  draft.menus.forEach((menu, i) =>
    menu.categories.forEach((category, j) => {
      const at = `menus[${i}].categories[${j}]`;
      slots.push({
        path: at,
        key: category.key,
        kind: 'CATEGORY',
        image: category.image,
      });
      category.products.forEach((product, k) =>
        slots.push({
          path: `${at}.products[${k}]`,
          key: product.key,
          kind: 'PRODUCT',
          image: product.image,
        }),
      );
    }),
  );
  return slots;
}

const sameImage = (a: DraftImageRef, b: DraftImageRef) =>
  a.source === b.source && a.imageId === b.imageId;

/**
 * Keys whose slot held image X in the saved draft and now holds a different non-null image.
 * Adding to an empty slot, keeping it and clearing it never count as a replacement.
 */
export function unconfirmedReplacements(
  saved: OnboardingMenuDraft | null,
  next: OnboardingMenuDraft,
  confirmed: readonly string[],
): string[] {
  if (!saved) return [];
  const before = new Map<string, DraftImageRef>();
  for (const slot of collectImageSlots(assignDraftKeys(saved))) {
    if (slot.key && slot.image) before.set(slot.key, slot.image);
  }
  const allowed = new Set(confirmed);
  const keys: string[] = [];
  for (const slot of collectImageSlots(assignDraftKeys(next))) {
    const old = before.get(slot.key ?? '');
    if (
      slot.key &&
      old &&
      slot.image &&
      !sameImage(old, slot.image) &&
      !allowed.has(slot.key)
    ) {
      keys.push(slot.key);
    }
  }
  return keys;
}
