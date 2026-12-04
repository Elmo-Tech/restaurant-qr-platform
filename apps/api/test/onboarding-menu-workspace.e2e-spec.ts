/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument -- supertest JSON envelope */
import {
  assertSandboxDatabase,
  assertSandboxIdentity,
  sandboxDatabaseName,
  SANDBOX_URL,
} from './support/sandbox-guard';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  access,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import sharp from 'sharp';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PasswordHasherService } from '../src/auth/password/password-hasher.service';
import { validationExceptionFactory } from '../src/common/http/validation-exception.factory';
import type { EnvConfig } from '../src/config/env.schema';
import { PrismaService } from '../src/database/prisma.service';
import { Prisma } from '../src/generated/prisma/client';
import { OnboardingMenuImagesService } from '../src/platform/onboarding/onboarding-menu-images.service';
import { OnboardingMenuImageStorage } from '../src/platform/onboarding/onboarding-menu-image-storage';
import { OnboardingBrandingService } from '../src/platform/onboarding/onboarding-branding.service';
import { OnboardingMenuWriterService } from '../src/platform/onboarding/onboarding-menu-writer.service';
import { PlatformAuditService } from '../src/platform/platform-audit.service';
import type { PlatformAdminPrincipal } from '../src/platform/platform-auth.service';
import { ImageStorageService } from '../src/storage/image-storage.service';

/**
 * Onboarding V2 menu workspace (draft keys, staged operator images, explicit food library selection, publish-time
 * revalidation, cleanup) against real PostgreSQL through the real Nest app. Isolation: see `support/sandbox-guard.ts`.
 */
const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const PASSWORD = 'Menu-Workspace-CI-Only-1';
const origin = process.env.PLATFORM_ORIGIN ?? 'http://localhost:3001';
const API = '/api/v1/platform';
const STAGING = '.onboarding-staging';

describeSandbox('Onboarding menu workspace (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let writer: OnboardingMenuWriterService;
  let images: OnboardingMenuImagesService;
  let audit: PlatformAuditService;
  let uploadDir: string;
  let cookie: string;
  let admin: PlatformAdminPrincipal;
  let juice: { id: string; categoryId: string };
  let tagIds: string[];
  const caseIds: string[] = [];
  const restaurantIds: string[] = [];
  const packageIds: string[] = [];
  const libraryIds: string[] = [];
  const emails: string[] = [];

  beforeAll(async () => {
    // Verify the target on a raw connection BEFORE the Nest app (and its bootstrap hooks) exists.
    await assertSandboxDatabase();
    uploadDir = await mkdtemp(join(tmpdir(), 'onboarding-menu-ws-'));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ImageStorageService)
      .useFactory({
        factory: (db: PrismaService) =>
          new ImageStorageService(
            new ConfigService<EnvConfig, true>({ UPLOAD_LOCAL_DIR: uploadDir }),
            db,
          ),
        inject: [PrismaService],
      })
      .compile();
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
    await assertSandboxIdentity(prisma);
    // The real catalog matcher requires the official taxonomy and tags. Migration-only
    // sandboxes do not contain seeds; verify the target independently before bootstrapping.
    const seeded = await prisma.foodImageSubcategory.findUnique({
      where: { code: 'JUICES__STRAWBERRY_JUICE' },
      select: { id: true },
    });
    const seededTags = await prisma.foodTag.count({
      where: {
        code: { in: ['STRAWBERRY_JUICE', 'STRAWBERRY', 'READY_TO_SERVE'] },
      },
    });
    if (!seeded || seededTags !== 3) {
      const env = {
        ...process.env,
        DATABASE_URL: SANDBOX_URL!,
        NODE_ENV: 'test',
        WAYTA_FOOD_TAXONOMY_DEV_APPLY: '1',
      };
      const args = [
        '-r',
        'ts-node/register',
        '-r',
        './scripts/nodenext-require-shim.js',
      ];
      if (!seeded)
        execFileSync(
          process.execPath,
          [
            ...args,
            'scripts/seed-food-taxonomy.ts',
            '--apply-seed',
            '--expected-database-name',
            sandboxDatabaseName()!,
          ],
          { env, stdio: 'pipe' },
        );
      if (seededTags !== 3)
        execFileSync(
          process.execPath,
          [...args, 'scripts/seed-food-tags.ts', '--apply'],
          { env, stdio: 'pipe' },
        );
    }
    writer = app.get(OnboardingMenuWriterService);
    images = app.get(OnboardingMenuImagesService);
    audit = app.get(PlatformAuditService);

    const email = `menu-ws-${randomUUID()}@example.test`;
    emails.push(email);
    const row = await prisma.platformAdmin.create({
      data: {
        email,
        emailNormalized: email,
        displayName: 'Menu workspace CI',
        status: 'ACTIVE',
        passwordHash: await app
          .get(PasswordHasherService)
          .hashPassword(PASSWORD),
      },
    });
    admin = {
      adminId: row.id,
      email,
      displayName: row.displayName,
      sessionId: randomUUID(),
    };
    cookie = await login(email);
    juice = await prisma.foodImageSubcategory.findUniqueOrThrow({
      where: { code: 'JUICES__STRAWBERRY_JUICE' },
      select: { id: true, categoryId: true },
    });
    const tags = await prisma.foodTag.findMany({
      where: {
        code: { in: ['STRAWBERRY_JUICE', 'STRAWBERRY', 'READY_TO_SERVE'] },
      },
    });
    tagIds = tags.map((tag) => tag.id);
  }, 60_000);

  afterAll(async () => {
    try {
      if (prisma && admin) {
        const scoped = { restaurantId: { in: restaurantIds } };
        await prisma.onboardingCase.deleteMany({
          where: { id: { in: caseIds } },
        });
        await prisma.modifierOption.deleteMany({ where: scoped });
        await prisma.modifierGroup.deleteMany({ where: scoped });
        await prisma.productVariant.deleteMany({ where: scoped });
        await prisma.product.deleteMany({ where: scoped });
        await prisma.category.deleteMany({ where: scoped });
        await prisma.menu.deleteMany({ where: scoped });
        await prisma.restaurantLocale.deleteMany({ where: scoped });
        await prisma.restaurant.deleteMany({
          where: { id: { in: restaurantIds } },
        });
        await prisma.package.deleteMany({ where: { id: { in: packageIds } } });
        await prisma.foodImageAsset.deleteMany({
          where: { id: { in: libraryIds } },
        });
        await prisma.foodImageDeletion.deleteMany({
          where: { imageId: { in: libraryIds } },
        });
        await prisma.platformAuditLog.deleteMany({
          where: { adminEmail: { in: emails } },
        });
        await prisma.platformSession.deleteMany({
          where: { adminId: admin.adminId },
        });
        await prisma.platformAdmin.delete({ where: { id: admin.adminId } });
      }
    } finally {
      await app?.close();
      if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
    }
  });

  // ------------------------------------------------------------------ helpers

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post(`${API}/auth/login`)
      .set('Origin', origin)
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const session = cookies.find((c) =>
      c.startsWith(
        `${process.env.PLATFORM_SESSION_COOKIE_NAME ?? 'platform_session'}=`,
      ),
    );
    return (session ?? '').split(';')[0];
  }

  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    session: string | null = cookie,
    from: string | null = origin,
  ) => {
    let req = request(app.getHttpServer())[method](`${API}${path}`);
    if (session) req = req.set('Cookie', session);
    if (from) req = req.set('Origin', from);
    return req;
  };

  async function png(width = 8, height = 8): Promise<Buffer> {
    return sharp({
      create: {
        width,
        height,
        channels: 3,
        background: `#${randomUUID().slice(0, 6)}`,
      },
    })
      .png()
      .toBuffer();
  }

  async function newCase(
    fields: Partial<Prisma.OnboardingCaseUncheckedCreateInput> = {},
  ) {
    const row = await prisma.onboardingCase.create({
      data: {
        mode: 'REAL',
        status: 'DRAFT',
        createdByAdminId: admin.adminId,
        ...fields,
      },
    });
    caseIds.push(row.id);
    return row;
  }

  const upload = (
    caseId: string,
    buffer: Buffer,
    contentType = 'image/png',
    filename = 'photo.png',
  ) =>
    call('post', `/onboarding-cases/${caseId}/menu-images`).attach(
      'image',
      buffer,
      {
        filename,
        contentType,
      },
    );

  async function stage(caseId: string, buffer?: Buffer) {
    const response = await upload(caseId, buffer ?? (await png()));
    expect(response.status).toBe(201);
    return response.body.data as {
      id: string;
      mimeType: string;
      sizeBytes: number;
      width: number;
      height: number;
      expiresAt: string;
      previewPath: string;
    };
  }

  type Ref = Record<string, unknown> | null;
  const name = (value: string) => [{ locale: 'en', name: value }];
  const draft = (
    productImage?: Ref,
    categoryImage?: Ref,
    keys: { menu?: string; category?: string; product?: string } = {},
  ) => ({
    menus: [
      {
        ...(keys.menu ? { key: keys.menu } : {}),
        translations: name('Main'),
        categories: [
          {
            ...(keys.category ? { key: keys.category } : {}),
            ...(categoryImage !== undefined ? { image: categoryImage } : {}),
            translations: name('Juices'),
            products: [
              {
                ...(keys.product ? { key: keys.product } : {}),
                ...(productImage !== undefined ? { image: productImage } : {}),
                translations: name('Strawberry juice'),
                price: '20.00',
                variants: [],
                modifierGroups: [],
              },
            ],
          },
        ],
      },
    ],
  });
  const staged = (imageId: string) => ({ source: 'STAGED', imageId });
  const library = (imageId: string, revision: number) => ({
    source: 'LIBRARY',
    imageId,
    revision,
  });
  const PRODUCT = 'menus[0].categories[0].products[0]';
  const CATEGORY = 'menus[0].categories[0]';

  const savePatch = (
    caseId: string,
    revision: number,
    menuDraft: unknown,
    extra: Record<string, unknown> = {},
  ) =>
    call('patch', `/onboarding-cases/${caseId}`).send({
      revision,
      menuDraft,
      ...extra,
    });

  const revisionOf = async (caseId: string) =>
    (await prisma.onboardingCase.findUniqueOrThrow({ where: { id: caseId } }))
      .revision;

  /** A PUBLISHED, approved, tagged library image (revision 2), created through the real library lifecycle. */
  async function libraryImage() {
    const buffer = await png();
    const created = await call('post', '/food-images/upload').attach(
      'image',
      buffer,
      {
        filename: 'library.png',
        contentType: 'image/png',
      },
    );
    expect(created.status).toBe(201);
    const id = created.body.data.image.id as string;
    libraryIds.push(id);
    const label = `Strawberry juice ${randomUUID().slice(0, 8)}`;
    await call('patch', `/food-images/${id}/metadata`)
      .send({
        expectedRevision: 0,
        name: label,
        nameEn: label,
        categoryId: juice.categoryId,
        subcategoryId: juice.id,
        tagIds,
      })
      .expect(200);
    await call('post', '/food-images/approve-and-publish')
      .send({ images: [{ id, expectedRevision: 1 }] })
      .expect(200);
    const asset = await prisma.foodImageAsset.findUniqueOrThrow({
      where: { id },
    });
    return { ...asset, label };
  }

  /** A REAL case in MENU_SETUP whose Restaurant exists (what the writer publishes into). */
  async function provisioned(
    menuDraft: unknown,
    fields: Partial<Prisma.OnboardingCaseUncheckedCreateInput> = {},
  ) {
    const tag = randomUUID();
    const pkg = await prisma.package.create({
      data: {
        name: tag,
        nameNormalized: tag,
        nameEn: tag,
        nameEnNormalized: tag,
      },
    });
    packageIds.push(pkg.id);
    const restaurant = await prisma.restaurant.create({
      data: {
        publicId: `ws-${tag}`,
        name: 'Menu workspace restaurant',
        packageId: pkg.id,
        status: 'ACTIVE',
        defaultLocale: 'en',
        currencyCode: 'EGP',
        locales: { create: [{ locale: 'en', isActive: true }] },
      },
    });
    restaurantIds.push(restaurant.id);
    const provisioningKey = randomUUID();
    const row = await newCase({
      status: 'MENU_SETUP',
      restaurantId: restaurant.id,
      restaurantProvisionedAt: new Date(),
      provisioningKey,
      packageId: pkg.id,
      menuDraft: menuDraft as Prisma.InputJsonValue,
      ...fields,
    });
    return { caseId: row.id, provisioningKey, restaurantId: restaurant.id };
  }

  /** A DRAFT case with the staged images uploaded over HTTP, then moved to MENU_SETUP like the saga does. */
  async function provisionedWithStaged(
    count: number,
    build: (ids: string[]) => unknown,
  ) {
    const draftCase = await newCase();
    const stagedImages = [];
    for (let i = 0; i < count; i++)
      stagedImages.push(await stage(draftCase.id));
    const target = await provisioned(
      build(stagedImages.map((image) => image.id)),
    );
    // Re-home the staged rows onto the provisioned case (same case row semantics: images belong to ONE case).
    await prisma.onboardingCaseMenuImage.updateMany({
      where: { caseId: draftCase.id },
      data: { caseId: target.caseId },
    });
    return { ...target, stagedIds: stagedImages.map((image) => image.id) };
  }

  const publish = (target: { caseId: string; provisioningKey: string }) =>
    writer.publish(admin, {
      caseId: target.caseId,
      provisioningKey: target.provisioningKey,
    });

  const mediaFiles = async () =>
    (await readdir(uploadDir)).filter((file) => file !== STAGING).sort();
  const stagingFiles = async () => {
    try {
      return (await readdir(join(uploadDir, STAGING))).sort();
    } catch {
      return [];
    }
  };

  // -------------------------------------------------------------------- tests

  it('requires a Platform session and the Platform Origin on every route', async () => {
    const some = await newCase();
    const base = `/onboarding-cases/${some.id}/menu-images`;
    // Sequential on purpose: each supertest call opens its own ephemeral server.
    const routes = [
      () => call('get', base, null),
      () => call('post', base, null),
      () => call('post', `${base}/suggestions`, null).send({ rows: [] }),
      () => call('get', `${base}/library`, null),
      () => call('get', `${base}/${randomUUID()}/preview`, null),
      () => call('delete', `${base}/${randomUUID()}`, null),
    ];
    for (const route of routes) {
      expect((await route()).status).toBe(401);
    }
    const foreign = 'http://evil.example.test';
    for (const route of [
      () => call('get', base, cookie, foreign),
      () => call('post', base, cookie, foreign),
      () => call('delete', `${base}/${randomUUID()}`, cookie, foreign),
      () =>
        call('post', `${base}/suggestions`, cookie, foreign).send({ rows: [] }),
    ]) {
      const response = await route();
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('CSRF_VALIDATION_FAILED');
    }
    // An unsafe request with neither Origin nor Referer is refused too.
    expect((await call('post', base, cookie, null)).status).toBe(403);
  });

  it('validates uploads exactly like Staff images (type, signature, size) plus dimensions, and refuses SVG', async () => {
    const some = await newCase();
    const code = async (
      response: Promise<request.Response> | request.Response,
    ) => {
      const res = await response;
      return [res.status, res.body.error?.code as unknown];
    };
    expect(
      await code(call('post', `/onboarding-cases/${some.id}/menu-images`)),
    ).toEqual([400, 'IMAGE_REQUIRED']);
    const real = await png();
    expect(
      await code(
        upload(some.id, Buffer.from('plain text, not an image'), 'image/png'),
      ),
    ).toEqual([400, 'INVALID_IMAGE_TYPE']);
    expect(
      await code(upload(some.id, real, 'image/jpeg', 'photo.jpg')),
    ).toEqual([400, 'INVALID_IMAGE_TYPE']);
    expect(
      await code(
        upload(
          some.id,
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
          'image/svg+xml',
          'x.svg',
        ),
      ),
    ).toEqual([400, 'INVALID_IMAGE_TYPE']);
    expect(
      await code(upload(some.id, real, 'application/octet-stream')),
    ).toEqual([400, 'INVALID_IMAGE_TYPE']);
    const oversized = Buffer.concat([real, Buffer.alloc(5 * 1024 * 1024)]);
    expect(await code(upload(some.id, oversized))).toEqual([
      400,
      'IMAGE_TOO_LARGE',
    ]);
    const unreadable = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('garbage'),
    ]);
    expect(await code(upload(some.id, unreadable))).toEqual([
      400,
      'IMAGE_UNREADABLE',
    ]);
    expect(await code(upload(some.id, await png(6001, 1)))).toEqual([
      400,
      'IMAGE_DIMENSIONS_TOO_LARGE',
    ]);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: some.id },
      }),
    ).toBe(0);
    expect(await stagingFiles()).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/\.svg$/)]),
    );

    const ok = await stage(some.id, real);
    expect(ok).toMatchObject({
      mimeType: 'image/png',
      width: 8,
      height: 8,
      sizeBytes: real.length,
    });
    expect(ok.previewPath).toBe(
      `/platform/onboarding-cases/${some.id}/menu-images/${ok.id}/preview`,
    );
    const row = await prisma.onboardingCaseMenuImage.findUniqueOrThrow({
      where: { id: ok.id },
    });
    expect(row.sha256).toBe(createHash('sha256').update(real).digest('hex'));
    expect(row.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 6 * 24 * 3_600_000,
    );
    // The bytes live only in the private staging directory, never in the public media root.
    expect(await stagingFiles()).toContain(`${ok.id}.png`);
    expect(await mediaFiles()).not.toContain(`${ok.id}.png`);
    const audits = await prisma.platformAuditLog.findMany({
      where: { adminId: admin.adminId, action: 'onboarding.menu_image_staged' },
    });
    expect(JSON.stringify(audits.map((entry) => entry.details))).not.toMatch(
      /media|\.png|staging/,
    );
  });

  it('refuses non-editable cases, DEMO cases and unknown cases', async () => {
    const demo = await newCase({ mode: 'DEMO' });
    const unmoded = await newCase({ mode: null });
    const inFlight = await newCase({ status: 'MENU_SETUP' });
    const png1 = await png();
    for (const target of [demo, inFlight]) {
      const res = await upload(target.id, png1);
      expect([res.status, res.body.error.code]).toEqual([
        409,
        'ONBOARDING_NOT_EDITABLE',
      ]);
      for (const route of [
        () =>
          call(
            'post',
            `/onboarding-cases/${target.id}/menu-images/suggestions`,
          ).send({ rows: [{ rowId: 'a', kind: 'PRODUCT', names: ['x'] }] }),
        () => call('get', `/onboarding-cases/${target.id}/menu-images/library`),
        () =>
          call(
            'delete',
            `/onboarding-cases/${target.id}/menu-images/${randomUUID()}`,
          ),
      ]) {
        const refused = await route();
        expect([refused.status, refused.body.error.code]).toEqual([
          409,
          'ONBOARDING_NOT_EDITABLE',
        ]);
      }
    }
    expect((await upload(unmoded.id, png1)).body.error.code).toBe(
      'ONBOARDING_NOT_EDITABLE',
    );
    for (const id of [randomUUID(), 'not-a-uuid']) {
      const res = await upload(id, png1);
      expect([res.status, res.body.error.code]).toEqual([
        404,
        'ONBOARDING_CASE_NOT_FOUND',
      ]);
      expect(
        (await call('get', `/onboarding-cases/${id}/menu-images`)).status,
      ).toBe(404);
    }
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: { in: [demo.id, unmoded.id, inFlight.id] } },
      }),
    ).toBe(0);
    // Reading the (empty) workspace of a DEMO case needs only the case.
    expect(
      (await call('get', `/onboarding-cases/${demo.id}/menu-images`)).status,
    ).toBe(200);
  });

  it('enforces the per-case quota on count and on total bytes', async () => {
    const counted = await newCase();
    const bytes = await newCase();
    const now = Date.now();
    await prisma.onboardingCaseMenuImage.createMany({
      data: Array.from({ length: 60 }, () => ({
        id: randomUUID(),
        caseId: counted.id,
        mimeType: 'image/png',
        sizeBytes: 100,
        width: 1,
        height: 1,
        sha256: 'a'.repeat(64),
        expiresAt: new Date(now + 3_600_000),
      })),
    });
    const full = await upload(counted.id, await png());
    expect([full.status, full.body.error.code]).toEqual([
      422,
      'ONBOARDING_MENU_IMAGE_QUOTA',
    ]);
    await prisma.onboardingCaseMenuImage.createMany({
      data: Array.from({ length: 20 }, () => ({
        id: randomUUID(),
        caseId: bytes.id,
        mimeType: 'image/png',
        sizeBytes: 5 * 1024 * 1024,
        width: 1,
        height: 1,
        sha256: 'b'.repeat(64),
        expiresAt: new Date(now + 3_600_000),
      })),
    });
    const heavy = await upload(bytes.id, await png());
    expect([heavy.status, heavy.body.error.code]).toEqual([
      422,
      'ONBOARDING_MENU_IMAGE_QUOTA',
    ]);
    // Expired images no longer count.
    await prisma.onboardingCaseMenuImage.updateMany({
      where: { caseId: counted.id },
      data: { expiresAt: new Date(now - 1000) },
    });
    expect((await upload(counted.id, await png())).status).toBe(201);
    await prisma.onboardingCaseMenuImage.deleteMany({
      where: { caseId: { in: [counted.id, bytes.id] } },
    });
  });

  it('keeps one case from using, previewing or removing another case’s staged image (tenant isolation)', async () => {
    const a = await newCase();
    const b = await newCase();
    const image = await stage(a.id);
    const patched = await savePatch(b.id, b.revision, draft(staged(image.id)));
    expect(patched.status).toBe(400);
    expect(patched.body.error).toMatchObject({
      code: 'ONBOARDING_MENU_IMAGE_INVALID',
      problems: [`${PRODUCT}.image`],
      details: { reasons: [{ path: `${PRODUCT}.image`, reason: 'NOT_FOUND' }] },
    });
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${b.id}/menu-images/${image.id}/preview`,
        )
      ).status,
    ).toBe(404);
    const removal = await call(
      'delete',
      `/onboarding-cases/${b.id}/menu-images/${image.id}`,
    );
    expect(removal.status).toBe(200);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { id: image.id, caseId: a.id },
      }),
    ).toBe(1);
    expect(
      (await call('get', `/onboarding-cases/${b.id}/menu-images`)).body.data
        .staged,
    ).toEqual([]);
    // The rightful case keeps it.
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${a.id}/menu-images/${image.id}/preview`,
        )
      ).status,
    ).toBe(200);
    // …and the publish writer refuses a draft that smuggled the foreign id in directly.
    const target = await provisioned(draft(staged(image.id)));
    expect(await publish(target)).toEqual({
      outcome: 'refused',
      code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      problems: [`${PRODUCT}.image`],
    });
  });

  it('streams a staged preview with private headers and refuses expired images', async () => {
    const some = await newCase();
    const buffer = await png(16, 12);
    const image = await stage(some.id, buffer);
    const res = await call(
      'get',
      `/onboarding-cases/${some.id}/menu-images/${image.id}/preview`,
    )
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(res.body as Buffer, buffer)).toBe(0);
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${some.id}/menu-images/not-a-uuid/preview`,
        )
      ).status,
    ).toBe(404);
    await prisma.onboardingCaseMenuImage.update({
      where: { id: image.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${some.id}/menu-images/${image.id}/preview`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await call('get', `/onboarding-cases/${some.id}/menu-images`)).body.data
        .staged,
    ).toEqual([]);
  });

  it('stores draft keys, derives them for legacy drafts without writing, and checks revisions', async () => {
    const legacy = await newCase({
      menuDraft: draft() as Prisma.InputJsonValue,
    });
    const read = await call('get', `/onboarding-cases/${legacy.id}`);
    expect(read.status).toBe(200);
    const view = read.body.data.menuDraft.menus[0];
    expect([
      view.key,
      view.categories[0].key,
      view.categories[0].products[0].key,
    ]).toEqual(['m1', 'c1_1', 'p1_1_1']);
    expect(
      (
        await prisma.onboardingCase.findUniqueOrThrow({
          where: { id: legacy.id },
        })
      ).menuDraft,
    ).toEqual(draft());

    const saved = await savePatch(
      legacy.id,
      legacy.revision,
      draft(undefined, undefined, {
        menu: 'menu-a',
        category: 'cat-a',
        product: 'prod-a',
      }),
    );
    expect(saved.status).toBe(200);
    expect(
      saved.body.data.menuDraft.menus[0].categories[0].products[0].key,
    ).toBe('prod-a');
    // A client that sends no keys still gets stable keys stored from the first save on.
    const unkeyed = await newCase();
    const first = await savePatch(unkeyed.id, unkeyed.revision, draft());
    expect(first.status).toBe(200);
    expect(
      (
        await prisma.onboardingCase.findUniqueOrThrow({
          where: { id: unkeyed.id },
        })
      ).menuDraft,
    ).toMatchObject({
      menus: [
        {
          key: 'm1',
          categories: [{ key: 'c1_1', products: [{ key: 'p1_1_1' }] }],
        },
      ],
    });
    // Stale revision, duplicate keys and malformed keys.
    const stale = await savePatch(legacy.id, legacy.revision, draft());
    expect([
      stale.status,
      stale.body.error.code,
      stale.body.error.details.currentRevision,
    ]).toEqual([409, 'ONBOARDING_REVISION_CONFLICT', saved.body.data.revision]);
    const duplicate = await savePatch(
      legacy.id,
      saved.body.data.revision,
      draft(undefined, undefined, { category: 'same', product: 'same' }),
    );
    expect([
      duplicate.status,
      duplicate.body.error.code,
      duplicate.body.error.problems,
    ]).toEqual([400, 'ONBOARDING_INPUT_INVALID', [`${PRODUCT}.key`]]);
    const malformed = await savePatch(
      legacy.id,
      saved.body.data.revision,
      draft(undefined, undefined, { product: '../etc/passwd' }),
    );
    expect(malformed.body.error.problems).toEqual([`${PRODUCT}.key`]);
  });

  it('validates staged and library references on save: unknown, expired, ineligible, archived and changed revisions are refused', async () => {
    const some = await newCase();
    const ready = await libraryImage();
    const drafted = await libraryImage();
    const archived = await libraryImage();
    await prisma.foodImageAsset.update({
      where: { id: drafted.id },
      data: { status: 'DRAFT', publishedAt: null },
    });
    await call('post', '/food-images/bulk-archive')
      .send({ images: [{ id: archived.id, expectedRevision: 2 }] })
      .expect(200);
    const reason = async (productImage: Ref, categoryImage?: Ref) => {
      const response = await savePatch(
        some.id,
        await revisionOf(some.id),
        draft(productImage, categoryImage),
      );
      return response.status === 200
        ? 'saved'
        : [
            response.status,
            response.body.error.code,
            response.body.error.details?.reasons ??
              response.body.error.problems,
          ];
    };
    expect(await reason(library(randomUUID(), 2))).toEqual([
      400,
      'ONBOARDING_MENU_IMAGE_INVALID',
      [{ path: `${PRODUCT}.image`, reason: 'LIBRARY_NOT_ELIGIBLE' }],
    ]);
    expect(await reason(library(drafted.id, drafted.revision))).toEqual([
      400,
      'ONBOARDING_MENU_IMAGE_INVALID',
      [{ path: `${PRODUCT}.image`, reason: 'LIBRARY_NOT_ELIGIBLE' }],
    ]);
    expect(await reason(library(archived.id, 3))).toEqual([
      400,
      'ONBOARDING_MENU_IMAGE_INVALID',
      [{ path: `${PRODUCT}.image`, reason: 'LIBRARY_NOT_ELIGIBLE' }],
    ]);
    expect(
      await reason(
        library(ready.id, ready.revision + 5),
        library(ready.id, ready.revision),
      ),
    ).toEqual([
      400,
      'ONBOARDING_MENU_IMAGE_INVALID',
      [{ path: `${PRODUCT}.image`, reason: 'LIBRARY_REVISION_CHANGED' }],
    ]);
    expect(await reason(staged(randomUUID()))).toEqual([
      400,
      'ONBOARDING_MENU_IMAGE_INVALID',
      [{ path: `${PRODUCT}.image`, reason: 'NOT_FOUND' }],
    ]);
    // Shape problems are a different, earlier error with the exact failing path.
    expect(await reason({ source: 'LIBRARY', imageId: ready.id })).toEqual([
      400,
      'ONBOARDING_INPUT_INVALID',
      [`${PRODUCT}.image.revision`],
    ]);
    expect(await reason({ source: 'STAGED', imageId: '/media/x.png' })).toEqual(
      [400, 'ONBOARDING_INPUT_INVALID', [`${PRODUCT}.image.imageId`]],
    );
    expect(
      await reason({
        source: 'STAGED',
        imageId: randomUUID(),
        assetPath: '/media/x.png',
      }),
    ).toEqual([400, 'ONBOARDING_INPUT_INVALID', [`${PRODUCT}.image`]]);
    // Nothing was stored by any refused save.
    expect(
      (
        await prisma.onboardingCase.findUniqueOrThrow({
          where: { id: some.id },
        })
      ).menuDraft,
    ).toBeNull();
    // An eligible reference (product and category, same shared image) is accepted and reported as available.
    expect(
      await reason(
        library(ready.id, ready.revision),
        library(ready.id, ready.revision),
      ),
    ).toBe('saved');
    const listed = await call(
      'get',
      `/onboarding-cases/${some.id}/menu-images`,
    );
    expect(listed.body.data.library).toEqual([
      expect.objectContaining({
        imageId: ready.id,
        revision: 2,
        status: 'AVAILABLE',
        currentRevision: 2,
        name: ready.label,
        paths: [CATEGORY, PRODUCT],
        previewPath: `/platform/food-images/${ready.id}/preview`,
      }),
    ]);
    expect(listed.body.data.limits).toEqual({
      maxBytes: 5242880,
      mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      maxDimension: 6000,
      maxImages: 60,
      maxTotalBytes: 104857600,
      retentionDays: 7,
    });
    // Selection is never automatic: nothing but the explicit PATCH put the reference there.
    const stored = (
      await prisma.onboardingCase.findUniqueOrThrow({ where: { id: some.id } })
    ).menuDraft as any;
    expect(stored.menus[0].categories[0].products[0].image).toEqual(
      library(ready.id, 2),
    );
    // The library entry turns stale when the image changes or leaves the library.
    await prisma.foodImageAsset.update({
      where: { id: ready.id },
      data: { revision: { increment: 1 } },
    });
    const changed = (
      await call('get', `/onboarding-cases/${some.id}/menu-images`)
    ).body.data.library[0];
    expect(changed).toMatchObject({
      status: 'REVISION_CHANGED',
      revision: 2,
      currentRevision: 3,
    });
    await call('post', '/food-images/bulk-archive')
      .send({ images: [{ id: ready.id, expectedRevision: 3 }] })
      .expect(200);
    const gone = (await call('get', `/onboarding-cases/${some.id}/menu-images`))
      .body.data.library[0];
    expect(gone).toEqual({
      imageId: ready.id,
      revision: 2,
      status: 'UNAVAILABLE',
      paths: [CATEGORY, PRODUCT],
    });
  });

  it('replaces and removes images only through explicit actions and protects in-use staged images', async () => {
    const some = await newCase();
    const first = await stage(some.id);
    const second = await stage(some.id);
    const key = { product: 'prod-1', category: 'cat-1', menu: 'menu-1' };
    const attach = (ref: Ref, extra: Record<string, unknown> = {}) =>
      revisionOf(some.id).then((revision) =>
        savePatch(some.id, revision, draft(ref, undefined, key), extra),
      );
    expect((await attach(staged(first.id))).status).toBe(200);
    // Saving the identical reference again (and an unrelated edit) never needs confirmation.
    expect((await attach(staged(first.id))).status).toBe(200);
    // Replacing without confirmation is refused and leaves the draft untouched.
    const refused = await attach(staged(second.id));
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'ONBOARDING_MENU_IMAGE_REPLACE_UNCONFIRMED',
      details: { keys: ['prod-1'] },
    });
    expect(
      (
        (
          await prisma.onboardingCase.findUniqueOrThrow({
            where: { id: some.id },
          })
        ).menuDraft as any
      ).menus[0].categories[0].products[0].image,
    ).toEqual(staged(first.id));
    // Confirming another key does not help; confirming the right key does.
    expect(
      (await attach(staged(second.id), { confirmImageReplacements: ['cat-1'] }))
        .status,
    ).toBe(409);
    expect(
      (
        await attach(staged(second.id), {
          confirmImageReplacements: ['prod-1'],
        })
      ).status,
    ).toBe(200);
    // Staged images referenced by the saved draft cannot be removed; unreferenced ones can (and are idempotent).
    const inUse = await call(
      'delete',
      `/onboarding-cases/${some.id}/menu-images/${second.id}`,
    );
    expect([
      inUse.status,
      inUse.body.error.code,
      inUse.body.error.details.paths,
    ]).toEqual([409, 'ONBOARDING_MENU_IMAGE_IN_USE', [PRODUCT]]);
    expect(await stagingFiles()).toContain(`${second.id}.png`);
    const listed = (
      await call('get', `/onboarding-cases/${some.id}/menu-images`)
    ).body.data.staged as { id: string; paths: string[] }[];
    expect(listed.find((entry) => entry.id === second.id)?.paths).toEqual([
      PRODUCT,
    ]);
    expect(listed.find((entry) => entry.id === first.id)?.paths).toEqual([]);
    // Removing is also explicit: clear the slot (null), then delete the bytes.
    expect((await attach(null)).status).toBe(200);
    const freed = await call(
      'delete',
      `/onboarding-cases/${some.id}/menu-images/${first.id}`,
    );
    expect([freed.status, freed.body.data]).toEqual([200, { removed: true }]);
    expect(
      await prisma.onboardingCaseMenuImage.count({ where: { id: first.id } }),
    ).toBe(0);
    expect(await stagingFiles()).not.toContain(`${first.id}.png`);
    expect(
      (
        await call(
          'delete',
          `/onboarding-cases/${some.id}/menu-images/${first.id}`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          'delete',
          `/onboarding-cases/${some.id}/menu-images/${second.id}`,
        )
      ).status,
    ).toBe(200);
    expect(await stagingFiles()).not.toContain(`${second.id}.png`);
    const removedAudit = await prisma.platformAuditLog.count({
      where: {
        adminId: admin.adminId,
        action: 'onboarding.menu_image_removed',
      },
    });
    expect(removedAudit).toBeGreaterThanOrEqual(2);
    // Replacing a library image by another explicit one needs confirmation too.
    const one = await libraryImage();
    const two = await libraryImage();
    expect((await attach(library(one.id, 2))).status).toBe(200);
    expect((await attach(library(two.id, 2))).status).toBe(409);
    expect(
      (
        await attach(library(two.id, 2), {
          confirmImageReplacements: ['prod-1'],
        })
      ).status,
    ).toBe(200);
  });

  it('suggests only eligible library images with safe fields and browses the library without paths', async () => {
    const some = await newCase();
    const match = await libraryImage();
    const hidden = await libraryImage();
    await prisma.foodImageAsset.update({
      where: { id: hidden.id },
      data: { status: 'DRAFT', publishedAt: null },
    });
    const rows = [
      {
        rowId: 'prod-1',
        kind: 'PRODUCT',
        names: [match.label],
        categoryNames: ['Juices'],
      },
      { rowId: 'cat-1', kind: 'CATEGORY', names: ['zzzzqqqq nothing like it'] },
    ];
    const res = await call(
      'post',
      `/onboarding-cases/${some.id}/menu-images/suggestions`,
    ).send({ rows });
    expect(res.status).toBe(200);
    const [first, second] = res.body.data.rows;
    expect(first.rowId).toBe('prod-1');
    expect(first.candidates).toContainEqual({
      imageId: match.id,
      revision: 2,
      name: match.label,
      previewPath: `/platform/food-images/${match.id}/preview`,
    });
    expect(
      (first.candidates as { imageId: string }[]).some(
        (c) => c.imageId === hidden.id,
      ),
    ).toBe(false);
    expect(second.candidates).toEqual([]);
    for (const candidate of first.candidates)
      expect(Object.keys(candidate).sort()).toEqual([
        'imageId',
        'name',
        'previewPath',
        'revision',
      ]);
    // Bad bodies.
    expect(
      (
        await call(
          'post',
          `/onboarding-cases/${some.id}/menu-images/suggestions`,
        ).send({ rows: [] })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          'post',
          `/onboarding-cases/${some.id}/menu-images/suggestions`,
        ).send({ rows: [{ rowId: 'a', kind: 'MENU', names: ['x'] }] })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          'post',
          `/onboarding-cases/${some.id}/menu-images/suggestions`,
        ).send({
          rows: Array.from({ length: 51 }, (_, i) => ({
            rowId: `r${i}`,
            kind: 'PRODUCT',
            names: ['x'],
          })),
        })
      ).status,
    ).toBe(400);

    const browse = await call(
      'get',
      `/onboarding-cases/${some.id}/menu-images/library`,
    ).query({ query: match.label.toLowerCase(), limit: 5 });
    expect(browse.status).toBe(200);
    expect(browse.body.data.items).toEqual([
      {
        imageId: match.id,
        revision: 2,
        name: match.label,
        previewPath: `/platform/food-images/${match.id}/preview`,
      },
    ]);
    expect(browse.body.data.total).toBe(1);
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${some.id}/menu-images/library`,
        ).query({ query: hidden.label })
      ).body.data.items,
    ).toEqual([]);
    expect(
      (
        await call(
          'get',
          `/onboarding-cases/${some.id}/menu-images/library`,
        ).query({ limit: 49 })
      ).status,
    ).toBe(400);

    // No response ever carries a storage path, file name, directory or hash.
    const everything = JSON.stringify([
      res.body,
      browse.body,
      (await call('get', `/onboarding-cases/${some.id}/menu-images`)).body,
    ]);
    for (const secret of [
      match.assetPath,
      match.assetPath.slice('/media/'.length),
      '/media/',
      uploadDir,
      match.sha256,
      'assetPath',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });

  it('publishes staged and library images, assigns them like Staff, and is idempotent', async () => {
    const lib = await libraryImage();
    const target = await provisionedWithStaged(
      2,
      ([productStaged, categoryStaged]) =>
        draft(staged(productStaged), staged(categoryStaged), {
          product: 'p',
          category: 'c',
        }),
    );
    const libTarget = await provisioned(
      draft(library(lib.id, lib.revision), library(lib.id, lib.revision)),
    );
    const filesBefore = await mediaFiles();
    expect(await publish(target)).toEqual({ outcome: 'published' });
    expect(await publish(libTarget)).toEqual({ outcome: 'published' });

    const [productStaged, categoryStaged] = target.stagedIds;
    const product = await prisma.product.findFirstOrThrow({
      where: { restaurantId: target.restaurantId },
    });
    const category = await prisma.category.findFirstOrThrow({
      where: { restaurantId: target.restaurantId },
    });
    expect(product.primaryImageAssetPath).toBe(`/media/${productStaged}.png`);
    expect(category.imageAssetPath).toBe(`/media/${categoryStaged}.png`);
    const original = await readFile(
      join(uploadDir, STAGING, `${productStaged}.png`),
    ).catch(() => null);
    expect(original).toBeNull(); // staged bytes are purged after publication
    expect(
      (await readFile(join(uploadDir, `${productStaged}.png`))).length,
    ).toBeGreaterThan(0);
    expect(await mediaFiles()).toEqual(
      [...filesBefore, `${productStaged}.png`, `${categoryStaged}.png`].sort(),
    );
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: target.caseId },
      }),
    ).toBe(0);

    const libProduct = await prisma.product.findFirstOrThrow({
      where: { restaurantId: libTarget.restaurantId },
    });
    const libCategory = await prisma.category.findFirstOrThrow({
      where: { restaurantId: libTarget.restaurantId },
    });
    expect(libProduct.primaryImageAssetPath).toBe(lib.assetPath);
    expect(libCategory.imageAssetPath).toBe(lib.assetPath);
    // The shared library file is referenced, never copied.
    expect(await mediaFiles()).not.toContain(expect.stringMatching(/copy/));

    // A retry after the commit changes nothing (no duplicate rows, no second file).
    const filesAfter = await mediaFiles();
    expect(await publish(target)).toEqual({ outcome: 'alreadyPublished' });
    expect(await publish(libTarget)).toEqual({ outcome: 'alreadyPublished' });
    expect(await mediaFiles()).toEqual(filesAfter);
    expect(
      await prisma.product.count({
        where: { restaurantId: target.restaurantId },
      }),
    ).toBe(1);
    const entry = await prisma.platformAuditLog.findFirstOrThrow({
      where: {
        adminId: admin.adminId,
        action: 'onboarding.menu_published',
        details: { path: ['caseId'], equals: target.caseId },
      },
    });
    expect(entry.details).toMatchObject({ images: 2 });
    expect(JSON.stringify(entry.details)).not.toMatch(/media|\.png/);
  });

  it('retries cleanly after an interrupted publication (no duplicate rows or files)', async () => {
    const lib = await libraryImage();
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), library(lib.id, lib.revision)),
    );
    const failing = jest
      .spyOn(audit, 'record')
      .mockRejectedValueOnce(new Error('simulated interruption'));
    const before = await mediaFiles();
    await expect(publish(target)).rejects.toThrow('simulated interruption');
    failing.mockRestore();
    expect(
      await prisma.menu.count({ where: { restaurantId: target.restaurantId } }),
    ).toBe(0);
    expect(
      await prisma.product.count({
        where: { restaurantId: target.restaurantId },
      }),
    ).toBe(0);
    // The tenant copy made before the failure is removed again; the staged bytes survive for the retry.
    expect(await mediaFiles()).toEqual(before);
    expect(await stagingFiles()).toContain(`${target.stagedIds[0]}.png`);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: target.caseId },
      }),
    ).toBe(1);

    expect(await publish(target)).toEqual({ outcome: 'published' });
    expect(
      await prisma.product.count({
        where: { restaurantId: target.restaurantId },
      }),
    ).toBe(1);
    expect(
      await prisma.category.count({
        where: { restaurantId: target.restaurantId },
      }),
    ).toBe(1);
    expect(await mediaFiles()).toEqual(
      [...before, `${target.stagedIds[0]}.png`].sort(),
    );
    expect(
      (
        await prisma.category.findFirstOrThrow({
          where: { restaurantId: target.restaurantId },
        })
      ).imageAssetPath,
    ).toBe(lib.assetPath);
  });

  it('refuses publication, with entity paths and without writing anything, when a reference no longer holds', async () => {
    const scenarios: {
      label: string;
      prepare: (ctx: {
        stagedId: string;
        libId: string;
        libRevision: number;
      }) => Promise<void>;
    }[] = [
      {
        label: 'library image archived',
        prepare: async ({ libId, libRevision }) => {
          await call('post', '/food-images/bulk-archive')
            .send({ images: [{ id: libId, expectedRevision: libRevision }] })
            .expect(200);
        },
      },
      {
        label: 'library image revision changed',
        prepare: async ({ libId }) => {
          await prisma.foodImageAsset.update({
            where: { id: libId },
            data: { revision: { increment: 1 } },
          });
        },
      },
      {
        label: 'library image deleted',
        prepare: async ({ libId, libRevision }) => {
          await call('post', '/food-images/bulk-archive')
            .send({ images: [{ id: libId, expectedRevision: libRevision }] })
            .expect(200);
          await call('post', `/food-images/${libId}/permanent-delete`)
            .send({ expectedRevision: libRevision + 1, confirmation: 'DELETE' })
            .expect(200);
        },
      },
      {
        label: 'library file missing',
        prepare: async ({ libId }) => {
          const asset = await prisma.foodImageAsset.findUniqueOrThrow({
            where: { id: libId },
          });
          await unlink(
            join(uploadDir, asset.assetPath.slice('/media/'.length)),
          );
        },
      },
      {
        label: 'staged image expired',
        prepare: async ({ stagedId }) => {
          await prisma.onboardingCaseMenuImage.update({
            where: { id: stagedId },
            data: { expiresAt: new Date(Date.now() - 1000) },
          });
        },
      },
      {
        label: 'staged image removed',
        prepare: async ({ stagedId }) => {
          await prisma.onboardingCaseMenuImage.delete({
            where: { id: stagedId },
          });
        },
      },
      {
        label: 'staged bytes missing',
        prepare: async ({ stagedId }) => {
          await unlink(join(uploadDir, STAGING, `${stagedId}.png`));
        },
      },
      {
        label: 'staged bytes tampered',
        prepare: async ({ stagedId }) => {
          await writeFile(
            join(uploadDir, STAGING, `${stagedId}.png`),
            await png(),
          );
        },
      },
    ];
    for (const scenario of scenarios) {
      const lib = await libraryImage();
      const target = await provisionedWithStaged(1, ([id]) =>
        draft(staged(id), library(lib.id, lib.revision)),
      );
      await scenario.prepare({
        stagedId: target.stagedIds[0],
        libId: lib.id,
        libRevision: lib.revision,
      });
      const before = await mediaFiles();
      const result = await publish(target);
      const staleLibrary = scenario.label.startsWith('library');
      expect({ label: scenario.label, result }).toEqual({
        label: scenario.label,
        result: {
          outcome: 'refused',
          code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
          problems: [staleLibrary ? `${CATEGORY}.image` : `${PRODUCT}.image`],
        },
      });
      // Nothing written, nothing substituted, no tenant copy left behind, marker not set.
      expect(
        await prisma.menu.count({
          where: { restaurantId: target.restaurantId },
        }),
      ).toBe(0);
      expect(
        await prisma.product.count({
          where: { restaurantId: target.restaurantId },
        }),
      ).toBe(0);
      expect(await mediaFiles()).toEqual(before);
      expect(
        (
          await prisma.onboardingCase.findUniqueOrThrow({
            where: { id: target.caseId },
          })
        ).menuPublishedAt,
      ).toBeNull();
    }
  });

  it('keeps a library image used by a published onboarding menu from being deleted (safe deletion)', async () => {
    const lib = await libraryImage();
    const target = await provisioned(draft(library(lib.id, lib.revision)));
    expect(await publish(target)).toEqual({ outcome: 'published' });
    const file = join(uploadDir, lib.assetPath.slice('/media/'.length));
    // Archive is allowed (no new assignments), permanent deletion is not while a published product uses the file.
    await call('post', '/food-images/bulk-archive')
      .send({ images: [{ id: lib.id, expectedRevision: 2 }] })
      .expect(200);
    const refused = await call(
      'post',
      `/food-images/${lib.id}/permanent-delete`,
    ).send({ expectedRevision: 3, confirmation: 'DELETE' });
    expect(refused.status).toBe(409);
    await access(file);
    expect(await prisma.foodImageAsset.count({ where: { id: lib.id } })).toBe(
      1,
    );
    expect(
      (
        await prisma.product.findFirstOrThrow({
          where: { restaurantId: target.restaurantId },
        })
      ).primaryImageAssetPath,
    ).toBe(lib.assetPath);
    // Removing the reference (as Staff would) releases the protection.
    await prisma.product.updateMany({
      where: { restaurantId: target.restaurantId },
      data: { primaryImageAssetPath: null },
    });
    await call('post', `/food-images/${lib.id}/permanent-delete`)
      .send({ expectedRevision: 3, confirmation: 'DELETE' })
      .expect(200);
    await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('sweeps expired, orphaned, unreferenced and finished-case images (cancel, delivery, publication)', async () => {
    const day = 24 * 3_600_000;
    const live = await newCase();
    const keep = await stage(live.id);
    const referenced = await stage(live.id);
    await savePatch(
      live.id,
      live.revision,
      draft(staged(referenced.id), undefined, { product: 'p1' }),
    ).expect(200);
    const expired = await stage(live.id);
    const unreferenced = await stage(live.id);
    await prisma.onboardingCaseMenuImage.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await prisma.onboardingCaseMenuImage.updateMany({
      where: { id: { in: [unreferenced.id, referenced.id] } },
      data: { createdAt: new Date(Date.now() - 2 * day) },
    });

    const cancelled = await newCase();
    const cancelledImage = await stage(cancelled.id);
    await prisma.onboardingCase.update({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    const delivered = await newCase();
    const deliveredImage = await stage(delivered.id);
    await prisma.onboardingCase.update({
      where: { id: delivered.id },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
    });
    const published = await newCase();
    const publishedImage = await stage(published.id);
    await prisma.onboardingCase.update({
      where: { id: published.id },
      data: { menuPublishedAt: new Date() },
    });

    const orphanOld = `${randomUUID()}.png`;
    const orphanFresh = `${randomUUID()}.png`;
    await writeFile(join(uploadDir, STAGING, orphanOld), await png());
    await writeFile(join(uploadDir, STAGING, orphanFresh), await png());
    const old = new Date(Date.now() - 3 * 3_600_000);
    await utimes(join(uploadDir, STAGING, orphanOld), old, old);
    const mediaBefore = await mediaFiles();

    const result = await images.sweep();
    // The sweep is global: leftovers of earlier tests go too.
    expect(result.rows).toBeGreaterThanOrEqual(5);
    expect(result.files).toBeGreaterThanOrEqual(1);
    const rows = await prisma.onboardingCaseMenuImage.findMany({
      where: {
        id: {
          in: [
            keep.id,
            referenced.id,
            expired.id,
            unreferenced.id,
            cancelledImage.id,
            deliveredImage.id,
            publishedImage.id,
          ],
        },
      },
      select: { id: true },
    });
    // Recent unreferenced images stay (the operator may still attach them); everything else is gone.
    expect(rows.map((row) => row.id).sort()).toEqual(
      [keep.id, referenced.id].sort(),
    );
    const files = await stagingFiles();
    expect(files).toEqual(
      expect.arrayContaining([
        `${keep.id}.png`,
        `${referenced.id}.png`,
        orphanFresh,
      ]),
    );
    for (const gone of [
      expired.id,
      unreferenced.id,
      cancelledImage.id,
      deliveredImage.id,
      publishedImage.id,
    ])
      expect(files).not.toContain(`${gone}.png`);
    expect(files).not.toContain(orphanOld);
    expect(await mediaFiles()).toEqual(mediaBefore);
    // Deleting the case removes its rows with it (cascade); the orphan sweep reclaims the files later.
    await prisma.onboardingCase.delete({ where: { id: live.id } });
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: live.id },
      }),
    ).toBe(0);
    await rm(join(uploadDir, STAGING, orphanFresh), { force: true });
  });

  it('never exposes storage paths in the case view and keeps the import grant policy untouched', async () => {
    const some = await newCase();
    const image = await stage(some.id);
    const lib = await libraryImage();
    const saved = await savePatch(
      some.id,
      some.revision,
      draft(staged(image.id), library(lib.id, lib.revision)),
    );
    expect(saved.status).toBe(200);
    const body = JSON.stringify(
      (await call('get', `/onboarding-cases/${some.id}`)).body,
    );
    for (const secret of [
      lib.assetPath,
      '/media/',
      uploadDir,
      STAGING,
      lib.sha256,
      'assetPath',
      'storage',
    ])
      expect(body).not.toContain(secret);
    expect(body).toContain(image.id);
    // A manual draft edit with images never grants or changes any import authorization.
    const row = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: some.id },
    });
    expect([
      row.importGrantId,
      row.importGrantExpiresAt,
      row.menuProvenance,
      row.importReviewed,
    ]).toEqual([null, null, 'MANUAL', false]);
  });

  // ------------------------------------------------- publication race and recovery (release readiness)

  /** The application's open transactions (idle in transaction): none may exist while a file operation stalls. */
  async function openTransactions() {
    const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%' AND pid <> pg_backend_pid()`;
    return Number(n);
  }

  const KEYS = { product: 'prod-1', category: 'cat-1', menu: 'menu-1' };

  /**
   * Published menu, FAILED with ONBOARDING_MENU_IMAGE_UNAVAILABLE: the promotion of the staged product image was
   * interrupted and the private bytes are then lost, exactly what the saga records.
   */
  async function publishedButImageLost() {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const storage = app.get(OnboardingMenuImageStorage);
    const failure = jest
      .spyOn(storage, 'promote')
      .mockRejectedValueOnce(new Error('simulated interruption'));
    expect(await publish(target)).toMatchObject({
      outcome: 'refused',
      code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
    });
    failure.mockRestore();
    const [imageId] = target.stagedIds;
    await unlink(join(uploadDir, STAGING, `${imageId}.png`));
    await prisma.onboardingCase.update({
      where: { id: target.caseId },
      data: {
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      },
    });
    return { ...target, imageId };
  }

  it('a promotion stalled while Staff replaces the image holds no transaction and leaves no orphan public file', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const [imageId] = target.stagedIds;
    const storage = app.get(OnboardingMenuImageStorage);
    const promote = storage.promote.bind(storage);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const started = new Promise<void>((resolve) => (entered = resolve));
    const spy = jest
      .spyOn(storage, 'promote')
      .mockImplementation(async (...args) => {
        entered();
        await gate;
        return promote(...args);
      });
    const first = publish(target);
    try {
      await started;
      // The menu is committed; the stalled link / verification holds neither a transaction nor a row lock.
      expect(await openTransactions()).toBe(0);
      await prisma.product.updateMany({
        where: { restaurantId: target.restaurantId },
        data: { primaryImageAssetPath: `/media/${randomUUID()}.png` },
      });
      // Staff's replacement deletes the previous file, which does not exist yet: a no-op.
      await app
        .get(ImageStorageService)
        .deleteImageBestEffort(`/media/${imageId}.png`);
      release();
      expect(await first).toEqual({ outcome: 'published' });
    } finally {
      release();
      spy.mockRestore();
    }
    expect(await mediaFiles()).not.toContain(`${imageId}.png`);
    expect(await stagingFiles()).not.toContain(`${imageId}.png`);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: target.caseId },
      }),
    ).toBe(0);
  }, 60_000);

  it('a promotion that landed before a crash is retired by the next run once Staff replaced the image', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const [imageId] = target.stagedIds;
    const storage = app.get(OnboardingMenuImageStorage);
    const promote = storage.promote.bind(storage);
    const spy = jest
      .spyOn(storage, 'promote')
      .mockImplementationOnce(async (...args) => {
        await promote(...args); // the public file lands...
        throw new Error('crash after the link'); // ...and the run never confirms
      });
    expect(await publish(target)).toMatchObject({ outcome: 'refused' });
    spy.mockRestore();
    expect(await mediaFiles()).toContain(`${imageId}.png`);
    await prisma.product.updateMany({
      where: { restaurantId: target.restaurantId },
      data: { primaryImageAssetPath: `/media/${randomUUID()}.png` },
    });
    // The retry (or the sweep) finds the rows, sees no reference and retires the orphan.
    expect(await publish(target)).toEqual({ outcome: 'alreadyPublished' });
    expect(await mediaFiles()).not.toContain(`${imageId}.png`);
    expect(await stagingFiles()).not.toContain(`${imageId}.png`);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: target.caseId },
      }),
    ).toBe(0);
  });

  it('never retires a public image the restaurant still references', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const [imageId] = target.stagedIds;
    expect(await publish(target)).toEqual({ outcome: 'published' });
    expect(await mediaFiles()).toContain(`${imageId}.png`);
    expect(await images.sweep()).toBeDefined();
    expect(await publish(target)).toEqual({ outcome: 'alreadyPublished' });
    expect(await mediaFiles()).toContain(`${imageId}.png`);
  });

  it('after publication: the operator omits an unavailable image explicitly, then the retry completes', async () => {
    const t = await publishedButImageLost();
    const listed = (
      await call('get', `/onboarding-cases/${t.caseId}/menu-images`)
    ).body.data.staged as { id: string; unavailable?: boolean }[];
    expect(listed.find((entry) => entry.id === t.imageId)?.unavailable).toBe(
      true,
    );
    const view = await call('get', `/onboarding-cases/${t.caseId}`);
    expect(view.body.data).toMatchObject({
      status: 'FAILED',
      menuImagesRecoverable: true,
      menuRecoverable: false,
    });
    const before = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: t.caseId },
    });
    const omit = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({ revision: before.revision, action: 'OMIT' });
    expect(omit.status).toBe(200);
    expect(omit.body.data).toMatchObject({
      status: 'FAILED',
      revision: before.revision + 1,
    });
    const after = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: t.caseId },
    });
    // Only the revision moved: the committed menu draft, details and tenant are untouched.
    expect(JSON.stringify(after.menuDraft)).toBe(
      JSON.stringify(before.menuDraft),
    );
    expect(after.restaurantId).toBe(before.restaurantId);
    const product = await prisma.product.findFirstOrThrow({
      where: { restaurantId: t.restaurantId },
    });
    expect(product.primaryImageAssetPath).toBeNull();
    expect(
      await prisma.onboardingCaseMenuImage.count({ where: { id: t.imageId } }),
    ).toBe(0);
    const entry = await prisma.platformAuditLog.findFirstOrThrow({
      where: {
        action: 'onboarding.menu_image_recovered',
        details: { path: ['caseId'], equals: t.caseId },
      },
    });
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: t.restaurantId },
      select: { id: true, name: true },
    });
    expect(entry).toMatchObject({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      details: { caseId: t.caseId, action: 'OMIT', products: 1 },
    });
    expect(JSON.stringify(entry.details)).not.toMatch(/media|\.png/);
    // Replaying the decision is refused (superseded revision), never applied twice.
    const replay = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({ revision: before.revision, action: 'OMIT' });
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe('ONBOARDING_REVISION_CONFLICT');
    // The ordinary retry finalization (what /retry runs) now completes.
    expect(await publish(t)).toEqual({ outcome: 'alreadyPublished' });
  });

  it('after publication: the operator replaces an unavailable image, Staff changes are never overwritten', async () => {
    const t = await publishedButImageLost();
    const replacement = await stage(t.caseId, await png(12, 12));
    const revision = await revisionOf(t.caseId);
    const resolve = (imageId: string, body: Record<string, unknown>) =>
      call(
        'post',
        `/onboarding-cases/${t.caseId}/menu-images/${imageId}/resolve`,
      ).send(body);
    // Refusals first: unknown / foreign / self / missing replacement, none of which changes anything.
    expect(
      (await resolve(t.imageId, { revision, action: 'REPLACE' })).body.error
        .code,
    ).toBe('ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID');
    expect(
      (
        await resolve(t.imageId, {
          revision,
          action: 'REPLACE',
          replacementImageId: t.imageId,
        })
      ).body.error.code,
    ).toBe('ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID');
    const other = await newCase();
    const foreign = await stage(other.id);
    expect(
      (
        await resolve(t.imageId, {
          revision,
          action: 'REPLACE',
          replacementImageId: foreign.id,
        })
      ).body.error.code,
    ).toBe('ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID');
    expect(
      (await resolve(foreign.id, { revision, action: 'OMIT' })).body.error.code,
    ).toBe('ONBOARDING_MENU_IMAGE_NOT_FOUND');
    expect(await revisionOf(t.caseId)).toBe(revision);
    // Staff changed the product image meanwhile: compare-and-set leaves it alone.
    const staffPath = `/media/${randomUUID()}.png`;
    await prisma.product.updateMany({
      where: { restaurantId: t.restaurantId },
      data: { primaryImageAssetPath: staffPath },
    });
    const done = await resolve(t.imageId, {
      revision,
      action: 'REPLACE',
      replacementImageId: replacement.id,
    });
    expect(done.status).toBe(200);
    expect(
      (
        await prisma.product.findFirstOrThrow({
          where: { restaurantId: t.restaurantId },
        })
      ).primaryImageAssetPath,
    ).toBe(staffPath);
    const events = await prisma.platformAuditLog.findMany({
      where: {
        action: 'onboarding.menu_image_recovered',
        details: { path: ['caseId'], equals: t.caseId },
      },
    });
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: t.restaurantId },
      select: { id: true, name: true },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      details: {
        caseId: t.caseId,
        action: 'REPLACE',
        replacementImageId: replacement.id,
      },
    });
    expect(JSON.stringify(events[0].details)).not.toMatch(/media|\.png/);
  });

  it('after publication: a replacement is published by the retry when the entity still references the lost image', async () => {
    const t = await publishedButImageLost();
    const replacement = await stage(t.caseId, await png(12, 12));
    const revision = await revisionOf(t.caseId);
    const done = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({ revision, action: 'REPLACE', replacementImageId: replacement.id });
    expect(done.status).toBe(200);
    expect(
      (
        await prisma.product.findFirstOrThrow({
          where: { restaurantId: t.restaurantId },
        })
      ).primaryImageAssetPath,
    ).toBe(`/media/${replacement.id}.png`);
    expect(await publish(t)).toEqual({ outcome: 'alreadyPublished' });
    expect(
      (await readFile(join(uploadDir, `${replacement.id}.png`))).length,
    ).toBeGreaterThan(0);
    expect(await mediaFiles()).not.toContain(`${t.imageId}.png`);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: t.caseId },
      }),
    ).toBe(0);
  });

  it('after publication: resolve refuses an image that is still available, another failure reason and a stale revision', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const storage = app.get(OnboardingMenuImageStorage);
    const failure = jest
      .spyOn(storage, 'promote')
      .mockRejectedValueOnce(new Error('simulated interruption'));
    await publish(target);
    failure.mockRestore();
    const [imageId] = target.stagedIds;
    await prisma.onboardingCase.update({
      where: { id: target.caseId },
      data: {
        status: 'FAILED',
        lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      },
    });
    const url = `/onboarding-cases/${target.caseId}/menu-images/${imageId}/resolve`;
    const revision = await revisionOf(target.caseId);
    const available = await call('post', url).send({
      revision,
      action: 'OMIT',
    });
    expect([available.status, available.body.error.code]).toEqual([
      409,
      'ONBOARDING_MENU_IMAGE_AVAILABLE',
    ]);
    await unlink(join(uploadDir, STAGING, `${imageId}.png`));
    const stale = await call('post', url).send({
      revision: revision - 1,
      action: 'OMIT',
    });
    expect(stale.body.error.code).toBe('ONBOARDING_REVISION_CONFLICT');
    await prisma.onboardingCase.update({
      where: { id: target.caseId },
      data: { lastErrorCode: 'ONBOARDING_MENU_PUBLISH_FAILED' },
    });
    const closed = await call('post', url).send({ revision, action: 'OMIT' });
    expect([closed.status, closed.body.error.code]).toEqual([
      409,
      'ONBOARDING_NOT_EDITABLE',
    ]);
    expect(
      (
        await call(
          'post',
          `/onboarding-cases/${target.caseId}/menu-images`,
        ).attach('image', await png(), {
          filename: 'x.png',
          contentType: 'image/png',
        })
      ).status,
    ).toBe(409);
    expect(await revisionOf(target.caseId)).toBe(revision);
    // The recovery routes are Platform-only.
    expect(
      (await call('post', url, null).send({ revision, action: 'OMIT' })).status,
    ).toBe(401);
  });

  it('retains durable publication receipts after row deletion, retries cleanup, and never deletes referenced bytes', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const id = target.stagedIds[0];
    expect(await publish(target)).toEqual({ outcome: 'published' });
    const path = join(uploadDir, `${id}.png`);
    const bytes = await readFile(path);
    expect(await prisma.onboardingCaseMenuImage.count({ where: { id } })).toBe(
      0,
    );
    // A referenced image survives every receipt sweep.
    await images.sweep();
    expect(await readFile(path)).toEqual(bytes);
    await prisma.product.updateMany({
      where: { restaurantId: target.restaurantId },
      data: { primaryImageAssetPath: null },
    });
    // Simulate an arbitrarily late publisher landing after its row and prior cleanup disappeared.
    await unlink(path);
    await images.sweep();
    await writeFile(path, bytes);
    const storage = app.get(ImageStorageService);
    const original = storage.deleteStagedImage.bind(storage);
    let failOnce = true;
    const interrupted = jest
      .spyOn(storage, 'deleteStagedImage')
      .mockImplementation(async (input) => {
        if (input.assetPath === `/media/${id}.png` && failOnce) {
          failOnce = false;
          throw new Error('transient unlink failure');
        }
        return original(input);
      });
    await images.sweep();
    expect(await readFile(path)).toEqual(bytes);
    interrupted.mockImplementation(original);
    await images.sweep();
    interrupted.mockRestore();
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    // A second late write is also reconciled; no grace-period assumption or surviving case row is needed.
    await prisma.onboardingCase.delete({ where: { id: target.caseId } });
    await writeFile(path, bytes);
    await images.sweep();
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('neither staging sweeper deletes the other image type after the orphan grace period', async () => {
    const c = await newCase();
    const menu = await stage(c.id);
    const logo = await call('post', `/onboarding-cases/${c.id}/branding/logo`)
      .field('revision', String(await revisionOf(c.id)))
      .attach('image', await png(320, 240), {
        filename: 'logo.png',
        contentType: 'image/png',
      });
    expect(logo.status).toBe(200);
    const asset = await prisma.onboardingCaseAsset.findFirstOrThrow({
      where: { caseId: c.id, kind: 'LOGO' },
    });
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    for (const id of [menu.id, asset.id])
      await utimes(join(uploadDir, STAGING, `${id}.png`), old, old);
    await app.get(OnboardingBrandingService).cleanup();
    await images.sweep();
    await expect(
      access(join(uploadDir, STAGING, `${menu.id}.png`)),
    ).resolves.toBeUndefined();
    await expect(
      access(join(uploadDir, STAGING, `${asset.id}.png`)),
    ).resolves.toBeUndefined();
  });

  it.each(['before', 'after'] as const)(
    'fences readiness when a replacement staged %s the plan becomes referenced',
    async (when) => {
      const target = await provisionedWithStaged(
        when === 'before' ? 2 : 1,
        ([first]) => draft(staged(first), undefined, KEYS),
      );
      const first = target.stagedIds[0];
      const extraCase = when === 'after' ? await newCase() : null;
      const replacement = extraCase
        ? (await stage(extraCase.id)).id
        : target.stagedIds[1];
      const storage = app.get(OnboardingMenuImageStorage);
      const original = storage.promote.bind(storage);
      let enter!: () => void;
      let release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const spy = jest
        .spyOn(storage, 'promote')
        .mockImplementationOnce(async (row) => {
          enter();
          await gate;
          return original(row);
        });
      const running = publish(target);
      try {
        await entered;
        if (extraCase)
          await prisma.onboardingCaseMenuImage.update({
            where: { id: replacement },
            data: { caseId: target.caseId },
          });
        await prisma.product.updateMany({
          where: { restaurantId: target.restaurantId },
          data: { primaryImageAssetPath: `/media/${replacement}.png` },
        });
        release();
        expect(await running).toMatchObject({
          outcome: 'refused',
          code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
        });
        expect(
          await prisma.onboardingCaseMenuImage.count({
            where: { id: replacement },
          }),
        ).toBe(1);
        expect(await stagingFiles()).toContain(`${replacement}.png`);
        expect(await mediaFiles()).not.toContain(`${first}.png`);
        expect(await publish(target)).toEqual({ outcome: 'alreadyPublished' });
        expect(await mediaFiles()).toContain(`${replacement}.png`);
      } finally {
        release();
        spy.mockRestore();
      }
    },
  );

  it('offers published recovery after expiry and rejects deletion of a referenced replacement', async () => {
    const t = await publishedButImageLost();
    await prisma.onboardingCaseMenuImage.update({
      where: { id: t.imageId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const listed = await call(
      'get',
      `/onboarding-cases/${t.caseId}/menu-images`,
    );
    expect(listed.status).toBe(200);
    expect(listed.body.data.staged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: t.imageId, unavailable: true }),
      ]),
    );
    const replacement = await stage(t.caseId);
    const resolved = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({
      revision: await revisionOf(t.caseId),
      action: 'REPLACE',
      replacementImageId: replacement.id,
    });
    expect(resolved.status).toBe(200);
    const attemptedDelete = await call(
      'delete',
      `/onboarding-cases/${t.caseId}/menu-images/${replacement.id}`,
    );
    expect([attemptedDelete.status, attemptedDelete.body.error.code]).toEqual([
      409,
      'ONBOARDING_MENU_IMAGE_IN_USE',
    ]);
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { id: replacement.id },
      }),
    ).toBe(1);
    expect(await publish(t)).toEqual({ outcome: 'alreadyPublished' });
    expect(await mediaFiles()).toContain(`${replacement.id}.png`);
  });

  it('reserves one bounded upload for published-image recovery when the normal quota is full', async () => {
    const t = await publishedButImageLost();
    await prisma.onboardingCaseMenuImage.createMany({
      data: Array.from({ length: 59 }, () => ({
        id: randomUUID(),
        caseId: t.caseId,
        mimeType: 'image/png',
        sizeBytes: 100,
        width: 1,
        height: 1,
        sha256: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 3_600_000),
      })),
    });
    const replacement = await stage(t.caseId);
    const overflow = await upload(t.caseId, await png());
    expect([overflow.status, overflow.body.error.code]).toEqual([
      422,
      'ONBOARDING_MENU_IMAGE_QUOTA',
    ]);
    // An unused replacement is deletable, freeing the one reserved slot.
    expect(
      (
        await call(
          'delete',
          `/onboarding-cases/${t.caseId}/menu-images/${replacement.id}`,
        )
      ).status,
    ).toBe(200);
    expect((await upload(t.caseId, await png())).status).toBe(201);
  });

  it('refuses an old staged identity as a published-image replacement, even if its bytes remain available', async () => {
    const t = await publishedButImageLost();
    const old = await stage(t.caseId);
    // An older row may have been published by an interrupted earlier run, then unlinked by Staff. Its receipt cleanup
    // can already be in flight, so it must not be reassigned. Only a fresh upload after this FAILED checkpoint is safe.
    await prisma.onboardingCaseMenuImage.update({
      where: { id: old.id },
      data: { recoveryOnly: false },
    });
    const revision = await revisionOf(t.caseId);
    const refused = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({ revision, action: 'REPLACE', replacementImageId: old.id });
    expect([refused.status, refused.body.error.code]).toEqual([
      422,
      'ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID',
    ]);
    expect(await revisionOf(t.caseId)).toBe(revision);
    const fresh = await stage(t.caseId);
    const resolved = await call(
      'post',
      `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
    ).send({ revision, action: 'REPLACE', replacementImageId: fresh.id });
    expect(resolved.status).toBe(200);
    expect(
      (
        await prisma.onboardingCaseMenuImage.findUniqueOrThrow({
          where: { id: fresh.id },
        })
      ).recoveryOnly,
    ).toBe(false);
  });

  it('does not recreate a staging directory that disappears between commit and promotion', async () => {
    const target = await provisionedWithStaged(1, ([id]) =>
      draft(staged(id), undefined, KEYS),
    );
    const staging = join(uploadDir, STAGING);
    const displaced = join(uploadDir, `.staging-test-${randomUUID()}`);
    const storage = app.get(OnboardingMenuImageStorage);
    const promote = storage.promote.bind(storage);
    let moved = false;
    const spy = jest
      .spyOn(storage, 'promote')
      .mockImplementationOnce(async (row) => {
        await rename(staging, displaced);
        moved = true;
        return promote(row);
      });
    try {
      expect(await publish(target)).toMatchObject({
        outcome: 'refused',
        code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      });
      await expect(access(staging)).rejects.toMatchObject({ code: 'ENOENT' });
      await prisma.onboardingCase.update({
        where: { id: target.caseId },
        data: {
          status: 'FAILED',
          lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
        },
      });
      const result = await call(
        'post',
        `/onboarding-cases/${target.caseId}/menu-images/${target.stagedIds[0]}/resolve`,
      ).send({ revision: await revisionOf(target.caseId), action: 'OMIT' });
      expect([result.status, result.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
    } finally {
      spy.mockRestore();
      if (moved) await rename(displaced, staging);
    }
  });

  it('refuses omission and all onboarding uploads if the private staging directory disappears', async () => {
    const t = await publishedButImageLost();
    const other = await newCase();
    const staging = join(uploadDir, STAGING);
    const displaced = join(uploadDir, `.staging-test-${randomUUID()}`);
    await rename(staging, displaced);
    try {
      const revision = await revisionOf(t.caseId);
      const omit = await call(
        'post',
        `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
      ).send({ revision, action: 'OMIT' });
      expect([omit.status, omit.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
      const replacement = await upload(t.caseId, await png());
      expect([replacement.status, replacement.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
      const otherMenu = await upload(other.id, await png());
      expect([otherMenu.status, otherMenu.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
      const otherBranding = await call(
        'post',
        `/onboarding-cases/${other.id}/branding/logo`,
      )
        .field('revision', String(other.revision))
        .attach('image', await png(320, 240), {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expect([otherBranding.status, otherBranding.body.error.code]).toEqual([
        503,
        'ONBOARDING_BRANDING_STORAGE_UNAVAILABLE',
      ]);
      await expect(access(staging)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await revisionOf(t.caseId)).toBe(revision);
      expect(
        await prisma.onboardingCaseMenuImage.count({
          where: { id: t.imageId },
        }),
      ).toBe(1);
    } finally {
      await rename(displaced, staging);
    }
  });

  it('fails closed rather than offering omission when image storage is unavailable', async () => {
    const t = await publishedButImageLost();
    const spy = jest
      .spyOn(app.get(OnboardingMenuImageStorage), 'availability')
      .mockResolvedValue('error');
    try {
      const listed = await call(
        'get',
        `/onboarding-cases/${t.caseId}/menu-images`,
      );
      expect([listed.status, listed.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
      const result = await call(
        'post',
        `/onboarding-cases/${t.caseId}/menu-images/${t.imageId}/resolve`,
      ).send({ revision: await revisionOf(t.caseId), action: 'OMIT' });
      expect([result.status, result.body.error.code]).toEqual([
        503,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
      ]);
      expect(
        await prisma.onboardingCaseMenuImage.count({
          where: { id: t.imageId },
        }),
      ).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('before publication: lost staged bytes are replaced or omitted through the draft, then the retry publishes', async () => {
    for (const mode of ['replace', 'omit'] as const) {
      const target = await provisionedWithStaged(1, ([id]) =>
        draft(staged(id), undefined, KEYS),
      );
      const [lost] = target.stagedIds;
      await unlink(join(uploadDir, STAGING, `${lost}.png`));
      expect(await publish(target)).toMatchObject({
        outcome: 'refused',
        code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
      });
      await prisma.onboardingCase.update({
        where: { id: target.caseId },
        data: {
          status: 'FAILED',
          lastErrorCode: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
        },
      });
      const view = await call('get', `/onboarding-cases/${target.caseId}`);
      expect(view.body.data).toMatchObject({
        menuRecoverable: true,
        menuImagesRecoverable: false,
      });
      let next: string | null = null;
      if (mode === 'replace')
        next = (await stage(target.caseId, await png(10, 10))).id;
      const saved = await savePatch(
        target.caseId,
        await revisionOf(target.caseId),
        draft(next ? staged(next) : null, undefined, KEYS),
        next ? { confirmImageReplacements: [KEYS.product] } : {},
      );
      expect(saved.status).toBe(200);
      expect(saved.body.data.status).toBe('FAILED');
      // What POST /retry does: the same provisioning key resumes MENU_SETUP on the original tenant.
      await prisma.onboardingCase.update({
        where: { id: target.caseId },
        data: { status: 'MENU_SETUP', lastErrorCode: null },
      });
      expect(await publish(target)).toEqual({ outcome: 'published' });
      const product = await prisma.product.findFirstOrThrow({
        where: { restaurantId: target.restaurantId },
      });
      expect(product.primaryImageAssetPath).toBe(
        next ? `/media/${next}.png` : null,
      );
      expect(await mediaFiles()).not.toContain(`${lost}.png`);
    }
  });
});
