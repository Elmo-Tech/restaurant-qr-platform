/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest JSON envelope */
import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { createHash, randomUUID } from 'node:crypto';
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

  async function fixture() {
    const id = randomUUID();
    const asset = await prisma.foodImageAsset.create({
      data: {
        id,
        name: 'Fixture ' + id,
        originalFilename: id + '.webp',
        assetPath: '/media/' + id + '.webp',
        sha256: createHash('sha256').update(id).digest('hex'),
        mimeType: 'image/webp',
        sizeBytes: 100,
      },
    });
    imageIds.push(id);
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
    await assertSandboxIdentity(prisma);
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
      await prisma.platformAuditLog.deleteMany({
        where: { adminEmail: { in: emails } },
      });
      await prisma.platformSession.deleteMany({ where: { adminId } });
      await prisma.platformAdmin.delete({ where: { id: adminId } });
    }
    await app?.close();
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
