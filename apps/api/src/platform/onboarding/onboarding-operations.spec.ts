import { effectiveOrdering } from '../../entitlements/effective-ordering';
import type { FeatureKey, FeatureMap } from '../../entitlements/features';
import {
  emptyDetails,
  readDetails,
  sanitizeDetailsPatch,
  type OnboardingModeKey,
} from './onboarding-details';
import {
  DEFAULT_ADDITIONAL_BRANCH_LIMIT,
  MAX_STORED_BRANCHES,
  decideOrdering,
  emptyOperations,
  featuresOfPackage,
  readOperations,
  sanitizeOperationsPatch,
  validateOperations,
  whatsappNumberState,
  type OperationsBranchDraft,
  type OperationsDraft,
} from './onboarding-operations';
import { assessWith } from './onboarding-operations.service';

const WA = '+201000000099';

/** The FeatureMap of a package that includes exactly these features (and none of the opt-in ones). */
const pkg = (...keys: FeatureKey[]): FeatureMap => featuresOfPackage(keys);

const branch = (
  patch: Partial<OperationsBranchDraft> = {},
): OperationsBranchDraft => ({
  key: 'b1',
  name: 'Maadi',
  address: null,
  phone: null,
  timezone: null,
  hours: null,
  ...patch,
});

const clean = (
  patch: unknown,
  current = emptyOperations(),
): OperationsDraft => {
  const result = sanitizeOperationsPatch(patch, current);
  if (!result.ok) throw new Error(result.problems.join('; '));
  return result.value;
};

describe('sanitizeOperationsPatch', () => {
  it('stores a branch with trimmed text, blank as null and an hours draft', () => {
    const value = clean({
      branches: [
        {
          key: 'abc-1',
          name: '  Maadi  ',
          address: '   ',
          phone: ' +20 100 000 0000 ',
          timezone: 'Africa/Cairo',
          hours: {
            mode: 'SCHEDULE',
            days: [
              { day: 0, intervals: [{ opens: '09:00', closes: '23:00' }] },
            ],
          },
        },
      ],
      ordering: { destination: 'WHATSAPP', pickupEnabled: false },
    });
    expect(value.branches[0]).toEqual({
      key: 'abc-1',
      name: 'Maadi',
      address: null,
      phone: '+20 100 000 0000',
      timezone: 'Africa/Cairo',
      hours: {
        mode: 'SCHEDULE',
        days: [{ day: 0, intervals: [{ opens: '09:00', closes: '23:00' }] }],
      },
    });
    expect(value.ordering).toEqual({
      destination: 'WHATSAPP',
      pickupEnabled: false,
      deliveryEnabled: null,
      tableOrderingEnabled: null,
    });
  });

  it('replaces branches as a whole and merges ordering key by key', () => {
    const first = clean({
      branches: [{ key: 'a', name: 'A' }],
      ordering: { pickupEnabled: false },
    });
    const second = clean({ ordering: { deliveryEnabled: false } }, first);
    expect(second.branches).toHaveLength(1);
    expect(second.ordering).toMatchObject({
      pickupEnabled: false,
      deliveryEnabled: false,
    });
    expect(clean({ branches: [] }, second).branches).toEqual([]);
  });

  it.each([
    ['unknown top-level key', { password: 'x' }],
    ['unknown ordering key', { ordering: { whatsappOrderingEnabled: true } }],
    ['unknown branch key', { branches: [{ key: 'a', status: 'ACTIVE' }] }],
    ['unknown branch id key', { branches: [{ key: 'a', id: 'x' }] }],
    [
      'unknown hours key',
      { branches: [{ key: 'a', hours: { mode: 'ALWAYS_OPEN', extra: 1 } }] },
    ],
    [
      'unknown day key',
      {
        branches: [
          { key: 'a', hours: { mode: 'SCHEDULE', days: [{ day: 1, x: 1 }] } },
        ],
      },
    ],
    [
      'unknown interval key',
      {
        branches: [
          {
            key: 'a',
            hours: {
              mode: 'SCHEDULE',
              days: [
                {
                  day: 1,
                  intervals: [{ opens: '09:00', closes: '10:00', z: 1 }],
                },
              ],
            },
          },
        ],
      },
    ],
    ['non-object', []],
    ['branches not a list', { branches: {} }],
    ['branch not an object', { branches: ['x'] }],
    ['missing key', { branches: [{ name: 'A' }] }],
    ['bad key characters', { branches: [{ key: 'a b' }] }],
    ['too long key', { branches: [{ key: 'a'.repeat(41) }] }],
    ['duplicate key', { branches: [{ key: 'a' }, { key: 'a' }] }],
    ['name not a string', { branches: [{ key: 'a', name: 5 }] }],
    ['name too long', { branches: [{ key: 'a', name: 'x'.repeat(201) }] }],
    [
      'address too long',
      { branches: [{ key: 'a', address: 'x'.repeat(501) }] },
    ],
    ['bad destination', { ordering: { destination: 'EMAIL' } }],
    ['non-boolean switch', { ordering: { pickupEnabled: 'yes' } }],
    ['bad hours mode', { branches: [{ key: 'a', hours: { mode: 'NEVER' } }] }],
    ['hours as array', { primaryHours: [] }],
    [
      'more than 7 days',
      {
        primaryHours: {
          mode: 'SCHEDULE',
          days: Array.from({ length: 8 }, (_, day) => ({ day, intervals: [] })),
        },
      },
    ],
    [
      'more than 4 intervals a day',
      {
        primaryHours: {
          mode: 'SCHEDULE',
          days: [
            {
              day: 1,
              intervals: Array.from({ length: 5 }, () => ({
                opens: '01:00',
                closes: '02:00',
              })),
            },
          ],
        },
      },
    ],
  ])('refuses %s', (_label, patch) => {
    expect(sanitizeOperationsPatch(patch, emptyOperations()).ok).toBe(false);
  });

  it(`refuses more than ${MAX_STORED_BRANCHES} stored branches`, () => {
    const branches = Array.from(
      { length: MAX_STORED_BRANCHES + 1 },
      (_, i) => ({
        key: `b${i}`,
      }),
    );
    expect(sanitizeOperationsPatch({ branches }, emptyOperations()).ok).toBe(
      false,
    );
    expect(
      sanitizeOperationsPatch(
        { branches: branches.slice(0, MAX_STORED_BRANCHES) },
        emptyOperations(),
      ).ok,
    ).toBe(true);
  });

  it('is reached through sanitizeDetailsPatch and a refused operations write refuses the whole patch', () => {
    const ok = sanitizeDetailsPatch(
      { operations: { branches: [{ key: 'a', name: 'A' }] } },
      emptyDetails(),
    );
    expect(ok.ok && ok.value.operations.branches).toHaveLength(1);
    const refused = sanitizeDetailsPatch(
      { restaurant: { name: 'X' }, operations: { nope: 1 } },
      emptyDetails(),
    );
    expect(refused).toEqual({
      ok: false,
      problems: ['details.operations.nope: unknown field'],
    });
  });
});

describe('legacy cases', () => {
  it('a case stored before Onboarding V2 reads as the empty draft and validates clean', () => {
    const details = readDetails({
      restaurant: { name: 'Old', branchName: 'Main' },
      owner: {},
      acquisition: null,
    });
    expect(details.operations).toEqual(emptyOperations());
    expect(
      validateOperations(details.operations, {
        features: pkg('DASHBOARD_ORDERING'),
        restaurantWhatsapp: null,
      }),
    ).toEqual([]);
  });

  it('readDetails drops unknown stored operation keys and malformed values', () => {
    const read = readOperations({
      branches: [{ key: 'a', name: 'A', secret: 'x' }],
      ordering: { destination: 'WHATSAPP', hack: true },
      evil: 1,
    });
    expect(read.branches[0]).not.toHaveProperty('secret');
    expect(read.ordering.destination).toBe('WHATSAPP');
    expect(readOperations('garbage')).toEqual(emptyOperations());
    expect(readOperations({ branches: 'x', ordering: 5 })).toEqual(
      emptyOperations(),
    );
  });
});

describe('validateOperations', () => {
  const ctx = { features: pkg('DASHBOARD_ORDERING'), restaurantWhatsapp: null };
  const codes = (operations: OperationsDraft) =>
    validateOperations(operations, ctx).map((p) => p.code);
  const withBranch = (
    patch: Partial<OperationsBranchDraft>,
  ): OperationsDraft => ({
    ...emptyOperations(),
    branches: [branch(patch)],
  });

  it('accepts a complete branch', () => {
    expect(
      codes(
        withBranch({
          address: '1 Nile St',
          phone: '+20 100 000 0000',
          timezone: 'Europe/Berlin',
        }),
      ),
    ).toEqual([]);
  });

  it('requires a 1-100 character name and reports the draft row', () => {
    expect(codes(withBranch({ name: null }))).toEqual([
      'OPS_BRANCH_NAME_INVALID',
    ]);
    expect(codes(withBranch({ name: 'x'.repeat(101) }))).toEqual([
      'OPS_BRANCH_NAME_INVALID',
    ]);
    expect(validateOperations(withBranch({ name: null }), ctx)[0].branch).toBe(
      'b1',
    );
  });

  it('reuses the contact, timezone and address rules', () => {
    expect(codes(withBranch({ phone: 'abc' }))).toEqual([
      'OPS_BRANCH_PHONE_INVALID',
    ]);
    expect(codes(withBranch({ timezone: 'Mars/Base' }))).toEqual([
      'OPS_BRANCH_TIMEZONE_INVALID',
    ]);
    expect(codes(withBranch({ address: 'x'.repeat(301) }))).toEqual([
      'OPS_BRANCH_ADDRESS_TOO_LONG',
    ]);
  });

  it('reuses parseSchedule for hours: overlaps, equal times, bad clocks and an empty schedule', () => {
    const schedule = (intervals: { opens: string; closes: string }[]) => ({
      mode: 'SCHEDULE' as const,
      days: [{ day: 1, intervals }],
    });
    expect(
      codes(
        withBranch({ hours: schedule([{ opens: '09:00', closes: '23:00' }]) }),
      ),
    ).toEqual([]);
    // 22:00 to 02:00 is an overnight interval and valid.
    expect(
      codes(
        withBranch({ hours: schedule([{ opens: '22:00', closes: '02:00' }]) }),
      ),
    ).toEqual([]);
    for (const intervals of [
      [{ opens: '09:00', closes: '09:00' }],
      [{ opens: '25:00', closes: '09:00' }],
      [
        { opens: '09:00', closes: '12:00' },
        { opens: '11:00', closes: '14:00' },
      ],
    ]) {
      expect(codes(withBranch({ hours: schedule(intervals) }))).toEqual([
        'OPS_BRANCH_HOURS_INVALID',
      ]);
    }
    expect(
      codes(withBranch({ hours: { mode: 'SCHEDULE', days: [] } })),
    ).toEqual(['OPS_BRANCH_HOURS_SCHEDULE_EMPTY']);
    expect(
      codes(withBranch({ hours: { mode: 'ALWAYS_OPEN', days: [] } })),
    ).toEqual([]);
  });

  it('validates the primary branch hours with the same rules', () => {
    expect(
      codes({
        ...emptyOperations(),
        primaryHours: { mode: 'SCHEDULE', days: [] },
      }),
    ).toEqual(['OPS_PRIMARY_HOURS_SCHEDULE_EMPTY']);
    expect(
      codes({
        ...emptyOperations(),
        primaryHours: {
          mode: 'SCHEDULE',
          days: [{ day: 9, intervals: [{ opens: '09:00', closes: '10:00' }] }],
        },
      }),
    ).toEqual(['OPS_PRIMARY_HOURS_INVALID']);
  });

  it('enforces the additional-branch limit (exactly the limit is fine)', () => {
    const make = (n: number): OperationsDraft => ({
      ...emptyOperations(),
      branches: Array.from({ length: n }, (_, i) => branch({ key: `b${i}` })),
    });
    expect(codes(make(DEFAULT_ADDITIONAL_BRANCH_LIMIT))).toEqual([]);
    expect(codes(make(DEFAULT_ADDITIONAL_BRANCH_LIMIT + 1))).toEqual([
      'OPS_BRANCH_LIMIT_EXCEEDED',
    ]);
  });

  it('blocks choosing WhatsApp without a usable number, only when both destinations are entitled', () => {
    const chosen = {
      ...emptyOperations(),
      ordering: {
        ...emptyOperations().ordering,
        destination: 'WHATSAPP' as const,
      },
    };
    const both = pkg('DASHBOARD_ORDERING', 'WHATSAPP_ORDERING');
    expect(
      validateOperations(chosen, {
        features: both,
        restaurantWhatsapp: null,
      }).map((p) => p.code),
    ).toEqual(['OPS_WHATSAPP_NUMBER_REQUIRED']);
    expect(
      validateOperations(chosen, {
        features: both,
        restaurantWhatsapp: '0100',
      }).map((p) => p.code),
    ).toEqual(['OPS_WHATSAPP_NUMBER_REQUIRED']);
    expect(
      validateOperations(chosen, { features: both, restaurantWhatsapp: WA }),
    ).toEqual([]);
    // A stale WhatsApp choice for a package that no longer offers both is inert, never a dead end.
    expect(
      validateOperations(chosen, {
        features: pkg('DASHBOARD_ORDERING'),
        restaurantWhatsapp: null,
      }),
    ).toEqual([]);
  });
});

describe('whatsappNumberState', () => {
  it('normalizes the way provisioning writes Restaurant.whatsappNumber', () => {
    expect(whatsappNumberState('+20 (100) 000-0099')).toEqual({
      state: 'VALID',
      number: '+201000000099',
    });
    expect(whatsappNumberState(null)).toEqual({ state: 'MISSING' });
    expect(whatsappNumberState('   ')).toEqual({ state: 'MISSING' });
    // WhatsApp must be international (wa.me): a national number is invalid.
    expect(whatsappNumberState('01000000099')).toEqual({ state: 'INVALID' });
  });
});

describe('decideOrdering — the decision matrix', () => {
  const ordering = emptyOperations().ordering;
  const choose = (destination: 'DASHBOARD' | 'WHATSAPP' | null) => ({
    ...ordering,
    destination,
  });

  /** The Restaurant row a provisioning of this decision would produce, run through the real effectiveOrdering. */
  const landed = (
    decision: ReturnType<typeof decideOrdering>,
    features: FeatureMap,
    number: string | null,
  ) =>
    effectiveOrdering(
      {
        pickupEnabled: decision.switches.pickupEnabled ?? true,
        deliveryEnabled: decision.switches.deliveryEnabled ?? true,
        tableOrderingEnabled: decision.switches.tableOrderingEnabled ?? true,
        whatsappOrderingEnabled: decision.switches.whatsappOrderingEnabled,
        whatsappNumber: number,
      },
      features,
    );

  it('dashboard-only: WhatsApp stays off even with a number', () => {
    const features = pkg('DASHBOARD_ORDERING');
    const decision = decideOrdering(choose('WHATSAPP'), features, WA);
    expect(decision).toMatchObject({
      routing: 'DASHBOARD',
      choiceAvailable: false,
      whatsappChoiceBlocked: false,
      switches: { whatsappOrderingEnabled: false },
      warnings: [],
    });
    expect(decision.effective).toEqual({
      whatsapp: false,
      dashboardOrders: true,
      pickup: true,
      delivery: true,
      table: false,
    });
    expect(landed(decision, features, WA)).toEqual(decision.effective);
  });

  it('WhatsApp-only with a valid number: switched on automatically', () => {
    const features = pkg('WHATSAPP_ORDERING');
    const decision = decideOrdering(choose(null), features, WA);
    expect(decision).toMatchObject({
      routing: 'WHATSAPP',
      choiceAvailable: false,
      switches: { whatsappOrderingEnabled: true },
      warnings: [],
    });
    expect(decision.effective).toMatchObject({
      whatsapp: true,
      dashboardOrders: false,
      pickup: true,
      delivery: true,
    });
    expect(landed(decision, features, WA)).toEqual(decision.effective);
  });

  it.each([
    ['missing', null, 'WHATSAPP_NUMBER_MISSING'],
    ['invalid', '01000000099', 'WHATSAPP_NUMBER_INVALID'],
  ])(
    'WhatsApp-only with a %s number: stays off, Pickup / Delivery have no destination',
    (_label, number, warning) => {
      const features = pkg('WHATSAPP_ORDERING');
      const decision = decideOrdering(choose(null), features, number);
      expect(decision.switches.whatsappOrderingEnabled).toBe(false);
      expect(decision.routing).toBe('NONE');
      expect(decision.warnings).toEqual([warning, 'NO_ORDER_DESTINATION']);
      expect(decision.effective).toMatchObject({
        whatsapp: false,
        pickup: false,
        delivery: false,
      });
    },
  );

  it('table-only: no pickup / delivery destination, table follows the default and effectiveOrdering', () => {
    const features = pkg('TABLE_ORDERING');
    const decision = decideOrdering(choose(null), features, WA);
    expect(decision.switches).toEqual({
      whatsappOrderingEnabled: false,
      pickupEnabled: null,
      deliveryEnabled: null,
      tableOrderingEnabled: null,
    });
    expect(decision.routing).toBe('NONE');
    expect(decision.effective).toEqual({
      whatsapp: false,
      dashboardOrders: false,
      pickup: false,
      delivery: false,
      table: true,
    });
    expect(landed(decision, features, WA)).toEqual(decision.effective);
  });

  it('table ordering switched off by the operator is honoured; unentitled stays off whatever the switch', () => {
    const on = decideOrdering(
      { ...ordering, tableOrderingEnabled: false },
      pkg('TABLE_ORDERING', 'DASHBOARD_ORDERING'),
      null,
    );
    expect(on.switches.tableOrderingEnabled).toBe(false);
    expect(on.effective.table).toBe(false);
    const unentitled = decideOrdering(
      { ...ordering, tableOrderingEnabled: true },
      pkg('DASHBOARD_ORDERING'),
      null,
    );
    expect(unentitled.effective.table).toBe(false);
  });

  describe('combined package (both destinations)', () => {
    const features = pkg(
      'DASHBOARD_ORDERING',
      'WHATSAPP_ORDERING',
      'TABLE_ORDERING',
    );

    it('defaults to Dashboard (today’s behaviour) with a number, and offers the choice', () => {
      for (const destination of [null, 'DASHBOARD'] as const) {
        const decision = decideOrdering(choose(destination), features, WA);
        expect(decision).toMatchObject({
          routing: 'DASHBOARD',
          choiceAvailable: true,
          switches: { whatsappOrderingEnabled: false },
        });
        expect(decision.effective).toMatchObject({
          whatsapp: false,
          dashboardOrders: true,
          pickup: true,
          table: true,
        });
      }
    });

    it('applies an explicit WhatsApp choice and routes Pickup / Delivery away from the dashboard', () => {
      const decision = decideOrdering(choose('WHATSAPP'), features, WA);
      expect(decision).toMatchObject({
        routing: 'WHATSAPP',
        switches: { whatsappOrderingEnabled: true },
      });
      expect(decision.effective).toMatchObject({
        whatsapp: true,
        pickup: true,
      });
      expect(landed(decision, features, WA)).toEqual(decision.effective);
    });

    it.each([
      ['missing', null],
      ['invalid', '01000000099'],
    ])(
      'without a %s number WhatsApp cannot be chosen: no choice, switch off',
      (_l, number) => {
        const decision = decideOrdering(choose('WHATSAPP'), features, number);
        expect(decision).toMatchObject({
          routing: 'DASHBOARD',
          choiceAvailable: false,
          whatsappChoiceBlocked: true,
          switches: { whatsappOrderingEnabled: false },
        });
        expect(decision.warnings).toHaveLength(1);
        // never silently diverted: dashboard still receives orders
        expect(decision.effective.dashboardOrders).toBe(true);
      },
    );
  });

  it('menu-only package: nothing is switched on and guests cannot order', () => {
    const features = pkg();
    const decision = decideOrdering(choose('WHATSAPP'), features, WA);
    expect(decision.switches.whatsappOrderingEnabled).toBe(false);
    expect(decision.routing).toBe('NONE');
    expect(decision.effective).toEqual({
      whatsapp: false,
      dashboardOrders: false,
      pickup: false,
      delivery: false,
      table: false,
    });
    expect(decision.warnings).toEqual(['NO_ORDER_DESTINATION']);
  });

  it('operator switches off pickup / delivery are written and respected by effectiveOrdering', () => {
    const features = pkg('DASHBOARD_ORDERING');
    const decision = decideOrdering(
      { ...ordering, pickupEnabled: false, deliveryEnabled: true },
      features,
      null,
    );
    expect(decision.switches).toMatchObject({
      pickupEnabled: false,
      deliveryEnabled: true,
    });
    expect(decision.effective).toMatchObject({ pickup: false, delivery: true });
  });
});

describe('assessWith — re-evaluated on read when the package changes', () => {
  const details = (whatsapp: string | null, destination: 'WHATSAPP' | null) => {
    const d = emptyDetails();
    d.restaurant.whatsapp = whatsapp;
    d.operations.ordering.destination = destination;
    return d;
  };
  const config = {
    packageId: 'p',
    trialDays: null,
    demoKind: null,
    demoHours: null,
  };
  const mode: OnboardingModeKey = 'REAL';

  it('shows the same draft differently after the package gains / loses a destination', () => {
    const draft = details(WA, 'WHATSAPP');
    const dashboardOnly = assessWith(
      mode,
      config,
      draft,
      pkg('DASHBOARD_ORDERING'),
    );
    expect(dashboardOnly.view?.ordering.decision?.routing).toBe('DASHBOARD');
    const combined = assessWith(
      mode,
      config,
      draft,
      pkg('DASHBOARD_ORDERING', 'WHATSAPP_ORDERING'),
    );
    expect(combined.view?.ordering.decision?.routing).toBe('WHATSAPP');
    const whatsappOnly = assessWith(
      mode,
      config,
      draft,
      pkg('WHATSAPP_ORDERING'),
    );
    expect(whatsappOnly.view?.ordering.decision?.routing).toBe('WHATSAPP');
  });

  it('an archived / missing package yields no decision and a state the console can explain', () => {
    const archived = assessWith(mode, config, details(WA, null), null);
    expect(archived.view?.ordering).toEqual({
      state: 'PACKAGE_NOT_AVAILABLE',
      decision: null,
    });
    const none = assessWith(
      mode,
      { ...config, packageId: null },
      details(WA, null),
      null,
    );
    expect(none.view?.ordering.state).toBe('PACKAGE_REQUIRED');
    // branch edits are still validated without a package
    const withBranches = details(WA, null);
    withBranches.operations.branches = [branch({ name: null })];
    expect(assessWith(mode, config, withBranches, null).problems).toEqual([
      { code: 'OPS_BRANCH_NAME_INVALID', branch: 'b1' },
    ]);
  });

  it('a DEMO has no operations view and no problems, whatever is stored', () => {
    const d = details(WA, 'WHATSAPP');
    d.operations.branches = [branch({ name: null })];
    expect(assessWith('DEMO', config, d, null)).toEqual({
      view: null,
      problems: [],
    });
  });

  it('exposes the limit and says it is a platform bound', () => {
    expect(
      assessWith(mode, config, emptyDetails(), pkg('DASHBOARD_ORDERING')).view
        ?.limits,
    ).toEqual({
      maxAdditionalBranches: DEFAULT_ADDITIONAL_BRANCH_LIMIT,
      source: 'PLATFORM_CAP',
    });
  });
});
