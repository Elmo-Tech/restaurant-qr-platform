import { MESSAGES } from '../../apps/platform/src/lib/i18n/messages';
import { branchesAr, branchesEn } from '../../apps/platform/src/lib/i18n/onboarding-v2-branches';
import type { OperationsHours, OrderingDecision } from '../../apps/platform/src/lib/api/onboarding';
import {
  BRANCH_KEY_PATTERN,
  MAX_INTERVALS_PER_DAY,
  WEEKDAYS,
  addBranch,
  addInterval,
  applyOperationsPatch,
  branchProblemCodes,
  copyDayToAll,
  defaultSchedule,
  emptyBranch,
  explainOrdering,
  generalProblemCodes,
  mergeOperationsPatch,
  newBranchKey,
  normalizedDays,
  removeBranch,
  removeInterval,
  setInterval as setIntervalTime,
  updateBranch,
  withHoursMode,
} from '../../apps/platform/src/lib/onboarding-operations';
import {
  decideOrdering,
  emptyOperations,
  featuresOfPackage,
  validateOperations,
  type OperationsProblemCode as ServerProblemCode,
} from '../../apps/api/src/platform/onboarding/onboarding-operations';
import { parseSchedule } from '../../apps/api/src/branches/branch-hours';

/** UI contract of the onboarding "Branches & operations" step: pure draft helpers, explanation mapping, i18n parity. */
describe('onboarding operations (UI contract)', () => {
  const key = (n: number) => `b-${String(n).padStart(3, '0')}`;

  it('generates draft keys the server accepts', () => {
    for (let i = 0; i < 20; i += 1) expect(newBranchKey()).toMatch(BRANCH_KEY_PATTERN);
    expect(newBranchKey(() => 'x'.repeat(80))).toHaveLength(40);
    expect(newBranchKey(() => 'x'.repeat(80))).toMatch(BRANCH_KEY_PATTERN);
  });

  it('adds up to the limit, edits and removes rows immutably', () => {
    let rows = addBranch([], key(1), 2);
    rows = addBranch(rows, key(2), 2);
    const full = addBranch(rows, key(3), 2);
    expect(full.map((row) => row.key)).toEqual([key(1), key(2)]);
    expect(full).not.toBe(rows);
    const edited = updateBranch(rows, key(1), { name: 'Maadi', phone: '+20100' });
    expect(edited[0]).toMatchObject({ key: key(1), name: 'Maadi', phone: '+20100' });
    expect(rows[0].name).toBeNull();
    expect(edited[1]).toEqual(emptyBranch(key(2)));
    expect(removeBranch(edited, key(1)).map((row) => row.key)).toEqual([key(2)]);
    expect(updateBranch(edited, 'missing', { name: 'x' })).toEqual(edited);
  });

  it('splits server problems into per-branch and general ones', () => {
    const problems = [
      { code: 'OPS_BRANCH_NAME_INVALID', branch: 'a' },
      { code: 'OPS_BRANCH_HOURS_INVALID', branch: 'a' },
      { code: 'OPS_BRANCH_PHONE_INVALID', branch: 'b' },
      { code: 'OPS_BRANCH_LIMIT_EXCEEDED' },
      { code: 'OPS_WHATSAPP_NUMBER_REQUIRED' },
    ] as const;
    expect(branchProblemCodes(problems, 'a')).toEqual(['OPS_BRANCH_NAME_INVALID', 'OPS_BRANCH_HOURS_INVALID']);
    expect(branchProblemCodes(problems, 'b')).toEqual(['OPS_BRANCH_PHONE_INVALID']);
    expect(generalProblemCodes(problems)).toEqual(['OPS_BRANCH_LIMIT_EXCEEDED', 'OPS_WHATSAPP_NUMBER_REQUIRED']);
  });

  describe('hours editing', () => {
    it('ALWAYS_OPEN is stored as no hours; switching to a schedule seeds a valid one the server accepts', () => {
      expect(withHoursMode(defaultSchedule(), 'ALWAYS_OPEN')).toBeNull();
      const seeded = withHoursMode(null, 'SCHEDULE') as OperationsHours;
      expect(seeded.mode).toBe('SCHEDULE');
      expect(seeded.days.map((d) => d.day)).toEqual([...WEEKDAYS]);
      expect(Array.isArray(parseSchedule(seeded.days))).toBe(true);
      // An existing schedule is kept, not reset.
      const custom = setIntervalTime(seeded, 1, 0, 'opens', '10:30');
      expect(withHoursMode(custom, 'SCHEDULE')).toBe(custom);
    });

    it('edits one period, adds up to the server cap, removes and copies a day', () => {
      let hours = defaultSchedule();
      hours = setIntervalTime(hours, 2, 0, 'closes', '02:00');
      expect(normalizedDays(hours)[2].intervals).toEqual([{ opens: '09:00', closes: '02:00' }]);
      expect(normalizedDays(hours)[3].intervals).toEqual([{ opens: '09:00', closes: '23:00' }]);
      for (let i = 0; i < 10; i += 1) hours = addInterval(hours, 4);
      expect(normalizedDays(hours)[4].intervals).toHaveLength(MAX_INTERVALS_PER_DAY);
      hours = removeInterval(hours, 4, 0);
      expect(normalizedDays(hours)[4].intervals).toHaveLength(MAX_INTERVALS_PER_DAY - 1);
      const copied = copyDayToAll(hours, 2);
      for (const day of copied.days) expect(day.intervals).toEqual([{ opens: '09:00', closes: '02:00' }]);
      // copies are independent objects
      expect(copied.days[0].intervals[0]).not.toBe(copied.days[1].intervals[0]);
    });

    it('always renders seven weekdays, whatever the draft holds', () => {
      expect(normalizedDays(null).map((d) => d.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      const sparse: OperationsHours = { mode: 'SCHEDULE', days: [{ day: 5, intervals: [{ opens: '08:00', closes: '12:00' }] }] };
      const days = normalizedDays(sparse);
      expect(days[5].intervals).toHaveLength(1);
      expect(days[0].intervals).toEqual([]);
    });
  });

  describe('autosave patches', () => {
    it('merges pending patches the way the server merges them', () => {
      const a = { branches: [emptyBranch('a')], ordering: { pickupEnabled: false as const } };
      const b = { primaryHours: null, ordering: { destination: 'WHATSAPP' as const } };
      expect(mergeOperationsPatch(undefined, undefined)).toBeUndefined();
      expect(mergeOperationsPatch(a, undefined)).toBe(a);
      expect(mergeOperationsPatch(undefined, b)).toBe(b);
      expect(mergeOperationsPatch(a, b)).toEqual({
        branches: a.branches,
        primaryHours: null,
        ordering: { pickupEnabled: false, destination: 'WHATSAPP' },
      });
      // the later branch list replaces, never concatenates
      expect(mergeOperationsPatch(a, { branches: [] })?.branches).toEqual([]);
    });

    it('applies a patch to the draft with the same replace / merge rules', () => {
      const draft = emptyOperations();
      const next = applyOperationsPatch(draft, { branches: [emptyBranch('a')], ordering: { tableOrderingEnabled: false } });
      expect(next.branches).toHaveLength(1);
      expect(next.ordering).toEqual({ ...draft.ordering, tableOrderingEnabled: false });
      expect(next.primaryHours).toBeNull();
      const hours = defaultSchedule();
      expect(applyOperationsPatch(next, { primaryHours: hours }).primaryHours).toBe(hours);
      expect(applyOperationsPatch(applyOperationsPatch(next, { primaryHours: hours }), { primaryHours: null }).primaryHours).toBeNull();
    });
  });

  describe('ordering explanation reads the server decision for every package kind', () => {
    const WA = '+201000000099';
    const decide = (keys: Parameters<typeof featuresOfPackage>[0], whatsapp: string | null, destination: 'DASHBOARD' | 'WHATSAPP' | null = null) =>
      decideOrdering(
        { ...emptyOperations().ordering, destination },
        featuresOfPackage(keys),
        whatsapp,
      ) as unknown as OrderingDecision;

    it.each([
      ['dashboard-only', ['DASHBOARD_ORDERING'], WA, null, 'dashboardOnly', 'notIncluded', null],
      ['whatsapp-only with a number', ['WHATSAPP_ORDERING'], WA, null, 'whatsappOnly', 'notIncluded', null],
      ['whatsapp-only without a number', ['WHATSAPP_ORDERING'], null, null, 'whatsappNoNumber', 'notIncluded', 'MISSING'],
      ['whatsapp-only with an invalid number', ['WHATSAPP_ORDERING'], '0100', null, 'whatsappNoNumber', 'notIncluded', 'INVALID'],
      ['table-only', ['TABLE_ORDERING'], null, null, 'none', 'on', null],
      ['combined, default', ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING', 'TABLE_ORDERING'], WA, null, 'combinedDashboard', 'on', null],
      ['combined, WhatsApp chosen', ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING'], WA, 'WHATSAPP', 'combinedWhatsapp', 'notIncluded', null],
      ['combined without a number', ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING'], null, null, 'combinedNoNumber', 'notIncluded', 'MISSING'],
      ['menu-only', [], WA, null, 'none', 'notIncluded', null],
    ] as const)('%s', (_label, keys, whatsapp, destination, pickupDelivery, table, numberProblem) => {
      expect(explainOrdering(decide([...keys], whatsapp, destination))).toEqual({ pickupDelivery, table, numberProblem });
    });

    it('says table ordering is off when the operator switched it off', () => {
      const decision = decideOrdering(
        { ...emptyOperations().ordering, tableOrderingEnabled: false },
        featuresOfPackage(['TABLE_ORDERING', 'DASHBOARD_ORDERING']),
        null,
      ) as unknown as OrderingDecision;
      expect(explainOrdering(decision).table).toBe('off');
    });

    it('every note has wording in both languages', () => {
      const notes = ['dashboardOnly', 'whatsappOnly', 'combinedDashboard', 'combinedWhatsapp', 'combinedNoNumber', 'whatsappNoNumber', 'none'];
      for (const note of notes) {
        const k = `onboarding.branches.ordering.pd.${note}` as keyof typeof MESSAGES.en;
        expect(MESSAGES.en[k]).toBeTruthy();
        expect(MESSAGES.ar[k]).toMatch(/[\u0600-\u06FF]/);
      }
      for (const note of ['on', 'off', 'notIncluded']) {
        const k = `onboarding.branches.ordering.table.${note}` as keyof typeof MESSAGES.en;
        expect(MESSAGES.en[k]).toBeTruthy();
        expect(MESSAGES.ar[k]).toMatch(/[\u0600-\u06FF]/);
      }
    });
  });

  describe('i18n', () => {
    it('Arabic defines exactly the English keys and every key is under onboarding.branches.', () => {
      expect(Object.keys(branchesAr).sort()).toEqual(Object.keys(branchesEn).sort());
      for (const k of Object.keys(branchesEn)) expect(k.startsWith('onboarding.branches.')).toBe(true);
    });

    it('is merged into both languages and no Arabic value is a copy of the English one', () => {
      for (const [k, en] of Object.entries(branchesEn)) {
        expect(MESSAGES.en[k as keyof typeof MESSAGES.en]).toBe(en);
        const ar = MESSAGES.ar[k as keyof typeof MESSAGES.ar];
        expect(ar).toBe(branchesAr[k as keyof typeof branchesAr]);
        expect(ar).toMatch(/[\u0600-\u06FF]/);
        // placeholders must match
        const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        expect(holes(ar)).toEqual(holes(en));
      }
    });

    it('has a message for every server problem code and every weekday', () => {
      const codes: ServerProblemCode[] = [
        'OPS_BRANCH_LIMIT_EXCEEDED',
        'OPS_BRANCH_NAME_INVALID',
        'OPS_BRANCH_ADDRESS_TOO_LONG',
        'OPS_BRANCH_PHONE_INVALID',
        'OPS_BRANCH_TIMEZONE_INVALID',
        'OPS_BRANCH_HOURS_INVALID',
        'OPS_BRANCH_HOURS_SCHEDULE_EMPTY',
        'OPS_PRIMARY_HOURS_INVALID',
        'OPS_PRIMARY_HOURS_SCHEDULE_EMPTY',
        'OPS_WHATSAPP_NUMBER_REQUIRED',
      ];
      for (const code of codes) {
        expect(MESSAGES.en[`onboarding.branches.problem.${code}` as keyof typeof MESSAGES.en]).toBeTruthy();
      }
      // Codes the server really emits are all in that list.
      const emitted = validateOperations(
        {
          branches: Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, name: null, address: 'x'.repeat(301), phone: 'abc', timezone: 'Mars/Base', hours: { mode: 'SCHEDULE' as const, days: [] } })),
          primaryHours: { mode: 'SCHEDULE', days: [] },
          ordering: { ...emptyOperations().ordering, destination: 'WHATSAPP' },
        },
        { features: featuresOfPackage(['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING']), restaurantWhatsapp: null },
      ).map((p) => p.code);
      for (const code of emitted) expect(codes).toContain(code);
      expect(new Set(emitted).size).toBeGreaterThanOrEqual(7);
      for (const day of WEEKDAYS) {
        expect(MESSAGES.en[`onboarding.branches.hours.day.${day}` as keyof typeof MESSAGES.en]).toBeTruthy();
      }
    });
  });
});
