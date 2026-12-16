import { isWellFormedUuid } from '../common/is-uuid';
import type { Prisma } from '../generated/prisma/client';

// Lock order: Restaurant, locales, Categories, Menus, Product, then children.
// Separate statements ensure a waiter sees committed changes at READ COMMITTED.
export async function lockProductLocale(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  translationLocale?: string,
) {
  const [restaurant] = await tx.$queryRaw<{ defaultLocale: string }[]>`
    SELECT default_locale AS "defaultLocale" FROM public.restaurants
    WHERE id = ${restaurantId}::uuid FOR SHARE`;
  const { defaultLocale } = restaurant;
  const locales = await tx.$queryRaw<{ locale: string; active: boolean }[]>`
    SELECT locale, is_active AS active FROM public.restaurant_locales
    WHERE restaurant_id = ${restaurantId}::uuid
      AND locale IN (${defaultLocale}, ${translationLocale ?? defaultLocale})
    ORDER BY id FOR SHARE`;
  return {
    defaultLocale,
    defaultLocaleActive: locales.some(
      (row) => row.locale === defaultLocale && row.active,
    ),
  };
}

/** Keep both ends of a move stable against collection reorders. */
export async function lockProductCategories(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  currentId: string,
  targetId = currentId,
) {
  const categories = await tx.$queryRaw<{ id: string; menuId: string }[]>`
    SELECT id, menu_id AS "menuId" FROM public.categories
    WHERE restaurant_id = ${restaurantId}::uuid
      AND id IN (${currentId}::uuid, ${targetId}::uuid)
    ORDER BY id FOR SHARE`;
  const category = categories.find((row) => row.id === targetId.toLowerCase());
  if (!category) return null;
  const menus = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM public.menus WHERE restaurant_id = ${restaurantId}::uuid
      AND id = ANY(${categories.map((row) => row.menuId)}::uuid[])
    ORDER BY id FOR SHARE`;
  return {
    id: category.id,
    menuValid: menus.some((menu) => menu.id === category.menuId),
  };
}

/** A child write must take the same lock as activation before reading siblings. */
export async function lockProduct(
  tx: Prisma.TransactionClient,
  scope: { restaurantId: string; productId: string },
) {
  if (!isWellFormedUuid(scope.productId)) return null;
  const [product] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM public.products
    WHERE restaurant_id = ${scope.restaurantId}::uuid AND id = ${scope.productId}::uuid
    FOR UPDATE`;
  return product ?? null;
}
