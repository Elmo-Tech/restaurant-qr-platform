// Shared fixtures for the Dashboard D2 tests (not a test file: it matches no *.test.mjs glob).
export const RESTAURANT_ID = 'rest-1';
export const MAIN = { id: 'branch-main', name: 'Main' };
export const OTHER = { id: 'branch-other', name: 'Other' };

/** Every package feature on; a test turns individual features off with `features: { KITCHEN: false }`. */
const ALL_ON = {
  DASHBOARD_ORDERING: true,
  TABLE_ORDERING: true,
  KITCHEN: true,
  WHATSAPP_ORDERING: true,
  OFFERS: true,
};

/** A Membership as `/auth/me` returns it: a role name means nothing, only permissions, scope and features do. */
export function membership({
  permissions = [],
  features = {},
  allBranches = false,
  role = 'WAITER',
  roleName = 'Custom role',
  branches = [MAIN, OTHER],
} = {}) {
  return {
    id: 'm-1',
    role,
    roleId: 'role-1',
    roleName,
    allBranches,
    permissions,
    branches,
    restaurant: { id: RESTAURANT_ID, name: 'Test', status: 'ACTIVE', features: { ...ALL_ON, ...features } },
  };
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

export function order(id, status, { branch = MAIN, ageMinutes = 1, type = 'PICKUP' } = {}) {
  return { id, status, type, branch, createdAt: minutesAgo(ageMinutes) };
}

/** A board row with an open session; `pending` is the number of orders waiting for acceptance. */
export function sessionRow(id, { branch = MAIN, pending = 0, openedMinutesAgo = 10 } = {}) {
  return {
    table: { id: `table-${id}`, tableNumber: id },
    branch,
    openSession: { id: `session-${id}`, pendingOrderCount: pending, openedAt: minutesAgo(openedMinutesAgo), orderCount: 1 },
  };
}

export const source = (name, status = 'success', busy = false) => ({ name, status, busy });
