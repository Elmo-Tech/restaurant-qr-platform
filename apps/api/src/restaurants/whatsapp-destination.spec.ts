import {
  describeBranchWhatsappRouting,
  effectiveWhatsappNumber,
  isTrackableDestination,
  resolveWhatsappDestination,
  sameWhatsappDestination,
  decideDestinationChange,
} from './whatsapp-destination';

const RESTAURANT = '+201000000000';

describe('resolveWhatsappDestination', () => {
  it('uses the Branch number when one exists (override wins)', () => {
    expect(
      resolveWhatsappDestination({
        branchNumber: '+201111111111',
        restaurantNumber: RESTAURANT,
      }),
    ).toEqual({
      ok: true,
      number: '+201111111111',
      source: 'BRANCH',
    });
  });

  it.each([null, undefined, '', '   '])(
    'falls back to the Restaurant number when the Branch number is %p',
    (blank) => {
      expect(
        resolveWhatsappDestination({
          branchNumber: blank,
          restaurantNumber: RESTAURANT,
        }),
      ).toEqual({
        ok: true,
        number: RESTAURANT,
        source: 'RESTAURANT',
      });
    },
  );

  it('normalizes a Branch number with the same rules as the Restaurant contact', () => {
    expect(
      resolveWhatsappDestination({
        branchNumber: '+20 (111) 111-1111',
        restaurantNumber: RESTAURANT,
      }),
    ).toMatchObject({
      ok: true,
      number: '+201111111111',
    });
  });

  it.each(['01111111111', '+12', 'abc'])(
    'refuses an unusable Branch number %p and NEVER silently routes to the Restaurant number',
    (bad) => {
      expect(
        resolveWhatsappDestination({
          branchNumber: bad,
          restaurantNumber: RESTAURANT,
        }),
      ).toEqual({
        ok: false,
        reason: 'INVALID',
        source: 'BRANCH',
      });
    },
  );

  it('is explicit when neither number exists', () => {
    expect(
      resolveWhatsappDestination({
        branchNumber: null,
        restaurantNumber: null,
      }),
    ).toEqual({
      ok: false,
      reason: 'MISSING',
      source: 'RESTAURANT',
    });
    expect(
      resolveWhatsappDestination({ branchNumber: ' ', restaurantNumber: '  ' }),
    ).toMatchObject({
      ok: false,
      reason: 'MISSING',
    });
  });

  it('refuses a Restaurant number that cannot be a wa.me target, but keeps accepting existing stored formats', () => {
    expect(
      resolveWhatsappDestination({
        branchNumber: null,
        restaurantNumber: 'n/a',
      }),
    ).toEqual({
      ok: false,
      reason: 'INVALID',
      source: 'RESTAURANT',
    });
    expect(
      resolveWhatsappDestination({
        branchNumber: null,
        restaurantNumber: '201012345678',
      }),
    ).toMatchObject({
      ok: true,
      number: '201012345678',
    });
  });
});

describe('tracking is separate from routing', () => {
  it('only the Restaurant own (connected) number is trackable, whatever the formatting', () => {
    expect(isTrackableDestination('+201000000000', '+20 100 000 0000')).toBe(
      true,
    );
    expect(isTrackableDestination('201000000000', '+201000000000')).toBe(true);
    expect(isTrackableDestination('+201111111111', RESTAURANT)).toBe(false);
    expect(isTrackableDestination('+201000000000', null)).toBe(false);
  });

  it('describes a Branch override as routed but not tracked', () => {
    expect(
      describeBranchWhatsappRouting({
        branchNumber: '+201111111111',
        restaurantNumber: RESTAURANT,
      }),
    ).toEqual({
      override: '+201111111111',
      restaurantNumber: RESTAURANT,
      effectiveNumber: '+201111111111',
      source: 'BRANCH',
      matchesRestaurantNumber: false,
      tracking: 'NOT_CONNECTED',
    });
  });

  it('describes a Restaurant fallback as eligible for the connected number', () => {
    expect(
      describeBranchWhatsappRouting({
        branchNumber: null,
        restaurantNumber: RESTAURANT,
      }),
    ).toMatchObject({
      source: 'RESTAURANT',
      tracking: 'RESTAURANT_CONNECTION',
    });
  });

  it('an override equal to the Restaurant number still IS the connected number', () => {
    expect(
      describeBranchWhatsappRouting({
        branchNumber: '+201000000000',
        restaurantNumber: RESTAURANT,
      }),
    ).toMatchObject({
      source: 'BRANCH',
      tracking: 'RESTAURANT_CONNECTION',
    });
  });

  it('describes no destination at all', () => {
    expect(
      describeBranchWhatsappRouting({
        branchNumber: null,
        restaurantNumber: null,
      }),
    ).toEqual({
      override: null,
      restaurantNumber: null,
      effectiveNumber: null,
      source: 'NONE',
      matchesRestaurantNumber: false,
      tracking: 'NONE',
    });
  });
});

describe('effective destination comparison (confirmation rule)', () => {
  it('effectiveWhatsappNumber is the resolved number, or null when none is usable', () => {
    expect(
      effectiveWhatsappNumber({
        branchNumber: null,
        restaurantNumber: RESTAURANT,
      }),
    ).toBe(RESTAURANT);
    expect(
      effectiveWhatsappNumber({
        branchNumber: '+201111111111',
        restaurantNumber: RESTAURANT,
      }),
    ).toBe('+201111111111');
    expect(
      effectiveWhatsappNumber({ branchNumber: null, restaurantNumber: null }),
    ).toBeNull();
    expect(
      effectiveWhatsappNumber({
        branchNumber: '01111111111',
        restaurantNumber: RESTAURANT,
      }),
    ).toBeNull();
  });

  it('compares destinations by digits; no destination only equals no destination', () => {
    expect(sameWhatsappDestination('+201000000000', '+20 100 000 0000')).toBe(
      true,
    );
    expect(sameWhatsappDestination('+201000000000', '+201111111111')).toBe(
      false,
    );
    expect(sameWhatsappDestination(null, null)).toBe(true);
    expect(sameWhatsappDestination(null, RESTAURANT)).toBe(false);
    expect(sameWhatsappDestination(RESTAURANT, null)).toBe(false);
  });
});

describe('decideDestinationChange (pair-bound confirmation)', () => {
  const A = '+201000000000';
  const B = '+201111111111';
  const C = '+201222222222';

  it('no change needs nothing, whatever was supplied', () => {
    expect(decideDestinationChange({ current: A, next: '+20 100 000 0000' })).toEqual({ status: 'unchanged' });
    expect(decideDestinationChange({ current: null, next: null })).toEqual({ status: 'unchanged' });
    expect(
      decideDestinationChange({ current: A, next: A, confirmed: { currentNumber: C, nextNumber: B } }),
    ).toEqual({ status: 'unchanged' });
  });

  it('a change is refused without confirmation and carries the authoritative pair', () => {
    expect(decideDestinationChange({ current: A, next: B })).toEqual({
      status: 'confirmation_required',
      current: A,
      next: B,
    });
    expect(decideDestinationChange({ current: A, next: B, confirmed: null })).toMatchObject({
      status: 'confirmation_required',
    });
  });

  it('only the exact current AND next pair confirms (by digits, null is a real side)', () => {
    expect(
      decideDestinationChange({ current: A, next: B, confirmed: { currentNumber: '+20 100 000 0000', nextNumber: B } }),
    ).toEqual({ status: 'confirmed' });
    expect(
      decideDestinationChange({ current: A, next: null, confirmed: { currentNumber: A, nextNumber: null } }),
    ).toEqual({ status: 'confirmed' });
    expect(
      decideDestinationChange({ current: null, next: B, confirmed: { currentNumber: null, nextNumber: B } }),
    ).toEqual({ status: 'confirmed' });
  });

  it('a confirmation whose current OR next differs from the authoritative pair is refused with the fresh pair', () => {
    const cases: [string | null, string | null][] = [
      [C, B], // current changed (concurrent editor / fallback changed)
      [A, C], // next changed
      [null, B],
      [A, null],
    ];
    for (const [currentNumber, nextNumber] of cases) {
      expect(
        decideDestinationChange({ current: A, next: B, confirmed: { currentNumber, nextNumber } }),
      ).toEqual({ status: 'confirmation_required', current: A, next: B });
    }
  });
});
