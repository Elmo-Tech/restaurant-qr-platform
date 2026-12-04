/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment --
 * supertest exposes `response.body` as `any`; the assertions below read the JSON envelope directly, exactly like
 * the other HTTP e2e specs in this folder. */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import sharp from 'sharp';
import type { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PasswordHasherService } from './../src/auth/password/password-hasher.service';
import { validationExceptionFactory } from './../src/common/http/validation-exception.factory';
import { PrismaService } from './../src/database/prisma.service';
import { ImageStorageService } from './../src/storage/image-storage.service';
import { OnboardingMenuWriterService } from './../src/platform/onboarding/onboarding-menu-writer.service';
import { SubscriptionSyncService } from './../src/platform/billing/subscription-sync.service';
import { OnboardingBrandingStorage } from './../src/platform/onboarding/onboarding-branding-storage';
import { OnboardingMenuImageStorage } from './../src/platform/onboarding/onboarding-menu-image-storage';
import { PublicMenuService } from './../src/public/public-menu.service';

/**
 * Onboarding V2 complete REAL and TRIAL journeys through the real Nest app on PostgreSQL: customer details, branding,
 * branches / operations / ordering, menu with staged image, review, provisioning with an interruption, repair and retry.
 * Isolation: see `support/sandbox-guard.ts`; without TABLE_SESSION_IT_DATABASE_URL the suite is skipped.
 */

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const ADMIN_PASSWORD = 'Platform-Admin-Pw-1';
const SECRET = 'Sup3r-Secret-Owner-Pw';

describeSandbox('Onboarding V2 journeys (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let hasher: PasswordHasherService;
  let uploadDir: string;
  let stagingDir: string;
  let png: Buffer;
  let png2: Buffer;
  let cover: Buffer;
  const platformOrigin = process.env.PLATFORM_ORIGIN ?? 'http://localhost:3001';
  const fixtures = {
    adminEmails: [] as string[],
    packageIds: [] as string[],
    restaurantIds: [] as string[],
    userIds: [] as string[],
    caseIds: [] as string[],
    files: [] as string[],
  };

  const solid = (width: number, height: number, r: number) =>
    sharp({
      create: { width, height, channels: 3, background: { r, g: 90, b: 40 } },
    })
      .png()
      .toBuffer();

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
    uploadDir = app.get(ImageStorageService).getUploadDir();
    stagingDir = app.get(OnboardingBrandingStorage).stagingDir;
    png = await solid(320, 240, 200);
    png2 = await solid(300, 300, 20);
    cover = await solid(1600, 900, 120);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (prisma) await removeCreatedRows();
    await app?.close();
  });

  async function removeCreatedRows() {
    const { adminEmails, packageIds, restaurantIds, userIds, caseIds, files } =
      fixtures;
    for (const file of files) await rm(file, { force: true });
    const owned = await prisma.onboardingCaseAsset.findMany({
      where: { caseId: { in: caseIds } },
      select: { id: true },
    });
    for (const { id } of owned)
      for (const dir of [stagingDir, uploadDir])
        await rm(join(dir, `${id}.png`), { force: true });
    await prisma.onboardingCase.deleteMany({ where: { id: { in: caseIds } } });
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
    await prisma.subscription.deleteMany({
      where: { restaurantId: { in: restaurantIds } },
    });
    for (const restaurantId of restaurantIds) {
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

  async function addAdmin(): Promise<string> {
    const email = `pa-${randomUUID()}@example.test`;
    fixtures.adminEmails.push(email);
    await prisma.platformAdmin.create({
      data: {
        email,
        emailNormalized: email,
        passwordHash: await hasher.hashPassword(ADMIN_PASSWORD),
        displayName: 'Branding Operator',
        status: 'ACTIVE',
      },
    });
    return email;
  }

  async function platformLogin(email: string): Promise<string> {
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

  const send = (
    method: 'get' | 'patch' | 'post' | 'delete',
    path: string,
    cookie: string | null,
    body?: Record<string, unknown>,
    origin: string | null = platformOrigin,
  ) => {
    let req = request(app.getHttpServer())[method](`/api/v1/platform${path}`);
    if (cookie) req = req.set('Cookie', cookie);
    if (body) req = req.send(body);
    return origin ? req.set('Origin', origin) : req;
  };

  async function addPackage(features: string[] = []) {
    const name = `IT Journey ${randomUUID()}`;
    const pkg = await prisma.package.create({
      data: {
        name,
        nameNormalized: name.toLowerCase(),
        nameEn: name,
        nameEnNormalized: `en ${name.toLowerCase()}`,
        features: {
          create: features.map((feature) => ({ feature: feature as never })),
        },
      },
      select: { id: true },
    });
    fixtures.packageIds.push(pkg.id);
    return pkg;
  }

  const translation = (name: string) => [{ locale: 'ar', name }];
  const step1 = (name: string, email: string) => ({
    restaurant: {
      name,
      businessType: 'CAFE',
      branchName: 'Main',
      countryCode: 'EG',
      currencyCode: 'EGP',
      timezone: 'Africa/Cairo',
      defaultLocale: 'ar',
      additionalLocales: ['en'],
    },
    owner: {
      fullName: 'Owner Example',
      phone: '+201000000001',
      email,
      additionalContact: 'Call after 5pm',
    },
    acquisition: {
      sourceType: 'PAID_AD',
      sourcePlatform: 'FACEBOOK',
      campaign: 'Spring campaign',
      adReference: 'AD-42',
    },
  });

  type Ctx = Awaited<ReturnType<typeof start>>;
  async function start(mode: 'REAL' | 'TRIAL', features: string[]) {
    const cookie = await platformLogin(await addAdmin());
    const pkg = await addPackage(features);
    const ownerEmail = `jr-${randomUUID()}@example.test`;
    const name = `IT Journey ${randomUUID()}`;
    const created = await send('post', '/onboarding-cases', cookie, {});
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    fixtures.caseIds.push(id);
    const path = `/onboarding-cases/${id}`;
    const details = step1(name, ownerEmail);
    (details.restaurant as Record<string, unknown>).whatsapp = '+201000000099';
    const saved = await send('patch', path, cookie, {
      revision: 1,
      details,
      mode,
      modeConfig: { packageId: pkg.id, trialDays: 14 },
    });
    expect(saved.status).toBe(200);
    return {
      cookie,
      pkg,
      id,
      path,
      ownerEmail,
      name,
      revision: saved.body.data.revision as number,
      key: randomUUID(),
    };
  }

  async function patch(c: Ctx, body: Record<string, unknown>) {
    const res = await send('patch', c.path, c.cookie, {
      revision: c.revision,
      ...body,
    });
    expect(res.status).toBe(200);
    c.revision = res.body.data.revision as number;
    return res.body.data as {
      problems: { operations?: unknown };
    };
  }

  async function stageMenuImage(c: Ctx, buffer: Buffer) {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/platform${c.path}/menu-images`)
      .set('Cookie', c.cookie)
      .set('Origin', platformOrigin)
      .attach('image', buffer, {
        filename: 'dish.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  const draftWith = (imageId: string, productName: string) => ({
    menus: [
      {
        translations: translation('Menu'),
        categories: [
          {
            translations: translation('Category'),
            products: [
              {
                translations: translation(productName),
                price: '10.00',
                variants: [],
                modifierGroups: [],
                image: { source: 'STAGED', imageId },
              },
            ],
          },
        ],
      },
    ],
  });

  async function remember(c: Ctx) {
    const row = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: c.id },
    });
    if (row.restaurantId && !fixtures.restaurantIds.includes(row.restaurantId))
      fixtures.restaurantIds.push(row.restaurantId);
    const user = await prisma.user.findUnique({
      where: { emailNormalized: c.ownerEmail },
      select: { id: true },
    });
    if (user && !fixtures.userIds.includes(user.id))
      fixtures.userIds.push(user.id);
    return row;
  }

  async function trackFiles(restaurantId: string) {
    const r = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { logoAssetPath: true, coverAssetPath: true },
    });
    const products = await prisma.product.findMany({
      where: { restaurantId },
      select: { primaryImageAssetPath: true },
    });
    for (const path of [
      r.logoAssetPath,
      r.coverAssetPath,
      ...products.map((p) => p.primaryImageAssetPath),
    ])
      if (path)
        fixtures.files.push(join(uploadDir, path.replace('/media/', '')));
    return { r, products };
  }

  async function fullJourney(
    c: Ctx,
    operations: Record<string, unknown>,
    interruption: 'menu' | 'trial',
  ) {
    // Branding (optional step): logo + cover staged before the restaurant exists.
    for (const [kind, buffer] of [
      ['logo', png],
      ['cover', cover],
    ] as const) {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/platform${c.path}/branding/${kind}`)
        .set('Cookie', c.cookie)
        .set('Origin', platformOrigin)
        .field('revision', String(c.revision))
        .attach('image', buffer, {
          filename: 'brand.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(200);
      c.revision = res.body.data.revision as number;
    }
    // Branches, hours and ordering (optional step).
    const view = await patch(c, { details: { operations } });
    expect(view.problems.operations).toBeUndefined();
    // Menu with a staged product image.
    const imageId = await stageMenuImage(c, png2);
    await patch(c, { menuDraft: draftWith(imageId, 'Coffee') });
    const reviewed = await send(
      'post',
      `${c.path}/submit-for-review`,
      c.cookie,
      { revision: c.revision },
    );
    expect(reviewed.status).toBe(200);
    c.revision = reviewed.body.data.revision as number;

    const writer = app.get(OnboardingMenuWriterService);
    const sync = app.get(SubscriptionSyncService);
    if (interruption === 'menu')
      jest
        .spyOn(writer, 'publish')
        .mockRejectedValueOnce(new Error('Simulated interruption'));
    else
      jest
        .spyOn(sync, 'syncRestaurant')
        .mockRejectedValueOnce(new Error('Simulated sync failure'));
    const failed = await send('post', `${c.path}/provision`, c.cookie, {
      revision: c.revision,
      provisioningKey: c.key,
      ownerPassword: SECRET,
    });
    expect(failed.status).toBe(200);
    expect(failed.body.data.status).toBe('FAILED');
    const row = await remember(c);
    c.revision = row.revision;
    const tenant = {
      restaurantId: row.restaurantId!,
      owners: await prisma.user.count({
        where: { emailNormalized: c.ownerEmail },
      }),
      branches: (
        await prisma.branch.findMany({
          where: { restaurantId: row.restaurantId! },
          select: { id: true },
        })
      )
        .map((b) => b.id)
        .sort(),
    };
    expect(tenant.owners).toBe(1);
    return { tenant, imageId, view: failed.body.data };
  }

  it('REAL journey: WhatsApp-only package, branding, 3 branches, menu image; interrupted at the menu, repaired, retried to READY', async () => {
    const c = await start('REAL', ['WHATSAPP_ORDERING']);
    const { tenant, imageId, view } = await fullJourney(
      c,
      {
        branches: [
          { key: 'b1', name: 'Maadi', address: '9 Road, Maadi', hours: null },
          { key: 'b2', name: 'Nasr City' },
        ],
        ordering: {},
      },
      'menu',
    );
    // FAILED before the menu: the tenant, owner, branches and attached branding exist exactly once.
    expect(view.menuRecoverable).toBe(true);
    expect(view.lastErrorCode).toBe('ONBOARDING_MENU_PUBLISH_FAILED');
    expect(tenant.branches).toHaveLength(3);
    // Repair only the menu (same staged image kept), then retry on the same provisioning key without a password.
    await patch(c, { menuDraft: draftWith(imageId, 'Repaired Coffee') });
    const retried = await send('post', `${c.path}/retry`, c.cookie, {
      revision: c.revision,
      provisioningKey: c.key,
    });
    expect(retried.status).toBe(200);
    expect(retried.body.data.status).toBe('READY');
    const row = await remember(c);
    expect(row.restaurantId).toBe(tenant.restaurantId);
    const after = await trackFiles(tenant.restaurantId);
    // Exactly one owner / restaurant / the same branches; no duplicates after the retry.
    expect(
      await prisma.user.count({ where: { emailNormalized: c.ownerEmail } }),
    ).toBe(1);
    expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(1);
    expect(
      (
        await prisma.branch.findMany({
          where: { restaurantId: tenant.restaurantId },
          select: { id: true },
        })
      )
        .map((b) => b.id)
        .sort(),
    ).toEqual(tenant.branches);
    const branches = await prisma.branch.findMany({
      where: { restaurantId: tenant.restaurantId },
      orderBy: { name: 'asc' },
    });
    expect(branches.map((b) => [b.name, b.status])).toEqual([
      ['Maadi', 'INACTIVE'],
      ['Main', 'ACTIVE'],
      ['Nasr City', 'INACTIVE'],
    ]);
    // WhatsApp-only package + valid recorded number: WhatsApp ordering is switched on automatically.
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: tenant.restaurantId },
    });
    expect(restaurant.whatsappOrderingEnabled).toBe(true);
    expect(restaurant.whatsappNumber).toBe('+201000000099');
    // Branding attached once; the menu image attached from the staging copy; the repaired menu was published.
    expect(after.r.logoAssetPath).toMatch(/^\/media\/.+\.png$/);
    expect(after.r.coverAssetPath).toMatch(/^\/media\/.+\.png$/);
    expect(after.products).toHaveLength(1);
    expect(after.products[0].primaryImageAssetPath).toMatch(
      /^\/media\/.+\.png$/,
    );
    for (const path of [
      after.r.logoAssetPath!,
      after.r.coverAssetPath!,
      after.products[0].primaryImageAssetPath!,
    ])
      expect(existsSync(join(uploadDir, path.replace('/media/', '')))).toBe(
        true,
      );
    const name = await prisma.productTranslation.findFirstOrThrow({
      where: { product: { restaurantId: tenant.restaurantId } },
    });
    expect(name.name).toBe('Repaired Coffee');
    expect(
      await prisma.menu.count({ where: { restaurantId: tenant.restaurantId } }),
    ).toBe(1);
    // The secret never reaches the case, the audit log or any response.
    const audit = await prisma.platformAuditLog.findMany({
      where: { restaurantId: tenant.restaurantId },
    });
    expect(
      JSON.stringify({ row, audit, view: retried.body.data }),
    ).not.toContain(SECRET);
    // Replay is idempotent.
    const replay = await send('post', `${c.path}/retry`, c.cookie, {
      revision: row.revision,
      provisioningKey: c.key,
    });
    expect(replay.body.data.status).toBe('READY');
    expect(
      await prisma.menu.count({ where: { restaurantId: tenant.restaurantId } }),
    ).toBe(1);
  });

  it('TRIAL journey: combined package keeps Dashboard routing; interrupted after the trial commit, retried once, one subscription', async () => {
    const c = await start('TRIAL', [
      'DASHBOARD_ORDERING',
      'WHATSAPP_ORDERING',
      'TABLE_ORDERING',
    ]);
    const { tenant, view } = await fullJourney(
      c,
      {
        branches: [{ key: 'b1', name: 'Zamalek' }],
        ordering: { destination: 'DASHBOARD' },
      },
      'trial',
    );
    expect(view.lastErrorCode).toBe('ONBOARDING_TRIAL_FAILED');
    expect(
      (await prisma.onboardingCase.findUniqueOrThrow({ where: { id: c.id } }))
        .trialSubscriptionId,
    ).toEqual(expect.any(String));
    expect(tenant.branches).toHaveLength(2);
    const retried = await send('post', `${c.path}/retry`, c.cookie, {
      revision: c.revision,
      provisioningKey: c.key,
    });
    expect(retried.status).toBe(200);
    expect(retried.body.data.status).toBe('READY');
    await remember(c);
    await trackFiles(tenant.restaurantId);
    expect(
      await prisma.subscription.count({
        where: { restaurantId: tenant.restaurantId, kind: 'TRIAL' },
      }),
    ).toBe(1);
    expect(
      await prisma.user.count({ where: { emailNormalized: c.ownerEmail } }),
    ).toBe(1);
    expect(
      (
        await prisma.branch.findMany({
          where: { restaurantId: tenant.restaurantId },
        })
      ).length,
    ).toBe(2);
    // Combined package: the operator kept Dashboard, so WhatsApp ordering stays off (no silent diversion).
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: tenant.restaurantId },
    });
    expect(restaurant.whatsappOrderingEnabled).toBe(false);
    expect(retried.body.data.operations.ordering.decision.routing).toBe(
      'DASHBOARD',
    );
    // Public guest menu renders (honest READY).
    const slug = await prisma.restaurantSlug.findFirstOrThrow({
      where: { restaurantId: tenant.restaurantId, isCurrent: true },
    });
    const publicMenu = await request(app.getHttpServer()).get(
      `/api/v1/public/qr/${slug.slug}/menu`,
    );
    expect(publicMenu.status).toBe(200);
  });

  // ---------------------------------------------------- post-publication races and recovery (release readiness)

  async function readyForReview(c: Ctx, productName = 'Coffee') {
    const imageId = await stageMenuImage(c, png2);
    await patch(c, { menuDraft: draftWith(imageId, productName) });
    const reviewed = await send(
      'post',
      `${c.path}/submit-for-review`,
      c.cookie,
      {
        revision: c.revision,
      },
    );
    expect(reviewed.status).toBe(200);
    c.revision = reviewed.body.data.revision as number;
    return imageId;
  }

  it('a grant change after the menu was published fences the readiness check: the run stays in MENU_SETUP and the same provisioning key resumes it to READY', async () => {
    const c = await start('REAL', ['WHATSAPP_ORDERING']);
    await readyForReview(c);
    const guest = app.get(PublicMenuService);
    const original = guest.getPublicMenu.bind(guest);
    let grantedRevision = 0;
    const spy = jest
      .spyOn(guest, 'getPublicMenu')
      .mockImplementationOnce(async (...args) => {
        // markReady has read the case revision; the operator now changes the import grant (setGrant bumps it).
        const row = await prisma.onboardingCase.findUniqueOrThrow({
          where: { id: c.id },
        });
        expect([row.status, !!row.menuPublishedAt]).toEqual([
          'MENU_SETUP',
          true,
        ]);
        const granted = await send(
          'post',
          `${c.path}/menu-import/grant`,
          c.cookie,
          {
            revision: row.revision,
            reason: 'Post-publication grant change',
          },
        );
        expect(granted.status).toBe(200);
        grantedRevision = granted.body.data.revision as number;
        return original(...args);
      });
    let first;
    try {
      first = await send('post', `${c.path}/provision`, c.cookie, {
        revision: c.revision,
        provisioningKey: c.key,
        ownerPassword: SECRET,
      });
    } finally {
      spy.mockRestore();
    }
    expect(first.status).toBe(200);
    // Neither READY (the stale check must not publish its decision) nor FAILED (the stale failure write is fenced).
    expect(first.body.data.status).toBe('MENU_SETUP');
    expect(first.body.data.revision).toBe(grantedRevision);
    const mid = await remember(c);
    expect(mid.menuPublishedAt).not.toBeNull();
    expect(mid.lastErrorCode).toBeNull();
    // Resume with the SAME key and no password (the tenant exists): exactly one tenant, owner and menu.
    const resumed = await send('post', `${c.path}/provision`, c.cookie, {
      revision: grantedRevision,
      provisioningKey: c.key,
    });
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.status).toBe('READY');
    const row = await remember(c);
    expect(row.restaurantId).toBe(mid.restaurantId);
    // The grant policy is untouched by the resume.
    expect(row.importGrantId).toBe(mid.importGrantId);
    expect(
      await prisma.menu.count({ where: { restaurantId: mid.restaurantId! } }),
    ).toBe(1);
    expect(
      await prisma.user.count({ where: { emailNormalized: c.ownerEmail } }),
    ).toBe(1);
    expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(1);
    await trackFiles(mid.restaurantId!);
  });

  it('REAL journey: an unavailable menu image after publication is replaced by the operator, then the retry reaches READY on the same tenant', async () => {
    const c = await start('REAL', ['WHATSAPP_ORDERING']);
    const imageId = await readyForReview(c);
    const storage = app.get(OnboardingMenuImageStorage);
    const failure = jest
      .spyOn(storage, 'promote')
      .mockRejectedValueOnce(new Error('simulated interruption'));
    const failed = await send('post', `${c.path}/provision`, c.cookie, {
      revision: c.revision,
      provisioningKey: c.key,
      ownerPassword: SECRET,
    });
    failure.mockRestore();
    expect(failed.body.data).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      menuImagesRecoverable: true,
      menuRecoverable: false,
    });
    const mid = await remember(c);
    expect(mid.menuPublishedAt).not.toBeNull();
    // The private bytes are lost for good; the committed menu still references the image.
    await rm(join(stagingDir, `${imageId}.png`));
    // A retry alone cannot succeed...
    const stuck = await send('post', `${c.path}/retry`, c.cookie, {
      revision: mid.revision,
      provisioningKey: c.key,
    });
    expect(stuck.body.data).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
    });
    // ...so the operator uploads a replacement and resolves explicitly. Case details stay uneditable.
    const replacement = await stageMenuImage(
      { ...c, revision: (await remember(c)).revision },
      await solid(40, 40, 99),
    );
    const current = await remember(c);
    const refusedPatch = await send('patch', c.path, c.cookie, {
      revision: current.revision,
      details: { restaurant: { name: 'Renamed' } },
    });
    expect(refusedPatch.status).toBe(409);
    const resolved = await send(
      'post',
      `${c.path}/menu-images/${imageId}/resolve`,
      c.cookie,
      {
        revision: current.revision,
        action: 'REPLACE',
        replacementImageId: replacement,
      },
    );
    expect(resolved.status).toBe(200);
    const retried = await send('post', `${c.path}/retry`, c.cookie, {
      revision: resolved.body.data.revision,
      provisioningKey: c.key,
    });
    expect(retried.body.data.status).toBe('READY');
    const row = await remember(c);
    expect(row.restaurantId).toBe(mid.restaurantId);
    const after = await trackFiles(mid.restaurantId!);
    expect(after.products).toHaveLength(1);
    expect(after.products[0].primaryImageAssetPath).toBe(
      `/media/${replacement}.png`,
    );
    expect(existsSync(join(uploadDir, `${replacement}.png`))).toBe(true);
    expect(existsSync(join(uploadDir, `${imageId}.png`))).toBe(false);
    expect(
      await prisma.menu.count({ where: { restaurantId: mid.restaurantId! } }),
    ).toBe(1);
  });

  it('REAL journey: omitting an unavailable branding image after tenant creation completes without recreating the tenant', async () => {
    const c = await start('REAL', ['WHATSAPP_ORDERING']);
    const res = await request(app.getHttpServer())
      .post(`/api/v1/platform${c.path}/branding/logo`)
      .set('Cookie', c.cookie)
      .set('Origin', platformOrigin)
      .field('revision', String(c.revision))
      .attach('image', png, {
        filename: 'brand.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(200);
    c.revision = res.body.data.revision as number;
    await readyForReview(c);
    const asset = await prisma.onboardingCaseAsset.findFirstOrThrow({
      where: { caseId: c.id },
    });
    await rm(join(stagingDir, `${asset.id}.png`));
    const failed = await send('post', `${c.path}/provision`, c.cookie, {
      revision: c.revision,
      provisioningKey: c.key,
      ownerPassword: SECRET,
    });
    expect(failed.body.data).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
      brandingRecoverable: true,
    });
    const mid = await remember(c);
    const omitted = await send('delete', `${c.path}/branding/logo`, c.cookie, {
      revision: mid.revision,
    });
    expect(omitted.status).toBe(200);
    const retried = await send('post', `${c.path}/retry`, c.cookie, {
      revision: omitted.body.data.revision,
      provisioningKey: c.key,
    });
    expect(retried.body.data.status).toBe('READY');
    const row = await remember(c);
    expect(row.restaurantId).toBe(mid.restaurantId);
    expect((await trackFiles(mid.restaurantId!)).r.logoAssetPath).toBeNull();
    expect(
      await prisma.user.count({ where: { emailNormalized: c.ownerEmail } }),
    ).toBe(1);
  });
});
