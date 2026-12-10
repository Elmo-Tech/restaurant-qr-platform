import { Prisma } from '../generated/prisma/client';
import { ALL_FEATURES } from '../entitlements/features';
import { resolveDineInSessionSlot } from '../table-sessions/table-session-ordering';
import { PublicOrdersService } from './public-orders.service';
import { buildWhatsappMessage } from './whatsapp-order-message';

// Table Session logic has its own spec; here only pricing is under test (same approach as the sibling order specs).
// eslint-disable-next-line @typescript-eslint/no-unsafe-return -- the real module's other exports are kept as they are.
jest.mock('../table-sessions/table-session-ordering', () => ({
  ...jest.requireActual('../table-sessions/table-session-ordering'),
  resolveDineInSessionSlot: jest.fn(),
}));
beforeEach(() => {
  (resolveDineInSessionSlot as jest.Mock).mockReset();
  (resolveDineInSessionSlot as jest.Mock).mockResolvedValue({
    tableSessionId: 'session-1',
    roundNumber: 1,
  });
});

/**
 * Guest Menu hotfix -- Backend verification of the customer's video case, through the three authoritative paths
 * that share `priceCart`: the cart QUOTE, the APP order and the WhatsApp (dry-run) order.
 *
 * EGP 260 base price + the add-ons +25, +60, +60 and +80 (a group with maximumSelections = 4, ten options) is
 * EGP 485 at quantity 1, before promotions and fees. The browser shows the same number as a "configured subtotal";
 * these tests prove the Backend never trusts a client price, never counts an add-on twice and prices size-specific
 * add-ons from its own rows. No Backend behaviour is changed by the hotfix: this file only pins it.
 */

interface CreatedData {
  totalAmount: Prisma.Decimal;
  subtotalAmount: Prisma.Decimal;
  discountTotalAmount: Prisma.Decimal;
  items: {
    create: {
      unitPrice: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
      modifiers: { create: { priceAdjustmentSnapshot: Prisma.Decimal }[] };
    }[];
  };
}

const dec = (value: string) => new Prisma.Decimal(value);

const GROUP_ID = 'group-extras';
const EXTRAS = [
  ['mozzarella', '50.00'],
  ['kiri', '25.00'],
  ['oriental', '60.00'],
  ['sausage', '60.00'],
  ['minced', '80.00'],
  ['baladi', '80.00'],
  ['pastrami', '80.00'],
  ['salami', '80.00'],
  ['crispy', '80.00'],
  ['chicken', '80.00'],
] as const;
// +25 (Kiri), +60 (Oriental), +60 (Sausage) and +80 (Chicken, the LAST option): the video's four picks.
const VIDEO_PICKS = ['kiri', 'oriental', 'sausage', 'chicken'];

const extrasGroup = (
  sizeOverrides?: Record<
    string,
    {
      variantId: string;
      enabled: boolean;
      priceAdjustment: Prisma.Decimal | null;
    }[]
  >,
) => ({
  id: GROUP_ID,
  variantId: null,
  minimumSelections: 0,
  maximumSelections: 4,
  displayOrder: 0,
  sizeSettings: [] as unknown[],
  translations: [{ name: 'Extras' }],
  options: EXTRAS.map(([id, price], index) => ({
    id,
    priceAdjustment: dec(price),
    displayOrder: index,
    sizeSettings: sizeOverrides?.[id] ?? [],
    translations: [{ name: id }],
  })),
});

const CORDON = {
  id: 'product-cordon',
  categoryId: 'category-1',
  basePrice: dec('260.00'),
  translations: [{ name: 'Chicken Cordon Bleu' }],
  category: { displayOrder: 0, translations: [{ name: 'Mains' }] },
  variants: [] as unknown[],
  modifierGroups: [extrasGroup()],
};

const TABLE_QR = {
  id: 'qr-table',
  type: 'TABLE' as const,
  status: 'ACTIVE' as const,
  restaurantId: 'restaurant-1',
  branchId: 'branch-1',
  tableId: 'table-1',
  restaurant: {
    status: 'ACTIVE' as const,
    defaultLocale: 'en',
    currencyCode: 'EGP',
    countryCode: 'EG',
  },
  table: { tableNumber: '7', status: 'ACTIVE' as const },
};

const GENERIC_QR_WHATSAPP = {
  id: 'qr-generic',
  type: 'GENERIC' as const,
  status: 'ACTIVE' as const,
  restaurantId: 'restaurant-1',
  branchId: null,
  tableId: null,
  restaurant: {
    name: 'Makkboz',
    status: 'ACTIVE' as const,
    defaultLocale: 'en',
    currencyCode: 'EGP',
    countryCode: 'EG',
    pickupEnabled: true,
    deliveryEnabled: false,
    tableOrderingEnabled: true,
    whatsappOrderingEnabled: true,
    whatsappNumber: '+201012345678',
  },
  table: null,
};

function createdRow(total: string) {
  return {
    id: 'order-1',
    status: 'PENDING' as const,
    currencyCode: 'EGP',
    totalAmount: dec(total),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    type: 'DINE_IN' as const,
    subtotalAmount: dec(total),
    deliveryFeeAmount: dec('0.00'),
    deliveryZoneNameSnapshot: null,
    table: { tableNumber: '7' },
    branch: { name: 'Main Branch' },
    items: [],
  };
}

function setup(
  options: {
    qr?: unknown;
    products?: unknown[];
    promotions?: unknown[];
    promotionsEnabled?: boolean;
  } = {},
) {
  const orderCreate = jest.fn().mockResolvedValue(createdRow('485.00'));
  const tx = {
    menu: { findFirst: jest.fn().mockResolvedValue({ id: 'menu-1' }) },
    product: {
      findMany: jest.fn().mockResolvedValue(options.products ?? [CORDON]),
    },
    promotion: {
      findMany: jest.fn().mockResolvedValue(options.promotions ?? []),
    },
    order: { create: orderCreate },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Main Branch',
        whatsappNumber: null,
        translations: [],
      }),
    },
    restaurant: {
      findUnique: jest.fn().mockResolvedValue({
        whatsappOrderingEnabled: true,
        whatsappNumber: '+201012345678',
      }),
    },
  };
  const prisma = {
    qrCode: { findUnique: jest.fn().mockResolvedValue(options.qr ?? TABLE_QR) },
    order: { findFirst: jest.fn().mockResolvedValue(null) },
    branch: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'branch-1', timezone: 'UTC' }]),
      findFirst: jest.fn().mockResolvedValue({
        hoursMode: 'ALWAYS_OPEN',
        temporarilyClosed: false,
        openingHours: [],
      }),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      Promise.resolve(callback(tx)),
    ),
  };
  const entitlements = {
    forRestaurant: () =>
      Promise.resolve({
        ...ALL_FEATURES,
        PROMOTIONS: options.promotionsEnabled ?? false,
      }),
  };
  return {
    service: new PublicOrdersService(prisma as never, entitlements as never),
    orderCreate,
    tx,
  };
}

const line = (overrides: Record<string, unknown> = {}) => ({
  productId: CORDON.id,
  quantity: 1,
  modifierOptionIds: VIDEO_PICKS,
  ...overrides,
});

describe('the video case: EGP 260 + 25 + 60 + 60 + 80', () => {
  describe('cart quote', () => {
    it('is EGP 485 at quantity 1, with the base price and each add-on separate (no double counting)', async () => {
      const { service } = setup();
      const result = await service.quote({
        publicCode: 'code',
        items: [line()],
      });
      expect(result).toMatchObject({
        outcome: 'publicQuote',
        data: {
          subtotal: '485.00',
          discountTotal: '0.00',
          deliveryFee: '0.00',
          total: '485.00',
          items: [
            {
              unitPrice: '260.00',
              quantity: 1,
              discountAmount: '0.00',
              lineTotal: '485.00',
              modifiers: [
                { optionName: 'kiri', priceAdjustment: '25.00' },
                { optionName: 'oriental', priceAdjustment: '60.00' },
                { optionName: 'sausage', priceAdjustment: '60.00' },
                { optionName: 'chicken', priceAdjustment: '80.00' },
              ],
            },
          ],
        },
      });
    });

    it('multiplies the whole configured unit by the quantity exactly', async () => {
      const { service } = setup();
      for (const [quantity, total] of [
        [2, '970.00'],
        [3, '1455.00'],
        [99, '48015.00'],
      ] as const) {
        const result = await service.quote({
          publicCode: 'code',
          items: [line({ quantity })],
        });
        expect(result).toMatchObject({
          data: { total, items: [{ lineTotal: total }] },
        });
      }
    });

    it('selecting fewer add-ons lowers the quote: 3 picks = 405, none = 260', async () => {
      const { service } = setup();
      expect(
        await service.quote({
          publicCode: 'code',
          items: [line({ modifierOptionIds: VIDEO_PICKS.slice(0, 3) })],
        }),
      ).toMatchObject({ data: { total: '405.00' } });
      expect(
        await service.quote({
          publicCode: 'code',
          items: [line({ modifierOptionIds: [] })],
        }),
      ).toMatchObject({ data: { total: '260.00' } });
    });

    it('never trusts client-supplied prices: extra price fields on the line or request change nothing', async () => {
      const { service } = setup();
      const tampered = {
        publicCode: 'code',
        total: '1.00',
        subtotal: '1.00',
        unitPrice: '1.00',
        expectedTotal: '1.00',
        items: [
          line({
            unitPrice: '1.00',
            lineTotal: '1.00',
            price: '1.00',
            priceAdjustment: '0.00',
            modifiers: [{ priceAdjustment: '0.00' }],
          }),
        ],
      };
      expect(await service.quote(tampered as never)).toMatchObject({
        data: {
          total: '485.00',
          items: [{ unitPrice: '260.00', lineTotal: '485.00' }],
        },
      });
    });

    it('the maximum of 4 is enforced here too: a fifth add-on refuses the whole cart', async () => {
      const { service } = setup();
      const result = await service.quote({
        publicCode: 'code',
        items: [line({ modifierOptionIds: [...VIDEO_PICKS, 'mozzarella'] })],
      });
      expect(result).toEqual({ outcome: 'itemsUnavailable' });
    });

    it('promotion-aware: a CATEGORY 10% promotion discounts the 260 base only, never the paid add-ons (485 - 26 = 459)', async () => {
      const promotion = {
        id: 'promotion-1',
        internalName: 'Internal',
        scope: 'CATEGORY',
        discountType: 'PERCENTAGE',
        value: dec('10'),
        status: 'ACTIVE',
        priority: 100,
        startsOn: null,
        endsOn: null,
        minimumSubtotal: null,
        minimumQuantity: null,
        quantityBasis: null,
        translations: [{ locale: 'en', title: 'Mains -10%' }],
        categories: [{ categoryId: 'category-1' }],
        branches: [],
        menus: [],
        products: [],
        deliveryZones: [],
      };
      const { service } = setup({
        promotions: [promotion],
        promotionsEnabled: true,
      });
      const result = await service.quote({
        publicCode: 'code',
        items: [line()],
      });
      expect(result).toMatchObject({
        outcome: 'publicQuote',
        data: {
          subtotal: '459.00',
          discountTotal: '26.00',
          total: '459.00',
          promotions: [{ scope: 'CATEGORY', amount: '26.00' }],
          items: [{ unitPrice: '260.00', promotionDiscount: '26.00' }],
        },
      });
    });
  });

  describe('size-specific add-ons', () => {
    // Large: base 320; Kiri is +25 normally but +40 on Large; Chicken is off on Large; Sausage stays +60.
    const sized = {
      ...CORDON,
      variants: [
        {
          id: 'size-small',
          price: dec('200.00'),
          discountApplies: true,
          translations: [{ name: 'Small' }],
        },
        {
          id: 'size-large',
          price: dec('320.00'),
          discountApplies: true,
          translations: [{ name: 'Large' }],
        },
      ],
      modifierGroups: [
        extrasGroup({
          kiri: [
            {
              variantId: 'size-large',
              enabled: true,
              priceAdjustment: dec('40.00'),
            },
            {
              variantId: 'size-small',
              enabled: true,
              priceAdjustment: dec('10.00'),
            },
          ],
          chicken: [
            { variantId: 'size-large', enabled: false, priceAdjustment: null },
          ],
        }),
      ],
    };

    it('prices the chosen size and its own add-on prices from the Backend rows', async () => {
      const { service } = setup({ products: [sized] });
      const large = await service.quote({
        publicCode: 'code',
        items: [
          line({
            variantId: 'size-large',
            modifierOptionIds: ['kiri', 'oriental', 'sausage'],
          }),
        ],
      });
      // 320 + 40 + 60 + 60 = 480
      expect(large).toMatchObject({
        data: {
          total: '480.00',
          items: [{ unitPrice: '320.00', variantName: 'Large' }],
        },
      });
      const small = await service.quote({
        publicCode: 'code',
        items: [
          line({
            variantId: 'size-small',
            quantity: 2,
            modifierOptionIds: ['kiri', 'chicken'],
          }),
        ],
      });
      // (200 + 10 + 80) * 2 = 580
      expect(small).toMatchObject({ data: { total: '580.00' } });
    });

    it('an add-on switched off for the chosen size is refused, whatever the client displayed', async () => {
      const { service } = setup({ products: [sized] });
      const result = await service.quote({
        publicCode: 'code',
        items: [
          line({
            variantId: 'size-large',
            modifierOptionIds: ['kiri', 'chicken'],
          }),
        ],
      });
      expect(result).toEqual({ outcome: 'itemsUnavailable' });
    });
  });

  describe('APP order', () => {
    it('stores unitPrice 260 (never inflated), four add-on snapshots and a 485 line and order total', async () => {
      const { service, orderCreate } = setup();
      const result = await service.createOrder({
        publicCode: 'code',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
        items: [line()],
        expectedTotal: '485.00',
      });
      expect(result.outcome).toBe('created');
      const createArgs = (orderCreate.mock.calls as unknown[][])[0][0] as {
        data: CreatedData;
      };
      const data = createArgs.data;
      const [item] = data.items.create;
      expect(item.unitPrice.toFixed(2)).toBe('260.00');
      expect(item.lineTotal.toFixed(2)).toBe('485.00');
      expect(
        item.modifiers.create.map((row) =>
          row.priceAdjustmentSnapshot.toFixed(2),
        ),
      ).toEqual(['25.00', '60.00', '60.00', '80.00']);
      expect(data.subtotalAmount.toFixed(2)).toBe('485.00');
      expect(data.totalAmount.toFixed(2)).toBe('485.00');
      expect(data.discountTotalAmount.toFixed(2)).toBe('0.00');
    });

    it('a client expecting the pre-add-on 260 is told the real total (485) and nothing is created', async () => {
      const { service, orderCreate } = setup();
      const result = await service.createOrder({
        publicCode: 'code',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
        items: [line()],
        expectedTotal: '260.00',
      });
      expect(result).toMatchObject({
        outcome: 'priceChanged',
        pricing: { total: '485.00' },
      });
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });

  describe('WhatsApp order', () => {
    it('prices the same 485 on the dry run and prints it once in the message, with every add-on listed', async () => {
      const { service, orderCreate } = setup({ qr: GENERIC_QR_WHATSAPP });
      const result = await service.createOrder({
        publicCode: 'code',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
        items: [line()],
        channel: 'WHATSAPP',
        dryRun: true,
        customerName: 'Mona Hassan',
        customerPhone: '01012345678',
        // Prices a client might send are ignored entirely.
        ...({ total: '1.00', unitPrice: '1.00' } as object),
      });
      expect(result.outcome).toBe('quoted');
      if (result.outcome !== 'quoted') throw new Error('not quoted');
      expect(orderCreate).not.toHaveBeenCalled();
      expect(result.quote.total).toBe('485.00');
      expect(result.quote.items[0]).toMatchObject({
        unitPrice: '260.00',
        lineTotal: '485.00',
        quantity: 1,
      });
      const message = buildWhatsappMessage(result.quote);
      expect(message).toContain('485');
      for (const name of ['kiri', 'oriental', 'sausage', 'chicken'])
        expect(message).toContain(name);
      // 485 is the line and the total; a doubled add-on would show 710 (260 + 450) or 970 here.
      expect(message).not.toMatch(/\b(710|970)\b/);
    });
  });
});
