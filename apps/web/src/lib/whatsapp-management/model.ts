import type { BranchItem } from '../branches/types';
import type { ConnectionView } from '../whatsapp-tracking/api';

/**
 * Unified WhatsApp management (design: docs/05-future-proposals/WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md).
 * Pure view-model rules over EXISTING API data only. Two ideas are kept apart on purpose:
 *  - ROUTING: which number a Branch's WhatsApp orders open (Branch override, else the Restaurant primary number).
 *  - VERIFIED TRACKING: the Platform received the Guest's signed order message on a linked device. Today that exists
 *    for the primary number only; a number that merely EQUALS the primary number is never "verified" by equality.
 */

/** Digits only, so two numbers compare whatever their formatting (null = no number). */
export function digitsOf(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export type ConnectionRead =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ok'; connection: ConnectionView };

export type PrimaryStatus =
  | 'LOADING'
  /** The Platform package does not include WhatsApp ordering. */
  | 'NOT_ENTITLED'
  | 'NO_NUMBER'
  /** The Restaurant switch (Settings > Ordering) is off: nothing routes to WhatsApp. */
  | 'ORDERING_OFF'
  /** The member may not read the connection (it needs Restaurant-wide scope and settings access). */
  | 'NOT_VISIBLE'
  /** The Platform's provider settings are absent: tracking is unavailable, ordinary WhatsApp ordering still works. */
  | 'NOT_CONFIGURED'
  /** The connection status could not be read now (provider or request failure). Never shown as "not linked". */
  | 'UNAVAILABLE'
  | 'NOT_LINKED'
  | 'VERIFIED';

export function derivePrimaryStatus(input: {
  entitled: boolean;
  primaryNumber: string | null;
  orderingEnabled: boolean;
  canReadConnection: boolean;
  read: ConnectionRead;
}): PrimaryStatus {
  if (!input.entitled) return 'NOT_ENTITLED';
  if (!input.primaryNumber) return 'NO_NUMBER';
  if (!input.orderingEnabled) return 'ORDERING_OFF';
  if (!input.canReadConnection) return 'NOT_VISIBLE';
  if (input.read.state === 'loading') return 'LOADING';
  if (input.read.state === 'failed') return 'UNAVAILABLE';
  const { connection } = input.read;
  if (connection.state === 'NOT_CONFIGURED') return 'NOT_CONFIGURED';
  if (connection.state === 'UNAVAILABLE') return 'UNAVAILABLE';
  // `connected` is the Backend's own live check (device open AND its owner number equals the primary number).
  if (connection.connected && connection.state === 'CONNECTED') return 'VERIFIED';
  return 'NOT_LINKED';
}

export type RoutingKind = 'INHERITED' | 'CUSTOM' | 'CUSTOM_SAME' | 'NONE';

export type TrackingKind =
  /** Same digits as the primary number AND the primary connection is currently verified. */
  | 'VERIFIED'
  /** Same digits as the primary number, but the primary connection is not (currently) verified. */
  | 'SAME_NUMBER_NOT_VERIFIED'
  /** A distinct number: orders are routed there, but no connection exists for it (until multi-number tracking). */
  | 'ROUTING_ONLY'
  | 'NO_DESTINATION';

export interface BranchWhatsappRow {
  id: string;
  name: string;
  active: boolean;
  effectiveNumber: string | null;
  /** The Branch's own number, null when it inherits. */
  override: string | null;
  routing: RoutingKind;
  tracking: TrackingKind;
}

export function routingKind(branch: BranchItem): RoutingKind {
  const routing = branch.whatsappRouting;
  if (routing.source === 'NONE' || !routing.effectiveNumber) return 'NONE';
  if (routing.source === 'RESTAURANT') return 'INHERITED';
  return routing.matchesRestaurantNumber ? 'CUSTOM_SAME' : 'CUSTOM';
}

export function trackingKind(
  branch: BranchItem,
  primaryNumber: string | null,
  primary: PrimaryStatus,
): TrackingKind {
  const effective = branch.whatsappRouting.effectiveNumber;
  if (!effective) return 'NO_DESTINATION';
  // Equality of digits decides ONLY which number is meant; whether it is verified is the connection's answer.
  const sameAsPrimary = primaryNumber !== null && digitsOf(effective) === digitsOf(primaryNumber);
  if (!sameAsPrimary) return 'ROUTING_ONLY';
  return primary === 'VERIFIED' ? 'VERIFIED' : 'SAME_NUMBER_NOT_VERIFIED';
}

export function deriveBranchRows(
  branches: readonly BranchItem[],
  primaryNumber: string | null,
  primary: PrimaryStatus,
): BranchWhatsappRow[] {
  return branches.map((branch) => ({
    id: branch.id,
    name: branch.name,
    active: branch.status === 'ACTIVE',
    effectiveNumber: branch.whatsappRouting.effectiveNumber,
    override: branch.whatsappNumber,
    routing: routingKind(branch),
    tracking: trackingKind(branch, primaryNumber, primary),
  }));
}

/** Branches that currently inherit the primary number (they follow it when it changes). */
export function inheritingCount(rows: readonly BranchWhatsappRow[]): number {
  return rows.filter((row) => row.routing === 'INHERITED').length;
}

/** Distinct Branch numbers: routed but untracked. */
export function routingOnlyCount(rows: readonly BranchWhatsappRow[]): number {
  return rows.filter((row) => row.tracking === 'ROUTING_ONLY').length;
}

/**
 * The effective destination a Branch would have after saving `nextOverride` (DEC-078 resolution: Branch number, else
 * the primary number). `undefined` = the override is not yet known to be valid.
 */
export function nextEffectiveNumber(nextOverride: string | null, primaryNumber: string | null): string | null {
  return nextOverride !== null && nextOverride !== '' ? nextOverride : primaryNumber;
}

/** DEC-078: a save that changes (or clears) the effective destination needs the explicit pair confirmation. */
export function destinationChanges(current: string | null, next: string | null): boolean {
  return digitsOf(current) !== digitsOf(next);
}
