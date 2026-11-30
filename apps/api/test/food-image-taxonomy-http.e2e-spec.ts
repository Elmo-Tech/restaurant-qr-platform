/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest JSON envelope */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../src/config/env.schema';
import sharp from 'sharp';
import { ImageStorageService } from '../src/storage/image-storage.service';
import { FoodLibraryService } from '../src/platform/food-library/food-library.service';
import { PlatformAuditService } from '../src/platform/platform-audit.service';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PasswordHasherService } from '../src/auth/password/password-hasher.service';
import { validationExceptionFactory } from '../src/common/http/validation-exception.factory';
import { PrismaService } from '../src/database/prisma.service';

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const password = 'Food-Library-CI-Only-1';
const origin = process.env.PLATFORM_ORIGIN ?? 'http://localhost:3001';

describeSandbox('Food image taxonomy HTTP lifecycle (real PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cookie: string;
  let adminId: string;
  const emails: string[] = [];
  const imageIds: string[] = [];
  const assetPaths: string[] = [];
  let storage: ImageStorageService;
  let uploadDir: string;
  let smoothie: { id: string; categoryId: string };
  let pizza: { id: string };
  let strawberry: string;
  let smoothieTag: string;
  let ready: string;
  let groupId: string;
  const get = (path: string) =>
    request(app.getHttpServer())
      .get('/api/v1/platform/food-images' + path)
      .set('Origin', origin)
      .set('Cookie', cookie);
  const post = (path: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/platform/food-images' + path)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(body);
  const patch = (id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch('/api/v1/platform/food-images/' + id + '/metadata')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(body);

  async function fixtureFile() {
    const id = randomUUID();
    const buffer = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: '#' + id.slice(0, 6),
      },
    })
      .png()
      .toBuffer();
    return {
      originalname: id + '.png',
      mimetype: 'image/png',
      buffer,
      size: buffer.length,
    };
  }

  async function fixture() {
    const file = await fixtureFile();
    const upload = () =>
      request(app.getHttpServer())
        .post('/api/v1/platform/food-images/upload')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .attach('image', file.buffer, {
          filename: file.originalname,
          contentType: file.mimetype,
        });
    const response = await upload().expect(201);
    const asset = await prisma.foodImageAsset.findUniqueOrThrow({
      where: { id: response.body.data.image.id as string },
    });
    imageIds.push(asset.id);
    assetPaths.push(asset.assetPath);
    await upload().expect(409);
    return asset;
  }
  const ref = (id: string, expectedRevision: number) => ({
    id,
    expectedRevision,
  });
  const metadata = (expectedRevision = 0) => ({
    expectedRevision,
    name: 'Strawberry smoothie',
    nameAr: 'سموذي فراولة',
    nameIt: 'Frullato fragola',
    categoryId: smoothie.categoryId,
    subcategoryId: smoothie.id,
    tagIds: [smoothieTag, strawberry],
  });

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'wayta-food-http-'));
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ImageStorageService)
      .useFactory({
        factory: (db: PrismaService) => new ImageStorageService(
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
    storage = app.get(ImageStorageService);
    const email = 'food-ci-' + randomUUID() + '@example.test';
    const admin = await prisma.platformAdmin.create({
      data: {
        email,
        emailNormalized: email,
        displayName: 'Food CI',
        status: 'ACTIVE',
        passwordHash: await app
          .get(PasswordHasherService)
          .hashPassword(password),
      },
    });
    emails.push(email);
    adminId = admin.id;
    const login = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/login')
      .set('Origin', origin)
      .send({ email, password });
    expect(login.status).toBe(200);
    const cookies = login.headers['set-cookie'] as unknown as string[];
    cookie = (
      cookies.find((value) =>
        value.startsWith(
          (process.env.PLATFORM_SESSION_COOKIE_NAME ?? 'platform_session') +
            '=',
        ),
      ) ?? ''
    ).split(';')[0];
    expect(cookie).not.toBe('');
    smoothie = await prisma.foodImageSubcategory.findUniqueOrThrow({
      where: { code: 'COLD_DRINKS__SMOOTHIE' },
      select: { id: true, categoryId: true },
    });
    pizza = await prisma.foodImageCategory.findUniqueOrThrow({
      where: { code: 'PIZZAS' },
      select: { id: true },
    });
    groupId = (
      await prisma.foodImageGroup.findUniqueOrThrow({
        where: { code: 'CAFES_BEVERAGES' },
        select: { id: true },
      })
    ).id;
    const tags = await prisma.foodTag.findMany({
      where: { code: { in: ['SMOOTHIE', 'STRAWBERRY', 'READY_TO_SERVE'] } },
    });
    smoothieTag = tags.find((t) => t.code === 'SMOOTHIE')!.id;
    strawberry = tags.find((t) => t.code === 'STRAWBERRY')!.id;
    ready = tags.find((t) => t.code === 'READY_TO_SERVE')!.id;
  }, 60_000);

  afterAll(async () => {
    if (prisma && adminId) {
      await prisma.foodImageAsset.deleteMany({
        where: { id: { in: imageIds } },
      });
      await prisma.foodImageDeletion.deleteMany({
        where: { imageId: { in: imageIds } },
      });
      await prisma.platformAuditLog.deleteMany({
        where: { adminEmail: { in: emails } },
      });
      await prisma.platformSession.deleteMany({ where: { adminId } });
      await prisma.platformAdmin.delete({ where: { id: adminId } });
    }
    if (storage) {
      for (const assetPath of assetPaths) await storage.deleteImage(assetPath);
    }
    await app?.close();
    if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
  });

  it('requires platform authentication, correct Origin, and exposes read-only taxonomy', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/platform/food-images/taxonomy')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/platform/food-images/taxonomy')
      .set('Cookie', cookie)
      .set('Origin', 'https://other.example.test')
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/platform/food-images/approve-and-publish')
      .set('Cookie', cookie)
      .send({ images: [] })
      .expect(403);
    const result = await get('/taxonomy').expect(200);
    expect(result.body.data).toHaveLength(4);
    expect(result.body.data[1].categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COLD_DRINKS' }),
      ]),
    );
    await post('/taxonomy', {}).expect(404);
  });

  it('validates category and tag IDs, saves a multilingual draft, supports AND filters and alias search', async () => {
    const asset = await fixture();
    await patch(asset.id, { ...metadata(), categoryId: pizza.id }).expect(400);
    await patch(asset.id, { ...metadata(), tagIds: [randomUUID()] }).expect(
      400,
    );
    await patch(asset.id, { ...metadata(), name: '   ' }).expect(400);
    const saved = await patch(asset.id, metadata()).expect(200);
    expect(saved.body.data).toMatchObject({
      id: asset.id,
      status: 'DRAFT',
      revision: 1,
      taxonomyManaged: true,
      nameIt: 'Frullato fragola',
      categoryId: smoothie.categoryId,
      subcategoryId: smoothie.id,
      reviewedAt: null,
    });
    const filtered = await get('')
      .query({
        groupId,
        categoryId: smoothie.categoryId,
        subcategoryId: smoothie.id,
        tagIds: [smoothieTag, strawberry].join(','),
        search: 'سموذي فراولة',
      })
      .expect(200);
    expect(filtered.body.data.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
    );
    const excluded = await get('')
      .query({
        groupId,
        tagIds: [smoothieTag, ready].join(','),
        search: 'Frullato fragola',
      })
      .expect(200);
    expect(excluded.body.data.items).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
    );
    await get('').query({ tagIds: 'not-uuid' }).expect(400);
    await patch(asset.id, metadata()).expect(409);
  });

  it('publishes all or none with one explicit approval and actor/time audit, without legacy fields', async () => {
    const a = await fixture(),
      b = await fixture();
    await patch(a.id, metadata()).expect(200);
    await post('/approve-and-publish', {
      images: [ref(a.id, 1), ref(b.id, 0)],
    }).expect(409);
    expect(
      (await prisma.foodImageAsset.findUniqueOrThrow({ where: { id: a.id } }))
        .status,
    ).toBe('DRAFT');
    await post('/publish', { ids: [a.id] }).expect(409);
    await patch(b.id, metadata()).expect(200);
    await post('/approve-and-publish', {
      images: [ref(a.id, 1), ref(b.id, 1)],
    }).expect(200);
    const rows = await prisma.foodImageAsset.findMany({
      where: { id: { in: [a.id, b.id] } },
    });
    for (const row of rows) {
      expect(row).toMatchObject({
        status: 'PUBLISHED',
        revision: 2,
        reviewedByAdminId: adminId,
        presentation: 'UNSPECIFIED',
        sectors: [],
      });
      expect(row.reviewedAt?.toISOString()).toEqual(
        row.publishedAt?.toISOString(),
      );
      expect(row.publishedAt).not.toBeNull();
    }
    const audit = await prisma.platformAuditLog.findMany({
      where: { adminId, action: 'platform.food_images_approved_published' },
    });
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          details: expect.objectContaining({
            count: 2,
            imageIds: expect.arrayContaining([a.id, b.id]),
          }),
        }),
      ]),
    );
    await post('/approve-and-publish', { images: [ref(a.id, 1)] }).expect(409);
    await post('/bulk-archive', {
      images: [ref(a.id, 2), ref(b.id, 2)],
    }).expect(200);
    const archived = await prisma.foodImageAsset.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(archived).toMatchObject({
      status: 'ARCHIVED',
      assetPath: a.assetPath,
      sha256: a.sha256,
      revision: 3,
    });
    await post('/bulk-restore', { images: [ref(a.id, 3)] }).expect(200);
    expect(
      await prisma.foodImageAsset.findUniqueOrThrow({ where: { id: a.id } }),
    ).toMatchObject({
      status: 'DRAFT',
      revision: 4,
      reviewedAt: null,
      publishedAt: null,
    });
  });

  it('blocks retired legacy writes and rejects missing or changed media atomically', async () => {
    const a = await fixture();
    const b = await fixture();
    for (const route of [
      '/bulk-apply',
      '/publish',
      '/' + a.id + '/review',
      '/' + a.id + '/archive',
      '/' + a.id + '/restore',
    ]) {
      const response = await post(route, { ids: [a.id] }).expect(409);
      expect(response.body.error.code).toBe('FOOD_IMAGE_TAXONOMY_REQUIRED');
    }
    await patch(a.id, metadata()).expect(200);
    await patch(b.id, metadata()).expect(200);
    await get('/' + a.id + '/preview').expect(200);
    await prisma.foodImageAsset.update({
      where: { id: b.id },
      data: { sha256: randomUUID().replaceAll('-', '').repeat(2) },
    });
    const body = { images: [ref(a.id, 1), ref(b.id, 1)] };
    const mismatch = await post('/approve-and-publish', body).expect(409);
    expect(mismatch.body.error.code).toBe('FOOD_IMAGE_MEDIA_INVALID');
    // Fault injection in this isolated temporary uploads directory only.
    await unlink(join(uploadDir, b.assetPath.slice('/media/'.length)));
    const missing = await post('/approve-and-publish', body).expect(409);
    expect(missing.body.error.code).toBe('FOOD_IMAGE_MEDIA_INVALID');
    const rows = await prisma.foodImageAsset.findMany({
      where: { id: { in: [a.id, b.id] } },
    });
    expect(
      rows.every((row) => row.status === 'DRAFT' && row.revision === 1),
    ).toBe(true);
  });

  it('imports file, tags and provenance atomically and refuses ambiguous duplicates', async () => {
    const library = app.get(FoodLibraryService);
    const audit = app.get(PlatformAuditService);
    const file = await fixtureFile();
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const proposal = {
      presentation: 'READY_TO_SERVE' as const,
      sectors: ['CAFE' as const],
      tagIds: [smoothieTag],
    };
    // Directory is the dedicated QA upload path, never a production volume.
    const filesBefore = (await readdir(storage.getUploadDir())).sort();
    await expect(
      library.upload(file, {
        ...proposal,
        recordAudit: () => Promise.reject(new Error('Synthetic audit failure')),
      }),
    ).rejects.toThrow('Synthetic audit failure');
    expect(
      await prisma.foodImageAsset.findUnique({ where: { sha256 } }),
    ).toBeNull();
    expect((await readdir(storage.getUploadDir())).sort()).toEqual(filesBefore);
    const imported = await library.upload(file, {
      ...proposal,
      recordAudit: (imageId, tx) =>
        audit.record(
          {
            admin: { adminId, email: emails[0] },
            action: 'platform.food_image_imported',
            details: { imageId, synthetic: true },
          },
          tx,
        ),
    });
    imageIds.push(imported.image.id);
    assetPaths.push(imported.image.assetPath);
    expect(imported.image).toMatchObject({
      status: 'DRAFT',
      taxonomyManaged: false,
      revision: 1,
      reviewedAt: null,
      tags: [expect.objectContaining({ id: smoothieTag })],
    });
    await expect(
      library.assertImportedDuplicate(imported.image.id),
    ).resolves.toBeUndefined();
    const manual = await fixture();
    await expect(
      library.assertImportedDuplicate(manual.id),
    ).rejects.toMatchObject({
      status: 409,
    });
  });

  it('requires archive, confirmation, matching revision and platform authentication for permanent deletion', async () => {
    const a = await fixture();
    const route = '/' + a.id + '/permanent-delete';
    const requestBody = { expectedRevision: 0, confirmation: 'DELETE' };
    await request(app.getHttpServer())
      .post('/api/v1/platform/food-images' + route)
      .set('Origin', origin)
      .send(requestBody)
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/platform/food-images' + route)
      .set('Origin', 'https://other.example.test')
      .set('Cookie', cookie)
      .send(requestBody)
      .expect(403);
    await post(route, { expectedRevision: 0 }).expect(400);
    await post(route, requestBody).expect(409);
    await patch(a.id, metadata()).expect(200);
    await post('/bulk-archive', { images: [ref(a.id, 1)] }).expect(200);
    await post(route, requestBody).expect(409);
    expect(
      await prisma.foodImageAsset.findUniqueOrThrow({ where: { id: a.id } }),
    ).toMatchObject({ status: 'ARCHIVED', revision: 2 });
    await access(join(uploadDir, a.assetPath.slice('/media/'.length)));

    const deleted = await post(route, { expectedRevision: 2, confirmation: 'DELETE' }).expect(200);
    expect(deleted.body.data).toEqual({ id: a.id, cleanupPending: false });
    await get('/' + a.id).expect(404);
    await get('/' + a.id + '/preview').expect(404);
    expect(await prisma.foodImageTag.count({ where: { imageId: a.id } })).toBe(0);
    expect(await prisma.foodTag.count({ where: { id: smoothieTag } })).toBe(1);
    await expect(access(join(uploadDir, a.assetPath.slice('/media/'.length)))).rejects.toMatchObject({ code: 'ENOENT' });
    const receipt = await prisma.foodImageDeletion.findUniqueOrThrow({ where: { imageId: a.id } });
    expect(receipt.completedAt).not.toBeNull();
    const repeat = await post(route, { expectedRevision: 2, confirmation: 'DELETE' }).expect(200);
    expect(repeat.body.data.cleanupPending).toBe(false);
    const audits = await prisma.platformAuditLog.findMany({
      where: {
        adminId,
        details: { path: ['imageId'], equals: a.id },
        action: { in: ['platform.food_image_deleted', 'platform.food_image_storage_cleanup_completed'] },
      },
    });
    expect(audits.map((row) => row.action).sort()).toEqual([
      'platform.food_image_deleted',
      'platform.food_image_storage_cleanup_completed',
    ]);
  });

  it('ordinary media cleanup retains a library file in every lifecycle state', async () => {
    const a = await fixture();
    const filename = join(uploadDir, a.assetPath.slice('/media/'.length));
    await storage.deleteImage(a.assetPath);
    await access(filename);
    await patch(a.id, metadata()).expect(200);
    await post('/approve-and-publish', { images: [ref(a.id, 1)] }).expect(200);
    await storage.deleteImage(a.assetPath);
    await access(filename);
    await post('/bulk-archive', { images: [ref(a.id, 2)] }).expect(200);
    await storage.deleteImage(a.assetPath);
    await access(filename);
    await post('/' + a.id + '/permanent-delete', { expectedRevision: 3, confirmation: 'DELETE' }).expect(200);
    await expect(access(filename)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('blocks legacy product and template references, and prevents newly shared library paths', async () => {
    const a = await fixture();
    await post('/bulk-archive', { images: [ref(a.id, 0)] }).expect(200);
    const restaurant = await prisma.restaurant.create({
      data: {
        publicId: 'food-delete-ci-' + randomUUID(),
        name: 'Synthetic media reference',
        status: 'ACTIVE',
        defaultLocale: 'en',
        currencyCode: 'EGP',
        locales: { create: [{ locale: 'en', isActive: true }] },
      },
    });
    try {
      const menu = await prisma.menu.create({
        data: {
          restaurantId: restaurant.id,
          nameInternal: 'CI menu',
          status: 'ACTIVE',
          displayOrder: 0,
          isPrimary: true,
        },
      });
      const category = await prisma.category.create({
        data: {
          restaurantId: restaurant.id,
          menuId: menu.id,
          status: 'ACTIVE',
          displayOrder: 0,
        },
      });
      const product = await prisma.product.create({
        data: {
          restaurantId: restaurant.id,
          categoryId: category.id,
          publicId: 'food-delete-product-' + randomUUID(),
          status: 'ACTIVE',
          availability: 'AVAILABLE',
          basePrice: 1,
          displayOrder: 0,
          allowCustomerNotes: false,
          featured: false,
        },
      });
      await expect(prisma.product.update({
        where: { id: product.id },
        data: { primaryImageAssetPath: a.assetPath },
      })).rejects.toThrow();

      // Simulate an existing pre-fence shared reference ONLY in the marked
      // isolated test DB, with the trigger restored before transaction commit.
      await assertSandboxIdentity(prisma);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`ALTER TABLE public.products DISABLE TRIGGER food_library_media_fence`;
        await tx.product.update({
          where: { id: product.id },
          data: { primaryImageAssetPath: 'https://example.test' + a.assetPath + '?old=1' },
        });
        await tx.$executeRaw`ALTER TABLE public.products ENABLE TRIGGER food_library_media_fence`;
      });
      const route = '/' + a.id + '/permanent-delete';
      const body = { expectedRevision: 1, confirmation: 'DELETE' };
      const inUse = await post(route, body).expect(409);
      expect(inUse.body.error.code).toBe('FOOD_IMAGE_IN_USE');
      expect(await prisma.foodImageDeletion.findUnique({ where: { imageId: a.id } })).toBeNull();
      await access(join(uploadDir, a.assetPath.slice('/media/'.length)));
      await prisma.product.update({ where: { id: product.id }, data: { primaryImageAssetPath: null } });

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`ALTER TABLE public.restaurant_template_configs DISABLE TRIGGER food_library_media_fence`;
        await tx.restaurantTemplateConfig.create({
          data: {
            restaurantId: restaurant.id,
            template: 'BLOOM',
            draftSettings: { heroImageAssetPath: a.assetPath },
          },
        });
        await tx.$executeRaw`ALTER TABLE public.restaurant_template_configs ENABLE TRIGGER food_library_media_fence`;
      });
      const templateRef = await post(route, body).expect(409);
      expect(templateRef.body.error.code).toBe('FOOD_IMAGE_IN_USE');
      await prisma.restaurantTemplateConfig.deleteMany({ where: { restaurantId: restaurant.id } });
      await post(route, body).expect(200);
      await expect(prisma.product.update({
        where: { id: product.id },
        data: { primaryImageAssetPath: a.assetPath },
      })).rejects.toThrow();
      // Ordinary restaurant-owned uploads are not blocked.
      const normalPath = '/media/' + randomUUID() + '.png';
      await prisma.product.update({ where: { id: product.id }, data: { primaryImageAssetPath: normalPath } });
    } finally {
      await prisma.restaurantTemplateConfig.deleteMany({ where: { restaurantId: restaurant.id } });
      await prisma.product.deleteMany({ where: { restaurantId: restaurant.id } });
      await prisma.category.deleteMany({ where: { restaurantId: restaurant.id } });
      await prisma.menu.deleteMany({ where: { restaurantId: restaurant.id } });
      await prisma.restaurantLocale.deleteMany({ where: { restaurantId: restaurant.id } });
      await prisma.restaurant.delete({ where: { id: restaurant.id } });
    }
  });

  it('retains a durable pending receipt after storage failure and retries without restoring the record', async () => {
    const a = await fixture();
    await post('/bulk-archive', { images: [ref(a.id, 0)] }).expect(200);
    const unlink = jest.spyOn(storage, 'deleteFoodLibraryFile')
      .mockRejectedValueOnce(new Error('Synthetic storage failure'));
    try {
      const result = await post('/' + a.id + '/permanent-delete', { expectedRevision: 1, confirmation: 'DELETE' }).expect(200);
      expect(result.body.data.cleanupPending).toBe(true);
      expect(await prisma.foodImageAsset.findUnique({ where: { id: a.id } })).toBeNull();
      await access(join(uploadDir, a.assetPath.slice('/media/'.length)));
      const pending = await get('/pending-deletions').expect(200);
      expect(pending.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ imageId: a.id })]));
      await post('/bulk-restore', { images: [ref(a.id, 1)] }).expect(404);
      const retry = await post('/' + a.id + '/retry-delete-cleanup', {}).expect(200);
      expect(retry.body.data.cleanupPending).toBe(false);
      await expect(access(join(uploadDir, a.assetPath.slice('/media/'.length)))).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await prisma.foodImageDeletion.findUniqueOrThrow({ where: { imageId: a.id } })).completedAt).not.toBeNull();
    } finally {
      unlink.mockRestore();
    }
  });

  it('serializes restore against deletion of the same archived revision', async () => {
    const a = await fixture();
    await post('/bulk-archive', { images: [ref(a.id, 0)] }).expect(200);
    const [removed, restored] = await Promise.all([
      post('/' + a.id + '/permanent-delete', { expectedRevision: 1, confirmation: 'DELETE' }),
      post('/bulk-restore', { images: [ref(a.id, 1)] }),
    ]);
    expect([removed.status, restored.status].filter((status) => status === 200)).toHaveLength(1);
    const row = await prisma.foodImageAsset.findUnique({ where: { id: a.id } });
    if (restored.status === 200) {
      expect(row).toMatchObject({ status: 'DRAFT', revision: 2 });
      expect(await prisma.foodImageDeletion.findUnique({ where: { imageId: a.id } })).toBeNull();
      await access(join(uploadDir, a.assetPath.slice('/media/'.length)));
    } else {
      expect(row).toBeNull();
      expect((await prisma.foodImageDeletion.findUniqueOrThrow({ where: { imageId: a.id } })).completedAt).not.toBeNull();
    }
  });

  it('refuses a changed file fingerprint without deleting the archive', async () => {
    const a = await fixture();
    await post('/bulk-archive', { images: [ref(a.id, 0)] }).expect(200);
    await prisma.foodImageAsset.update({
      where: { id: a.id },
      data: { sha256: randomUUID().replaceAll('-', '').repeat(2) },
    });
    const response = await post('/' + a.id + '/permanent-delete', { expectedRevision: 1, confirmation: 'DELETE' }).expect(409);
    expect(response.body.error.code).toBe('FOOD_IMAGE_DELETE_MEDIA_INVALID');
    expect(await prisma.foodImageAsset.findUnique({ where: { id: a.id } })).not.toBeNull();
    expect(await prisma.foodImageDeletion.findUnique({ where: { imageId: a.id } })).toBeNull();
    await access(join(uploadDir, a.assetPath.slice('/media/'.length)));
  });

  it('bulk editing preserves other metadata, rejects archived/stale batches, and serializes competing revisions', async () => {
    const a = await fixture(),
      b = await fixture();
    await patch(a.id, metadata()).expect(200);
    await patch(b.id, metadata()).expect(200);
    await post('/bulk-archive', { images: [ref(b.id, 1)] }).expect(200);
    await post('/taxonomy-bulk-apply', {
      images: [ref(a.id, 1), ref(b.id, 2)],
      addTagIds: [ready],
    }).expect(409);
    expect(
      (await prisma.foodImageAsset.findUniqueOrThrow({ where: { id: a.id } }))
        .revision,
    ).toBe(1);
    await post('/taxonomy-bulk-apply', {
      images: [ref(a.id, 1)],
      addTagIds: [ready],
      removeTagIds: [strawberry],
    }).expect(200);
    expect(
      await prisma.foodImageTag.findMany({
        where: { imageId: a.id },
        select: { tagId: true },
      }),
    ).toEqual(
      expect.arrayContaining([{ tagId: ready }, { tagId: smoothieTag }]),
    );
    expect(
      await prisma.foodImageTag.count({
        where: { imageId: a.id, tagId: strawberry },
      }),
    ).toBe(0);
    const outcomes = await Promise.all([
      post('/approve-and-publish', { images: [ref(a.id, 2)] }),
      patch(a.id, { ...metadata(2), name: 'Changed' }),
    ]);
    expect(outcomes.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      (await prisma.foodImageAsset.findUniqueOrThrow({ where: { id: a.id } }))
        .revision,
    ).toBe(3);
  });
});
