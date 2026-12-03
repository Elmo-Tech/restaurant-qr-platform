/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment --
 * supertest exposes `response.body` as `any`; the assertions below read the JSON
 * envelope directly, exactly like the other HTTP e2e specs in this folder. */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import type { Prisma } from './../src/generated/prisma/client';
import { PasswordHasherService } from './../src/auth/password/password-hasher.service';
import { BranchHoursService } from './../src/branches/branch-hours.service';
import { validationExceptionFactory } from './../src/common/http/validation-exception.factory';
import { PrismaService } from './../src/database/prisma.service';
import { effectiveOrdering } from './../src/entitlements/effective-ordering';
import { EntitlementsService } from './../src/entitlements/entitlements.service';
import type { FeatureKey } from './../src/entitlements/features';
import { DemoService } from './../src/demo/demo.service';
import { OnboardingMenuWriterService } from './../src/platform/onboarding/onboarding-menu-writer.service';
import { OnboardingOperationsService } from './../src/platform/onboarding/onboarding-operations.service';
import { PlatformAuditService } from './../src/platform/platform-audit.service';

/**
 * Onboarding V2 — branches, operational settings and automatic ordering configuration, against real PostgreSQL
 * through the real Nest app (HTTP, like `onboarding-cases-http.e2e-spec.ts`).
 *
 * Isolation: see `support/sandbox-guard.ts`; without TABLE_SESSION_IT_DATABASE_URL the suite is skipped.
 * Every fixture is fake (`@example.test`, `+2010000000xx`).
 */

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const ADMIN_PASSWORD = 'Platform-Admin-Pw-1';
const OWNER_PASSWORD = 'Sup3r-Secret-Owner-Pw';
const WA = '+201000000099';

describeSandbox('Onboarding operations (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let hasher: PasswordHasherService;
  const platformOrigin = process.env.PLATFORM_ORIGIN ?? 'http://localhost:3001';
  const fixtures = {
    adminEmails: [] as string[],
    packageIds: [] as string[],
    restaurantIds: [] as string[],
    demoIds: [] as string[],
    userIds: [] as string[],
  };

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
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (prisma) await removeCreatedRows();
    await app?.close();
  });

  async function removeCreatedRows() {
    const { adminEmails, packageIds, restaurantIds, demoIds, userIds } =
      fixtures;
    const remainingDemos = await prisma.restaurant.findMany({
      where: { id: { in: demoIds }, isDemo: true },
      select: { id: true },
    });
    for (const demo of remainingDemos)
      await app.get(DemoService).purge(demo.id);
    await prisma.onboardingCase.deleteMany({
      where: { createdBy: { emailNormalized: { in: adminEmails } } },
    });
    await prisma.platformAuditLog.deleteMany({
      where: { adminEmail: { in: adminEmails } },
    });
    await prisma.$executeRaw`DELETE FROM onboarding_import_usage WHERE operator_id IN (SELECT id FROM platform_admins WHERE email_normalized = ANY(${adminEmails}::text[]))`;
    await prisma.platformSession.deleteMany({
      where: { admin: { emailNormalized: { in: adminEmails } } },
    });
    await prisma.platformAdmin.deleteMany({
      where: { emailNormalized: { in: adminEmails } },
    });
    for (const restaurantId of restaurantIds) {
      await prisma.subscription.deleteMany({ where: { restaurantId } });
      await prisma.modifierOption.deleteMany({ where: { restaurantId } });
      await prisma.modifierGroup.deleteMany({ where: { restaurantId } });
      await prisma.productVariant.deleteMany({ where: { restaurantId } });
      await prisma.product.deleteMany({ where: { restaurantId } });
      await prisma.category.deleteMany({ where: { restaurantId } });
      await prisma.menu.deleteMany({ where: { restaurantId } });
      await prisma.qrCode.deleteMany({ where: { restaurantId } });
      await prisma.restaurantLocale.deleteMany({ where: { restaurantId } });
      await prisma.restaurantMembershipBranch.deleteMany({
        where: { membership: { restaurantId } },
      });
      await prisma.restaurantMembership.deleteMany({ where: { restaurantId } });
      await prisma.restaurantRole.deleteMany({ where: { restaurantId } });
      await prisma.branchOpeningHour.deleteMany({ where: { restaurantId } });
      await prisma.branch.deleteMany({ where: { restaurantId } });
      await prisma.restaurantSetup.deleteMany({ where: { restaurantId } });
      await prisma.restaurantSlug.deleteMany({ where: { restaurantId } });
      await prisma.restaurantAcquisition.deleteMany({
        where: { restaurantId },
      });
      await prisma.restaurantOwnerContact.deleteMany({
        where: { restaurantId },
      });
      await prisma.restaurant.delete({ where: { id: restaurantId } });
    }
    await prisma.package.deleteMany({ where: { id: { in: packageIds } } });
    for (const userId of userIds) {
      await prisma.authSession.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
  }

  // ---------------------------------------------------------------- helpers

  async function platformLogin(): Promise<string> {
    const email = `pa-${randomUUID()}@example.test`;
    fixtures.adminEmails.push(email);
    await prisma.platformAdmin.create({
      data: {
        email,
        emailNormalized: email,
        passwordHash: await hasher.hashPassword(ADMIN_PASSWORD),
        displayName: 'Operations Operator',
        status: 'ACTIVE',
      },
    });
    const res = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .set('Origin', platformOrigin)
      .send({ email, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const cookie = cookies.find((c) =>
      c.startsWith(
        `${process.env.PLATFORM_SESSION_COOKIE_NAME ?? 'platform_session'}=`,
      ),
    );
    return (cookie ?? '').split(';')[0];
  }

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/platform${path}`)
      .set('Cookie', cookie)
      .set('Origin', platformOrigin);
  const send = (
    method: 'patch' | 'post',
    path: string,
    cookie: string,
    body: Record<string, unknown>,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1/platform${path}`)
      .set('Cookie', cookie)
      .set('Origin', platformOrigin)
      .send(body);

  async function addPackage(features: FeatureKey[]) {
    const name = `IT Operations ${randomUUID()}`;
    const pkg = await prisma.package.create({
      data: {
        name,
        nameNormalized: name.toLowerCase(),
        nameEn: name,
        nameEnNormalized: `en ${name.toLowerCase()}`,
        status: 'ACTIVE',
        features: { create: features.map((feature) => ({ feature })) },
      },
      select: { id: true },
    });
    fixtures.packageIds.push(pkg.id);
    return pkg;
  }

  const translation = (name: string) => [{ locale: 'ar', name }];
  const menu = {
    menus: [
      {
        translations: translation('Menu'),
        categories: [
          {
            translations: translation('Category'),
            products: [
              {
                translations: translation('Coffee'),
                price: '10.00',
                variants: [],
                modifierGroups: [],
              },
            ],
          },
        ],
      },
    ],
  };

  const scheduleOf = (opens: string, closes: string, days = [0, 1, 2]) => ({
    mode: 'SCHEDULE',
    days: days.map((day) => ({ day, intervals: [{ opens, closes }] })),
  });

  interface Context {
    cookie: string;
    id: string;
    path: string;
    pkgId: string;
    ownerEmail: string;
    name: string;
    revision: number;
    key: string;
  }

  /** A draft with the customer, mode and menu steps filled in, ready for operations edits. */
  async function start(options: {
    features?: FeatureKey[];
    whatsapp?: string | null;
    mode?: 'REAL' | 'DEMO';
    operations?: Record<string, unknown>;
    cookie?: string;
  }): Promise<Context> {
    const mode = options.mode ?? 'REAL';
    const cookie = options.cookie ?? (await platformLogin());
    const pkg = await addPackage(options.features ?? ['DASHBOARD_ORDERING']);
    const ownerEmail = `ops-${randomUUID()}@example.test`;
    const name = `IT Operations ${randomUUID()}`;
    const created = await send('post', '/onboarding-cases', cookie, {});
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const path = `/onboarding-cases/${id}`;
    const saved = await send('patch', path, cookie, {
      revision: 1,
      details: {
        restaurant: {
          name,
          businessType: 'CAFE',
          branchName: 'Main',
          address: '1 Primary Street',
          countryCode: 'EG',
          currencyCode: 'EGP',
          timezone: 'Africa/Cairo',
          defaultLocale: 'ar',
          additionalLocales: ['en'],
          ...(options.whatsapp !== undefined
            ? { whatsapp: options.whatsapp }
            : {}),
        },
        owner: {
          fullName: 'Owner Example',
          phone: '+201000000001',
          email: ownerEmail,
        },
        acquisition: { sourceType: 'DIRECT', sourceDetail: 'Walk-in' },
        ...(options.operations ? { operations: options.operations } : {}),
      },
      mode,
      modeConfig: {
        packageId: pkg.id,
        ...(mode === 'DEMO' ? { demoKind: 'cafe', demoHours: 24 } : {}),
      },
      ...(mode === 'REAL' ? { menuDraft: menu } : {}),
    });
    expect(saved.status).toBe(200);
    return {
      cookie,
      id,
      path,
      pkgId: pkg.id,
      ownerEmail,
      name,
      revision: saved.body.data.revision as number,
      key: randomUUID(),
    };
  }

  async function patchOperations(c: Context, operations: unknown) {
    const res = await send('patch', c.path, c.cookie, {
      revision: c.revision,
      details: { operations },
    });
    if (res.status === 200) c.revision = res.body.data.revision as number;
    return res;
  }

  async function review(c: Context) {
    const res = await send('post', `${c.path}/submit-for-review`, c.cookie, {
      revision: c.revision,
    });
    expect(res.status).toBe(200);
    c.revision = res.body.data.revision as number;
  }

  function final(
    c: Context,
    retry = false,
    password: string | null = OWNER_PASSWORD,
  ) {
    return send(
      'post',
      `${c.path}/${retry ? 'retry' : 'provision'}`,
      c.cookie,
      {
        revision: c.revision,
        provisioningKey: c.key,
        ...(password !== null ? { ownerPassword: password } : {}),
      },
    );
  }

  async function remember(c: Context) {
    const row = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: c.id },
    });
    if (row.restaurantId && !fixtures.restaurantIds.includes(row.restaurantId))
      fixtures.restaurantIds.push(row.restaurantId);
    if (row.demoId && !fixtures.demoIds.includes(row.demoId))
      fixtures.demoIds.push(row.demoId);
    const user = await prisma.user.findUnique({
      where: { emailNormalized: c.ownerEmail },
      select: { id: true },
    });
    if (user && !fixtures.userIds.includes(user.id))
      fixtures.userIds.push(user.id);
    return row;
  }

  const branchesOf = (restaurantId: string) =>
    prisma.branch.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        publicId: true,
        name: true,
        status: true,
        timezone: true,
        phone: true,
        address: true,
        hoursMode: true,
      },
    });

  // ---------------------------------------------------------------- edit time

  describe('edit-time validation and limits', () => {
    it('stores an empty operations draft on every case and reports no problems (legacy shape)', async () => {
      const c = await start({});
      const view = (await get(c.path, c.cookie)).body.data;
      expect(view.details.operations).toEqual({
        branches: [],
        primaryHours: null,
        ordering: {
          destination: null,
          pickupEnabled: null,
          deliveryEnabled: null,
          tableOrderingEnabled: null,
        },
      });
      expect(view.problems.operations ?? []).toEqual([]);
      expect(view.problems.customer).toEqual([]);
      expect(view.operations.limits).toEqual({
        maxAdditionalBranches: 20,
        source: 'PLATFORM_CAP',
      });
    });

    it('refuses unknown keys at every depth and keeps the stored draft untouched', async () => {
      const c = await start({
        operations: { branches: [{ key: 'a', name: 'Kept' }] },
      });
      for (const bad of [
        { evil: 1 },
        { ordering: { whatsappOrderingEnabled: true } },
        { branches: [{ key: 'a', status: 'INACTIVE' }] },
        { branches: [{ key: 'a', hours: { mode: 'ALWAYS_OPEN', x: 1 } }] },
        { branches: [{ key: 'a' }, { key: 'a' }] },
      ]) {
        const res = await patchOperations(c, bad);
        expect(res.status).toBe(400);
      }
      const tooMany = await patchOperations(c, {
        branches: Array.from({ length: 51 }, (_, i) => ({ key: `b${i}` })),
      });
      expect(tooMany.status).toBe(400);
      const view = (await get(c.path, c.cookie)).body.data;
      expect(view.details.operations.branches).toHaveLength(1);
      expect(view.details.operations.branches[0].name).toBe('Kept');
      expect(view.revision).toBe(c.revision);
    });

    it('reports per-branch problems with stable codes and the draft row key, and clears them when fixed', async () => {
      const c = await start({});
      const res = await patchOperations(c, {
        branches: [
          { key: 'bad', name: '   ', phone: 'abc', timezone: 'Mars/Base' },
          {
            key: 'hours',
            name: 'Hours',
            hours: scheduleOf('09:00', '09:00'),
          },
          {
            key: 'empty',
            name: 'Empty',
            hours: { mode: 'SCHEDULE', days: [] },
          },
          { key: 'ok', name: 'Fine', hours: scheduleOf('22:00', '02:00') },
        ],
        primaryHours: scheduleOf('25:00', '09:00'),
      });
      expect(res.status).toBe(200);
      expect(res.body.data.problems.operations).toEqual([
        { code: 'OPS_BRANCH_NAME_INVALID', branch: 'bad' },
        { code: 'OPS_BRANCH_PHONE_INVALID', branch: 'bad' },
        { code: 'OPS_BRANCH_TIMEZONE_INVALID', branch: 'bad' },
        { code: 'OPS_BRANCH_HOURS_INVALID', branch: 'hours' },
        { code: 'OPS_BRANCH_HOURS_SCHEDULE_EMPTY', branch: 'empty' },
        { code: 'OPS_PRIMARY_HOURS_INVALID' },
      ]);
      const fixed = await patchOperations(c, {
        branches: [
          { key: 'ok', name: 'Fine', hours: scheduleOf('22:00', '02:00') },
        ],
        primaryHours: null,
      });
      expect(fixed.body.data.problems.operations ?? []).toEqual([]);
    });

    it('enforces the additional-branch limit at edit time, at submit-for-review and (again) at provisioning', async () => {
      const c = await start({});
      const twenty = Array.from({ length: 20 }, (_, i) => ({
        key: `b${i}`,
        name: `Branch ${i}`,
      }));
      expect(
        (await patchOperations(c, { branches: twenty })).body.data.problems
          .operations ?? [],
      ).toEqual([]);
      const over = await patchOperations(c, {
        branches: [...twenty, { key: 'b20', name: 'One too many' }],
      });
      expect(over.status).toBe(200);
      expect(over.body.data.problems.operations).toEqual([
        { code: 'OPS_BRANCH_LIMIT_EXCEEDED' },
      ]);
      // Review refuses it too.
      const refusedReview = await send(
        'post',
        `${c.path}/submit-for-review`,
        c.cookie,
        {
          revision: c.revision,
        },
      );
      expect(refusedReview.status).toBe(422);
      expect(refusedReview.body.error.problems).toContain(
        'OPS_BRANCH_LIMIT_EXCEEDED',
      );

      // A draft that slipped past edit time (written straight to the row) is refused by the provisioning claim.
      await patchOperations(c, { branches: twenty });
      await review(c);
      const row = await prisma.onboardingCase.findUniqueOrThrow({
        where: { id: c.id },
      });
      const details = row.details as { operations: { branches: unknown[] } };
      details.operations.branches = [
        ...twenty,
        {
          key: 'b20',
          name: 'One too many',
          address: null,
          phone: null,
          timezone: null,
          hours: null,
        },
      ];
      await prisma.onboardingCase.update({
        where: { id: c.id },
        data: { details: details as unknown as Prisma.InputJsonValue },
      });
      const refused = await final(c);
      expect(refused.status).toBe(422);
      expect(refused.body.error.details.operations).toEqual([
        { code: 'OPS_BRANCH_LIMIT_EXCEEDED' },
      ]);
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        0,
      );
      expect(
        await prisma.user.count({ where: { emailNormalized: c.ownerEmail } }),
      ).toBe(0);
      expect(await remember(c)).toMatchObject({
        provisioningKey: null,
        restaurantId: null,
      });
    });

    it('an empty or absent draft never blocks review (optional step)', async () => {
      const c = await start({});
      await review(c);
    });

    it('shows the ordering preview for every package kind and re-evaluates when the package changes', async () => {
      const c = await start({ features: ['DASHBOARD_ORDERING'], whatsapp: WA });
      const preview = async (): Promise<unknown> =>
        (await get(c.path, c.cookie)).body.data.operations.ordering;

      expect(await preview()).toMatchObject({
        state: 'READY',
        decision: {
          routing: 'DASHBOARD',
          choiceAvailable: false,
          entitlements: { dashboard: true, whatsapp: false, table: false },
        },
      });

      // The platform adds WhatsApp ordering to the package: the choice appears with the next read.
      await prisma.packageFeature.create({
        data: { packageId: c.pkgId, feature: 'WHATSAPP_ORDERING' },
      });
      expect(await preview()).toMatchObject({
        decision: { routing: 'DASHBOARD', choiceAvailable: true },
      });
      await patchOperations(c, { ordering: { destination: 'WHATSAPP' } });
      expect(await preview()).toMatchObject({
        decision: {
          routing: 'WHATSAPP',
          switches: { whatsappOrderingEnabled: true },
          effective: { whatsapp: true, dashboardOrders: true, pickup: true },
        },
      });

      // …and removes the dashboard: WhatsApp-only is switched on automatically.
      await prisma.packageFeature.deleteMany({
        where: { packageId: c.pkgId, feature: 'DASHBOARD_ORDERING' },
      });
      expect(await preview()).toMatchObject({
        decision: { routing: 'WHATSAPP', choiceAvailable: false },
      });

      // Everything removed: a menu-only package.
      await prisma.packageFeature.deleteMany({ where: { packageId: c.pkgId } });
      expect(await preview()).toMatchObject({
        state: 'READY',
        decision: {
          routing: 'NONE',
          warnings: ['NO_ORDER_DESTINATION'],
          effective: { pickup: false, delivery: false, table: false },
        },
      });

      // Archived package: no decision, an explicit state for the console.
      await prisma.package.update({
        where: { id: c.pkgId },
        data: { status: 'ARCHIVED' },
      });
      expect(await preview()).toEqual({
        state: 'PACKAGE_NOT_AVAILABLE',
        decision: null,
      });
    });

    it('blocks the WhatsApp choice without a usable number with a stable code', async () => {
      const c = await start({
        features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING'],
      });
      const res = await patchOperations(c, {
        ordering: { destination: 'WHATSAPP' },
      });
      expect(res.body.data.problems.operations).toEqual([
        { code: 'OPS_WHATSAPP_NUMBER_REQUIRED' },
      ]);
      expect(res.body.data.operations.ordering.decision).toMatchObject({
        whatsappNumber: 'MISSING',
        whatsappChoiceBlocked: true,
        switches: { whatsappOrderingEnabled: false },
      });
      // Adding the number in the customer step resolves it.
      const withNumber = await send('patch', c.path, c.cookie, {
        revision: c.revision,
        details: { restaurant: { whatsapp: WA } },
      });
      expect(withNumber.body.data.problems.operations ?? []).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- provisioning

  describe('provisioning', () => {
    it('a legacy single-branch case provisions exactly as before: one ACTIVE branch, default switches, always open', async () => {
      const c = await start({
        features: ['DASHBOARD_ORDERING', 'TABLE_ORDERING'],
      });
      await review(c);
      expect((await final(c)).status).toBe(200);
      const row = await remember(c);
      expect(row.status).toBe('READY');
      const restaurantId = row.restaurantId!;
      const branches = await branchesOf(restaurantId);
      expect(branches).toEqual([
        expect.objectContaining({
          name: 'Main',
          status: 'ACTIVE',
          timezone: 'Africa/Cairo',
          address: '1 Primary Street',
          phone: null,
          hoursMode: 'ALWAYS_OPEN',
        }),
      ]);
      expect(
        await prisma.branchOpeningHour.count({ where: { restaurantId } }),
      ).toBe(0);
      expect(
        await prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: {
            pickupEnabled: true,
            deliveryEnabled: true,
            tableOrderingEnabled: true,
            whatsappOrderingEnabled: true,
          },
        }),
      ).toEqual({
        pickupEnabled: true,
        deliveryEnabled: true,
        tableOrderingEnabled: true,
        whatsappOrderingEnabled: false,
      });
    });

    it('creates exactly N branches with their settings and the primary branch hours in the checkpoint transaction', async () => {
      const c = await start({
        features: ['DASHBOARD_ORDERING', 'TABLE_ORDERING'],
        operations: {
          primaryHours: scheduleOf('08:00', '20:00', [1, 2, 3]),
          branches: [
            {
              key: 'maadi',
              name: 'Maadi',
              address: '9 Road, Maadi',
              phone: '+20 (100) 000-0010',
              timezone: 'Europe/Berlin',
              hours: scheduleOf('10:00', '23:00', [0, 1, 2, 3, 4, 5, 6]),
            },
            {
              key: 'zamalek',
              name: 'Zamalek',
              hours: { mode: 'ALWAYS_OPEN', days: [] },
            },
            {
              key: 'nasr',
              name: 'Nasr City',
              address: '3 Abbas St',
              hours: scheduleOf('22:00', '02:00', [5]),
            },
          ],
          ordering: {
            pickupEnabled: false,
            deliveryEnabled: true,
            tableOrderingEnabled: false,
          },
        },
      });
      await review(c);
      expect((await final(c)).status).toBe(200);
      const row = await remember(c);
      expect(row.status).toBe('READY');
      const restaurantId = row.restaurantId!;
      const branches = await branchesOf(restaurantId);
      // (ordered by name)
      expect(branches.map((b) => b.name)).toEqual([
        'Maadi',
        'Main',
        'Nasr City',
        'Zamalek',
      ]);
      expect(new Set(branches.map((b) => b.publicId)).size).toBe(4);
      for (const b of branches) {
        expect(b.status).toBe(b.name === 'Main' ? 'ACTIVE' : 'INACTIVE');
        expect(b.publicId).toMatch(/^branch-[0-9a-f-]{36}$/);
      }
      const byName = Object.fromEntries(branches.map((b) => [b.name, b]));
      expect(byName.Main).toMatchObject({
        address: '1 Primary Street',
        hoursMode: 'SCHEDULE',
        timezone: 'Africa/Cairo',
      });
      expect(byName.Maadi).toMatchObject({
        address: '9 Road, Maadi',
        phone: '+201000000010',
        timezone: 'Europe/Berlin',
        hoursMode: 'SCHEDULE',
      });
      expect(byName.Zamalek).toMatchObject({
        timezone: 'Africa/Cairo',
        hoursMode: 'ALWAYS_OPEN',
        phone: null,
        address: null,
      });
      expect(byName['Nasr City']).toMatchObject({ address: '3 Abbas St' });

      // Read back through the Staff reader: the same validator / model as the Staff hours screen.
      const hours = app.get(BranchHoursService);
      const maadi = await hours.getHours({
        restaurantId,
        branchId: byName.Maadi.id,
      });
      expect(maadi.mode).toBe('SCHEDULE');
      expect(maadi.days.map((d) => d.intervals)).toEqual(
        Array.from({ length: 7 }, () => [{ opens: '10:00', closes: '23:00' }]),
      );
      const nasr = await hours.getHours({
        restaurantId,
        branchId: byName['Nasr City'].id,
      });
      expect(nasr.days[5].intervals).toEqual([
        { opens: '22:00', closes: '02:00' },
      ]);
      const main = await hours.getHours({
        restaurantId,
        branchId: byName.Main.id,
      });
      expect(main.days.map((d) => d.intervals.length)).toEqual([
        0, 1, 1, 1, 0, 0, 0,
      ]);
      expect(
        (await hours.getHours({ restaurantId, branchId: byName.Zamalek.id }))
          .mode,
      ).toBe('ALWAYS_OPEN');

      expect(
        await prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: {
            pickupEnabled: true,
            deliveryEnabled: true,
            tableOrderingEnabled: true,
            whatsappOrderingEnabled: true,
          },
        }),
      ).toEqual({
        pickupEnabled: false,
        deliveryEnabled: true,
        tableOrderingEnabled: false,
        whatsappOrderingEnabled: false,
      });
      const audit = await prisma.platformAuditLog.findFirstOrThrow({
        where: { restaurantId, action: 'onboarding.restaurant_provisioned' },
      });
      expect(audit.details).toMatchObject({
        additionalBranches: 3,
        whatsappOrderingEnabled: false,
      });
    });

    // The decision matrix: every row lands on the right Restaurant switches AND the real effectiveOrdering result.
    const matrix: {
      label: string;
      features: FeatureKey[];
      whatsapp: string | null;
      destination: 'DASHBOARD' | 'WHATSAPP' | null;
      whatsappOn: boolean;
      effective: ReturnType<typeof effectiveOrdering>;
    }[] = [
      {
        label: 'dashboard-only (a recorded number is not used)',
        features: ['DASHBOARD_ORDERING'],
        whatsapp: WA,
        destination: 'WHATSAPP',
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: true,
          pickup: true,
          delivery: true,
          table: false,
        },
      },
      {
        label: 'WhatsApp-only with a valid number: switched on automatically',
        features: ['WHATSAPP_ORDERING'],
        whatsapp: WA,
        destination: null,
        whatsappOn: true,
        effective: {
          whatsapp: true,
          dashboardOrders: false,
          pickup: true,
          delivery: true,
          table: false,
        },
      },
      {
        label: 'WhatsApp-only without a number: stays off, no destination',
        features: ['WHATSAPP_ORDERING'],
        whatsapp: null,
        destination: null,
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: false,
          pickup: false,
          delivery: false,
          table: false,
        },
      },
      {
        label: 'table-only',
        features: ['TABLE_ORDERING'],
        whatsapp: WA,
        destination: null,
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: false,
          pickup: false,
          delivery: false,
          table: true,
        },
      },
      {
        label: 'combined, default destination = Dashboard (today’s behaviour)',
        features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING', 'TABLE_ORDERING'],
        whatsapp: WA,
        destination: null,
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: true,
          pickup: true,
          delivery: true,
          table: true,
        },
      },
      {
        label: 'combined, operator chooses WhatsApp',
        features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING', 'TABLE_ORDERING'],
        whatsapp: WA,
        destination: 'WHATSAPP',
        whatsappOn: true,
        effective: {
          whatsapp: true,
          dashboardOrders: true,
          pickup: true,
          delivery: true,
          table: true,
        },
      },
      {
        label: 'combined without a number',
        features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING'],
        whatsapp: null,
        destination: null,
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: true,
          pickup: true,
          delivery: true,
          table: false,
        },
      },
      {
        label: 'menu-only (no ordering features)',
        features: [],
        whatsapp: WA,
        destination: 'WHATSAPP',
        whatsappOn: false,
        effective: {
          whatsapp: false,
          dashboardOrders: false,
          pickup: false,
          delivery: false,
          table: false,
        },
      },
    ];
    it.each(matrix)('ordering matrix — $label', async (row) => {
      const c = await start({
        features: row.features,
        whatsapp: row.whatsapp,
        operations: row.destination
          ? { ordering: { destination: row.destination } }
          : undefined,
      });
      const preview = (await get(c.path, c.cookie)).body.data.operations
        .ordering.decision;
      expect(preview.switches.whatsappOrderingEnabled).toBe(row.whatsappOn);
      expect(preview.effective).toEqual(row.effective);
      await review(c);
      expect((await final(c)).status).toBe(200);
      const restaurantId = (await remember(c)).restaurantId!;
      const restaurant = await prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: {
          pickupEnabled: true,
          deliveryEnabled: true,
          tableOrderingEnabled: true,
          whatsappOrderingEnabled: true,
          whatsappNumber: true,
        },
      });
      expect(restaurant.whatsappOrderingEnabled).toBe(row.whatsappOn);
      expect(restaurant.whatsappNumber).toBe(row.whatsapp);
      // The real entitlement + routing code, reading the real rows the provisioning wrote.
      const features = await app
        .get(EntitlementsService)
        .forRestaurant(restaurantId);
      expect(effectiveOrdering(restaurant, features)).toEqual(row.effective);
    });

    it('a failure before the checkpoint rolls the branches back with the tenant; the retry creates exactly N', async () => {
      const c = await start({
        operations: {
          branches: [
            { key: 'a', name: 'A' },
            { key: 'b', name: 'B' },
          ],
        },
      });
      await review(c);
      const audit = app.get(PlatformAuditService);
      const original = audit.record.bind(audit);
      jest.spyOn(audit, 'record').mockImplementation(async (event, db) => {
        if (event.action === 'onboarding.restaurant_provisioned')
          throw new Error('Simulated checkpoint failure');
        await original(event, db);
      });
      const refused = await final(c);
      expect(refused.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_PROVISIONING_FAILED',
      });
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        0,
      );
      expect(
        await prisma.branch.count({
          where: { name: { in: ['A', 'B'] }, restaurant: { name: c.name } },
        }),
      ).toBe(0);
      jest.restoreAllMocks();
      c.revision = refused.body.data.revision as number;
      expect((await final(c, true)).status).toBe(200);
      const row = await remember(c);
      expect(row.status).toBe('READY');
      expect((await branchesOf(row.restaurantId!)).map((b) => b.name)).toEqual([
        'A',
        'B',
        'Main',
      ]);
    });

    it('an error while writing the extra branches rolls everything back, then a retry succeeds', async () => {
      const c = await start({
        operations: { branches: [{ key: 'a', name: 'A' }] },
      });
      await review(c);
      jest
        .spyOn(app.get(OnboardingOperationsService), 'apply')
        .mockRejectedValueOnce(new Error('Simulated operations failure'));
      const refused = await final(c);
      expect(refused.body.data.status).toBe('FAILED');
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        0,
      );
      c.revision = refused.body.data.revision as number;
      expect((await final(c, true)).status).toBe(200);
      const row = await remember(c);
      expect(await branchesOf(row.restaurantId!)).toHaveLength(2);
    });

    it('interrupted after the restaurant checkpoint: retry, double retry and concurrent retries never duplicate or overwrite later changes', async () => {
      const c = await start({
        features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING', 'TABLE_ORDERING'],
        whatsapp: WA,
        operations: {
          branches: [
            { key: 'a', name: 'A', phone: '+201000000011' },
            { key: 'b', name: 'B', hours: scheduleOf('09:00', '17:00') },
          ],
          ordering: { destination: 'WHATSAPP', pickupEnabled: true },
        },
      });
      await review(c);
      jest
        .spyOn(app.get(OnboardingMenuWriterService), 'publish')
        .mockRejectedValueOnce(new Error('Simulated interruption'));
      const failed = await final(c);
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_MENU_PUBLISH_FAILED',
      });
      const saved = await remember(c);
      const restaurantId = saved.restaurantId!;
      // The checkpoint already carries the whole operations setup.
      expect((await branchesOf(restaurantId)).map((b) => b.name)).toEqual([
        'A',
        'B',
        'Main',
      ]);
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: restaurantId },
          })
        ).whatsappOrderingEnabled,
      ).toBe(true);

      // The owner / Staff change things after the checkpoint.
      const a = (await branchesOf(restaurantId)).find((b) => b.name === 'A')!;
      const b = (await branchesOf(restaurantId)).find((x) => x.name === 'B')!;
      await prisma.branch.update({
        where: { id: a.id },
        data: { name: 'A renamed by owner', phone: null },
      });
      await prisma.branchOpeningHour.deleteMany({ where: { branchId: b.id } });
      await prisma.branch.update({
        where: { id: b.id },
        data: { hoursMode: 'ALWAYS_OPEN', status: 'INACTIVE' },
      });
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: {
          whatsappOrderingEnabled: false,
          pickupEnabled: false,
          tableOrderingEnabled: false,
        },
      });
      const snapshot = async () => ({
        branches: await branchesOf(restaurantId),
        hours: await prisma.branchOpeningHour.count({
          where: { restaurantId },
        }),
        restaurant: await prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: {
            pickupEnabled: true,
            deliveryEnabled: true,
            tableOrderingEnabled: true,
            whatsappOrderingEnabled: true,
          },
        }),
      });
      const afterOwner = await snapshot();

      // Two concurrent retries from FAILED (no password needed: the tenant exists), then retries and replays after READY.
      c.revision = saved.revision;
      const concurrent = await Promise.all([
        final(c, true, null),
        final(c, true, null),
      ]);
      expect(concurrent.map((r) => r.status)).toEqual([200, 200]);
      const finished = await get(c.path, c.cookie);
      expect(finished.body.data).toMatchObject({
        status: 'READY',
        restaurantId,
      });
      c.revision = finished.body.data.revision as number;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
      expect((await final(c, false, null)).body.data.status).toBe('READY');
      expect(
        (await Promise.all([final(c, true, null), final(c, true, null)])).map(
          (r) => r.status,
        ),
      ).toEqual([200, 200]);

      expect(await snapshot()).toEqual(afterOwner);
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        1,
      );
      expect(
        await prisma.platformAuditLog.count({
          where: { restaurantId, action: 'onboarding.restaurant_provisioned' },
        }),
      ).toBe(1);
    });

    it('two concurrent first provisions of one case create the tenant and its N branches once', async () => {
      const c = await start({
        operations: {
          branches: [
            { key: 'a', name: 'A' },
            { key: 'b', name: 'B' },
            { key: 'c', name: 'C' },
          ],
        },
      });
      await review(c);
      const results = await Promise.all([final(c), final(c)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const row = await remember(c);
      expect(row.status).toBe('READY');
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        1,
      );
      expect(await branchesOf(row.restaurantId!)).toHaveLength(4);
    });

    it('keeps tenants apart: each case writes only to its own restaurant and other tenants are untouched', async () => {
      const cookie = await platformLogin();
      const one = await start({
        cookie,
        operations: { branches: [{ key: 'x', name: 'One-A' }] },
      });
      const two = await start({
        cookie,
        features: ['WHATSAPP_ORDERING'],
        whatsapp: WA,
        operations: {
          branches: [
            { key: 'x', name: 'Two-A' },
            { key: 'y', name: 'Two-B' },
          ],
        },
      });
      await review(one);
      await review(two);
      const bystander = await start({ cookie });
      await review(bystander);
      expect((await final(bystander)).status).toBe(200);
      const bystanderRow = await remember(bystander);
      const before = await branchesOf(bystanderRow.restaurantId!);
      const restaurantBefore = await prisma.restaurant.findUniqueOrThrow({
        where: { id: bystanderRow.restaurantId! },
      });

      const results = await Promise.all([final(one), final(two)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const oneRow = await remember(one);
      const twoRow = await remember(two);
      expect(oneRow.restaurantId).not.toBe(twoRow.restaurantId);
      expect(
        (await branchesOf(oneRow.restaurantId!)).map((b) => b.name),
      ).toEqual(['Main', 'One-A']);
      expect(
        (await branchesOf(twoRow.restaurantId!)).map((b) => b.name),
      ).toEqual(['Main', 'Two-A', 'Two-B']);
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: oneRow.restaurantId! },
          })
        ).whatsappOrderingEnabled,
      ).toBe(false);
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: twoRow.restaurantId! },
          })
        ).whatsappOrderingEnabled,
      ).toBe(true);
      expect(await branchesOf(bystanderRow.restaurantId!)).toEqual(before);
      expect(
        await prisma.restaurant.findUniqueOrThrow({
          where: { id: bystanderRow.restaurantId! },
        }),
      ).toEqual(restaurantBefore);
      // No branch of any new restaurant points at another tenant.
      expect(
        await prisma.branch.count({
          where: {
            restaurantId: oneRow.restaurantId!,
            name: { in: ['Two-A', 'Two-B'] },
          },
        }),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------- DEMO

  describe('DEMO is unaffected', () => {
    it('ignores operations: no view, no problems, no extra branches', async () => {
      const c = await start({
        mode: 'DEMO',
        operations: {
          branches: [{ key: 'bad', name: '' }],
          ordering: { destination: 'WHATSAPP' },
        },
      });
      const view = (await get(c.path, c.cookie)).body.data;
      expect(view.operations).toBeNull();
      expect(view.problems.operations ?? []).toEqual([]);
      expect(view.problems.customer).toEqual([]);
      await review(c);
      const done = await final(c);
      expect(done.status).toBe(200);
      const row = await remember(c);
      expect(row.status).toBe('READY');
      // A demo restaurant keeps the template's single branch setup; the draft's branches are never created.
      expect(
        await prisma.branch.count({
          where: { restaurantId: row.demoId!, name: 'bad' },
        }),
      ).toBe(0);
    });
  });
});
