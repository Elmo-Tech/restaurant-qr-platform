import test from 'node:test';
import assert from 'node:assert/strict';
import { canActivateDesktopTicket } from './desktop-interaction.ts';

const ticket = { id: 'one', status: 'ACCEPTED', statusSince: '2026-11-29T08:00:00Z' };
const gesture = { ticketId: ticket.id, status: ticket.status, statusSince: ticket.statusSince, branchGeneration: 3, readRevision: 7 };
const current = { branchGeneration: 3, readRevision: 7, tickets: { ACCEPTED: [ticket], PREPARING: [], READY: [] } };

test('desktop activation is bound to its exact ticket, stage incarnation, branch and read', () => {
  assert.equal(canActivateDesktopTicket(gesture, current), true);
  assert.equal(canActivateDesktopTicket(gesture, { ...current, branchGeneration: 4 }), false);
  assert.equal(canActivateDesktopTicket(gesture, { ...current, readRevision: 8 }), false);
  assert.equal(canActivateDesktopTicket({ ...gesture, ticketId: 'other' }, current), false);
  assert.equal(canActivateDesktopTicket({ ...gesture, status: 'PREPARING' }, current), false);
  assert.equal(canActivateDesktopTicket({ ...gesture, statusSince: '2026-11-29T08:01:00Z' }, current), false);
  assert.equal(canActivateDesktopTicket(gesture, { ...current, tickets: { ACCEPTED: [], PREPARING: [], READY: [] } }), false);
});
