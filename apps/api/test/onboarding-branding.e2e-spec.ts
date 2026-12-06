/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment --
 * supertest exposes `response.body` as `any`; the assertions below read the JSON envelope directly, exactly like
 * the other HTTP e2e specs in this folder. */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm } from 'node:fs/promises';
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
import type { Prisma } from './../src/generated/prisma/client';
import { ImageStorageService } from './../src/storage/image-storage.service';
import { OnboardingBrandingService } from './../src/platform/onboarding/onboarding-branding.service';
import { OnboardingBrandingStorage } from './../src/platform/onboarding/onboarding-branding-storage';
import { OnboardingMenuImageStorage } from './../src/platform/onboarding/onboarding-menu-image-storage';
import { OnboardingMenuImagesService } from './../src/platform/onboarding/onboarding-menu-images.service';
import { PlatformAuditService } from './../src/platform/platform-audit.service';

/**
 * Onboarding V2 branding (logo / cover) against real PostgreSQL through the real Nest app: staging, replace, remove,
 * preview, expiry / cancellation / orphan cleanup, and the idempotent provisioning ATTACH step.
 * Isolation: see `support/sandbox-guard.ts`; without TABLE_SESSION_IT_DATABASE_URL the suite is skipped.
 */

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const ADMIN_PASSWORD = 'Platform-Admin-Pw-1';
const SECRET = 'Sup3r-Secret-Owner-Pw';
const CLIENT_NAME = 'my private logo name.png';

describeSandbox('Onboarding branding (real PostgreSQL)', () => {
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

  function upload(
    c: { cookie: string; path: string },
    kind: string,
    buffer: Buffer | null,
    revision: number,
    options: {
      mime?: string;
      cookie?: string | null;
      origin?: string | null;
      field?: string;
    } = {},
  ) {
    let req = request(app.getHttpServer()).post(
      `/api/v1/platform${c.path}/branding/${kind}`,
    );
    const cookie = options.cookie === undefined ? c.cookie : options.cookie;
    if (cookie) req = req.set('Cookie', cookie);
    const origin =
      options.origin === undefined ? platformOrigin : options.origin;
    if (origin) req = req.set('Origin', origin);
    req = req.field('revision', String(revision));
    if (buffer)
      req = req.attach(options.field ?? 'image', buffer, {
        filename: CLIENT_NAME,
        contentType: options.mime ?? 'image/png',
      });
    return req;
  }

  const stagedFiles = () =>
    existsSync(stagingDir) ? readdirSync(stagingDir).sort() : [];
  const activeRows = (caseId: string) =>
    prisma.onboardingCaseAsset.findMany({
      where: { caseId, status: { in: ['STAGED', 'ATTACHED'] } },
    });

  async function addPackage() {
    const name = `IT Branding ${randomUUID()}`;
    const pkg = await prisma.package.create({
      data: {
        name,
        nameNormalized: name.toLowerCase(),
        nameEn: name,
        nameEnNormalized: `en ${name.toLowerCase()}`,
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
  async function start(
    mode: 'REAL' | 'TRIAL' | 'DEMO' = 'REAL',
    loginCookie?: string,
  ) {
    const cookie = loginCookie ?? (await platformLogin(await addAdmin()));
    const pkg = await addPackage();
    const ownerEmail = `br-${randomUUID()}@example.test`;
    const name = `IT Branding ${randomUUID()}`;
    const created = await send('post', '/onboarding-cases', cookie, {});
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    fixtures.caseIds.push(id);
    const path = `/onboarding-cases/${id}`;
    const saved = await send('patch', path, cookie, {
      revision: 1,
      details: step1(name, ownerEmail),
      mode,
      modeConfig: {
        packageId: pkg.id,
        ...(mode === 'DEMO'
          ? { demoKind: 'cafe', demoHours: 24 }
          : { trialDays: 14 }),
      },
      ...(mode !== 'DEMO' ? { menuDraft: menu } : {}),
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

  /** Uploads and tracks the revision. */
  async function put(c: Ctx, kind: 'logo' | 'cover', buffer: Buffer) {
    const res = await upload(c, kind, buffer, c.revision);
    expect(res.status).toBe(200);
    c.revision = res.body.data.revision as number;
    return res;
  }

  async function review(c: Ctx) {
    const res = await send('post', `${c.path}/submit-for-review`, c.cookie, {
      revision: c.revision,
    });
    expect(res.status).toBe(200);
    c.revision = res.body.data.revision as number;
  }

  function final(c: Ctx, retry = false, password: string | null = SECRET) {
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

  /** Tracks the final media files of a restaurant so afterAll removes them. */
  async function trackFinalFiles(restaurantId: string) {
    const r = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { logoAssetPath: true, coverAssetPath: true },
    });
    for (const p of [r.logoAssetPath, r.coverAssetPath])
      if (p?.startsWith('/media/'))
        fixtures.files.push(join(uploadDir, p.slice('/media/'.length)));
    return r;
  }

  const FORBIDDEN = /\/media\/|onboarding-staging|my private logo name/;

  it.each(['branding', 'menu'] as const)(
    'keeps a pending %s upload through both orphan sweeps before its PostgreSQL commit',
    async (kind) => {
      const c = await start();
      let release!: () => void;
      let reached!: (id: string) => void;
      const paused = new Promise<string>((resolve) => {
        reached = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pause = async (id: string) => {
        const path = join(stagingDir, `${id}.png`);
        fixtures.files.push(path, join(stagingDir, `.pending-${id}`));
        const old = new Date(Date.now() - 2 * 60 * 60_000);
        utimesSync(path, old, old);
        reached(id);
        await resume;
      };
      const branding = app.get(OnboardingBrandingStorage);
      const menuStorage = app.get(OnboardingMenuImageStorage);
      const originalBranding = branding.writeStaged.bind(branding);
      const originalMenu = menuStorage.write.bind(menuStorage);
      const spy =
        kind === 'branding'
          ? jest
              .spyOn(branding, 'writeStaged')
              .mockImplementation(async (...args) => {
                await originalBranding(...args);
                await pause(args[0]);
              })
          : jest
              .spyOn(menuStorage, 'write')
              .mockImplementation(async (...args) => {
                await originalMenu(...args);
                await pause(args[0]);
              });
      const pending =
        kind === 'branding'
          ? upload(c, 'logo', png, c.revision).then((response) => response)
          : request(app.getHttpServer())
              .post(`/api/v1/platform${c.path}/menu-images`)
              .set('Cookie', c.cookie)
              .set('Origin', platformOrigin)
              .attach('image', png, {
                filename: 'test.png',
                contentType: 'image/png',
              })
              .then((response) => response);
      try {
        const id = await paused;
        await app.get(OnboardingBrandingService).cleanup();
        await app.get(OnboardingMenuImagesService).sweep();
        expect(existsSync(join(stagingDir, `${id}.png`))).toBe(true);
        release();
        expect((await pending).status).toBe(kind === 'branding' ? 200 : 201);
        const owner =
          kind === 'branding'
            ? await prisma.onboardingCaseAsset.findUnique({ where: { id } })
            : await prisma.onboardingCaseMenuImage.findUnique({
                where: { id },
              });
        expect(owner).not.toBeNull();
        expect(await readFile(join(stagingDir, `${id}.png`))).toEqual(png);
      } finally {
        release();
        spy.mockRestore();
      }
    },
  );

  it.each(['branding', 'menu'] as const)(
    'retains the %s file and marker when post-commit marker cleanup fails',
    async (kind) => {
      const c = await start();
      const storage =
        kind === 'branding'
          ? app.get(OnboardingBrandingStorage)
          : app.get(OnboardingMenuImageStorage);
      let imageId = '';
      const spy = jest
        .spyOn(storage, 'finishWrite')
        .mockImplementation((id) => {
          imageId = id;
          return Promise.reject(new Error('response lost'));
        });
      try {
        const response =
          kind === 'branding'
            ? await upload(c, 'logo', png, c.revision)
            : await request(app.getHttpServer())
                .post(`/api/v1/platform${c.path}/menu-images`)
                .set('Cookie', c.cookie)
                .set('Origin', platformOrigin)
                .attach('image', png, {
                  filename: 'test.png',
                  contentType: 'image/png',
                });
        expect(response.status).toBe(500);
        expect(imageId).not.toBe('');
        const path = join(stagingDir, `${imageId}.png`);
        const marker = join(stagingDir, `.pending-${imageId}`);
        fixtures.files.push(path, marker);
        const old = new Date(Date.now() - 2 * 60 * 60_000);
        utimesSync(path, old, old);
        await app.get(OnboardingBrandingService).cleanup();
        await app.get(OnboardingMenuImagesService).sweep();
        expect(existsSync(marker)).toBe(true);
        expect(await readFile(path)).toEqual(png);
        const owner =
          kind === 'branding'
            ? await prisma.onboardingCaseAsset.findUnique({
                where: { id: imageId },
              })
            : await prisma.onboardingCaseMenuImage.findUnique({
                where: { id: imageId },
              });
        expect(owner).not.toBeNull();
      } finally {
        spy.mockRestore();
      }
    },
  );

  it('keeps a committed branding file when the transaction response is lost', async () => {
    const c = await start();
    const storage = app.get(OnboardingBrandingStorage);
    const originalWrite = storage.writeStaged.bind(storage);
    const originalTransaction = prisma.$transaction.bind(prisma);
    let id = '';
    let txSpy: jest.SpyInstance | undefined;
    const writeSpy = jest
      .spyOn(storage, 'writeStaged')
      .mockImplementation(async (...args) => {
        await originalWrite(...args);
        id = args[0];
        txSpy = jest
          .spyOn(prisma, '$transaction')
          .mockImplementationOnce((...txArgs) => {
            const result = Reflect.apply(originalTransaction, prisma, txArgs);
            return result.then(() => {
              throw new Error('commit response lost');
            });
          });
      });
    try {
      expect((await upload(c, 'logo', png, c.revision)).status).toBe(500);
      txSpy?.mockRestore();
      const path = join(stagingDir, `${id}.png`);
      const marker = join(stagingDir, `.pending-${id}`);
      fixtures.files.push(path, marker);
      expect(
        await prisma.onboardingCaseAsset.findUnique({ where: { id } }),
      ).not.toBeNull();
      const old = new Date(Date.now() - 2 * 60 * 60_000);
      utimesSync(path, old, old);
      await app.get(OnboardingBrandingService).cleanup();
      await app.get(OnboardingMenuImagesService).sweep();
      expect(existsSync(marker)).toBe(true);
      expect(await readFile(path)).toEqual(png);
    } finally {
      txSpy?.mockRestore();
      writeSpy.mockRestore();
    }
  });

  it('keeps a committed menu image when the transaction response is lost', async () => {
    const c = await start();
    const storage = app.get(OnboardingMenuImageStorage);
    const originalWrite = storage.write.bind(storage);
    const originalTransaction = prisma.$transaction.bind(prisma);
    let id = '';
    const writeSpy = jest
      .spyOn(storage, 'write')
      .mockImplementation(async (...args) => {
        id = args[0];
        await originalWrite(...args);
      });
    const txSpy = jest
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce((...args) => {
        const result = Reflect.apply(originalTransaction, prisma, args);
        return result.then(() => {
          throw new Error('commit response lost');
        });
      });
    try {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/platform${c.path}/menu-images`)
        .set('Cookie', c.cookie)
        .set('Origin', platformOrigin)
        .attach('image', png, {
          filename: 'test.png',
          contentType: 'image/png',
        });
      expect(response.status).toBe(500);
      txSpy.mockRestore();
      const path = join(stagingDir, `${id}.png`);
      const marker = join(stagingDir, `.pending-${id}`);
      fixtures.files.push(path, marker);
      expect(
        await prisma.onboardingCaseMenuImage.findUnique({ where: { id } }),
      ).not.toBeNull();
      const old = new Date(Date.now() - 2 * 60 * 60_000);
      utimesSync(path, old, old);
      await app.get(OnboardingBrandingService).cleanup();
      await app.get(OnboardingMenuImagesService).sweep();
      expect(existsSync(marker)).toBe(true);
      expect(await readFile(path)).toEqual(png);
    } finally {
      txSpy.mockRestore();
      writeSpy.mockRestore();
    }
  });

  it('retains a menu marker when the transaction times out before the file operation settles', async () => {
    const c = await start();
    const storage = app.get(OnboardingMenuImageStorage);
    const original = storage.write.bind(storage);
    const originalTransaction = prisma.$transaction.bind(prisma);
    const txSpy = jest
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce((...args) => {
        const callback = args[0];
        return Reflect.apply(originalTransaction, prisma, [
          async (tx: Prisma.TransactionClient) => {
            await tx.$executeRaw`SET LOCAL idle_in_transaction_session_timeout = '1s'`;
            return callback(tx);
          },
          ...args.slice(1),
        ]) as never;
      });
    let release!: () => void;
    let reached!: (id: string) => void;
    let finished!: () => void;
    const paused = new Promise<string>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completed = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const spy = jest
      .spyOn(storage, 'write')
      .mockImplementation(async (...args) => {
        reached(args[0]);
        await resume;
        await original(...args);
        finished();
      });
    const requestPromise = request(app.getHttpServer())
      .post(`/api/v1/platform${c.path}/menu-images`)
      .set('Cookie', c.cookie)
      .set('Origin', platformOrigin)
      .attach('image', png, { filename: 'test.png', contentType: 'image/png' })
      .then((response) => response);
    try {
      const id = await paused;
      const path = join(stagingDir, `${id}.png`);
      const marker = join(stagingDir, `.pending-${id}`);
      fixtures.files.push(path, marker);
      txSpy.mockRestore();
      // The second connection acquires the case lock only once PostgreSQL has
      // terminated the idle upload transaction; the filesystem write is still paused.
      await prisma.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${c.id}::uuid FOR UPDATE`;
      expect(existsSync(marker)).toBe(true);
      await app.get(OnboardingBrandingService).cleanup();
      await app.get(OnboardingMenuImagesService).sweep();
      release();
      await completed;
      expect((await requestPromise).status).toBe(500);
      const old = new Date(Date.now() - 2 * 60 * 60_000);
      utimesSync(path, old, old);
      await app.get(OnboardingBrandingService).cleanup();
      await app.get(OnboardingMenuImagesService).sweep();
      expect(existsSync(marker)).toBe(true);
      expect(await readFile(path)).toEqual(png);
    } finally {
      release();
      txSpy.mockRestore();
      spy.mockRestore();
      await requestPromise.catch(() => undefined);
    }
  }, 20_000);

  it('does not finalize away an upload waiting for its post-commit response', async () => {
    const c = await start();
    const storage = app.get(OnboardingMenuImageStorage);
    const original = storage.finishWrite.bind(storage);
    let release!: () => void;
    let reached!: (id: string) => void;
    const paused = new Promise<string>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = jest
      .spyOn(storage, 'finishWrite')
      .mockImplementation(async (id) => {
        reached(id);
        await resume;
        await original(id);
      });
    const requestPromise = request(app.getHttpServer())
      .post(`/api/v1/platform${c.path}/menu-images`)
      .set('Cookie', c.cookie)
      .set('Origin', platformOrigin)
      .attach('image', png, { filename: 'test.png', contentType: 'image/png' })
      .then((response) => response);
    try {
      const id = await paused;
      fixtures.files.push(
        join(stagingDir, `${id}.png`),
        join(stagingDir, `.pending-${id}`),
      );
      await prisma.onboardingCase.update({
        where: { id: c.id },
        data: { menuPublishedAt: new Date() },
      });
      await expect(
        app.get(OnboardingMenuImagesService).finalizePublished(c.id),
      ).rejects.toThrow();
      expect(
        await prisma.onboardingCaseMenuImage.findUnique({ where: { id } }),
      ).not.toBeNull();
      expect(await readFile(join(stagingDir, `${id}.png`))).toEqual(png);
      release();
      expect((await requestPromise).status).toBe(201);
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it('protects an aged active branding temporary file and fails closed on marker lookup errors', async () => {
    const storage = app.get(OnboardingBrandingStorage);
    const id = randomUUID();
    await storage.beginWrite(id, true);
    const marker = join(stagingDir, `.pending-${id}`);
    const temporary = join(stagingDir, `.tmp-${id}`);
    const orphanId = randomUUID();
    const orphan = join(stagingDir, `${orphanId}.png`);
    fixtures.files.push(marker, temporary, orphan);
    writeFileSync(temporary, png);
    writeFileSync(orphan, png);
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(temporary, old, old);
    utimesSync(orphan, old, old);
    const original = storage.isWritePending.bind(storage);
    const spy = jest
      .spyOn(storage, 'isWritePending')
      .mockImplementation((candidate) =>
        candidate === orphanId
          ? Promise.reject(new Error('marker stat failed'))
          : original(candidate),
      );
    try {
      await expect(
        app.get(OnboardingBrandingService).cleanup(),
      ).rejects.toThrow('marker stat failed');
      expect(existsSync(temporary)).toBe(true);
      expect(existsSync(orphan)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves the previous branding when a replacement write fails', async () => {
    const c = await start();
    await put(c, 'logo', png);
    const [previous] = await activeRows(c.id);
    const storage = app.get(OnboardingBrandingStorage);
    const spy = jest
      .spyOn(storage, 'writeStaged')
      .mockRejectedValueOnce(new Error('disk failed'));
    try {
      expect((await upload(c, 'logo', png2, c.revision)).status).toBe(500);
      const [stillActive] = await activeRows(c.id);
      expect(stillActive.id).toBe(previous.id);
      expect(await readFile(join(stagingDir, `${previous.id}.png`))).toEqual(
        png,
      );
    } finally {
      spy.mockRestore();
    }
  });

  // ---------------------------------------------------------------- guards

  it('refuses without a platform session, from a foreign Origin, without an Origin, and for an unknown kind', async () => {
    const c = await start();
    const before = stagedFiles();
    expect(
      (await upload(c, 'logo', png, c.revision, { cookie: null })).status,
    ).toBe(401);
    expect(
      (
        await upload(c, 'logo', png, c.revision, {
          origin: 'http://evil.example.test',
        })
      ).status,
    ).toBe(403);
    expect(
      (await upload(c, 'logo', png, c.revision, { origin: null })).status,
    ).toBe(403);
    expect(
      (await send('delete', `${c.path}/branding/logo`, null, { revision: 1 }))
        .status,
    ).toBe(401);
    expect(
      (
        await send(
          'delete',
          `${c.path}/branding/logo`,
          c.cookie,
          { revision: c.revision },
          'http://evil.example.test',
        )
      ).status,
    ).toBe(403);
    expect(
      (await send('get', `${c.path}/branding/logo/preview`, null)).status,
    ).toBe(401);
    expect(
      (
        await send(
          'get',
          `${c.path}/branding/logo/preview`,
          'platform_session=nope',
        )
      ).status,
    ).toBe(401);
    const unknown = await upload(c, 'banner', png, c.revision);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('ONBOARDING_BRANDING_NOT_FOUND');
    expect(stagedFiles()).toEqual(before);
    expect(
      await prisma.onboardingCaseAsset.count({ where: { caseId: c.id } }),
    ).toBe(0);
  });

  // ---------------------------------------------------------------- validation

  it('rejects SVG, wrong signatures, oversized files, bad cover dimensions and a missing file, staging nothing', async () => {
    const c = await start();
    const before = stagedFiles();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const cases: [string, Buffer | null, string, number, string, string?][] = [
      ['logo', svg, 'image/svg+xml', 400, 'INVALID_IMAGE_TYPE'],
      ['logo', svg, 'image/png', 400, 'INVALID_IMAGE_TYPE'],
      [
        'logo',
        Buffer.from('GIF89a-not-allowed'),
        'image/gif',
        400,
        'INVALID_IMAGE_TYPE',
      ],
      ['logo', png, 'image/jpeg', 400, 'INVALID_IMAGE_TYPE'],
      [
        'logo',
        Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]),
        'image/png',
        400,
        'IMAGE_TOO_LARGE',
      ],
      ['logo', png.subarray(0, 60), 'image/png', 400, 'IMAGE_UNREADABLE'],
      ['logo', null, 'image/png', 400, 'IMAGE_REQUIRED'],
      ['logo', png, 'image/png', 400, 'IMAGE_REQUIRED', 'file'],
      [
        'cover',
        await solid(400, 200, 5),
        'image/png',
        400,
        'COVER_IMAGE_TOO_SMALL',
      ],
      [
        'cover',
        await solid(1000, 1000, 5),
        'image/png',
        400,
        'COVER_IMAGE_INVALID_ASPECT_RATIO',
      ],
      [
        'logo',
        await solid(6001, 20, 5),
        'image/png',
        400,
        'IMAGE_DIMENSIONS_TOO_LARGE',
      ],
    ];
    for (const [kind, buffer, mime, status, code, field] of cases) {
      const res = await upload(c, kind, buffer, c.revision, { mime, field });
      expect([kind, res.status, res.body.error?.code]).toEqual([
        kind,
        status,
        code,
      ]);
    }
    expect(stagedFiles()).toEqual(before);
    expect(
      await prisma.onboardingCaseAsset.count({ where: { caseId: c.id } }),
    ).toBe(0);
    expect(
      (await prisma.onboardingCase.findUniqueOrThrow({ where: { id: c.id } }))
        .revision,
    ).toBe(c.revision);
  });

  // ---------------------------------------------------------------- stage / preview / replace / remove

  it('stages a logo and a cover, previews them privately and never exposes a path', async () => {
    const c = await start();
    const first = await put(c, 'logo', png);
    const second = await put(c, 'cover', cover);
    expect(first.body.data.revision).toBeLessThan(second.body.data.revision);
    const view = second.body.data;
    expect(view.branding.logo).toMatchObject({
      present: true,
      contentType: 'image/png',
      bytes: png.length,
      width: 320,
      height: 240,
      attached: false,
      expired: false,
    });
    expect(view.branding.cover).toMatchObject({
      present: true,
      width: 1600,
      height: 900,
    });
    expect(view.brandingWarnings).toEqual([]);
    expect(
      Date.parse(view.branding.logo.expiresAt) -
        Date.parse(view.branding.logo.stagedAt),
    ).toBe(7 * 24 * 3600_000);
    // The staged files are private, server-named, and NOT in the public media directory.
    const rows = await activeRows(c.id);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(true);
      expect(existsSync(join(uploadDir, `${row.id}.png`))).toBe(false);
    }
    expect(JSON.stringify(view)).not.toMatch(FORBIDDEN);
    expect(JSON.stringify(view)).not.toContain(rows[0].id);

    const preview = await send(
      'get',
      `${c.path}/branding/logo/preview`,
      c.cookie,
    )
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toBe('image/png');
    expect(preview.headers['cache-control']).toBe('private, no-store');
    expect(preview.headers['x-content-type-options']).toBe('nosniff');
    expect(preview.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
    expect(Buffer.compare(preview.body as Buffer, png)).toBe(0);
    // The public media route does not serve staged files by any name.
    const audit = await prisma.platformAuditLog.findMany({
      where: {
        action: 'onboarding.branding_staged',
        details: { path: ['caseId'], equals: c.id },
      },
    });
    expect(audit).toHaveLength(2);
    expect(
      audit.every(
        (event) => event.restaurantId === null && event.restaurantName === null,
      ),
    ).toBe(true);
    expect(JSON.stringify(audit)).not.toMatch(FORBIDDEN);
    expect(audit[0].details).toMatchObject({
      contentType: 'image/png',
      replaced: false,
    });
  });

  it('replaces atomically: one active asset, the superseded file is cleaned, the new bytes are served', async () => {
    const c = await start();
    await put(c, 'logo', png);
    const [old] = await activeRows(c.id);
    const replaced = await put(c, 'logo', png2);
    expect(replaced.body.data.branding.logo).toMatchObject({
      width: 300,
      height: 300,
      bytes: png2.length,
    });
    const active = await activeRows(c.id);
    expect(active).toHaveLength(1);
    expect(active[0].id).not.toBe(old.id);
    expect(existsSync(join(stagingDir, `${old.id}.png`))).toBe(false);
    expect(existsSync(join(stagingDir, `${active[0].id}.png`))).toBe(true);
    const oldRow = await prisma.onboardingCaseAsset.findUniqueOrThrow({
      where: { id: old.id },
    });
    expect(oldRow).toMatchObject({
      status: 'DISCARDED',
      discardReason: 'REPLACED',
    });
    expect(oldRow.filesCleanedAt).not.toBeNull();
    const preview = await send(
      'get',
      `${c.path}/branding/logo/preview`,
      c.cookie,
    )
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(Buffer.compare(preview.body as Buffer, png2)).toBe(0);
    // Concurrent replacements keep the one-active invariant.
    const [a, b] = await Promise.all([
      upload(c, 'cover', cover, c.revision),
      upload(c, 'cover', cover, c.revision),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(
      (await activeRows(c.id)).filter((row) => row.kind === 'COVER'),
    ).toHaveLength(1);
    const files = stagedFiles().filter((name) => !name.startsWith('.tmp'));
    const rowsNow = await prisma.onboardingCaseAsset.findMany({
      where: { caseId: c.id },
    });
    for (const row of rowsNow)
      if (row.status === 'STAGED') expect(files).toContain(`${row.id}.png`);
  });

  it('removes an asset, cleans its file, and refuses a second removal', async () => {
    const c = await start();
    await put(c, 'logo', png);
    const [row] = await activeRows(c.id);
    const removed = await send('delete', `${c.path}/branding/logo`, c.cookie, {
      revision: c.revision,
    });
    expect(removed.status).toBe(200);
    c.revision = removed.body.data.revision as number;
    expect(removed.body.data.branding.logo.present).toBe(false);
    expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(false);
    expect(await activeRows(c.id)).toHaveLength(0);
    expect(
      (await send('get', `${c.path}/branding/logo/preview`, c.cookie)).status,
    ).toBe(404);
    const again = await send('delete', `${c.path}/branding/logo`, c.cookie, {
      revision: c.revision,
    });
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('ONBOARDING_BRANDING_NOT_FOUND');
    expect(
      await prisma.platformAuditLog.count({
        where: {
          action: 'onboarding.branding_removed',
          details: { path: ['caseId'], equals: c.id },
        },
      }),
    ).toBe(1);
  });

  it('detects a revision conflict between two operators and leaves no file behind', async () => {
    const c = await start();
    const other = await platformLogin(await addAdmin());
    const stale = c.revision;
    await put(c, 'logo', png);
    const before = stagedFiles();
    const conflict = await upload(
      { ...c, cookie: other },
      'cover',
      cover,
      stale,
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatchObject({
      code: 'ONBOARDING_REVISION_CONFLICT',
      details: { currentRevision: c.revision },
    });
    const conflictDelete = await send(
      'delete',
      `${c.path}/branding/logo`,
      other,
      { revision: stale },
    );
    expect(conflictDelete.status).toBe(409);
    expect(stagedFiles()).toEqual(before);
    expect(await activeRows(c.id)).toHaveLength(1);
    const ok = await upload(
      { ...c, cookie: other },
      'cover',
      cover,
      c.revision,
    );
    expect(ok.status).toBe(200);
  });

  it('is refused for DEMO, cancelled and non-editable cases', async () => {
    const demo = await start('DEMO');
    const before = stagedFiles();
    const demoRes = await upload(demo, 'logo', png, demo.revision);
    expect(demoRes.status).toBe(409);
    expect(demoRes.body.error.code).toBe('ONBOARDING_NOT_EDITABLE');

    const cancelled = await start();
    await put(cancelled, 'logo', png);
    const cancel = await send(
      'post',
      `${cancelled.path}/cancel`,
      cancelled.cookie,
      {
        revision: cancelled.revision,
      },
    );
    expect(cancel.status).toBe(200);
    cancelled.revision = cancel.body.data.revision as number;
    expect(
      (await upload(cancelled, 'cover', cover, cancelled.revision)).body.error
        .code,
    ).toBe('ONBOARDING_NOT_EDITABLE');
    expect(
      (
        await send(
          'delete',
          `${cancelled.path}/branding/logo`,
          cancelled.cookie,
          { revision: cancelled.revision },
        )
      ).status,
    ).toBe(409);

    const locked = await start();
    await put(locked, 'logo', png);
    const beforeRefused = stagedFiles();
    for (const status of [
      'PROVISIONING',
      'MENU_SETUP',
      'READY',
      'FAILED',
    ] as const) {
      await prisma.onboardingCase.update({
        where: { id: locked.id },
        data: { status },
      });
      const res = await upload(locked, 'cover', cover, locked.revision);
      expect([status, res.status]).toEqual([status, 409]);
    }
    // Refused uploads never leave a file behind (`before` predates the two staged logos of this test).
    expect(stagedFiles()).toEqual(beforeRefused);
    expect(beforeRefused.length).toBeGreaterThan(before.length);
  });

  // ---------------------------------------------------------------- tenant isolation

  it('keeps assets of one case away from another case (read, replace and attach)', async () => {
    const cookie = await platformLogin(await addAdmin());
    const a = await start('REAL', cookie);
    const b = await start('REAL', cookie);
    await put(a, 'logo', png);
    expect(
      (await send('get', `${b.path}/branding/logo/preview`, cookie)).status,
    ).toBe(404);
    expect(
      (
        await send(
          'get',
          `/onboarding-cases/${randomUUID()}/branding/logo/preview`,
          cookie,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await send(
          'get',
          `/onboarding-cases/not-a-uuid/branding/logo/preview`,
          cookie,
        )
      ).status,
    ).toBe(404);
    const bView = await send('get', b.path, cookie);
    expect(bView.body.data.branding.logo.present).toBe(false);
    await put(b, 'logo', png2);
    await review(b);
    expect((await final(b)).status).toBe(200);
    const bRow = await remember(b);
    const bRestaurant = await trackFinalFiles(bRow.restaurantId!);
    const bBytes = await readFile(
      join(uploadDir, bRestaurant.logoAssetPath!.slice('/media/'.length)),
    );
    expect(Buffer.compare(bBytes, png2)).toBe(0);
    // Case A is untouched: still staged, never attached anywhere.
    const aRows = await activeRows(a.id);
    expect(aRows).toHaveLength(1);
    expect(aRows[0].status).toBe('STAGED');
    expect(
      await prisma.restaurant.count({
        where: { logoAssetPath: { contains: aRows[0].id } },
      }),
    ).toBe(0);
    expect(existsSync(join(uploadDir, `${aRows[0].id}.png`))).toBe(false);
  });

  // ---------------------------------------------------------------- expiry and cleanup

  it('expires staged assets: the view warns (non-blocking), the sweep keeps a marker and removes the file, re-upload clears it', async () => {
    const c = await start();
    await put(c, 'logo', png);
    await put(c, 'cover', cover);
    await review(c);
    const [logo] = (await activeRows(c.id)).filter(
      (row) => row.kind === 'LOGO',
    );
    await prisma.$executeRaw`UPDATE onboarding_case_assets SET staged_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = ${logo.id}::uuid`;
    // Before the sweep the view already refuses to show it, and the preview is gone.
    const early = (await send('get', c.path, c.cookie)).body.data;
    expect(early.branding.logo).toMatchObject({
      present: false,
      expired: true,
    });
    expect(early.brandingWarnings).toEqual([
      'ONBOARDING_BRANDING_LOGO_EXPIRED',
    ]);
    expect(early.status).toBe('READY_FOR_REVIEW'); // non-blocking
    expect(
      (await send('get', `${c.path}/branding/logo/preview`, c.cookie)).status,
    ).toBe(404);

    await app.get(OnboardingBrandingService).cleanup();
    const marker = await prisma.onboardingCaseAsset.findUniqueOrThrow({
      where: { id: logo.id },
    });
    expect(marker).toMatchObject({
      status: 'DISCARDED',
      discardReason: 'EXPIRED',
    });
    expect(marker.filesCleanedAt).not.toBeNull();
    expect(existsSync(join(stagingDir, `${logo.id}.png`))).toBe(false);
    const after = (await send('get', c.path, c.cookie)).body.data;
    expect(after.revision).toBe(c.revision + 1);
    c.revision = after.revision as number;
    expect(after.branding.logo.expired).toBe(true);
    expect(after.branding.cover.present).toBe(true); // the cover did not expire
    expect(
      await prisma.platformAuditLog.count({
        where: {
          action: 'onboarding.branding_expired',
          details: { path: ['caseId'], equals: c.id },
        },
      }),
    ).toBe(1);

    // Re-uploading replaces the marker; acknowledging (removing) clears the warning.
    const re = await put(c, 'logo', png2);
    expect(re.body.data.branding.logo).toMatchObject({
      present: true,
      expired: false,
    });
    expect(re.body.data.brandingWarnings).toEqual([]);
    await prisma.$executeRaw`UPDATE onboarding_case_assets SET staged_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE case_id = ${c.id}::uuid AND kind = 'LOGO' AND status = 'STAGED'`;
    await app.get(OnboardingBrandingService).cleanup();
    const reload = (await send('get', c.path, c.cookie)).body.data;
    c.revision = reload.revision as number;
    expect(reload.brandingWarnings).toEqual([
      'ONBOARDING_BRANDING_LOGO_EXPIRED',
    ]);
    const ack = await send('delete', `${c.path}/branding/logo`, c.cookie, {
      revision: c.revision,
    });
    expect(ack.status).toBe(200);
    expect(ack.body.data.brandingWarnings).toEqual([]);
    expect(ack.body.data.branding.logo.expired).toBe(false);
  });

  it('does not expire the assets of a case whose restaurant is already being created', async () => {
    const c = await start();
    await put(c, 'logo', png);
    const [row] = await activeRows(c.id);
    await prisma.onboardingCase.update({
      where: { id: c.id },
      data: { status: 'FAILED', restaurantProvisionedAt: new Date() },
    });
    await prisma.$executeRaw`UPDATE onboarding_case_assets SET staged_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = ${row.id}::uuid`;
    await app.get(OnboardingBrandingService).cleanup();
    expect(
      (
        await prisma.onboardingCaseAsset.findUniqueOrThrow({
          where: { id: row.id },
        })
      ).status,
    ).toBe('STAGED');
    expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(true);
  });

  it('clears staged assets when the case is cancelled, and the sweep catches a cancelled or delivered case that was missed', async () => {
    const cancelled = await start();
    await put(cancelled, 'logo', png);
    await put(cancelled, 'cover', cover);
    const rows = await activeRows(cancelled.id);
    const cancel = await send(
      'post',
      `${cancelled.path}/cancel`,
      cancelled.cookie,
      {
        revision: cancelled.revision,
      },
    );
    expect(cancel.status).toBe(200);
    expect(await activeRows(cancelled.id)).toHaveLength(0);
    expect(cancel.body.data.branding.logo.present).toBe(false);
    await app.get(OnboardingBrandingService).cleanup();
    for (const row of rows)
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(false);
    expect(
      await prisma.onboardingCaseAsset.count({
        where: { caseId: cancelled.id },
      }),
    ).toBe(0);

    // Safety net: statuses changed behind the hooks' back.
    for (const status of ['CANCELLED', 'DELIVERED'] as const) {
      const c = await start();
      await put(c, 'logo', png);
      const [row] = await activeRows(c.id);
      await prisma.onboardingCase.update({
        where: { id: c.id },
        data: {
          status,
          ...(status === 'CANCELLED'
            ? { cancelledAt: new Date() }
            : { deliveredAt: new Date() }),
        },
      });
      await app.get(OnboardingBrandingService).cleanup();
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(false);
      expect(
        await prisma.onboardingCaseAsset.count({ where: { caseId: c.id } }),
      ).toBe(0);
    }
  });

  it('removes staged files nothing owns (crash before the row commit) after a grace period only', async () => {
    const orphan = `${randomUUID()}.png`;
    const fresh = `${randomUUID()}.png`;
    const temp = `.tmp-${randomUUID()}`;
    const stranger = 'notes.txt';
    const seed = randomUUID();
    await app
      .get(OnboardingBrandingStorage)
      .writeStaged(seed, 'image/png', png); // creates the directory
    await rm(join(stagingDir, `${seed}.png`), { force: true });
    for (const name of [orphan, fresh, temp, stranger])
      writeFileSync(join(stagingDir, name), 'x');
    const old = new Date(Date.now() - 2 * 3600_000);
    for (const name of [orphan, temp])
      utimesSync(join(stagingDir, name), old, old);
    await app.get(OnboardingBrandingService).cleanup();
    expect(existsSync(join(stagingDir, orphan))).toBe(false);
    expect(existsSync(join(stagingDir, temp))).toBe(false);
    expect(existsSync(join(stagingDir, fresh))).toBe(true); // within the grace period
    expect(existsSync(join(stagingDir, stranger))).toBe(true); // never a file we did not name
    await rm(join(stagingDir, fresh), { force: true });
    await rm(join(stagingDir, stranger), { force: true });
    // A row-owned staged file is never an orphan, however old.
    const c = await start();
    await put(c, 'logo', png);
    const [row] = await activeRows(c.id);
    utimesSync(join(stagingDir, `${row.id}.png`), old, old);
    await app.get(OnboardingBrandingService).cleanup();
    expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(true);
  });

  // ---------------------------------------------------------------- provisioning attach

  describe('provisioning attach', () => {
    it('attaches the logo and cover to the new restaurant and cleans the staged files', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await put(c, 'cover', cover);
      const rows = await activeRows(c.id);
      await review(c);
      const done = await final(c);
      expect(done.status).toBe(200);
      expect(done.body.data.status).toBe('READY');
      expect(JSON.stringify(done.body)).not.toMatch(FORBIDDEN);
      const row = await remember(c);
      const restaurant = await trackFinalFiles(row.restaurantId!);
      const uuidPath = /^\/media\/[0-9a-f-]{36}\.png$/;
      expect(restaurant.logoAssetPath).toMatch(uuidPath);
      expect(restaurant.coverAssetPath).toMatch(uuidPath);
      const logo = rows.find((r) => r.kind === 'LOGO')!;
      expect(restaurant.logoAssetPath).toBe(`/media/${logo.id}.png`);
      expect(
        Buffer.compare(await readFile(join(uploadDir, `${logo.id}.png`)), png),
      ).toBe(0);
      const cov = rows.find((r) => r.kind === 'COVER')!;
      expect(
        Buffer.compare(await readFile(join(uploadDir, `${cov.id}.png`)), cover),
      ).toBe(0);
      for (const r of rows) {
        expect(existsSync(join(stagingDir, `${r.id}.png`))).toBe(false);
        const saved = await prisma.onboardingCaseAsset.findUniqueOrThrow({
          where: { id: r.id },
        });
        expect(saved).toMatchObject({
          status: 'ATTACHED',
          attachedRestaurantId: row.restaurantId,
        });
        expect(saved.filesCleanedAt).not.toBeNull();
      }
      expect(done.body.data.branding.logo).toMatchObject({
        present: true,
        attached: true,
      });
      // The attached final file is public media (served by the existing static mount), staging never was.
      const audit = await prisma.platformAuditLog.findMany({
        where: {
          action: 'onboarding.branding_attached',
          restaurantId: row.restaurantId,
        },
      });
      expect(
        audit.map((a) => (a.details as { outcome: string }).outcome),
      ).toEqual(['APPLIED', 'APPLIED']);
      expect(JSON.stringify(audit)).not.toMatch(FORBIDDEN);
      // A replayed provision is a no-op and never double-attaches.
      expect((await final(c, false, null)).body.data.status).toBe('READY');
      expect(
        await prisma.platformAuditLog.count({
          where: {
            action: 'onboarding.branding_attached',
            restaurantId: row.restaurantId,
          },
        }),
      ).toBe(2);
      // The preview of an attached asset still works (served from the final file), privately.
      expect(
        (await send('get', `${c.path}/branding/logo/preview`, c.cookie)).status,
      ).toBe(200);
      // And it can no longer be replaced or removed from the case.
      const refused = await upload(c, 'logo', png2, row.revision);
      expect(refused.status).toBe(409);
    });

    it('provisions without branding when nothing was uploaded', async () => {
      const c = await start('TRIAL');
      await review(c);
      expect((await final(c)).body.data.status).toBe('READY');
      const row = await remember(c);
      const r = await prisma.restaurant.findUniqueOrThrow({
        where: { id: row.restaurantId! },
      });
      expect(r.logoAssetPath).toBeNull();
      expect(r.coverAssetPath).toBeNull();
      expect(
        await prisma.onboardingCaseAsset.count({ where: { caseId: c.id } }),
      ).toBe(0);
    });

    it('never publishes before the attach transaction commits and retries exactly once', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [row] = await activeRows(c.id);
      const audit = app.get(PlatformAuditService);
      const original = audit.record.bind(audit);
      const crash = jest
        .spyOn(audit, 'record')
        .mockImplementation(async (event, db) => {
          if (event.action === 'onboarding.branding_attached')
            throw new Error('Simulated crash before commit');
          await original(event, db);
        });
      let failed;
      try {
        failed = await final(c);
      } finally {
        crash.mockRestore();
      }
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
        ownerPasswordRequired: false,
      });
      const mid = await remember(c);
      // A failed database transaction must not expose the staged bytes via public media.
      expect(existsSync(join(uploadDir, `${row.id}.png`))).toBe(false);
      fixtures.files.push(join(uploadDir, `${row.id}.png`));
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(true);
      expect(
        (
          await prisma.onboardingCaseAsset.findUniqueOrThrow({
            where: { id: row.id },
          })
        ).status,
      ).toBe('STAGED');
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: mid.restaurantId! },
          })
        ).logoAssetPath,
      ).toBeNull();
      // READY is not claimed while the attach is incomplete.
      expect(mid.status).toBe('FAILED');

      c.revision = mid.revision;
      const retried = await final(c, true, null);
      expect(retried.body.data.status).toBe('READY');
      expect(retried.body.data.lastErrorCode).toBeNull();
      const restaurant = await prisma.restaurant.findUniqueOrThrow({
        where: { id: mid.restaurantId! },
      });
      expect(restaurant.logoAssetPath).toBe(`/media/${row.id}.png`);
      expect(
        Buffer.compare(await readFile(join(uploadDir, `${row.id}.png`)), png),
      ).toBe(0);
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(false);
      expect(
        readdirSync(uploadDir).filter((name) => name.startsWith(row.id)),
      ).toEqual([`${row.id}.png`]);
      expect(
        await prisma.platformAuditLog.count({
          where: {
            action: 'onboarding.branding_attached',
            restaurantId: mid.restaurantId,
          },
        }),
      ).toBe(1);
      expect(await prisma.restaurant.count({ where: { name: c.name } })).toBe(
        1,
      );
      expect(
        await prisma.onboardingCaseAsset.count({
          where: { caseId: c.id, status: 'ATTACHED' },
        }),
      ).toBe(1);
    });

    it('fails closed on a transient error or lost file and resumes after the bytes are restored', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await put(c, 'cover', cover);
      await review(c);
      const storage = app.get(OnboardingBrandingStorage);
      const spy = jest
        .spyOn(storage, 'readStaged')
        .mockResolvedValueOnce({ kind: 'error' });
      let failed;
      try {
        failed = await final(c);
      } finally {
        spy.mockRestore();
      }
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
      });
      const mid = await remember(c);
      expect(mid.restaurantId).toEqual(expect.any(String));
      // Between the attempts the staged cover file is lost for good.
      const cov = (await activeRows(c.id)).find((r) => r.kind === 'COVER')!;
      await rm(join(stagingDir, `${cov.id}.png`));
      c.revision = mid.revision;
      const retried = await final(c, true, null);
      expect(retried.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
      });
      const afterMissing = await remember(c);
      expect(
        (
          await prisma.onboardingCaseAsset.findUniqueOrThrow({
            where: { id: cov.id },
          })
        ).status,
      ).toBe('STAGED');
      writeFileSync(join(stagingDir, `${cov.id}.png`), cover);
      c.revision = afterMissing.revision;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
      const restaurant = await trackFinalFiles(mid.restaurantId!);
      expect(restaurant.logoAssetPath).toEqual(expect.any(String));
      expect(restaurant.coverAssetPath).toEqual(expect.any(String));
      const outcomes = (
        await prisma.platformAuditLog.findMany({
          where: {
            action: 'onboarding.branding_attached',
            details: { path: ['caseId'], equals: c.id },
          },
        })
      )
        .map((a) => (a.details as { outcome: string }).outcome)
        .sort();
      expect(outcomes).toEqual(['APPLIED', 'APPLIED']);
    });

    it('recovers a committed attach if publishing fails, without marking READY early', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const failure = jest
        .spyOn(storage, 'copyToFinal')
        .mockRejectedValueOnce(new Error('simulated interruption'));
      const failed = await final(c);
      failure.mockRestore();
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
      });
      const mid = await remember(c);
      expect(
        (
          await prisma.onboardingCaseAsset.findUniqueOrThrow({
            where: { id: asset.id },
          })
        ).status,
      ).toBe('ATTACHED');
      expect(existsSync(join(uploadDir, `${asset.id}.png`))).toBe(false);
      expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(true);
      c.revision = mid.revision;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
      expect(await readFile(join(uploadDir, `${asset.id}.png`))).toEqual(png);
      expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(false);
    });

    it('sweep repairs a committed attach without deleting the only recovery copy first', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const failure = jest
        .spyOn(storage, 'copyToFinal')
        .mockRejectedValueOnce(new Error('simulated interruption'));
      const failed = await final(c);
      failure.mockRestore();
      expect(failed.body.data.status).toBe('FAILED');
      const mid = await remember(c);
      await app.get(OnboardingBrandingService).cleanup();
      expect(await readFile(join(uploadDir, `${asset.id}.png`))).toEqual(png);
      expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(false);
      c.revision = mid.revision;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
    });

    it('does not publish an obsolete attached image after the owner replaces it', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const failure = jest
        .spyOn(storage, 'copyToFinal')
        .mockRejectedValueOnce(new Error('simulated interruption'));
      const failed = await final(c);
      failure.mockRestore();
      expect(failed.body.data.status).toBe('FAILED');
      const mid = await remember(c);
      const ownerPath = `/media/${randomUUID()}.png`;
      await prisma.restaurant.update({
        where: { id: mid.restaurantId! },
        data: { logoAssetPath: ownerPath },
      });
      await app.get(OnboardingBrandingService).cleanup();
      expect(existsSync(join(uploadDir, `${asset.id}.png`))).toBe(false);
      expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(false);
      c.revision = mid.revision;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: mid.restaurantId! },
          })
        ).logoAssetPath,
      ).toBe(ownerPath);
    });

    it('does not create an orphan when a delayed attach loses a race with cancellation and cleanup', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const original = storage.readStaged.bind(storage);
      let release!: () => void;
      let entered!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let calls = 0;
      const spy = jest
        .spyOn(storage, 'readStaged')
        .mockImplementation(async (...args) => {
          if (++calls === 1) {
            const result = await original(...args);
            entered();
            await gate;
            return result;
          }
          return { kind: 'error' };
        });
      const first = Promise.resolve(final(c));
      try {
        await started;
        const failed = await final(c);
        expect(failed.body.data.status).toBe('FAILED');
        const mid = await remember(c);
        expect(
          (
            await send('post', `${c.path}/cancel`, c.cookie, {
              revision: mid.revision,
            })
          ).status,
        ).toBe(200);
        await app.get(OnboardingBrandingService).cleanup();
        release();
        await first;
        expect(existsSync(join(uploadDir, `${asset.id}.png`))).toBe(false);
        expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(false);
      } finally {
        release();
        spy.mockRestore();
      }
    });

    it('never overwrites a logo the owner set in the meantime, and removes the unused copy', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await put(c, 'cover', cover);
      await review(c);
      const audit = app.get(PlatformAuditService);
      const original = audit.record.bind(audit);
      // Fail the logo attach only, after its file copy.
      const crash = jest
        .spyOn(audit, 'record')
        .mockImplementation(async (event, db) => {
          if (
            event.action === 'onboarding.branding_attached' &&
            (event.details as { kind?: string }).kind === 'LOGO'
          )
            throw new Error('Simulated crash');
          await original(event, db);
        });
      try {
        await final(c);
      } finally {
        crash.mockRestore();
      }
      const mid = await remember(c);
      const ownerLogo = `/media/${randomUUID()}.png`;
      await prisma.restaurant.update({
        where: { id: mid.restaurantId! },
        data: { logoAssetPath: ownerLogo },
      });
      const logo = (await activeRows(c.id)).find((r) => r.kind === 'LOGO');
      expect(logo?.status).toBe('STAGED');
      c.revision = mid.revision;
      const retried = await final(c, true, null);
      expect(retried.body.data.status).toBe('READY');
      const restaurant = await trackFinalFiles(mid.restaurantId!);
      expect(restaurant.logoAssetPath).toBe(ownerLogo);
      expect(restaurant.coverAssetPath).toEqual(
        expect.stringMatching(/^\/media\//),
      );
      // The copy made for the skipped logo is not referenced by anyone and is removed.
      expect(existsSync(join(uploadDir, `${logo!.id}.png`))).toBe(false);
      expect(existsSync(join(stagingDir, `${logo!.id}.png`))).toBe(false);
      const outcomes = (
        await prisma.platformAuditLog.findMany({
          where: {
            action: 'onboarding.branding_attached',
            details: { path: ['caseId'], equals: c.id },
          },
        })
      )
        .map((a) => (a.details as { kind: string; outcome: string }).outcome)
        .sort();
      expect(outcomes).toEqual(['APPLIED', 'OWNER_VALUE_EXISTS']);
    });

    it('proceeds without an asset that expired before the restaurant was created, and keeps the fact visible', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [row] = await activeRows(c.id);
      await prisma.$executeRaw`UPDATE onboarding_case_assets SET staged_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = ${row.id}::uuid`;
      const done = await final(c);
      expect(done.body.data.status).toBe('READY');
      const saved = await remember(c);
      const restaurant = await prisma.restaurant.findUniqueOrThrow({
        where: { id: saved.restaurantId! },
      });
      expect(restaurant.logoAssetPath).toBeNull();
      const expiredAudit = await prisma.platformAuditLog.findFirstOrThrow({
        where: {
          action: 'onboarding.branding_attached',
          details: { path: ['caseId'], equals: c.id },
        },
      });
      expect(expiredAudit).toMatchObject({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        details: { caseId: c.id, outcome: 'EXPIRED' },
      });
      expect(JSON.stringify(expiredAudit.details)).not.toMatch(FORBIDDEN);
      expect(done.body.data.branding.logo).toMatchObject({
        present: false,
        expired: true,
        attached: false,
      });
      expect(existsSync(join(uploadDir, `${row.id}.png`))).toBe(false);
      expect(existsSync(join(stagingDir, `${row.id}.png`))).toBe(false);
    });

    // ------------------------------------------------------------------ publication race (release blocker)

    /** The application's open transactions (idle in transaction) - none may exist while a file write stalls. */
    async function openTransactions() {
      const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint AS n FROM pg_stat_activity
        WHERE datname = current_database() AND state LIKE 'idle in transaction%' AND pid <> pg_backend_pid()`;
      return Number(n);
    }

    it('a publication stalled past the transaction timeout holds no lock, and Staff replacing the logo meanwhile leaves no orphan file', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const write = storage.copyToFinal.bind(storage);
      let release!: () => void;
      let entered!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const started = new Promise<void>((resolve) => (entered = resolve));
      const spy = jest
        .spyOn(storage, 'copyToFinal')
        .mockImplementation(async (...args) => {
          entered();
          await gate;
          return write(...args);
        });
      const first = Promise.resolve(final(c));
      try {
        await started;
        // The write is "in flight" and the attach is already committed. Nothing holds a transaction or a lock.
        expect(await openTransactions()).toBe(0);
        const mid = await remember(c);
        const staffLogo = `/media/${randomUUID()}.png`;
        await prisma.restaurant.update({
          where: { id: mid.restaurantId! },
          data: { logoAssetPath: staffLogo },
        });
        // Staff's own replacement deletes the previous file, which does not exist yet: a no-op, as in production.
        await app
          .get(ImageStorageService)
          .deleteImageBestEffort(`/media/${asset.id}.png`);
        // Longer than the default Prisma interactive-transaction timeout (5 s): under the old design the locks
        // were released here while the write was still pending.
        await new Promise((resolve) => setTimeout(resolve, 5_500));
        expect(await openTransactions()).toBe(0);
        release();
        const done = await first;
        expect(done.body.data.status).toBe('READY');
        const after = await prisma.restaurant.findUniqueOrThrow({
          where: { id: mid.restaurantId! },
        });
        expect(after.logoAssetPath).toBe(staffLogo);
        // The late write landed, was confirmed against the restaurant, found obsolete and removed.
        expect(existsSync(join(uploadDir, `${asset.id}.png`))).toBe(false);
        expect(existsSync(join(stagingDir, `${asset.id}.png`))).toBe(false);
        fixtures.files.push(join(uploadDir, `${asset.id}.png`));
      } finally {
        release();
        spy.mockRestore();
      }
    }, 60_000);

    it('a writer that never confirms (crash after the file landed) is reconciled by the sweep, which keeps checking for a grace period', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [asset] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const failure = jest
        .spyOn(storage, 'copyToFinal')
        .mockRejectedValueOnce(new Error('simulated interruption'));
      expect((await final(c)).body.data.status).toBe('FAILED');
      failure.mockRestore();
      const mid = await remember(c);
      // Staff replaced the logo; then the stalled writer's file lands and the writer is gone.
      await prisma.restaurant.update({
        where: { id: mid.restaurantId! },
        data: { logoAssetPath: `/media/${randomUUID()}.png` },
      });
      const orphan = join(uploadDir, `${asset.id}.png`);
      fixtures.files.push(orphan);
      writeFileSync(orphan, png);
      const sweep = app.get(OnboardingBrandingService);
      await sweep.cleanup();
      expect(existsSync(orphan)).toBe(false);
      // Not stamped yet: a writer stalled while the sweep ran would still be reconciled by the next sweep.
      writeFileSync(orphan, png);
      await sweep.cleanup();
      expect(existsSync(orphan)).toBe(false);
      let row = await prisma.onboardingCaseAsset.findUniqueOrThrow({
        where: { id: asset.id },
      });
      expect(row.filesCleanedAt).toBeNull();
      await prisma.$executeRaw`UPDATE onboarding_case_assets SET attached_at = now() - interval '2 hours' WHERE id = ${asset.id}::uuid`;
      await sweep.cleanup();
      row = await prisma.onboardingCaseAsset.findUniqueOrThrow({
        where: { id: asset.id },
      });
      expect(row.filesCleanedAt).not.toBeNull();
      expect(existsSync(orphan)).toBe(false);
    });

    it('reconciles a late public write even after branding was cleaned and the case row was deleted', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      expect((await final(c)).body.data.status).toBe('READY');
      const saved = await remember(c);
      const [asset] = await activeRows(c.id);
      const path = join(uploadDir, `${asset.id}.png`);
      fixtures.files.push(path);
      expect(
        (
          await prisma.onboardingCaseAsset.findUniqueOrThrow({
            where: { id: asset.id },
          })
        ).filesCleanedAt,
      ).not.toBeNull();
      await prisma.restaurant.update({
        where: { id: saved.restaurantId! },
        data: { logoAssetPath: null },
      });
      await rm(path);
      await prisma.onboardingCase.delete({ where: { id: c.id } });
      // Simulates a publisher delayed longer than any grace, which lands and crashes before its confirmation.
      writeFileSync(path, png);
      await app.get(OnboardingBrandingService).cleanup();
      expect(existsSync(path)).toBe(false);
    });

    it('never removes a public file the restaurant still references', async () => {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      expect((await final(c)).body.data.status).toBe('READY');
      const saved = await remember(c);
      const restaurant = await trackFinalFiles(saved.restaurantId!);
      const [row] = await prisma.onboardingCaseAsset.findMany({
        where: { caseId: c.id },
      });
      await app.get(OnboardingBrandingService).cleanup();
      await prisma.$executeRaw`UPDATE onboarding_case_assets SET attached_at = now() - interval '2 hours', files_cleaned_at = NULL WHERE id = ${row.id}::uuid`;
      await app.get(OnboardingBrandingService).cleanup();
      expect(restaurant.logoAssetPath).toBe(`/media/${row.id}.png`);
      expect(await readFile(join(uploadDir, `${row.id}.png`))).toEqual(png);
    });
  });

  // -------------------------------------------------------------------- recovery after tenant creation

  describe('recovery of unavailable branding after the tenant exists', () => {
    /** FAILED(ATTACH_FAILED): the staged cover file is lost before the attach commits. */
    async function failedStagedLost() {
      const c = await start();
      await put(c, 'logo', png);
      await put(c, 'cover', cover);
      await review(c);
      const cov = (await activeRows(c.id)).find((r) => r.kind === 'COVER')!;
      await rm(join(stagingDir, `${cov.id}.png`));
      const failed = await final(c);
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
        brandingRecoverable: true,
      });
      const mid = await remember(c);
      c.revision = mid.revision;
      return { c, cov, mid };
    }

    /** FAILED(ATTACH_FAILED): the attach committed, publication failed and the private recovery copy is lost. */
    async function failedAttachedLost() {
      const c = await start();
      await put(c, 'logo', png);
      await review(c);
      const [logo] = await activeRows(c.id);
      const storage = app.get(OnboardingBrandingStorage);
      const failure = jest
        .spyOn(storage, 'copyToFinal')
        .mockRejectedValueOnce(new Error('simulated interruption'));
      const failed = await final(c);
      failure.mockRestore();
      expect(failed.body.data).toMatchObject({
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED',
        brandingRecoverable: true,
      });
      const mid = await remember(c);
      c.revision = mid.revision;
      return { c, logo, mid };
    }

    const caseSnapshot = async (id: string) => {
      const row = await prisma.onboardingCase.findUniqueOrThrow({
        where: { id },
      });
      return {
        details: JSON.stringify(row.details),
        modeConfig: JSON.stringify(row.modeConfig),
        menuDraft: JSON.stringify(row.menuDraft),
        restaurantId: row.restaurantId,
        packageId: row.packageId,
        provisioningKey: row.provisioningKey,
        status: row.status,
      };
    };

    it('replaces a lost staged image and retries on the same tenant without touching committed settings', async () => {
      const { c, cov, mid } = await failedStagedLost();
      const before = await caseSnapshot(c.id);
      const restaurantBefore = await prisma.restaurant.findUniqueOrThrow({
        where: { id: mid.restaurantId! },
      });
      const replaced = await upload(
        c,
        'cover',
        await solid(1700, 900, 33),
        c.revision,
      );
      expect(replaced.status).toBe(200);
      expect(replaced.body.data).toMatchObject({
        status: 'FAILED',
        revision: c.revision + 1,
        brandingRecoverable: true,
      });
      expect(JSON.stringify(replaced.body)).not.toMatch(FORBIDDEN);
      expect(await caseSnapshot(c.id)).toEqual(before);
      const old = await prisma.onboardingCaseAsset.findUnique({
        where: { id: cov.id },
      });
      expect(old === null || old.status === 'DISCARDED').toBe(true);
      c.revision = replaced.body.data.revision as number;
      const retried = await final(c, true, null);
      expect(retried.body.data.status).toBe('READY');
      const after = await trackFinalFiles(mid.restaurantId!);
      expect(after.coverAssetPath).toEqual(expect.stringMatching(/^\/media\//));
      expect(after.coverAssetPath).not.toBe(`/media/${cov.id}.png`);
      expect(after.logoAssetPath).toEqual(expect.stringMatching(/^\/media\//));
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: mid.restaurantId! },
          })
        ).name,
      ).toBe(restaurantBefore.name);
      expect(retried.body.data.restaurantId).toBe(mid.restaurantId);
      const audit = await prisma.platformAuditLog.findMany({
        where: {
          action: 'onboarding.branding_staged',
          details: { path: ['caseId'], equals: c.id },
        },
      });
      const recoveryAudit = audit.find(
        (a) => (a.details as { recovery?: boolean }).recovery === true,
      );
      expect(recoveryAudit).toMatchObject({
        restaurantId: restaurantBefore.id,
        restaurantName: restaurantBefore.name,
        details: { caseId: c.id, recovery: true },
      });
      expect(JSON.stringify(recoveryAudit?.details)).not.toMatch(FORBIDDEN);
    });

    it('omits a lost staged image explicitly: the tenant is created without it and nothing else changes', async () => {
      const { c, mid } = await failedStagedLost();
      const before = await caseSnapshot(c.id);
      const removed = await send(
        'delete',
        `${c.path}/branding/cover`,
        c.cookie,
        { revision: c.revision },
      );
      expect(removed.status).toBe(200);
      expect(removed.body.data).toMatchObject({ status: 'FAILED' });
      expect(removed.body.data.branding.cover.present).toBe(false);
      const restaurant = await prisma.restaurant.findUniqueOrThrow({
        where: { id: mid.restaurantId! },
      });
      const removalAudit = await prisma.platformAuditLog.findFirstOrThrow({
        where: {
          action: 'onboarding.branding_removed',
          details: { path: ['caseId'], equals: c.id },
        },
      });
      expect(removalAudit).toMatchObject({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        details: { caseId: c.id, recovery: true },
      });
      expect(JSON.stringify(removalAudit.details)).not.toMatch(FORBIDDEN);
      expect(await caseSnapshot(c.id)).toEqual(before);
      // Replay with the superseded revision: refused, nothing happens twice.
      const replay = await send(
        'delete',
        `${c.path}/branding/cover`,
        c.cookie,
        { revision: c.revision },
      );
      expect(replay.status).toBe(409);
      expect(replay.body.error.code).toBe('ONBOARDING_REVISION_CONFLICT');
      c.revision = removed.body.data.revision as number;
      const retried = await final(c, true, null);
      expect(retried.body.data.status).toBe('READY');
      const after = await trackFinalFiles(mid.restaurantId!);
      expect(after.coverAssetPath).toBeNull();
      expect(after.logoAssetPath).toEqual(expect.stringMatching(/^\/media\//));
      // A second retry of the finished case is an idempotent replay.
      const again = await final(c, true, null);
      expect(again.body.data.status).toBe('READY');
    });

    it('never overwrites an image Staff set on the tenant in the meantime', async () => {
      const { c, mid } = await failedStagedLost();
      const staffCover = `/media/${randomUUID()}.png`;
      await prisma.restaurant.update({
        where: { id: mid.restaurantId! },
        data: { coverAssetPath: staffCover },
      });
      const replaced = await upload(
        c,
        'cover',
        await solid(1700, 900, 44),
        c.revision,
      );
      expect(replaced.status).toBe(200);
      c.revision = replaced.body.data.revision as number;
      expect((await final(c, true, null)).body.data.status).toBe('READY');
      const after = await trackFinalFiles(mid.restaurantId!);
      expect(after.coverAssetPath).toBe(staffCover);
    });

    it('replaces or omits an ATTACHED image whose bytes are gone everywhere, and a Staff change is never overwritten', async () => {
      // Replace.
      const a = await failedAttachedLost();
      await rm(join(stagingDir, `${a.logo.id}.png`));
      const replaced = await upload(a.c, 'logo', png2, a.c.revision);
      expect(replaced.status).toBe(200);
      expect(replaced.body.data).toMatchObject({ status: 'FAILED' });
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: a.mid.restaurantId! },
          })
        ).logoAssetPath,
      ).toBeNull();
      const retired = await prisma.onboardingCaseAsset.findUnique({
        where: { id: a.logo.id },
      });
      expect(retired === null || retired.status === 'DISCARDED').toBe(true);
      a.c.revision = replaced.body.data.revision as number;
      expect((await final(a.c, true, null)).body.data.status).toBe('READY');
      const readyA = await trackFinalFiles(a.mid.restaurantId!);
      expect(readyA.logoAssetPath).toEqual(expect.stringMatching(/^\/media\//));
      expect(readyA.logoAssetPath).not.toBe(`/media/${a.logo.id}.png`);
      const newLogo = await prisma.onboardingCaseAsset.findFirstOrThrow({
        where: { caseId: a.c.id, status: 'ATTACHED' },
      });
      expect(await readFile(join(uploadDir, `${newLogo.id}.png`))).toEqual(
        png2,
      );

      // Omit.
      const b = await failedAttachedLost();
      await rm(join(stagingDir, `${b.logo.id}.png`));
      const omitted = await send(
        'delete',
        `${b.c.path}/branding/logo`,
        b.c.cookie,
        {
          revision: b.c.revision,
        },
      );
      expect(omitted.status).toBe(200);
      b.c.revision = omitted.body.data.revision as number;
      expect((await final(b.c, true, null)).body.data.status).toBe('READY');
      expect(
        (await trackFinalFiles(b.mid.restaurantId!)).logoAssetPath,
      ).toBeNull();

      // Staff set their own logo before the operator acted: the reference is NOT cleared and not replaced.
      const d = await failedAttachedLost();
      await rm(join(stagingDir, `${d.logo.id}.png`));
      const staffLogo = `/media/${randomUUID()}.png`;
      await prisma.restaurant.update({
        where: { id: d.mid.restaurantId! },
        data: { logoAssetPath: staffLogo },
      });
      const replacedD = await upload(d.c, 'logo', png2, d.c.revision);
      expect(replacedD.status).toBe(200);
      d.c.revision = replacedD.body.data.revision as number;
      expect((await final(d.c, true, null)).body.data.status).toBe('READY');
      expect((await trackFinalFiles(d.mid.restaurantId!)).logoAssetPath).toBe(
        staffLogo,
      );
      const audits = await prisma.platformAuditLog.findMany({
        where: {
          action: 'onboarding.branding_staged',
          details: { path: ['caseId'], equals: d.c.id },
        },
      });
      expect(
        audits.some(
          (x) =>
            (x.details as { recovery?: boolean; attachedCleared?: boolean })
              .recovery === true &&
            (x.details as { attachedCleared?: boolean }).attachedCleared ===
              false,
        ),
      ).toBe(true);
    });

    it('refuses recovery if the private staging directory disappears', async () => {
      const { c } = await failedStagedLost();
      const displaced = join(uploadDir, `.staging-test-${randomUUID()}`);
      await rename(stagingDir, displaced);
      try {
        const omit = await send(
          'delete',
          `${c.path}/branding/cover`,
          c.cookie,
          { revision: c.revision },
        );
        expect([omit.status, omit.body.error.code]).toEqual([
          503,
          'ONBOARDING_BRANDING_STORAGE_UNAVAILABLE',
        ]);
        const replacement = await upload(c, 'cover', cover, c.revision);
        expect([replacement.status, replacement.body.error.code]).toEqual([
          503,
          'ONBOARDING_BRANDING_STORAGE_UNAVAILABLE',
        ]);
        expect((await remember(c)).revision).toBe(c.revision);
      } finally {
        await rename(displaced, stagingDir);
      }
    });

    it('refuses recovery while the image is still available (retry instead), and outside the recovery state', async () => {
      // ATTACHED with its private recovery copy intact: nothing to repair.
      const a = await failedAttachedLost();
      const before = (await remember(a.c)).revision;
      const refused = await send(
        'delete',
        `${a.c.path}/branding/logo`,
        a.c.cookie,
        {
          revision: a.c.revision,
        },
      );
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('ONBOARDING_BRANDING_AVAILABLE');
      expect((await remember(a.c)).revision).toBe(before);
      expect((await final(a.c, true, null)).body.data.status).toBe('READY');
      await trackFinalFiles(a.mid.restaurantId!);

      // FAILED for another reason: the branding routes stay closed, and so do the case details.
      const other = await failedStagedLost();
      await prisma.onboardingCase.update({
        where: { id: other.c.id },
        data: { lastErrorCode: 'ONBOARDING_MENU_PUBLISH_FAILED' },
      });
      const closed = await upload(other.c, 'cover', cover, other.c.revision);
      expect(closed.status).toBe(409);
      expect(closed.body.error.code).toBe('ONBOARDING_NOT_EDITABLE');
      // Back in the recovery state, committed settings are still not editable through PATCH.
      await prisma.onboardingCase.update({
        where: { id: other.c.id },
        data: { lastErrorCode: 'ONBOARDING_BRANDING_ATTACH_FAILED' },
      });
      const patch = await send('patch', other.c.path, other.c.cookie, {
        revision: other.c.revision,
        details: { restaurant: { name: 'Renamed during recovery' } },
      });
      expect(patch.status).toBe(409);
      // A stale revision never changes anything.
      const stale = await upload(other.c, 'cover', cover, other.c.revision - 1);
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('ONBOARDING_REVISION_CONFLICT');
      // Recovery only repairs an image that exists: no new branding for a kind that has none.
      const none = await failedAttachedLost();
      const added = await upload(none.c, 'cover', cover, none.c.revision);
      expect(added.status).toBe(409);
      expect(added.body.error.code).toBe('ONBOARDING_NOT_EDITABLE');
    });

    it('keeps tenants apart: recovering one case never touches another case or restaurant', async () => {
      const one = await failedStagedLost();
      const two = await failedStagedLost();
      const twoBefore = await caseSnapshot(two.c.id);
      const twoAssets = await prisma.onboardingCaseAsset.count({
        where: { caseId: two.c.id },
      });
      const done = await send(
        'delete',
        `${one.c.path}/branding/cover`,
        one.c.cookie,
        {
          revision: one.c.revision,
        },
      );
      expect(done.status).toBe(200);
      expect(await caseSnapshot(two.c.id)).toEqual(twoBefore);
      expect(
        await prisma.onboardingCaseAsset.count({ where: { caseId: two.c.id } }),
      ).toBe(twoAssets);
      // Case two's cover id is not reachable through case one's route (assets are scoped by case).
      const cross = await send(
        'get',
        `${one.c.path}/branding/cover/preview`,
        one.c.cookie,
      );
      expect(cross.status).toBe(404);
    });
  });
});
