import { fromMinorUnits, toMinorUnits, ZERO_MINOR_UNITS } from './money.ts';
import type { PublicMenuModifierGroup } from './types';

/**
 * The Product sheet's "configured subtotal": (the unit price the Guest is configuring + the paid add-ons currently
 * selected) x quantity, in exact BigInt minor units like the Cart. It is a DISPLAY figure for the choices on screen,
 * before any promotion, delivery fee or minimum. It is never the payable total and is never submitted: the cart
 * quote is authoritative and the Backend re-prices every submitted line from identities alone.
 *
 * `groups` must already be the size-effective view (`modifierGroupsForSize`), so each option carries the price of
 * the chosen size; a selected id that is not offered by `groups` (an add-on hidden by a size change) counts for
 * nothing, exactly as the sheet drops it from the selection it submits. `unitPrice` is the list price of the chosen
 * size (or the Product's base price) -- the caller picks the pre-promotion price when promotions are unified.
 */
export function configuredSubtotal(
  unitPrice: string,
  groups: readonly PublicMenuModifierGroup[],
  selectedByGroup: Readonly<Record<string, readonly string[]>>,
  quantity: number,
): string {
  const extras = groups.reduce((sum, group) => {
    const selected = new Set(selectedByGroup[group.id] ?? []);
    return group.options.reduce(
      (groupSum, option) => (selected.has(option.id) ? groupSum + toMinorUnits(option.priceAdjustment) : groupSum),
      sum,
    );
  }, ZERO_MINOR_UNITS);
  return fromMinorUnits((toMinorUnits(unitPrice) + extras) * BigInt(quantity));
}
