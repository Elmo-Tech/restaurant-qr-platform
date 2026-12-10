import { apiFetch } from '../api/client';
import type { BranchFormValues, BranchItem } from './types';

/** Thin Branch Management request layer over the existing `apiFetch`. No delete route exists or is exposed -- Branches are only ever activated/deactivated. */

function branchesPath(restaurantId: string): string {
  return `/restaurants/${restaurantId}/branches`;
}

export async function listBranches(restaurantId: string, options: { signal?: AbortSignal } = {}): Promise<BranchItem[]> {
  const body = await apiFetch<{ data: BranchItem[] }>(branchesPath(restaurantId), { signal: options.signal });
  return body.data;
}

export async function createBranch(restaurantId: string, values: BranchFormValues): Promise<BranchItem> {
  const body = await apiFetch<{ data: BranchItem }>(branchesPath(restaurantId), {
    method: 'POST',
    body: {
      name: values.name,
      ...(values.translations ? { translations: values.translations } : {}),
      timezone: values.timezone,
      phone: values.phone,
      address: values.address,
      ...(values.whatsappNumber !== undefined
        ? {
            whatsappNumber: values.whatsappNumber,
            ...(values.confirmedWhatsappDestination ? { confirmedWhatsappDestination: values.confirmedWhatsappDestination } : {}),
          }
        : {}),
    },
  });
  return body.data;
}

export async function updateBranch(
  restaurantId: string,
  branchId: string,
  values: BranchFormValues,
): Promise<BranchItem> {
  const body = await apiFetch<{ data: BranchItem }>(`${branchesPath(restaurantId)}/${branchId}`, {
    method: 'PATCH',
    body: {
      name: values.name,
      ...(values.translations ? { translations: values.translations } : {}),
      timezone: values.timezone,
      phone: values.phone,
      address: values.address,
      ...(values.whatsappNumber !== undefined
        ? {
            whatsappNumber: values.whatsappNumber,
            ...(values.confirmedWhatsappDestination ? { confirmedWhatsappDestination: values.confirmedWhatsappDestination } : {}),
          }
        : {}),
    },
  });
  return body.data;
}

/**
 * Change ONLY a Branch's WhatsApp number (the unified WhatsApp management screen). The existing PATCH is a partial
 * update, so no other Branch field is sent or rewritten. `whatsappNumber: null` resets the Branch to the restaurant
 * number. A save that changes the effective destination carries the DEC-078 pair confirmation; the Backend answers
 * `409 WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED` with the authoritative pair otherwise.
 */
export async function updateBranchWhatsapp(
  restaurantId: string,
  branchId: string,
  input: {
    whatsappNumber: string | null;
    confirmedWhatsappDestination?: { currentNumber: string | null; nextNumber: string | null };
  },
): Promise<BranchItem> {
  const body = await apiFetch<{ data: BranchItem }>(`${branchesPath(restaurantId)}/${branchId}`, {
    method: 'PATCH',
    body: {
      whatsappNumber: input.whatsappNumber,
      ...(input.confirmedWhatsappDestination ? { confirmedWhatsappDestination: input.confirmedWhatsappDestination } : {}),
    },
  });
  return body.data;
}

export async function setBranchActive(
  restaurantId: string,
  branchId: string,
  active: boolean,
): Promise<void> {
  await apiFetch<unknown>(`${branchesPath(restaurantId)}/${branchId}/${active ? 'activate' : 'deactivate'}`, {
    method: 'POST',
  });
}
