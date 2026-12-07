/* eslint-disable @typescript-eslint/no-unsafe-member-access --
 * supertest exposes `response.body` as `any`; the assertions below read the JSON
 * envelope directly, exactly like the other HTTP e2e specs in this folder. */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PasswordHasherService } from './../src/auth/password/password-hasher.service';
import type { StarterRoleKind } from './../src/auth/permission/role-permissions';
import { validationExceptionFactory } from './../src/common/http/validation-exception.factory';
import { PrismaService } from './../src/database/prisma.service';
import { ensureStarterRole } from './fixtures/ensure-starter-role';

/**
 * Branch-level WhatsApp routing with Restaurant fallback, against REAL PostgreSQL through the real
 * Nest app: the additive nullable column, the Staff Branch settings contract (set / normalize /
 * reset / permissions / tenancy), and what `POST /whatsapp-order` routes to for Pickup and
 * Delivery. Routing is asserted separately from tracking: a Branch number is never tracked, and
 * no WhatsappConnection / receipt row is ever created by routing.
 *
 * Isolation: see `support/sandbox-guard.ts`; without TABLE_SESSION_IT_DATABASE_URL the whole
 * suite is skipped.
 */

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const PASSWORD = 'correct horse battery staple';

const RESTAURANT_NUMBER = '+201012345678';
const BRANCH_A_NUMBER = '+201199999999';
const BRANCH_B_NUMBER = '+966501234567';

interface Staff {
  email: string;
  cookie?: string;
}

interface BranchWorld {
  id: string;
  zoneId: string;
}

interface BranchRow {
  id: string;
  whatsappNumber: string | null;
  whatsappRouting: {
    override: string | null;
    restaurantNumber: string | null;
    effectiveNumber: string | null;
    source: string;
    tracking: string;
  };
}

interface World {
  restaurantId: string;
  a: BranchWorld;
  b: BranchWorld;
  genericQr: string;
  tableQr: string;
  productId: string;
}

describeSandbox('Branch WhatsApp routing (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let hasher: PasswordHasherService;
  let origin = 'http://localhost:3000';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        exceptionFactory: validationExceptionFactory,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    try {
      await assertSandboxIdentity(prisma);
    } catch (error) {
      await app.close();
      throw error;
    }
    hasher = app.get(PasswordHasherService);
    origin = process.env.CORS_ORIGIN ?? origin;
  });

  afterAll(async () => {
    await app?.close();
  });

  // ---------------------------------------------------------------- fixtures

  async function seedWorld(
    label: string,
    options: { whatsapp?: boolean; restaurantNumber?: string | null } = {},
  ): Promise<World> {
    const whatsapp = options.whatsapp ?? true;
    const restaurantNumber =
      options.restaurantNumber === undefined
        ? RESTAURANT_NUMBER
        : options.restaurantNumber;
    const restaurant = await prisma.restaurant.create({
      data: {
        publicId: `it-rest-${randomUUID()}`,
        name: `IT ${label}`,
        status: 'ACTIVE',
        defaultLocale: 'en',
        currencyCode: 'EGP',
        whatsappNumber: restaurantNumber,
        whatsappOrderingEnabled: whatsapp,
        locales: { create: [{ locale: 'en', isActive: true }] },
      },
    });
    const branches: BranchWorld[] = [];
    for (const suffix of ['A', 'B']) {
      const branch = await prisma.branch.create({
        data: {
          publicId: `branch-${randomUUID()}`,
          restaurantId: restaurant.id,
          name: `IT Branch ${suffix} ${label}`,
          status: 'ACTIVE',
          timezone: 'Etc/GMT-2',
        },
      });
      const zone = await prisma.deliveryZone.create({
        data: {
          restaurantId: restaurant.id,
          branchId: branch.id,
          name: `Zone ${suffix}`,
          deliveryFee: '10.00',
          minimumOrder: '0.00',
          status: 'ACTIVE',
          displayOrder: 0,
        },
      });
      branches.push({ id: branch.id, zoneId: zone.id });
    }
    const table = await prisma.table.create({
      data: {
        restaurantId: restaurant.id,
        branchId: branches[0].id,
        tableNumber: `T-${randomUUID().slice(0, 6)}`,
        status: 'ACTIVE',
      },
    });
    const generic = await prisma.qrCode.create({
      data: {
        publicCode: `it-gqr-${randomUUID()}`,
        restaurantId: restaurant.id,
        type: 'GENERIC',
        status: 'ACTIVE',
      },
    });
    const tableQr = await prisma.qrCode.create({
      data: {
        publicCode: `it-tqr-${randomUUID()}`,
        restaurantId: restaurant.id,
        branchId: branches[0].id,
        tableId: table.id,
        type: 'TABLE',
        status: 'ACTIVE',
      },
    });
    const menu = await prisma.menu.create({
      data: {
        restaurantId: restaurant.id,
        nameInternal: 'IT menu',
        status: 'ACTIVE',
        displayOrder: 0,
        isPrimary: true,
        translations: { create: { locale: 'en', name: 'IT Menu' } },
      },
    });
    const category = await prisma.category.create({
      data: {
        restaurantId: restaurant.id,
        menuId: menu.id,
        status: 'ACTIVE',
        displayOrder: 0,
        translations: { create: { locale: 'en', name: 'IT Mains' } },
      },
    });
    const product = await prisma.product.create({
      data: {
        publicId: `product-${randomUUID()}`,
        restaurantId: restaurant.id,
        categoryId: category.id,
        status: 'ACTIVE',
        availability: 'AVAILABLE',
        basePrice: '50.00',
        displayOrder: 0,
        allowCustomerNotes: false,
        featured: false,
        translations: { create: { locale: 'en', name: 'IT Burger' } },
      },
    });
    return {
      restaurantId: restaurant.id,
      a: branches[0],
      b: branches[1],
      genericQr: generic.publicCode,
      tableQr: tableQr.publicCode,
      productId: product.id,
    };
  }

  async function addStaff(
    restaurantId: string,
    kind: StarterRoleKind,
    options: { allBranches?: boolean; branchIds?: string[] } = {},
  ): Promise<Staff> {
    const email = `it-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        emailNormalized: email,
        passwordHash: await hasher.hashPassword(PASSWORD),
        status: 'ACTIVE',
      },
    });
    const role = await ensureStarterRole(prisma, restaurantId, kind);
    const membership = await prisma.restaurantMembership.create({
      data: {
        restaurantId,
        userId: user.id,
        role: kind,
        roleId: role.id,
        status: 'ACTIVE',
        allBranches: options.allBranches ?? true,
      },
    });
    for (const branchId of options.branchIds ?? []) {
      await prisma.restaurantMembershipBranch.create({
        data: { restaurantMembershipId: membership.id, branchId },
      });
    }
    return { email };
  }

  async function login(staff: Staff): Promise<string> {
    if (staff.cookie) return staff.cookie;
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: staff.email, password: PASSWORD })
      .expect(200);
    const setCookie = response.headers['set-cookie'] as unknown as string[];
    const pair = setCookie.find((c) => c.startsWith('restaurant_session='));
    if (!pair) throw new Error('missing session cookie');
    staff.cookie = pair.split(';')[0];
    return staff.cookie;
  }

  const branchPath = (restaurantId: string, branchId?: string) =>
    `/api/v1/restaurants/${restaurantId}/branches${branchId ? `/${branchId}` : ''}`;

  /**
   * `confirm` (default true) adds the explicit DEC-078 destination confirmation to any request that
   * carries `whatsappNumber`, so fixtures can set numbers; the confirmation tests pass `confirm: false`.
   */
  async function patchBranch(
    staff: Staff,
    restaurantId: string,
    branchId: string,
    body: Record<string, unknown>,
    { confirm = true }: { confirm?: boolean } = {},
  ) {
    const payload =
      confirm &&
      'whatsappNumber' in body &&
      !('confirmWhatsappDestinationChange' in body)
        ? { ...body, confirmWhatsappDestinationChange: true }
        : body;
    return request(app.getHttpServer())
      .patch(branchPath(restaurantId, branchId))
      .set('Cookie', await login(staff))
      .set('Origin', origin)
      .send(payload);
  }

  async function listBranches(staff: Staff, restaurantId: string) {
    return request(app.getHttpServer())
      .get(branchPath(restaurantId))
      .set('Cookie', await login(staff));
  }

  const rows = (response: { body: unknown }) =>
    (response.body as { data: BranchRow[] }).data;

  const whatsappOrder = (qr: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/api/v1/public/qr/${qr}/whatsapp-order`)
      .send({ clientRequestId: randomUUID(), ...body });

  const appOrder = (qr: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/api/v1/public/qr/${qr}/orders`)
      .send({ clientRequestId: randomUUID(), ...body });

  const pickup = (
    world: World,
    branchId: string,
    extra: Record<string, unknown> = {},
  ) => ({
    items: [{ productId: world.productId, quantity: 2 }],
    fulfillment: 'PICKUP',
    branchId,
    customerName: 'Mona Hassan',
    customerPhone: '01012345678',
    ...extra,
  });

  const delivery = (
    world: World,
    branch: BranchWorld,
    extra: Record<string, unknown> = {},
  ) => ({
    items: [{ productId: world.productId, quantity: 1 }],
    fulfillment: 'DELIVERY',
    branchId: branch.id,
    customerName: 'Mona',
    customerPhone: '01012345678',
    deliveryAddress: '1 Nile St',
    deliveryZoneId: branch.zoneId,
    ...extra,
  });

  /** The number the wa.me link opens a chat with. */
  const waTarget = (response: { body: unknown }) => {
    const { data } = response.body as { data: { whatsappUrl: string } };
    const url = new URL(data.whatsappUrl);
    return url.origin + url.pathname;
  };

  const noStoredOrderOrTracking = async (world: World) => {
    expect(
      await prisma.order.count({ where: { restaurantId: world.restaurantId } }),
    ).toBe(0);
    expect(
      await prisma.whatsappOrderReceipt.count({
        where: { restaurantId: world.restaurantId },
      }),
    ).toBe(0);
    expect(
      await prisma.whatsappConnection.count({
        where: { restaurantId: world.restaurantId },
      }),
    ).toBe(0);
  };

  // ================================================================== tests

  it('adds a nullable column: existing Branches stay NULL and the database refuses a malformed number', async () => {
    const world = await seedWorld('wa-column');
    const rows = await prisma.$queryRaw<{ whatsapp_number: string | null }[]>`
      SELECT whatsapp_number FROM branches WHERE id = ${world.a.id}::uuid`;
    expect(rows[0].whatsapp_number).toBeNull();
    const column = await prisma.$queryRaw<
      { is_nullable: string; column_default: string | null }[]
    >`
      SELECT is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'branches' AND column_name = 'whatsapp_number'`;
    expect(column).toEqual([{ is_nullable: 'YES', column_default: null }]);

    await expect(
      prisma.branch.update({
        where: { id: world.a.id },
        data: { whatsappNumber: '01012345678' },
      }),
    ).rejects.toThrow();
    await prisma.branch.update({
      where: { id: world.a.id },
      data: { whatsappNumber: '+201012345678' },
    });
    await prisma.branch.update({
      where: { id: world.a.id },
      data: { whatsappNumber: null },
    });
  });

  it('Branch settings: set (normalized), effective number visible, invalid refused, reset to the Restaurant number', async () => {
    const world = await seedWorld('wa-settings');
    const owner = await addStaff(world.restaurantId, 'OWNER');

    const before = await listBranches(owner, world.restaurantId);
    expect(before.status).toBe(200);
    for (const row of before.body.data) {
      expect(row.whatsappNumber).toBeNull();
      expect(row.whatsappRouting).toEqual({
        override: null,
        restaurantNumber: RESTAURANT_NUMBER,
        effectiveNumber: RESTAURANT_NUMBER,
        source: 'RESTAURANT',
        matchesRestaurantNumber: true,
        tracking: 'RESTAURANT_CONNECTION',
      });
    }

    const set = await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: '+20 (119) 999-9999',
    });
    expect(set.status).toBe(200);
    expect(set.body.data.whatsappNumber).toBe(BRANCH_A_NUMBER);
    expect(set.body.data.whatsappRouting).toEqual({
      override: BRANCH_A_NUMBER,
      restaurantNumber: RESTAURANT_NUMBER,
      effectiveNumber: BRANCH_A_NUMBER,
      source: 'BRANCH',
      matchesRestaurantNumber: false,
      tracking: 'NOT_CONNECTED',
    });

    // The other Branch is untouched, and a PATCH that omits the field keeps the override.
    const rename = await patchBranch(owner, world.restaurantId, world.a.id, {
      phone: '16512',
    });
    expect(rename.body.data.whatsappNumber).toBe(BRANCH_A_NUMBER);
    const listed = await listBranches(owner, world.restaurantId);
    const byId = new Map(rows(listed).map((row) => [row.id, row] as const));
    expect(byId.get(world.a.id)?.whatsappRouting.source).toBe('BRANCH');
    expect(byId.get(world.b.id)?.whatsappRouting.source).toBe('RESTAURANT');

    for (const bad of [
      '01012345678',
      '+12',
      'not a number',
      '+1234567890123456',
    ]) {
      const refused = await patchBranch(owner, world.restaurantId, world.a.id, {
        whatsappNumber: bad,
      });
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('VALIDATION_ERROR');
      expect(refused.body.error.details.fields).toEqual([
        { field: 'whatsappNumber', code: 'INVALID_PHONE' },
      ]);
    }
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.a.id } }))
        .whatsappNumber,
    ).toBe(BRANCH_A_NUMBER);

    // Reset: explicit null and an empty string both clear the override.
    const reset = await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: null,
    });
    expect(reset.status).toBe(200);
    expect(reset.body.data.whatsappNumber).toBeNull();
    expect(reset.body.data.whatsappRouting.effectiveNumber).toBe(
      RESTAURANT_NUMBER,
    );
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });
    const blank = await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: '  ',
    });
    expect(blank.body.data.whatsappNumber).toBeNull();

    // Create takes the same field; a new Branch starts inactive.
    const created = await request(app.getHttpServer())
      .post(branchPath(world.restaurantId))
      .set('Cookie', await login(owner))
      .set('Origin', origin)
      .send({
        name: 'New',
        timezone: 'Africa/Cairo',
        whatsappNumber: BRANCH_B_NUMBER,
        confirmWhatsappDestinationChange: true,
      });
    expect(created.status).toBe(201);
    expect(created.body.data.whatsappRouting.source).toBe('BRANCH');
    expect(created.body.data.status).toBe('INACTIVE');
  });

  it('keeps Branch permissions and Tenancy: only authorized Staff may change it, never another Tenant', async () => {
    const world = await seedWorld('wa-tenancy-a');
    const other = await seedWorld('wa-tenancy-b');
    await prisma.branch.update({
      where: { id: other.a.id },
      data: { whatsappNumber: BRANCH_B_NUMBER },
    });
    const manager = await addStaff(world.restaurantId, 'MANAGER', {
      allBranches: false,
      branchIds: [world.a.id],
    });
    const cashier = await addStaff(world.restaurantId, 'CASHIER');
    const outsider = await addStaff(other.restaurantId, 'OWNER');

    await prisma.branch.update({
      where: { id: world.a.id },
      data: { whatsappNumber: BRANCH_A_NUMBER },
    });
    // DEC-078: a Branch-scoped manager keeps editing their own Branch's other fields...
    const otherFields = await patchBranch(
      manager,
      world.restaurantId,
      world.a.id,
      {
        phone: '16512',
        address: '7 Nile Street',
      },
    );
    expect(otherFields.status).toBe(200);
    expect(otherFields.body.data).toMatchObject({
      phone: '16512',
      address: '7 Nile Street',
      whatsappNumber: BRANCH_A_NUMBER,
    });
    // ...but can never choose the WhatsApp destination: not a new number, not a reset, not even the
    // number it already has, not with the confirmation flag. Nothing changes.
    for (const body of [
      { whatsappNumber: BRANCH_B_NUMBER },
      { whatsappNumber: null },
      { whatsappNumber: BRANCH_A_NUMBER },
      { confirmWhatsappDestinationChange: true },
    ]) {
      const refused = await patchBranch(
        manager,
        world.restaurantId,
        world.a.id,
        body,
      );
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('PERMISSION_DENIED');
    }
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.a.id } }))
        .whatsappNumber,
    ).toBe(BRANCH_A_NUMBER);
    // An all-Branches manager can (with confirmation).
    const wide = await addStaff(world.restaurantId, 'MANAGER');
    const wideSet = await patchBranch(wide, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_B_NUMBER,
    });
    expect(wideSet.status).toBe(200);
    await prisma.branch.update({
      where: { id: world.a.id },
      data: { whatsappNumber: BRANCH_A_NUMBER },
    });
    const foreignBranch = await patchBranch(
      manager,
      world.restaurantId,
      world.b.id,
      {
        whatsappNumber: BRANCH_A_NUMBER,
      },
    );
    expect([403, 404]).toContain(foreignBranch.status);
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.b.id } }))
        .whatsappNumber,
    ).toBeNull();

    // Without branches.manage: refused (and still visible read-only).
    expect(
      (
        await patchBranch(cashier, world.restaurantId, world.a.id, {
          whatsappNumber: null,
        })
      ).status,
    ).toBe(403);
    expect((await listBranches(cashier, world.restaurantId)).status).toBe(200);

    // Another Tenant's Owner can neither change nor read this Restaurant's Branch numbers.
    const cross = await patchBranch(outsider, world.restaurantId, world.a.id, {
      whatsappNumber: null,
    });
    expect([403, 404]).toContain(cross.status);
    expect((await listBranches(outsider, world.restaurantId)).status).not.toBe(
      200,
    );
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.a.id } }))
        .whatsappNumber,
    ).toBe(BRANCH_A_NUMBER);
    // ...and a foreign Branch id inside one's OWN restaurant route resolves to nothing.
    const mismatch = await patchBranch(
      outsider,
      other.restaurantId,
      world.a.id,
      { whatsappNumber: null },
    );
    expect([403, 404]).toContain(mismatch.status);
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.a.id } }))
        .whatsappNumber,
    ).toBe(BRANCH_A_NUMBER);
    // The branch-scoped manager's list shows only their assigned Branch.
    const scoped = await listBranches(manager, world.restaurantId);
    expect(rows(scoped).map((row) => row.id)).toEqual([world.a.id]);
  });

  it('routes Pickup and Delivery to the selected Branch number, falls back to the Restaurant number, and resets', async () => {
    const world = await seedWorld('wa-route');
    const owner = await addStaff(world.restaurantId, 'OWNER');
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });

    // Branch A has an override: Pickup and Delivery both go to it, with the Backend's own pricing.
    const pickupA = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(pickupA.status).toBe(200);
    expect(waTarget(pickupA)).toBe('https://wa.me/201199999999');
    expect(pickupA.body.data.total).toBe('100.00');
    expect(pickupA.body.data.message).toContain('IT Branch A');
    expect(pickupA.body.data.routing).toEqual({
      source: 'BRANCH',
      tracking: 'NOT_VERIFIABLE',
      trackingReason: 'DESTINATION_NOT_CONNECTED',
    });
    const deliveryA = await whatsappOrder(
      world.genericQr,
      delivery(world, world.a),
    );
    expect(deliveryA.status).toBe(200);
    expect(waTarget(deliveryA)).toBe('https://wa.me/201199999999');
    expect(deliveryA.body.data.total).toBe('60.00');

    // Branch B has none: the Restaurant number, same prices.
    const pickupB = await whatsappOrder(
      world.genericQr,
      pickup(world, world.b.id),
    );
    expect(waTarget(pickupB)).toBe('https://wa.me/201012345678');
    expect(pickupB.body.data.total).toBe('100.00');
    expect(pickupB.body.data.routing.source).toBe('RESTAURANT');
    expect(
      waTarget(await whatsappOrder(world.genericQr, delivery(world, world.b))),
    ).toBe('https://wa.me/201012345678');

    // Both Branches differ: each order follows ITS OWN Branch, never the last edited one.
    await patchBranch(owner, world.restaurantId, world.b.id, {
      whatsappNumber: BRANCH_B_NUMBER,
    });
    expect(
      waTarget(await whatsappOrder(world.genericQr, pickup(world, world.a.id))),
    ).toBe('https://wa.me/201199999999');
    expect(
      waTarget(await whatsappOrder(world.genericQr, pickup(world, world.b.id))),
    ).toBe('https://wa.me/966501234567');

    // Reset: Branch A goes back to the Restaurant number.
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: null,
    });
    expect(
      waTarget(await whatsappOrder(world.genericQr, pickup(world, world.a.id))),
    ).toBe('https://wa.me/201012345678');

    // The destination never comes from the client: a body-supplied number is ignored.
    const spoof = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id, {
        whatsappNumber: '+201555555555',
        restaurantId: randomUUID(),
      }),
    );
    expect(waTarget(spoof)).toBe('https://wa.me/201012345678');

    // Routing alone stores nothing and creates no connection or receipt.
    await noStoredOrderOrTracking(world);
  });

  it('never routes to an inactive, unknown or foreign Branch', async () => {
    const world = await seedWorld('wa-inactive');
    const other = await seedWorld('wa-inactive-other');
    const owner = await addStaff(world.restaurantId, 'OWNER');
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });
    await prisma.branch.update({
      where: { id: other.a.id },
      data: { whatsappNumber: BRANCH_B_NUMBER },
    });

    await request(app.getHttpServer())
      .post(`${branchPath(world.restaurantId, world.a.id)}/deactivate`)
      .set('Cookie', await login(owner))
      .set('Origin', origin)
      .expect(200);

    const inactive = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(inactive.status).toBe(400);
    expect(inactive.body.error.code).toBe('PICKUP_BRANCH_INVALID');
    expect(JSON.stringify(inactive.body)).not.toContain('1199999999');
    const inactiveDelivery = await whatsappOrder(
      world.genericQr,
      delivery(world, world.a),
    );
    expect(inactiveDelivery.status).toBe(400);

    // A Branch of ANOTHER Restaurant (with its own override) is not selectable through this QR.
    const foreign = await whatsappOrder(
      world.genericQr,
      pickup(world, other.a.id),
    );
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.code).toBe('PICKUP_BRANCH_INVALID');
    const unknown = await whatsappOrder(
      world.genericQr,
      pickup(world, randomUUID()),
    );
    expect(unknown.status).toBe(400);
    expect(JSON.stringify(foreign.body)).not.toContain('966501234567');

    // The remaining active Branch still works and still uses the Restaurant number.
    const ok = await whatsappOrder(world.genericQr, pickup(world, world.b.id));
    expect(waTarget(ok)).toBe('https://wa.me/201012345678');

    // Reactivating brings the override back.
    await request(app.getHttpServer())
      .post(`${branchPath(world.restaurantId, world.a.id)}/activate`)
      .set('Cookie', await login(owner))
      .set('Origin', origin)
      .expect(200);
    expect(
      waTarget(
        await whatsappOrder(world.genericQr, pickup(world, world.a.id)),
      ).endsWith('201199999999'),
    ).toBe(true);
    await noStoredOrderOrTracking(world);
  });

  it('handles a missing or unusable destination explicitly and sends nothing', async () => {
    // Restaurant number unusable (legacy / corrupt value): explicit, not a broken wa.me link.
    const world = await seedWorld('wa-missing');
    await prisma.restaurant.update({
      where: { id: world.restaurantId },
      data: { whatsappNumber: 'n/a' },
    });
    const unusable = await whatsappOrder(
      world.genericQr,
      pickup(world, world.b.id),
    );
    expect(unusable.status).toBe(409);
    expect(unusable.body.error).toMatchObject({
      code: 'WHATSAPP_DESTINATION_UNAVAILABLE',
      details: { reason: 'INVALID', source: 'RESTAURANT' },
    });
    expect(unusable.body.data).toBeUndefined();

    // ...while a Branch with its own valid number still works (it needs no Restaurant number).
    await prisma.branch.update({
      where: { id: world.a.id },
      data: { whatsappNumber: BRANCH_A_NUMBER },
    });
    const viaBranch = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(viaBranch.status).toBe(200);
    expect(waTarget(viaBranch)).toBe('https://wa.me/201199999999');

    // No Restaurant number at all: WhatsApp ordering is switched off (existing contract), explicitly refused.
    await prisma.restaurant.update({
      where: { id: world.restaurantId },
      data: { whatsappNumber: null },
    });
    const none = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('WHATSAPP_ORDERING_UNAVAILABLE');
    const owner = await addStaff(world.restaurantId, 'OWNER');
    const list = await listBranches(owner, world.restaurantId);
    const rowA = rows(list).find((row) => row.id === world.a.id);
    const rowB = rows(list).find((row) => row.id === world.b.id);
    expect(rowA?.whatsappRouting.source).toBe('BRANCH');
    expect(rowB?.whatsappRouting).toMatchObject({
      source: 'NONE',
      effectiveNumber: null,
      tracking: 'NONE',
    });
    await noStoredOrderOrTracking(world);
  });

  it('preserves APP ordering, pricing and the Restaurant switches when a Branch has an override', async () => {
    const world = await seedWorld('wa-app', { whatsapp: false });
    const owner = await addStaff(world.restaurantId, 'OWNER');
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });

    // WhatsApp ordering is OFF: an override changes nothing; the app takes the order as always.
    const refusedWa = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(refusedWa.status).toBe(409);
    expect(refusedWa.body.error.code).toBe('WHATSAPP_ORDERING_UNAVAILABLE');
    const created = await appOrder(world.genericQr, pickup(world, world.a.id));
    expect(created.status).toBe(201);
    expect(
      created.body.data.totalAmount ?? created.body.data.total,
    ).toBeDefined();
    const menu = await request(app.getHttpServer()).get(
      `/api/v1/public/qr/${world.genericQr}/menu`,
    );
    expect(menu.body.data.context.ordering).toEqual({
      pickup: true,
      delivery: true,
      whatsapp: false,
    });
    expect(JSON.stringify(menu.body)).not.toContain('1199999999');

    // WhatsApp ordering ON: the app still refuses Pickup / Delivery; Table QR ordering is untouched.
    await prisma.restaurant.update({
      where: { id: world.restaurantId },
      data: {
        whatsappOrderingEnabled: true,
        whatsappNumber: RESTAURANT_NUMBER,
      },
    });
    const onlyWa = await appOrder(world.genericQr, pickup(world, world.a.id));
    expect(onlyWa.status).toBe(409);
    expect(onlyWa.body.error.code).toBe('ORDER_VIA_WHATSAPP_ONLY');
    const table = await appOrder(world.tableQr, {
      items: [{ productId: world.productId, quantity: 1 }],
    });
    expect(table.status).toBe(201);
    // A Table QR never takes WhatsApp orders, with or without an override on its Branch.
    expect(
      (await whatsappOrder(world.tableQr, pickup(world, world.a.id))).status,
    ).toBe(404);
    // Only the two real app orders exist (the WhatsApp refusals created none).
    expect(
      await prisma.order.count({ where: { restaurantId: world.restaurantId } }),
    ).toBe(2);
    // The override reached no tracking state.
    expect(
      await prisma.whatsappConnection.count({
        where: { restaurantId: world.restaurantId },
      }),
    ).toBe(0);
  });

  it('keeps tracking on the Restaurant connection: the connection view is unchanged by Branch numbers', async () => {
    const world = await seedWorld('wa-tracking');
    const owner = await addStaff(world.restaurantId, 'OWNER');
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });

    // No Evolution provider is configured in this environment: tracking stays explicitly unavailable
    // and the Restaurant-number order keeps working as an unsigned WhatsApp order (unchanged contract).
    const connection = await request(app.getHttpServer())
      .get(
        `/api/v1/restaurants/${world.restaurantId}/whatsapp-tracking/connection`,
      )
      .set('Cookie', await login(owner));
    expect(connection.status).toBe(200);
    expect(connection.body.data.connected).toBe(false);
    expect(connection.body.data.number).toBeNull();

    const restaurantNumberOrder = await whatsappOrder(
      world.genericQr,
      pickup(world, world.b.id),
    );
    expect(restaurantNumberOrder.status).toBe(200);
    expect(restaurantNumberOrder.body.data.message).not.toContain('Wayta-Ref:');
    expect(restaurantNumberOrder.body.data.routing).toEqual({
      source: 'RESTAURANT',
      tracking: 'NOT_VERIFIABLE',
      trackingReason: 'CONNECTION_NOT_VERIFIED',
    });
    const branchNumberOrder = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(branchNumberOrder.body.data.message).not.toContain('Wayta-Ref:');
    expect(branchNumberOrder.body.data.routing.trackingReason).toBe(
      'DESTINATION_NOT_CONNECTED',
    );

    const today = await request(app.getHttpServer())
      .get(`/api/v1/restaurants/${world.restaurantId}/whatsapp-tracking/today`)
      .set('Cookie', await login(owner));
    expect(today.status).toBe(200);
    expect(today.body.data.count).toBe(0);
    await noStoredOrderOrTracking(world);
  });
  it('DEC-078: a changed or cleared effective destination needs explicit confirmation (set, replace, reset, create)', async () => {
    const world = await seedWorld('wa-confirm');
    const owner = await addStaff(world.restaurantId, 'OWNER');
    const stored = async (id: string) =>
      (await prisma.branch.findUniqueOrThrow({ where: { id } })).whatsappNumber;
    const noConfirm = { confirm: false };

    // Setting a different number: 409 carrying both effective numbers; nothing stored.
    const set = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      { whatsappNumber: BRANCH_A_NUMBER },
      noConfirm,
    );
    expect(set.status).toBe(409);
    expect(set.body.error).toMatchObject({
      code: 'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED',
      details: {
        currentNumber: RESTAURANT_NUMBER,
        nextNumber: BRANCH_A_NUMBER,
      },
    });
    expect(await stored(world.a.id)).toBeNull();
    // A literal false is not a confirmation.
    const falseFlag = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      {
        whatsappNumber: BRANCH_A_NUMBER,
        confirmWhatsappDestinationChange: false,
      },
      noConfirm,
    );
    expect(falseFlag.status).toBe(409);
    expect(await stored(world.a.id)).toBeNull();
    // Orders still go to the Restaurant number while it is unconfirmed.
    expect(
      waTarget(await whatsappOrder(world.genericQr, pickup(world, world.a.id))),
    ).toBe('https://wa.me/201012345678');

    // Confirmed: saved.
    const confirmed = await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });
    expect(confirmed.status).toBe(200);
    expect(await stored(world.a.id)).toBe(BRANCH_A_NUMBER);

    // Re-saving the same number (any formatting) changes nothing: no confirmation.
    const same = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      { whatsappNumber: '+20 (119) 999-9999' },
      noConfirm,
    );
    expect(same.status).toBe(200);
    // Omitting the field (editing other fields) never needs it.
    expect(
      (
        await patchBranch(
          owner,
          world.restaurantId,
          world.a.id,
          { phone: '16512' },
          noConfirm,
        )
      ).status,
    ).toBe(200);

    // Replacing, then clearing (reset), are changes too.
    const replace = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      { whatsappNumber: BRANCH_B_NUMBER },
      noConfirm,
    );
    expect(replace.status).toBe(409);
    expect(replace.body.error.details).toEqual({
      currentNumber: BRANCH_A_NUMBER,
      nextNumber: BRANCH_B_NUMBER,
    });
    const reset = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      { whatsappNumber: null },
      noConfirm,
    );
    expect(reset.status).toBe(409);
    expect(reset.body.error.details).toEqual({
      currentNumber: BRANCH_A_NUMBER,
      nextNumber: RESTAURANT_NUMBER,
    });
    expect(await stored(world.a.id)).toBe(BRANCH_A_NUMBER);
    expect(
      (
        await patchBranch(owner, world.restaurantId, world.a.id, {
          whatsappNumber: null,
        })
      ).status,
    ).toBe(200);
    expect(await stored(world.a.id)).toBeNull();
    // Clearing nothing is not a change.
    expect(
      (
        await patchBranch(
          owner,
          world.restaurantId,
          world.b.id,
          { whatsappNumber: null },
          noConfirm,
        )
      ).status,
    ).toBe(200);

    // Create: a number that differs from the inherited one needs it too; no row is created without it.
    const before = await prisma.branch.count({
      where: { restaurantId: world.restaurantId },
    });
    const post = (body: Record<string, unknown>) =>
      owner.cookie === undefined
        ? Promise.reject(new Error('login first'))
        : request(app.getHttpServer())
            .post(branchPath(world.restaurantId))
            .set('Cookie', owner.cookie)
            .set('Origin', origin)
            .send({ name: 'Created', timezone: 'Africa/Cairo', ...body });
    const refused = await post({ whatsappNumber: BRANCH_B_NUMBER });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe(
      'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED',
    );
    expect(
      await prisma.branch.count({
        where: { restaurantId: world.restaurantId },
      }),
    ).toBe(before);
    expect(
      (
        await post({
          whatsappNumber: BRANCH_B_NUMBER,
          confirmWhatsappDestinationChange: true,
        })
      ).status,
    ).toBe(201);
    // Creating with the Restaurant number itself needs none.
    expect((await post({ whatsappNumber: RESTAURANT_NUMBER })).status).toBe(
      201,
    );
  });

  it('same number: an override equal to the Restaurant primary number is the connected number, not an untracked one', async () => {
    const world = await seedWorld('wa-same');
    const owner = await addStaff(world.restaurantId, 'OWNER');

    // Typed in another format, no confirmation (the effective destination does not change).
    const set = await patchBranch(
      owner,
      world.restaurantId,
      world.a.id,
      { whatsappNumber: '+20 (101) 234-5678' },
      { confirm: false },
    );
    expect(set.status).toBe(200);
    expect(set.body.data.whatsappRouting).toEqual({
      override: RESTAURANT_NUMBER,
      restaurantNumber: RESTAURANT_NUMBER,
      effectiveNumber: RESTAURANT_NUMBER,
      source: 'BRANCH',
      matchesRestaurantNumber: true,
      tracking: 'RESTAURANT_CONNECTION',
    });

    // The Guest response is attempted as tracked (reason is the connection, not the destination).
    const order = await whatsappOrder(
      world.genericQr,
      pickup(world, world.a.id),
    );
    expect(waTarget(order)).toBe('https://wa.me/201012345678');
    expect(order.body.data.routing).toEqual({
      source: 'BRANCH',
      tracking: 'NOT_VERIFIABLE',
      trackingReason: 'CONNECTION_NOT_VERIFIED',
    });

    // A distinct number on the other Branch stays routable but untracked.
    await patchBranch(owner, world.restaurantId, world.b.id, {
      whatsappNumber: BRANCH_B_NUMBER,
    });
    const distinct = await whatsappOrder(
      world.genericQr,
      pickup(world, world.b.id),
    );
    expect(waTarget(distinct)).toBe('https://wa.me/966501234567');
    expect(distinct.body.data.routing.trackingReason).toBe(
      'DESTINATION_NOT_CONNECTED',
    );
    expect(
      rows(await listBranches(owner, world.restaurantId)).find(
        (row) => row.id === world.b.id,
      )?.whatsappRouting,
    ).toMatchObject({
      matchesRestaurantNumber: false,
      tracking: 'NOT_CONNECTED',
    });

    // Clearing the same-number override leaves the destination unchanged: no confirmation.
    expect(
      (
        await patchBranch(
          owner,
          world.restaurantId,
          world.a.id,
          { whatsappNumber: null },
          { confirm: false },
        )
      ).status,
    ).toBe(200);
    await noStoredOrderOrTracking(world);
  });

  it('keeps the primary-number requirement and the Guest contact behaviour while Branches have overrides', async () => {
    const world = await seedWorld('wa-primary', { whatsapp: false });
    const owner = await addStaff(world.restaurantId, 'OWNER');
    await prisma.restaurant.update({
      where: { id: world.restaurantId },
      data: { whatsappNumber: null },
    });
    await patchBranch(owner, world.restaurantId, world.a.id, {
      whatsappNumber: BRANCH_A_NUMBER,
    });
    const restaurantPath = `/api/v1/restaurants/${world.restaurantId}`;
    const send = async (path: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`${restaurantPath}/${path}`)
        .set('Cookie', await login(owner))
        .set('Origin', origin)
        .send(body);

    // A Branch number does not satisfy the primary-number requirement.
    const refused = await send('ordering-options', {
      whatsappOrderingEnabled: true,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('WHATSAPP_NUMBER_REQUIRED');
    expect(
      (await send('contact', { whatsapp: RESTAURANT_NUMBER })).status,
    ).toBe(200);
    expect(
      (await send('ordering-options', { whatsappOrderingEnabled: true }))
        .status,
    ).toBe(200);

    // The Guest contact channel is the Restaurant's own contact, never a Branch number.
    const menu = await request(app.getHttpServer()).get(
      `/api/v1/public/qr/${world.genericQr}/menu`,
    );
    expect(menu.body.data.context.restaurant.contact.whatsapp).toBe(
      RESTAURANT_NUMBER,
    );
    expect(JSON.stringify(menu.body)).not.toContain('1199999999');

    // Clearing the primary number still switches ordering off although a Branch has its own number.
    expect((await send('contact', { whatsapp: null })).status).toBe(200);
    const row = await prisma.restaurant.findUniqueOrThrow({
      where: { id: world.restaurantId },
    });
    expect(row.whatsappOrderingEnabled).toBe(false);
    expect(
      (await whatsappOrder(world.genericQr, pickup(world, world.a.id))).body
        .error.code,
    ).toBe('WHATSAPP_ORDERING_UNAVAILABLE');
    expect(
      (await prisma.branch.findUniqueOrThrow({ where: { id: world.a.id } }))
        .whatsappNumber,
    ).toBe(BRANCH_A_NUMBER);
  });
});
