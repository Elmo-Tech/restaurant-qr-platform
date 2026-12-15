import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { validationExceptionFactory } from './../src/common/http/validation-exception.factory';
import { PasswordHasherService } from './../src/auth/password/password-hasher.service';
import { PrismaService } from './../src/database/prisma.service';
import { Prisma } from './../src/generated/prisma/client';
import { ensureStarterRole } from './fixtures/ensure-starter-role';

const describeSandbox = SANDBOX_URL ? describe : describe.skip;

/**
 * Product Variants V1 (DEC-041), Staff API end to end:
 * `/restaurants/{id}/products/{productId}/variants` (menu.view to read,
 * menu.manage with Restaurant-wide scope + CSRF to write).
 */
describeSandbox('Product variants (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let passwordHasherService: PasswordHasherService;
  const createdRestaurantIds: string[] = [];
  const createdUserIds: string[] = [];

  const PASSWORD = 'correct horse battery staple';
  const ORIGIN = 'http://localhost:3000';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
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
    passwordHasherService = app.get(PasswordHasherService);
  });

  afterEach(async () => {
    for (const restaurantId of createdRestaurantIds.splice(0)) {
      await prisma.orderItem.deleteMany({ where: { order: { restaurantId } } });
      await prisma.order.deleteMany({ where: { restaurantId } });
      await prisma.qrCode.deleteMany({ where: { restaurantId } });
      await prisma.table.deleteMany({ where: { restaurantId } });
      await prisma.productVariantTranslation.deleteMany({
        where: { productVariant: { restaurantId } },
      });
      await prisma.productVariant.deleteMany({ where: { restaurantId } });
      await prisma.productTranslation.deleteMany({
        where: { product: { restaurantId } },
      });
      await prisma.product.deleteMany({ where: { restaurantId } });
      await prisma.categoryTranslation.deleteMany({
        where: { category: { restaurantId } },
      });
      await prisma.category.deleteMany({ where: { restaurantId } });
      await prisma.menuTranslation.deleteMany({
        where: { menu: { restaurantId } },
      });
      await prisma.menu.deleteMany({ where: { restaurantId } });
      await prisma.restaurantLocale.deleteMany({ where: { restaurantId } });
      await prisma.restaurantMembershipBranch.deleteMany({
        where: { membership: { restaurantId } },
      });
      await prisma.restaurantMembership.deleteMany({ where: { restaurantId } });
      await prisma.restaurantRole.deleteMany({ where: { restaurantId } });
      await prisma.branch.deleteMany({ where: { restaurantId } });
      await prisma.restaurant.delete({ where: { id: restaurantId } });
    }
    for (const userId of createdUserIds.splice(0)) {
      await prisma.authSession.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  async function seed() {
    const restaurant = await prisma.restaurant.create({
      data: {
        publicId: `rest-${randomUUID()}`,
        name: 'Variants Test',
        status: 'ACTIVE',
        defaultLocale: 'en',
        currencyCode: 'EGP',
      },
    });
    createdRestaurantIds.push(restaurant.id);
    for (const locale of ['en', 'ar']) {
      await prisma.restaurantLocale.create({
        data: { restaurantId: restaurant.id, locale, isActive: true },
      });
    }
    const menu = await prisma.menu.create({
      data: {
        restaurantId: restaurant.id,
        nameInternal: 'Main',
        displayOrder: 0,
        status: 'ACTIVE',
        isPrimary: true,
        translations: { create: [{ locale: 'en', name: 'Main' }] },
      },
    });
    const category = await prisma.category.create({
      data: {
        restaurantId: restaurant.id,
        menuId: menu.id,
        status: 'ACTIVE',
        displayOrder: 0,
        translations: { create: [{ locale: 'en', name: 'Pizza' }] },
      },
    });
    const product = await prisma.product.create({
      data: {
        publicId: `product-${randomUUID()}`,
        restaurantId: restaurant.id,
        categoryId: category.id,
        status: 'ACTIVE',
        availability: 'AVAILABLE',
        basePrice: '100.00',
        allowCustomerNotes: true,
        featured: false,
        displayOrder: 0,
        translations: { create: [{ locale: 'en', name: 'Margherita' }] },
      },
    });
    return { restaurant, menu, category, product };
  }

  async function login(
    restaurantId: string,
    role: 'OWNER' | 'CASHIER',
    allBranches = true,
  ) {
    const email = `variants-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        emailNormalized: email.toLowerCase(),
        passwordHash: await passwordHasherService.hashPassword(PASSWORD),
        status: 'ACTIVE',
      },
    });
    createdUserIds.push(user.id);
    await prisma.restaurantMembership.create({
      data: {
        restaurantId,
        userId: user.id,
        role,
        roleId: (await ensureStarterRole(prisma, restaurantId, role)).id,
        status: 'ACTIVE',
        allBranches,
      },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    const setCookie = response.headers['set-cookie'] as unknown as string[];
    const cookie = setCookie.find((c) => c.startsWith('restaurant_session='));
    if (!cookie) throw new Error('no session cookie');
    return cookie.split(';')[0];
  }

  const base = (restaurantId: string, productId: string) =>
    `/api/v1/restaurants/${restaurantId}/products/${productId}/variants`;

  const send = (
    method: 'post' | 'patch' | 'put' | 'delete',
    url: string,
    cookie: string,
    body?: Record<string, unknown>,
    origin: string | null = ORIGIN,
  ) => {
    let req = request(app.getHttpServer())[method](url).set('Cookie', cookie);
    if (origin !== null) req = req.set('Origin', origin);
    return body === undefined ? req : req.send(body);
  };

  const list = (restaurantId: string, productId: string, cookie: string) =>
    request(app.getHttpServer())
      .get(base(restaurantId, productId))
      .set('Cookie', cookie);

  const variant = (
    name: string,
    price: string,
    displayOrder: number,
    extra = {},
  ) => ({
    name,
    status: 'ACTIVE',
    price,
    displayOrder,
    ...extra,
  });

  type Row = Record<string, string | number | boolean>;
  const one = (res: request.Response): Row => (res.body as { data: Row }).data;
  const many = (res: request.Response): Row[] =>
    (res.body as { data: Row[] }).data;
  const idOf = (res: request.Response): string => one(res).id as string;

  it('creates sizes, stores the default-locale name and lists them in order with money strings', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);

    const small = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0, { isDefault: true }),
    ).expect(201);
    const large = await send(
      'post',
      url,
      cookie,
      variant('Large', '25.5', 2),
    ).expect(201);
    await send('post', url, cookie, variant('Medium', '12', 1)).expect(201);

    expect(one(small)).toMatchObject({
      name: 'Small',
      price: '0.00',
      isDefault: true,
      status: 'ACTIVE',
      canDelete: true,
    });
    expect(one(large).price).toBe('25.50');

    const listed = await list(restaurant.id, product.id, cookie).expect(200);
    expect(many(listed).map((row) => row.name)).toEqual([
      'Small',
      'Medium',
      'Large',
    ]);
    const stored = await prisma.productVariantTranslation.findMany({
      where: { productVariant: { productId: product.id } },
      select: { locale: true },
    });
    expect(stored.every((row) => row.locale === 'en')).toBe(true);
  });

  it('keeps one default: a new default replaces the old one', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);

    const first = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0, { isDefault: true }),
    ).expect(201);
    const second = await send(
      'post',
      url,
      cookie,
      variant('Large', '20', 1, { isDefault: true }),
    ).expect(201);

    let rows = await prisma.productVariant.findMany({
      where: { productId: product.id },
    });
    expect(rows.filter((row) => row.isDefault).map((row) => row.id)).toEqual([
      idOf(second),
    ]);

    await send('patch', `${url}/${idOf(first)}`, cookie, {
      isDefault: true,
    }).expect(200);
    rows = await prisma.productVariant.findMany({
      where: { productId: product.id },
    });
    expect(rows.filter((row) => row.isDefault).map((row) => row.id)).toEqual([
      idOf(first),
    ]);
  });

  it('only an ACTIVE variant can be the default, and deactivating the default clears it', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);

    const refused = await send(
      'post',
      url,
      cookie,
      variant('Hidden', '0', 0, { status: 'INACTIVE', isDefault: true }),
    ).expect(400);
    expect(refused.body).toMatchObject({
      error: { code: 'VARIANT_DEFAULT_MUST_BE_ACTIVE' },
    });
    expect(
      await prisma.productVariant.count({ where: { productId: product.id } }),
    ).toBe(0);

    const small = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0, { isDefault: true }),
    ).expect(201);
    const deactivated = await send('patch', `${url}/${idOf(small)}`, cookie, {
      status: 'INACTIVE',
    }).expect(200);
    expect(one(deactivated)).toMatchObject({
      status: 'INACTIVE',
      isDefault: false,
    });

    const again = await send('patch', `${url}/${idOf(small)}`, cookie, {
      isDefault: true,
    }).expect(400);
    expect(again.body).toMatchObject({
      error: { code: 'VARIANT_DEFAULT_MUST_BE_ACTIVE' },
    });
  });

  it('updates name, price, status and order, and rejects a negative adjustment', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);
    const created = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0),
    ).expect(201);
    const id = idOf(created);

    const updated = await send('patch', `${url}/${id}`, cookie, {
      name: 'Personal',
      price: '7.25',
      displayOrder: 3,
    }).expect(200);
    expect(one(updated)).toMatchObject({
      name: 'Personal',
      price: '7.25',
      displayOrder: 3,
    });

    await send('patch', `${url}/${id}`, cookie, {
      price: '-1.00',
    }).expect(400);
    await send('post', url, cookie, variant('Bad', '-5', 1)).expect(400);
    await send('post', url, cookie, variant('', '5', 1)).expect(400);
    await send('post', url, cookie, {
      name: 'X',
      status: 'WEIRD',
      price: '1',
      displayOrder: 0,
    }).expect(400);

    const stored = await prisma.productVariant.findUniqueOrThrow({
      where: { id },
    });
    expect(stored.price.toFixed(2)).toBe('7.25');
  });

  it('lets Staff choose which sizes the Product discount applies to (all by default)', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);

    const small = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0),
    ).expect(201);
    expect(one(small).discountApplies).toBe(true);

    const large = await send(
      'post',
      url,
      cookie,
      variant('Large', '30', 1, { discountApplies: false }),
    ).expect(201);
    expect(one(large).discountApplies).toBe(false);

    const toggled = await send('patch', `${url}/${idOf(small)}`, cookie, {
      discountApplies: false,
    }).expect(200);
    expect(one(toggled).discountApplies).toBe(false);
    await send('patch', `${url}/${idOf(large)}`, cookie, {
      discountApplies: true,
    }).expect(200);
    await send('patch', `${url}/${idOf(large)}`, cookie, {
      discountApplies: 'yes',
    }).expect(400);

    const listed = await list(restaurant.id, product.id, cookie).expect(200);
    expect(many(listed).map((row) => row.discountApplies)).toEqual([
      false,
      true,
    ]);
  });

  it('keeps the Product price equal to the cheapest active size and refuses typing it', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);
    const basePrice = async () =>
      (
        await prisma.product.findUniqueOrThrow({ where: { id: product.id } })
      ).basePrice.toFixed(2);
    expect(await basePrice()).toBe('100.00');

    const large = await send(
      'post',
      url,
      cookie,
      variant('Large', '100', 2),
    ).expect(201);
    const small = await send(
      'post',
      url,
      cookie,
      variant('Small', '60', 0),
    ).expect(201);
    await send('post', url, cookie, variant('Medium', '80', 1)).expect(201);
    // as printed on the menu: 60 / 80 / 100 -> the Product price is the smallest
    expect(await basePrice()).toBe('60.00');

    // hiding the smallest size moves the Product price to the next one
    await send('patch', `${url}/${idOf(small)}`, cookie, {
      status: 'INACTIVE',
    }).expect(200);
    expect(await basePrice()).toBe('80.00');

    // changing a size price follows through
    await send('patch', `${url}/${idOf(small)}`, cookie, {
      status: 'ACTIVE',
      price: '70',
    }).expect(200);
    expect(await basePrice()).toBe('70.00');

    // the price cannot be typed while sizes exist
    const productUrl = `/api/v1/restaurants/${restaurant.id}/products/${product.id}`;
    const refused = await send('patch', productUrl, cookie, {
      basePrice: '55.00',
    }).expect(409);
    expect(refused.body).toMatchObject({
      error: { code: 'PRODUCT_PRICE_MANAGED_BY_SIZES' },
    });
    // sending the same price back (an unchanged form save) is fine
    await send('patch', productUrl, cookie, { basePrice: '70.00' }).expect(200);

    // deleting the smallest moves it up; with no sizes left the price is editable again
    await send('delete', `${url}/${idOf(small)}`, cookie).expect(204);
    expect(await basePrice()).toBe('80.00');
    await send('delete', `${url}/${idOf(large)}`, cookie).expect(204);
    const rest = await prisma.productVariant.findMany({
      where: { productId: product.id },
    });
    for (const row of rest) {
      await send('delete', `${url}/${row.id}`, cookie).expect(204);
    }
    await send('patch', productUrl, cookie, { basePrice: '55.00' }).expect(200);
    expect(await basePrice()).toBe('55.00');
  });

  describe('Product activation, sizes and locale locking', () => {
    async function setupInactiveProduct() {
      const { restaurant, product } = await seed();
      const cookie = await login(restaurant.id, 'OWNER');
      const url = `/api/v1/restaurants/${restaurant.id}/products/${product.id}`;
      await send('patch', url, cookie, { status: 'INACTIVE' }).expect(200);
      const activate = (edits = {}) =>
        send('patch', url, cookie, { status: 'ACTIVE', ...edits });
      return { restaurant, product, cookie, url, activate };
    }

    it('checks actual size translations and full prices in order; zero and no default are valid', async () => {
      const { restaurant, product, cookie, url, activate } =
        await setupInactiveProduct();
      // Legacy row: secondary translation only and a stale Product base.
      const size = await prisma.productVariant.create({
        data: {
          restaurantId: restaurant.id,
          productId: product.id,
          status: 'ACTIVE',
          price: '0',
          isDefault: false,
          displayOrder: 0,
          translations: { create: { locale: 'ar', name: 'صغير' } },
        },
      });
      const managed = await activate({ basePrice: '0' }).expect(409);
      expect(managed.body).toMatchObject({
        error: { code: 'PRODUCT_PRICE_MANAGED_BY_SIZES' },
      });
      const refused = await activate({ name: 'Do not persist' }).expect(409);
      expect(refused.body).toEqual({
        error: {
          code: 'PRODUCT_NOT_READY',
          message: 'Review the product before activation.',
          details: {
            checks: [
              { code: 'SIZE_NAME_REQUIRED', passed: false },
              { code: 'SIZE_BASE_PRICE_MISMATCH', passed: false },
            ],
          },
        },
      });
      const sizeUrl = `${url}/variants/${size.id}`;
      await send('patch', sizeUrl, cookie, { name: 'Small' }).expect(200);
      const active = await activate({ basePrice: '0.00' }).expect(200);
      expect(active.body).toMatchObject({
        data: {
          status: 'ACTIVE',
          basePrice: '0.00',
          translation: { name: 'Margherita' },
        },
      });
      expect(
        await prisma.productVariant.findUniqueOrThrow({
          where: { id: size.id },
        }),
      ).toMatchObject({ isDefault: false });

      // All-inactive history is single price, not a missing required size.
      await send('patch', url, cookie, { status: 'INACTIVE' }).expect(200);
      await send('patch', sizeUrl, cookie, { status: 'INACTIVE' }).expect(200);
      await prisma.productVariantTranslation.deleteMany({
        where: { productVariantId: size.id },
      });
      const single = await activate().expect(200);
      expect(single.body).toMatchObject({
        data: { status: 'ACTIVE', basePrice: '0.00' },
      });
    });

    it('isolates readiness and the derived minimum from a mismatched tenant child', async () => {
      const foreign = await seed();
      const { product, cookie, url, activate } = await setupInactiveProduct();
      // Deliberately inconsistent legacy fixture: the two FKs are independent.
      await prisma.productVariant.create({
        data: {
          restaurantId: foreign.restaurant.id,
          productId: product.id,
          status: 'ACTIVE',
          price: '0',
          isDefault: false,
          displayOrder: 0,
        },
      });
      await send(
        'post',
        `${url}/variants`,
        cookie,
        variant('Own size', '15', 1),
      ).expect(201);
      const activated = await activate().expect(200);
      expect(activated.body).toMatchObject({
        data: { status: 'ACTIVE', basePrice: '15.00' },
      });
    });

    // Observe actual wait edges in a fresh snapshot, not elapsed request times.
    async function blockedBy(blocker: number): Promise<number> {
      const deadline = Date.now() + 3_000;
      do {
        const rows = await prisma.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity WHERE datname = current_database()
            AND ${blocker}::int = ANY(pg_blocking_pids(pid))`;
        if (rows.length) return rows[0].pid;
        await delay(15);
      } while (Date.now() < deadline);
      throw new Error('Expected a PostgreSQL waiter on the blocked writer');
    }

    async function raceRequests(
      run: (start: (req: request.Test) => void) => Promise<void>,
    ) {
      const pending: Promise<request.Response>[] = [];
      try {
        await run((req) => {
          const started = req.timeout({ deadline: 9_000 }).then((res) => res);
          void started.catch(() => undefined);
          pending.push(started);
        });
      } finally {
        // Release the held row before draining requests, even on assertion failure.
        await Promise.allSettled(pending);
      }
      return Promise.all(pending);
    }

    // Hold a downstream row until PostgreSQL confirms both independent HTTP
    // transactions are queued in order: gate <- first writer <- second writer.
    function queuedWrites(
      gate: Prisma.Sql,
      first: request.Test,
      second: request.Test,
    ) {
      return raceRequests((start) =>
        prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw(gate);
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
              SELECT pg_backend_pid() AS pid`;
            start(first);
            const writer = await blockedBy(pid);
            start(second);
            await blockedBy(writer);
          },
          { timeout: 8_000 },
        ),
      );
    }

    async function bilingualMenu() {
      const { restaurant, menu, category, product } = await seed();
      const cookie = await login(restaurant.id, 'OWNER');
      const root = `/api/v1/restaurants/${restaurant.id}`;
      const arabic = `${root}/locales/ar`;
      await prisma.menuTranslation.create({
        data: { menuId: menu.id, locale: 'ar', name: 'القائمة' },
      });
      await prisma.categoryTranslation.create({
        data: { categoryId: category.id, locale: 'ar', name: 'بيتزا' },
      });
      await prisma.productTranslation.create({
        data: { productId: product.id, locale: 'ar', name: 'مارجريتا' },
      });
      return {
        restaurant,
        category,
        product,
        cookie,
        root,
        arabic,
        makeDefault: () => send('post', `${arabic}/default`, cookie),
      };
    }

    it.each(['creation', 'translation deletion'])(
      'default switch counts missing names after Product %s commits',
      async (operation) => {
        const { restaurant, category, product, cookie, root, makeDefault } =
          await bilingualMenu();
        const create = operation === 'creation';
        const [write, change] = await queuedWrites(
          create
            ? Prisma.sql`SELECT id FROM categories WHERE id = ${category.id}::uuid FOR UPDATE`
            : Prisma.sql`SELECT id FROM products WHERE id = ${product.id}::uuid FOR UPDATE`,
          create
            ? send('post', `${root}/products`, cookie, {
                categoryId: category.id,
                name: 'New',
                availability: 'AVAILABLE',
                basePrice: '0',
                displayOrder: 1,
                allowCustomerNotes: true,
                featured: false,
              })
            : send(
                'delete',
                `${root}/products/${product.id}/translations/ar`,
                cookie,
              ),
          makeDefault(),
        );
        expect(write.status).toBe(create ? 201 : 204);
        expect(change.status).toBe(409);
        expect(change.body).toMatchObject({
          error: {
            code: 'DEFAULT_LOCALE_INCOMPLETE',
            missing: { products: 1 },
            totalMissing: 1,
          },
        });
        expect(
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: restaurant.id },
          }),
        ).toMatchObject({ defaultLocale: 'en' });
      },
      15_000,
    );

    it.each(['activation', 'translation deletion', 'disable'])(
      'waiting %s respects the newly committed default',
      async (operation) => {
        const { restaurant, product, cookie, root, arabic, makeDefault } =
          await bilingualMenu();
        const url = `${root}/products/${product.id}`;
        const branch = await prisma.branch.create({
          data: {
            publicId: `branch-${randomUUID()}`,
            restaurantId: restaurant.id,
            name: 'Maadi',
            status: 'ACTIVE',
            timezone: 'Africa/Cairo',
            translations: {
              create: [
                { locale: 'en', name: 'Maadi' },
                { locale: 'ar', name: 'المعادي' },
              ],
            },
          },
        });
        let next: request.Test;
        if (operation === 'activation') {
          // DEC-037 counts Products regardless of status, not sizes. Only the
          // activation guard requires this size's name in the new default.
          await send('patch', url, cookie, { status: 'INACTIVE' }).expect(200);
          await send(
            'post',
            `${url}/variants`,
            cookie,
            variant('Small', '0', 0),
          ).expect(201);
          next = send('patch', url, cookie, { status: 'ACTIVE' });
        } else if (operation === 'disable') {
          next = send('put', arabic, cookie, { isActive: false });
        } else {
          next = send('delete', `${url}/translations/ar`, cookie);
        }
        const [change, refused] = await queuedWrites(
          Prisma.sql`SELECT id FROM branches WHERE id = ${branch.id}::uuid FOR UPDATE`,
          makeDefault(),
          next,
        );
        expect(change.status).toBe(200);
        expect(refused.status).toBe(409);
        if (operation === 'activation') {
          expect(refused.body).toMatchObject({
            error: {
              code: 'PRODUCT_NOT_READY',
              details: {
                checks: [{ code: 'SIZE_NAME_REQUIRED', passed: false }],
              },
            },
          });
          expect(
            await prisma.product.findUniqueOrThrow({
              where: { id: product.id },
            }),
          ).toMatchObject({ status: 'INACTIVE' });
        } else {
          expect(refused.body).toMatchObject({
            error: {
              code:
                operation === 'disable'
                  ? 'DEFAULT_LOCALE_REQUIRED'
                  : 'DEFAULT_TRANSLATION_REQUIRED',
            },
          });
        }
        expect(
          await prisma.restaurantLocale.findFirstOrThrow({
            where: { restaurantId: restaurant.id, locale: 'ar' },
          }),
        ).toMatchObject({ isActive: true });
        expect(
          await prisma.productTranslation.count({
            where: { productId: product.id, locale: 'ar' },
          }),
        ).toBe(1);
      },
      15_000,
    );

    it.each([
      ['Product translation PUT', true],
      ['Product translation PUT', false],
      ['default switch', true],
      ['default switch', false],
    ] as const)(
      '%s sees the committed locale state (isActive=%s)',
      async (operation, isActive) => {
        const { restaurant, product, cookie, root, arabic, makeDefault } =
          await bilingualMenu();
        if (isActive)
          await send('put', arabic, cookie, { isActive: false }).expect(200);
        const changeDefault = operation === 'default switch';
        const [state, result] = await queuedWrites(
          Prisma.sql`SELECT id FROM restaurant_locales
            WHERE restaurant_id = ${restaurant.id}::uuid AND locale = 'ar' FOR SHARE`,
          send('put', arabic, cookie, { isActive }),
          changeDefault
            ? makeDefault()
            : send(
                'put',
                `${root}/products/${product.id}/translations/ar`,
                cookie,
                { name: 'جديد' },
              ),
        );
        expect(state.status).toBe(200);
        expect(result.status).toBe(isActive ? 200 : 409);
        if (!isActive)
          expect(result.body).toMatchObject({
            error: { code: 'LOCALE_NOT_ACTIVE' },
          });
        expect(
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: restaurant.id },
          }),
        ).toMatchObject({
          defaultLocale: changeDefault && isActive ? 'ar' : 'en',
        });
        expect(
          await prisma.productTranslation.findFirstOrThrow({
            where: { productId: product.id, locale: 'ar' },
          }),
        ).toMatchObject({
          name: !changeDefault && isActive ? 'جديد' : 'مارجريتا',
        });
      },
      15_000,
    );

    it('rechecks the transition after a concurrent deactivation, even if the pre-read saw ACTIVE', async () => {
      const { restaurant, product } = await seed();
      const cookie = await login(restaurant.id, 'OWNER');
      const url = `/api/v1/restaurants/${restaurant.id}/products/${product.id}`;
      await prisma.productTranslation.deleteMany({
        where: { productId: product.id },
      });
      const [response] = await raceRequests((start) =>
        prisma.$transaction(async (blocker) => {
          const [{ pid }] = await blocker.$queryRaw<{ pid: number }[]>`
            UPDATE products SET status = 'INACTIVE' WHERE id = ${product.id}::uuid
            RETURNING pg_backend_pid() AS pid`;
          start(send('patch', url, cookie, { status: 'ACTIVE' }));
          await blockedBy(pid);
        }),
      );
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        error: {
          code: 'PRODUCT_NOT_READY',
          details: {
            checks: [{ code: 'PRODUCT_NAME_REQUIRED', passed: false }],
          },
        },
      });
    }, 12_000);

    it('locks the Product before mutating a size; waiting activation checks the committed size', async () => {
      const { restaurant, product, cookie, url, activate } =
        await setupInactiveProduct();
      const size = await prisma.productVariant.create({
        data: {
          restaurantId: restaurant.id,
          productId: product.id,
          status: 'INACTIVE',
          price: '0',
          isDefault: false,
          displayOrder: 0,
        },
      });
      const [changed, refused] = await raceRequests((start) =>
        prisma.$transaction(
          async (blocker) => {
            // Pause the HTTP size writer after it acquires the parent but before its child update.
            const [{ pid }] = await blocker.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM product_variants
            WHERE id = ${size.id}::uuid FOR UPDATE`;
            start(
              send('patch', `${url}/variants/${size.id}`, cookie, {
                status: 'ACTIVE',
              }),
            );
            const writer = await blockedBy(pid);
            const unlocked = await prisma.$queryRaw`
            SELECT id FROM products WHERE id = ${product.id}::uuid FOR UPDATE SKIP LOCKED`;
            expect(unlocked).toEqual([]);
            start(activate());
            await blockedBy(writer);
          },
          { timeout: 8_000 },
        ),
      );
      expect(changed.status).toBe(200);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({
        error: {
          code: 'PRODUCT_NOT_READY',
          details: { checks: [{ code: 'SIZE_NAME_REQUIRED', passed: false }] },
        },
      });
      const stored = await prisma.product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(stored.status).toBe('INACTIVE');
      expect(stored.basePrice.toFixed(2)).toBe('0.00');
    }, 15_000);
  });

  it('reorders the full set and refuses a stale or foreign list', async () => {
    const own = await seed();
    const foreign = await seed();
    const cookie = await login(own.restaurant.id, 'OWNER');
    const url = base(own.restaurant.id, own.product.id);
    const ids: string[] = [];
    for (const [index, name] of ['A', 'B', 'C'].entries()) {
      ids.push(
        idOf(
          await send(
            'post',
            url,
            cookie,
            variant(name, String(index), index),
          ).expect(201),
        ),
      );
    }
    const foreignVariant = await prisma.productVariant.create({
      data: {
        restaurantId: foreign.restaurant.id,
        productId: foreign.product.id,
        status: 'ACTIVE',
        price: '0',
        displayOrder: 0,
        isDefault: false,
      },
    });

    await send('put', `${url}/order`, cookie, {
      variantIds: [ids[2], ids[0], ids[1]],
    }).expect(200);
    const stored = await prisma.productVariant.findMany({
      where: { productId: own.product.id },
      orderBy: { displayOrder: 'asc' },
      select: { id: true },
    });
    expect(stored.map((row) => row.id)).toEqual([ids[2], ids[0], ids[1]]);

    const stale = await send('put', `${url}/order`, cookie, {
      variantIds: [ids[0], ids[1]],
    }).expect(409);
    expect(stale.body).toMatchObject({ error: { code: 'ORDER_MISMATCH' } });
    await send('put', `${url}/order`, cookie, {
      variantIds: [ids[0], ids[1], foreignVariant.id],
    }).expect(409);
    await send('put', `${url}/order`, cookie, {
      variantIds: ['not-a-uuid'],
    }).expect(400);
  });

  it('deletes an unused variant but refuses (409) one an order has used', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);
    const unused = await send(
      'post',
      url,
      cookie,
      variant('Unused', '0', 0),
    ).expect(201);
    const used = await send(
      'post',
      url,
      cookie,
      variant('Used', '10', 1),
    ).expect(201);

    // an order that already used the "Used" size
    const branch = await prisma.branch.create({
      data: {
        publicId: `branch-${randomUUID()}`,
        restaurantId: restaurant.id,
        name: 'B',
        status: 'ACTIVE',
        timezone: 'Africa/Cairo',
      },
    });
    const table = await prisma.table.create({
      data: {
        restaurantId: restaurant.id,
        branchId: branch.id,
        tableNumber: '1',
        status: 'ACTIVE',
      },
    });
    const qr = await prisma.qrCode.create({
      data: {
        publicCode: `qr-${randomUUID()}`,
        restaurantId: restaurant.id,
        branchId: branch.id,
        tableId: table.id,
        type: 'TABLE',
        status: 'ACTIVE',
      },
    });
    const order = await prisma.order.create({
      data: {
        restaurantId: restaurant.id,
        branchId: branch.id,
        tableId: table.id,
        qrCodeId: qr.id,
        clientRequestId: randomUUID(),
        status: 'PENDING',
        type: 'DINE_IN',
        currencyCode: 'EGP',
        totalAmount: '110.00',
        subtotalAmount: '110.00',
        deliveryFeeAmount: '0.00',
      },
    });
    await prisma.orderItem.create({
      data: {
        orderId: order.id,
        productId: product.id,
        productNameSnapshot: 'Margherita',
        unitPrice: '110.00',
        quantity: 1,
        lineTotal: '110.00',
        variantId: idOf(used),
        variantNameSnapshot: 'Used',
        variantPriceSnapshot: '10.00',
      },
    });

    const listed = await list(restaurant.id, product.id, cookie).expect(200);
    const byName: Record<string, unknown> = {};
    for (const row of many(listed)) byName[String(row.name)] = row.canDelete;
    expect(byName).toEqual({ Unused: true, Used: false });

    await send('delete', `${url}/${idOf(unused)}`, cookie).expect(204);
    const refused = await send('delete', `${url}/${idOf(used)}`, cookie).expect(
      409,
    );
    expect(refused.body).toMatchObject({
      error: { code: 'VARIANT_HAS_HISTORICAL_REFERENCES' },
    });
    expect(
      await prisma.productVariant.count({ where: { productId: product.id } }),
    ).toBe(1);

    // the safe alternative is to deactivate it
    await send('patch', `${url}/${idOf(used)}`, cookie, {
      status: 'INACTIVE',
    }).expect(200);
  });

  it('manages translations: active locales only, default one cannot be deleted', async () => {
    const { restaurant, product } = await seed();
    const cookie = await login(restaurant.id, 'OWNER');
    const url = base(restaurant.id, product.id);
    const created = await send(
      'post',
      url,
      cookie,
      variant('Small', '0', 0),
    ).expect(201);
    const id = idOf(created);

    await send('put', `${url}/${id}/translations/ar`, cookie, {
      name: 'صغير',
    }).expect(200);
    const listed = await request(app.getHttpServer())
      .get(`${url}/${id}/translations`)
      .set('Cookie', cookie)
      .expect(200);
    expect(many(listed)).toEqual([
      { locale: 'ar', name: 'صغير' },
      { locale: 'en', name: 'Small' },
    ]);

    const inactiveLocale = await send(
      'put',
      `${url}/${id}/translations/fr`,
      cookie,
      { name: 'Petit' },
    );
    expect([409, 400, 404]).toContain(inactiveLocale.status);

    const noDefaultDelete = await send(
      'delete',
      `${url}/${id}/translations/en`,
      cookie,
    ).expect(409);
    expect(noDefaultDelete.body).toMatchObject({
      error: { code: 'DEFAULT_TRANSLATION_REQUIRED' },
    });
    await send('delete', `${url}/${id}/translations/ar`, cookie).expect(204);
  });

  it('is Tenant scoped: a foreign Restaurant or Product never leaks', async () => {
    const own = await seed();
    const foreign = await seed();
    const cookie = await login(own.restaurant.id, 'OWNER');
    const foreignVariant = await prisma.productVariant.create({
      data: {
        restaurantId: foreign.restaurant.id,
        productId: foreign.product.id,
        status: 'ACTIVE',
        price: '0',
        displayOrder: 0,
        isDefault: false,
        translations: { create: [{ locale: 'en', name: 'Secret' }] },
      },
    });

    await list(own.restaurant.id, foreign.product.id, cookie).expect(404);
    await send(
      'post',
      base(own.restaurant.id, foreign.product.id),
      cookie,
      variant('X', '0', 0),
    ).expect(404);
    // own Restaurant + own Product + a foreign variant id
    await send(
      'patch',
      `${base(own.restaurant.id, own.product.id)}/${foreignVariant.id}`,
      cookie,
      {
        name: 'Hacked',
      },
    ).expect(404);
    await send(
      'delete',
      `${base(own.restaurant.id, own.product.id)}/${foreignVariant.id}`,
      cookie,
    ).expect(404);
    // another Restaurant in the URL: not a member
    await list(foreign.restaurant.id, foreign.product.id, cookie).expect(
      (res) => {
        expect([403, 404]).toContain(res.status);
      },
    );

    const untouched = await prisma.productVariantTranslation.findFirstOrThrow({
      where: { productVariantId: foreignVariant.id },
    });
    expect(untouched.name).toBe('Secret');
  });

  it('needs menu.manage with Restaurant-wide scope and a same-origin request; reading needs menu.view', async () => {
    const { restaurant, product } = await seed();
    const url = base(restaurant.id, product.id);
    const body = variant('Small', '0', 0);

    const cashier = await login(restaurant.id, 'CASHIER');
    await send('post', url, cashier, body).expect(403);

    const branchScoped = await login(restaurant.id, 'OWNER', false);
    await send('post', url, branchScoped, body).expect(403);

    const owner = await login(restaurant.id, 'OWNER');
    await send('post', url, owner, body, 'https://evil.example').expect(403);
    await send('post', url, owner, body, null).expect(403);

    expect(
      await prisma.productVariant.count({ where: { productId: product.id } }),
    ).toBe(0);

    await request(app.getHttpServer()).get(url).expect(401);
    await send('post', url, owner, body).expect(201);
  });
});
