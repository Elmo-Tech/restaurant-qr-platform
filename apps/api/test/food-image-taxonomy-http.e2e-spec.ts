/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest JSON envelope */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../src/config/env.schema';
import sharp from 'sharp';
import { MenuImportImageUploadsService } from '../src/menu-import/menu-import-image-uploads.service';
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
import { ensureStarterRole } from './fixtures/ensure-starter-role';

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

  it('shares published files across tenants, validates staff and draft context, and retains media through archive and unlink', async () => {
    const image = await fixture();
    const name = 'Strawberry juice ' + randomUUID().slice(0, 8);
    const juice = await prisma.foodImageSubcategory.findUniqueOrThrow({
      where: { code: 'JUICES__STRAWBERRY_JUICE' },
    });
    const juiceTag = await prisma.foodTag.findUniqueOrThrow({ where: { code: 'STRAWBERRY_JUICE' } });
    await patch(image.id, {
      expectedRevision: 0, name, nameEn: name, categoryId: juice.categoryId,
      subcategoryId: juice.id, tagIds: [juiceTag.id, strawberry, ready],
    }).expect(200);
    await post('/approve-and-publish', { images: [ref(image.id, 1)] }).expect(200);

    const restaurantIds: string[] = [];
    const userIds: string[] = [];
    const originStaff = 'http://localhost:3000';
    async function loginStaff(restaurantId: string, role: 'OWNER' | 'CASHIER', allBranches = true) {
      const email = 'matching-ci-' + randomUUID() + '@example.test';
      const user = await prisma.user.create({
        data: { email, emailNormalized: email, status: 'ACTIVE', passwordHash: await app.get(PasswordHasherService).hashPassword(password) },
      });
      userIds.push(user.id);
      await prisma.restaurantMembership.create({
        data: {
          restaurantId, userId: user.id, role,
          roleId: (await ensureStarterRole(prisma, restaurantId, role)).id,
          status: 'ACTIVE', allBranches,
        },
      });
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login').set('Origin', originStaff).send({ email, password }).expect(200);
      const cookies = response.headers['set-cookie'] as unknown as string[];
      const session = cookies.find((value) => value.startsWith('restaurant_session='));
      if (!session) throw new Error('Staff session missing');
      return { cookie: session.split(';')[0], userId: user.id };
    }

    async function seedRestaurant() {
      const restaurant = await prisma.restaurant.create({
        data: {
          publicId: 'matching-ci-' + randomUUID(), name: 'Synthetic matching fixture',
          status: 'ACTIVE', defaultLocale: 'en', currencyCode: 'EGP',
          features: { create: [{ feature: 'MENU_IMPORT', enabled: true }] },
          locales: { create: [{ locale: 'en', isActive: true }] },
        },
      });
      restaurantIds.push(restaurant.id);
      const menu = await prisma.menu.create({
        data: { restaurantId: restaurant.id, nameInternal: 'Main', displayOrder: 0, status: 'ACTIVE', isPrimary: true,
          translations: { create: [{ locale: 'en', name: 'Main' }] } },
      });
      const category = await prisma.category.create({
        data: { restaurantId: restaurant.id, menuId: menu.id, status: 'ACTIVE', displayOrder: 0,
          translations: { create: [{ locale: 'en', name: 'Juices' }] } },
      });
      const product = await prisma.product.create({
        data: { restaurantId: restaurant.id, categoryId: category.id, publicId: 'matching-product-' + randomUUID(),
          status: 'ACTIVE', availability: 'AVAILABLE', basePrice: '20.00', displayOrder: 0,
          allowCustomerNotes: true, featured: false, translations: { create: [{ locale: 'en', name }] } },
      });
      const owner = await loginStaff(restaurant.id, 'OWNER');
      return { restaurant, menu, category, product, ...owner };
    }

    type Candidate = { imageId: string; expectedRevision: number; assetPath: string };
    type Suggestion = { rowId: string; contextKey: string; candidates: Candidate[] };
    const path = (restaurantId: string, suffix = '') =>
      '/api/v1/restaurants/' + restaurantId + '/food-image-suggestions' + suffix;
    const staffPost = (url: string, session: string, body: Record<string, unknown>) =>
      request(app.getHttpServer()).post(url).set('Origin', originStaff).set('Cookie', session).send(body);
    const staffPut = (url: string, session: string, body: Record<string, unknown>) =>
      request(app.getHttpServer()).put(url).set('Origin', originStaff).set('Cookie', session).send(body);
    const staffDelete = (url: string, session: string) =>
      request(app.getHttpServer()).delete(url).set('Origin', originStaff).set('Cookie', session);
    const choice = (row: Suggestion) => {
      const candidate = row.candidates.find((item) => item.imageId === image.id);
      if (!candidate) throw new Error('Reviewed fixture not suggested');
      return { imageId: candidate.imageId, expectedRevision: candidate.expectedRevision, contextKey: row.contextKey };
    };

    try {
      const first = await seedRestaurant();
      const second = await seedRestaurant();
      const query = { kind: 'PRODUCT', names: [name], categoryId: first.category.id };
      await request(app.getHttpServer()).post(path(first.restaurant.id)).send(query).expect(401);
      await request(app.getHttpServer()).post(path(first.restaurant.id)).set('Cookie', first.cookie)
        .set('Origin', 'https://other.example.test').send(query).expect(403);
      const cashier = await loginStaff(first.restaurant.id, 'CASHIER');
      await staffPost(path(first.restaurant.id), cashier.cookie, query).expect(403);
      const restricted = await loginStaff(first.restaurant.id, 'OWNER', false);
      await staffPost(path(first.restaurant.id), restricted.cookie, query).expect(403);
      await staffPost(path(second.restaurant.id), first.cookie, query).expect(404);
      await staffPost(path(first.restaurant.id), first.cookie, { ...query, categoryId: second.category.id }).expect(404);

      const result = await staffPost(path(first.restaurant.id), first.cookie, query).expect(200);
      const picked = choice(result.body.data as Suggestion);
      expect(picked.expectedRevision).toBe(2);
      await expect(prisma.product.update({ where: { id: first.product.id }, data: { primaryImageAssetPath: image.assetPath } })).rejects.toThrow();
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + second.product.id), first.cookie, picked).expect(404);
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, { ...picked, expectedRevision: 999 }).expect(409);

      // Staff browsing is scoped and published-only; manual selection may
      // choose outside the strict matcher but still requires current context.
      const options = await request(app.getHttpServer()).get(path(first.restaurant.id, '/picker-options'))
        .set('Origin', originStaff).set('Cookie', first.cookie).expect(200);
      expect(options.body.data.categories.some((row: {id: string}) => row.id === juice.categoryId)).toBe(true);
      await staffPost(path(first.restaurant.id, '/picker'), cashier.cookie,
        { ...query, picker: { mode: 'LIBRARY' } }).expect(403);
      const unrelated = { ...query, names: ['Unknown menu item'] };
      await prisma.productTranslation.updateMany({ where: { productId: first.product.id, locale: 'en' }, data: { name: unrelated.names[0] } });
      const none = await staffPost(path(first.restaurant.id), first.cookie, unrelated).expect(200);
      expect(none.body.data.candidates).toEqual([]);
      const alternatives = await staffPost(path(first.restaurant.id, '/picker'), first.cookie,
        { ...unrelated, picker: { mode: 'ALTERNATIVES' } }).expect(200);
      expect(alternatives.body.data.candidates.find((row: Candidate) => row.imageId === image.id)).toMatchObject({ tier: 'CATEGORY', manual: true });
      const library = await staffPost(path(first.restaurant.id, '/picker'), first.cookie,
        { ...unrelated, picker: { mode: 'LIBRARY', categoryId: juice.categoryId, tagIds: [juiceTag.id], search: name } }).expect(200);
      const libraryChoice = choice(library.body.data as Suggestion);
      expect(library.body.data.candidates).toHaveLength(1);
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, libraryChoice).expect(409);
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie,
        { ...libraryChoice, manual: true, expectedRevision: 999 }).expect(409);
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, { ...libraryChoice, manual: true }).expect(200);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/products/' + first.product.id + '/image', first.cookie).expect(204);
      await prisma.productTranslation.updateMany({ where: { productId: first.product.id, locale: 'en' }, data: { name } });

      const filesBefore = (await readdir(uploadDir)).sort();
      // Competing approvals of the same empty target: exactly one wins.
      const competing = await Promise.all([
        staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, picked),
        staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, picked),
      ]);
      expect(competing.map((response) => response.status).sort()).toEqual([200, 409]);
      const secondResult = await staffPost(path(second.restaurant.id), second.cookie,
        { ...query, categoryId: second.category.id }).expect(200);
      await staffPut(path(second.restaurant.id, '/PRODUCT/' + second.product.id), second.cookie, choice(secondResult.body.data as Suggestion)).expect(200);
      const categoryResult = await staffPost(path(first.restaurant.id), first.cookie, { kind: 'CATEGORY', names: ['Juices'] }).expect(200);
      await staffPut(path(first.restaurant.id, '/CATEGORY/' + first.category.id), first.cookie, choice(categoryResult.body.data as Suggestion)).expect(200);
      expect(await prisma.product.count({ where: { restaurantId: { in: restaurantIds }, primaryImageAssetPath: image.assetPath } })).toBe(2);

      const seedDraft = () => prisma.menuImportJob.create({
        data: {
          publicId: 'matching-import-' + randomUUID(), restaurantId: first.restaurant.id,
          targetMenuId: first.menu.id, createdByUserId: first.userId, status: 'READY_FOR_REVIEW',
          sourceType: 'SPREADSHEET', sourceFileName: 'synthetic.xlsx',
          sourceMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          sourceSizeBytes: 1, languageHint: 'en', detectedLocales: ['en'],
          categories: { create: [{
            restaurantId: first.restaurant.id, displayOrder: 0, included: true,
            matchedCategoryId: first.category.id, useExisting: false,
            translations: { create: [{ locale: 'en', name: 'Juices' }] },
            products: { create: [{
              restaurantId: first.restaurant.id, displayOrder: 0, included: true,
              confidence: 'HIGH', price: '25.00',
              translations: { create: [{ locale: 'en', name }] },
            }] },
          }] },
        },
        include: { categories: { include: { products: true } } },
      });
      const job = await seedDraft();
      const draftCategory = job.categories[0];
      const draftProduct = draftCategory.products[0];
      const importPath = '/api/v1/restaurants/' + first.restaurant.id + '/menu-imports/' + job.publicId;
      const importResult = await staffPost(importPath + '/suggest-images', first.cookie, {}).expect(200);
      const rows = importResult.body.data as Suggestion[];
      const selections = rows.map((row) => ({ rowId: row.rowId, ...choice(row) }));
      expect(selections.map((row) => row.rowId).sort()).toEqual([draftCategory.id, draftProduct.id].sort());
      const stale = selections.map((row) => row.rowId === draftProduct.id ? { ...row, expectedRevision: 999 } : row);
      await staffPost(importPath + '/approve', first.cookie, { productStatus: 'ACTIVE', imageSelections: stale }).expect(409);
      expect((await prisma.menuImportJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('READY_FOR_REVIEW');
      expect((await prisma.menuImportCategory.findUniqueOrThrow({ where: { id: draftCategory.id } })).createdCategoryId).toBeNull();

      await staffPost(importPath + '/approve', first.cookie, { productStatus: 'ACTIVE', imageSelections: selections }).expect(200);
      await staffPost(importPath + '/approve', first.cookie, { productStatus: 'ACTIVE', imageSelections: selections }).expect(409);
      const importedCategoryId = (await prisma.menuImportCategory.findUniqueOrThrow({ where: { id: draftCategory.id } })).createdCategoryId!;
      const importedProductId = (await prisma.menuImportProduct.findUniqueOrThrow({ where: { id: draftProduct.id } })).createdProductId!;
      expect(await prisma.category.findUniqueOrThrow({ where: { id: importedCategoryId } })).toMatchObject({ imageAssetPath: image.assetPath });
      expect(await prisma.product.findUniqueOrThrow({ where: { id: importedProductId } })).toMatchObject({ primaryImageAssetPath: image.assetPath });
      expect((await readdir(uploadDir)).sort()).toEqual(filesBefore);

      // A second editable draft exercises private staged files, replacement,
      // cleanup, stale choices and atomic adoption without copying files.
      const uploadJob = await seedDraft();
      const uploadCategory = uploadJob.categories[0];
      const uploadProduct = uploadCategory.products[0];
      const uploadBase = '/api/v1/restaurants/' + first.restaurant.id + '/menu-imports/' + uploadJob.publicId;
      const uploadFile = (url: string, session: string, file: Awaited<ReturnType<typeof fixtureFile>>) =>
        request(app.getHttpServer()).post(url).set('Origin', originStaff).set('Cookie', session)
          .attach('image', file.buffer, { filename: file.originalname, contentType: file.mimetype });
      const uploadRoute = (rowId: string) => uploadBase + '/images/' + rowId + '/upload';
      const pickerRoute = (rowId: string) => uploadBase + '/images/' + rowId + '/picker';
      const file = await fixtureFile();
      await uploadFile(uploadRoute(randomUUID()), first.cookie, file).expect(404);
      await uploadFile(uploadRoute(uploadProduct.id), cashier.cookie, file).expect(403);
      await uploadFile(uploadRoute(uploadProduct.id).replace(first.restaurant.id, second.restaurant.id), second.cookie, file).expect(404);
      expect((await readdir(uploadDir)).sort()).toEqual(filesBefore);
      const firstUpload = (await uploadFile(uploadRoute(uploadProduct.id), first.cookie, file).expect(200)).body.data;
      const stagedPath = (assetPath: string) => join(uploadDir, assetPath.slice('/media/'.length));
      await access(stagedPath(firstUpload.assetPath));
      await storage.deleteImage(firstUpload.assetPath);
      await access(stagedPath(firstUpload.assetPath));
      expect(await prisma.foodImageAsset.count({ where: { assetPath: firstUpload.assetPath } })).toBe(0);
      const replacement = (await uploadFile(uploadRoute(uploadProduct.id), first.cookie, await fixtureFile()).expect(200)).body.data;
      await expect(access(stagedPath(firstUpload.assetPath))).rejects.toMatchObject({ code: 'ENOENT' });
      const categoryUpload = (await uploadFile(uploadRoute(uploadCategory.id), first.cookie, await fixtureFile()).expect(200)).body.data;
      const draftView = await request(app.getHttpServer()).get(uploadBase + '/draft').set('Origin', originStaff).set('Cookie', first.cookie).expect(200);
      expect(draftView.body.data.stagedUploads.map((row: {imageId:string}) => row.imageId).sort()).toEqual([replacement.imageId, categoryUpload.imageId].sort());
      const asSelection = (row: {rowId:string;imageId:string;contextKey:string}) => ({
        rowId: row.rowId, imageId: row.imageId, expectedRevision: 0, contextKey: row.contextKey, manual: true, upload: true,
      });
      await staffPost(uploadBase + '/approve', first.cookie, {
        productStatus: 'ACTIVE', imageSelections: [asSelection(firstUpload)],
      }).expect(409);
      await request(app.getHttpServer()).patch(uploadBase + '/products/' + uploadProduct.id)
        .set('Origin', originStaff).set('Cookie', first.cookie).send({ names: { en: 'Edited after upload' } }).expect(204);
      await staffPost(uploadBase + '/approve', first.cookie, {
        productStatus: 'ACTIVE', imageSelections: [asSelection(replacement), asSelection(categoryUpload)],
      }).expect(409);
      expect((await prisma.menuImportJob.findUniqueOrThrow({where:{id:uploadJob.id}})).status).toBe('READY_FOR_REVIEW');
      const freshPicker = await staffPost(pickerRoute(uploadProduct.id), first.cookie, {mode:'LIBRARY'}).expect(200);
      const reconfirmed = asSelection(freshPicker.body.data.stagedUpload);
      expect(reconfirmed.imageId).toBe(replacement.imageId);
      await staffPost(uploadBase + '/approve', first.cookie, {
        productStatus: 'ACTIVE', imageSelections: [reconfirmed, asSelection(categoryUpload)],
      }).expect(200);
      const adoptedProduct = (await prisma.menuImportProduct.findUniqueOrThrow({where:{id:uploadProduct.id}})).createdProductId!;
      const adoptedCategory = (await prisma.menuImportCategory.findUniqueOrThrow({where:{id:uploadCategory.id}})).createdCategoryId!;
      expect((await prisma.product.findUniqueOrThrow({where:{id:adoptedProduct}})).primaryImageAssetPath).toBe(replacement.assetPath);
      expect((await prisma.category.findUniqueOrThrow({where:{id:adoptedCategory}})).imageAssetPath).toBe(categoryUpload.assetPath);
      expect(await prisma.menuImportImageUpload.count({where:{jobId:uploadJob.id}})).toBe(0);
      await access(stagedPath(replacement.assetPath));
      await access(stagedPath(categoryUpload.assetPath));
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/products/' + adoptedProduct + '/image', first.cookie).expect(204);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/categories/' + adoptedCategory + '/image', first.cookie).expect(204);
      await expect(access(stagedPath(replacement.assetPath))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(access(stagedPath(categoryUpload.assetPath))).rejects.toMatchObject({ code: 'ENOENT' });

      const discardJob = await seedDraft();
      const discardBase = uploadBase.replace(uploadJob.publicId, discardJob.publicId);
      const discardRow = discardJob.categories[0].products[0].id;
      const discardUploadRoute = discardBase + '/images/' + discardRow + '/upload';
      const removedUpload = (await uploadFile(discardUploadRoute, first.cookie, await fixtureFile()).expect(200)).body.data;
      const removeRoute = discardBase + '/images/' + discardRow + '/uploads/' + removedUpload.imageId;
      await staffDelete(removeRoute, cashier.cookie).expect(403);
      await staffDelete(removeRoute.replace(discardRow, discardJob.categories[0].id), first.cookie).expect(404);
      await staffDelete(removeRoute, first.cookie).expect(204);
      await expect(access(stagedPath(removedUpload.assetPath))).rejects.toMatchObject({code:'ENOENT'});
      await staffDelete(removeRoute, first.cookie).expect(404);
      const expires = (await uploadFile(discardUploadRoute, first.cookie, await fixtureFile()).expect(200)).body.data;
      await prisma.menuImportImageUpload.update({where:{id:expires.imageId},data:{expiresAt:new Date(0)}});
      await app.get(MenuImportImageUploadsService).cleanup(discardJob.id);
      await expect(access(stagedPath(expires.assetPath))).rejects.toMatchObject({code:'ENOENT'});
      await staffPost(discardBase + '/approve', first.cookie, {productStatus:'ACTIVE',imageSelections:[asSelection(expires)]}).expect(409);
      const discarded = (await uploadFile(discardUploadRoute, first.cookie, await fixtureFile()).expect(200)).body.data;
      await staffPost(discardBase + '/discard', first.cookie, {}).expect(204);
      await expect(access(stagedPath(discarded.assetPath))).rejects.toMatchObject({code:'ENOENT'});
      expect(await prisma.menuImportImageUpload.count({where:{jobId:discardJob.id}})).toBe(0);

      const noImageJob = await seedDraft();
      const noImageBase = uploadBase.replace(uploadJob.publicId, noImageJob.publicId);
      const unused = (await uploadFile(noImageBase + '/images/' + noImageJob.categories[0].id + '/upload', first.cookie, await fixtureFile()).expect(200)).body.data;
      await staffPost(noImageBase + '/approve', first.cookie, {productStatus:'ACTIVE'}).expect(200);
      await expect(access(stagedPath(unused.assetPath))).rejects.toMatchObject({code:'ENOENT'});
      expect(await prisma.menuImportImageUpload.count({where:{jobId:noImageJob.id}})).toBe(0);
      expect((await readdir(uploadDir)).sort()).toEqual(filesBefore);

      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/products/' + first.product.id + '/image', first.cookie).expect(204);
      await access(join(uploadDir, image.assetPath.slice('/media/'.length)));
      // Upload/remove concurrently on both entity types. The shared file
      // must survive, and whichever private upload loses must be reclaimed.
      for (const target of [
        { collection: 'products', entityId: first.product.id },
        { collection: 'categories', entityId: first.category.id },
      ]) {
        const imageRoute = '/api/v1/restaurants/' + first.restaurant.id + '/' + target.collection + '/' + target.entityId + '/image';
        const localFile = await fixtureFile();
        const beforeRace = new Set(await readdir(uploadDir));
        const [uploaded, removed] = await Promise.all([
          request(app.getHttpServer()).post(imageRoute).set('Origin', originStaff).set('Cookie', first.cookie)
            .attach('image', localFile.buffer, { filename: localFile.originalname, contentType: localFile.mimetype }),
          staffDelete(imageRoute, first.cookie),
        ]);
        expect(uploaded.status).toBe(200);
        expect(removed.status).toBe(204);
        const currentPath = target.collection === 'products'
          ? (await prisma.product.findUniqueOrThrow({ where: { id: target.entityId } })).primaryImageAssetPath
          : (await prisma.category.findUniqueOrThrow({ where: { id: target.entityId } })).imageAssetPath;
        const newFiles = (await readdir(uploadDir)).filter((filename) => !beforeRace.has(filename));
        expect(newFiles.sort()).toEqual(currentPath ? [currentPath.slice('/media/'.length)] : []);
        await staffDelete(imageRoute, first.cookie).expect(204);
        expect((await readdir(uploadDir)).filter((filename) => !beforeRace.has(filename))).toEqual([]);
        await access(join(uploadDir, image.assetPath.slice('/media/'.length)));
      }
      // Assignment and archive may serialize in either order, but a stale
      // selection must never create a reference to an already archived image.
      const [racingAssignment, racingArchive] = await Promise.all([
        staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, picked),
        post('/bulk-archive', { images: [ref(image.id, 2)] }),
      ]);
      expect([200, 409]).toContain(racingAssignment.status);
      expect([200, 409]).toContain(racingArchive.status);
      if (racingArchive.status === 409) {
        await post('/bulk-archive', { images: [ref(image.id, 2)] }).expect(200);
      }
      const racedProduct = await prisma.product.findUniqueOrThrow({ where: { id: first.product.id } });
      expect(racedProduct.primaryImageAssetPath).toBe(racingAssignment.status === 200 ? image.assetPath : null);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/products/' + first.product.id + '/image', first.cookie).expect(204);
      const archivedLibrary = await staffPost(path(first.restaurant.id, '/picker'), first.cookie,
        { ...query, picker:{mode:'LIBRARY', search:name} }).expect(200);
      expect(archivedLibrary.body.data.candidates.some((candidate:Candidate) => candidate.imageId === image.id)).toBe(false);
      const archived = await staffPost(path(first.restaurant.id), first.cookie, query).expect(200);
      expect((archived.body.data as Suggestion).candidates.some((candidate) => candidate.imageId === image.id)).toBe(false);
      await staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, picked).expect(409);
      await post('/' + image.id + '/permanent-delete', { expectedRevision: 3, confirmation: 'DELETE' }).expect(409);
      const secondStored = await prisma.product.findUniqueOrThrow({ where: { id: second.product.id } });
      expect(secondStored.primaryImageAssetPath).toBe(image.assetPath);
      await staffDelete('/api/v1/restaurants/' + second.restaurant.id + '/products/' + second.product.id + '/image', second.cookie).expect(204);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/products/' + importedProductId + '/image', first.cookie).expect(204);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/categories/' + first.category.id + '/image', first.cookie).expect(204);
      await staffDelete('/api/v1/restaurants/' + first.restaurant.id + '/categories/' + importedCategoryId + '/image', first.cookie).expect(204);
      await access(join(uploadDir, image.assetPath.slice('/media/'.length)));
      const [deleteResult, lateAssignment] = await Promise.all([
        post('/' + image.id + '/permanent-delete', { expectedRevision: 3, confirmation: 'DELETE' }),
        staffPut(path(first.restaurant.id, '/PRODUCT/' + first.product.id), first.cookie, picked),
      ]);
      expect(deleteResult.status).toBe(200);
      expect(lateAssignment.status).toBe(409);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: first.product.id } })).primaryImageAssetPath).toBeNull();
      await expect(access(join(uploadDir, image.assetPath.slice('/media/'.length)))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      for (const restaurantId of restaurantIds) {
        await prisma.menuImportImageUpload.deleteMany({ where: { job: { restaurantId } } });
        await prisma.menuImportJob.deleteMany({ where: { restaurantId } });
        await prisma.productTranslation.deleteMany({ where: { product: { restaurantId } } });
        await prisma.product.deleteMany({ where: { restaurantId } });
        await prisma.categoryTranslation.deleteMany({ where: { category: { restaurantId } } });
        await prisma.category.deleteMany({ where: { restaurantId } });
        await prisma.menuTranslation.deleteMany({ where: { menu: { restaurantId } } });
        await prisma.menu.deleteMany({ where: { restaurantId } });
        await prisma.restaurantLocale.deleteMany({ where: { restaurantId } });
        await prisma.restaurantMembershipBranch.deleteMany({ where: { membership: { restaurantId } } });
        await prisma.restaurantMembership.deleteMany({ where: { restaurantId } });
        await prisma.restaurantRole.deleteMany({ where: { restaurantId } });
        await prisma.restaurant.delete({ where: { id: restaurantId } });
      }
      for (const userId of userIds) {
        await prisma.authSession.deleteMany({ where: { userId } });
        await prisma.user.delete({ where: { id: userId } });
      }
    }
  }, 120_000);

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
