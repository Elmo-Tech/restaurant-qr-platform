import type { KitchenStatus, KitchenTicket } from './types.ts';

/** Identity captured before a desktop gesture, not a position in a reordering column. */
export interface KitchenDesktopGesture {
  ticketId: string;
  status: string;
  statusSince: string;
  branchGeneration: number;
  readRevision: number;
}

/** Refuse a gesture if a fresh board arrived before activation, even before React has painted it. */
export function canActivateDesktopTicket(
  gesture: KitchenDesktopGesture,
  current: { branchGeneration: number; readRevision: number; tickets: Readonly<Record<KitchenStatus, readonly KitchenTicket[]>> },
): boolean {
  if (gesture.branchGeneration !== current.branchGeneration || gesture.readRevision !== current.readRevision) return false;
  return Object.values(current.tickets).some((stage) => stage.some((ticket) =>
    ticket.id === gesture.ticketId && ticket.status === gesture.status && ticket.statusSince === gesture.statusSince,
  ));
}
