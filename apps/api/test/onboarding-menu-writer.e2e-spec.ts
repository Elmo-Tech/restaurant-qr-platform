import { assertSandboxIdentity, SANDBOX_URL } from './support/sandbox-guard';
import { createMenuImagesHarness } from './support/onboarding-menu-images-harness';
import { createHash, randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { access, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/database/prisma.service';
import { Prisma } from '../src/generated/prisma/client';
import { OnboardingMenuWriterService } from '../src/platform/onboarding/onboarding-menu-writer.service';
import type { OnboardingMenuDraft } from '../src/platform/onboarding/onboarding-menu';
import { PlatformAuditService } from '../src/platform/platform-audit.service';
import type { PlatformAdminPrincipal } from '../src/platform/platform-auth.service';

const describeSandbox = SANDBOX_URL ? describe : describe.skip;
const action = 'onboarding.menu_published';
const translation = (name: string) => ({ locale: 'en', name });
const draft: OnboardingMenuDraft = {
  menus: [
    {
      translations: [translation('Brunch'), { locale: 'ar', name: 'فطور' }],
      categories: [
        {
          translations: [translation('Drinks')],
          products: [
            {
              translations: [translation('Coffee')],
              price: '120.00',
              variants: [
                { translations: [translation('Large')], price: '120.00' },
                { translations: [translation('Small')], price: '100.05' },
              ],
              modifierGroups: [
                {
                  translations: [
                    { ...translation('Milk'), description: 'Choose one' },
                  ],
                  minSelections: 1,
                  maxSelections: 1,
                  options: [
                    { translations: [translation('Oat')], price: '0.30' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

describeSandbox('Onboarding Platform menu writer (real PostgreSQL)', () => {
  let prisma: PrismaService;
  let audit: PlatformAuditService;
  let writer: OnboardingMenuWriterService;
  let imageHarness: ReturnType<typeof createMenuImagesHarness>;
  let admin: PlatformAdminPrincipal;
  const caseIds: string[] = [];
  const restaurantIds: string[] = [];
  const packageIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService(
      new ConfigService({ DATABASE_URL: SANDBOX_URL }),
    );
    await assertSandboxIdentity(prisma);
    audit = new PlatformAuditService(prisma);
    imageHarness = createMenuImagesHarness(prisma, audit);
    writer = new OnboardingMenuWriterService(
      prisma,
      audit,
      imageHarness.images,
    );
    const email = `menu-writer-${randomUUID()}@example.test`;
    const row = await prisma.platformAdmin.create({
      data: {
        email,
        emailNormalized: email,
        passwordHash: 'not-used-by-service-test',
        displayName: 'Menu writer tester',
        status: 'ACTIVE',
      },
    });
    admin = {
      adminId: row.id,
      email,
      displayName: row.displayName,
      sessionId: randomUUID(),
    };
  });

  afterAll(async () => {
    try {
      if (!admin) return;
      const scoped = { restaurantId: { in: restaurantIds } };
      await prisma.platformAuditLog.deleteMany({
        where: { adminId: admin.adminId },
      });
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
      await prisma.platformAdmin.delete({ where: { id: admin.adminId } });
    } finally {
      await prisma?.$disconnect();
      if (imageHarness)
        await rm(imageHarness.uploadDir, { recursive: true, force: true });
    }
  });

  async function fixture(
    fields: Partial<Prisma.OnboardingCaseUncheckedCreateInput> = {},
    options: { importEntitled?: boolean; extraLocale?: boolean } = {},
  ) {
    const tag = randomUUID();
    const pkg = await prisma.package.create({
      data: {
        name: tag,
        nameNormalized: tag,
        nameEn: tag,
        nameEnNormalized: tag,
        features: options.importEntitled
          ? { create: { feature: 'MENU_IMPORT' } }
          : undefined,
      },
    });
    packageIds.push(pkg.id);
    const restaurant = await prisma.restaurant.create({
      data: {
        publicId: `restaurant-${tag}`,
        name: 'Menu writer restaurant',
        packageId: pkg.id,
        status: 'ACTIVE',
        defaultLocale: 'en',
        currencyCode: 'EGP',
        locales: {
          create: [
            { locale: 'en', isActive: true },
            { locale: 'ar', isActive: options.extraLocale ?? true },
          ],
        },
      },
    });
    restaurantIds.push(restaurant.id);
    const provisioningKey = randomUUID();
    const row = await prisma.onboardingCase.create({
      data: {
        mode: 'REAL',
        status: 'MENU_SETUP',
        restaurantId: restaurant.id,
        restaurantProvisionedAt: new Date(),
        provisioningKey,
        packageId: pkg.id,
        menuDraft: draft,
        ...fields,
      },
    });
    caseIds.push(row.id);
    return {
      caseId: row.id,
      provisioningKey,
      restaurantId: restaurant.id,
      packageId: pkg.id,
    };
  }

  async function stagedFixture() {
    const id = randomUUID();
    const bytes = Buffer.from(`private staged image ${id}`);
    const stagedDraft = structuredClone(draft);
    stagedDraft.menus[0].categories[0].products[0].image = {
      source: 'STAGED',
      imageId: id,
    };
    const target = await fixture({ menuDraft: stagedDraft });
    await imageHarness.staging.write(id, 'image/png', bytes);
    await prisma.onboardingCaseMenuImage.create({
      data: {
        id,
        caseId: target.caseId,
        mimeType: 'image/png',
        sizeBytes: bytes.length,
        width: 1,
        height: 1,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    return { ...target, id, bytes };
  }

  it('keeps staged bytes private while the real publication transaction is uncommitted', async () => {
    const target = await stagedFixture();
    let entered!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = jest.spyOn(audit, 'record').mockImplementationOnce(async () => {
      entered();
      await blocked;
      throw new Error('rollback');
    });
    const publishing = writer.publish(admin, {
      caseId: target.caseId,
      provisioningKey: target.provisioningKey,
    });
    const failure = expect(publishing).rejects.toThrow('rollback');
    try {
      await reached;
      expect(
        await prisma.product.count({
          where: { restaurantId: target.restaurantId },
        }),
      ).toBe(0);
      await expect(
        access(join(imageHarness.uploadDir, `${target.id}.png`)),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      release();
      await failure;
      spy.mockRestore();
    }
    expect(
      await writer.publish(admin, {
        caseId: target.caseId,
        provisioningKey: target.provisioningKey,
      }),
    ).toEqual({ outcome: 'published' });
  });

  it('fails closed on a conflicting public file and retries after storage is repaired', async () => {
    const target = await stagedFixture();
    const path = join(imageHarness.uploadDir, `${target.id}.png`);
    await writeFile(path, 'unrelated existing file');
    const result = await writer.publish(admin, {
      caseId: target.caseId,
      provisioningKey: target.provisioningKey,
    });
    expect(result).toMatchObject({
      outcome: 'refused',
      code: 'ONBOARDING_MENU_IMAGE_UNAVAILABLE',
    });
    if (result.outcome !== 'refused') throw new Error('Expected refusal');
    expect(typeof result.checkpointRevision).toBe('number');
    expect(await readFile(path, 'utf8')).toBe('unrelated existing file');
    expect(
      await prisma.onboardingCaseMenuImage.count({
        where: { caseId: target.caseId },
      }),
    ).toBe(1);
    await unlink(path);
    expect(
      await writer.publish(admin, {
        caseId: target.caseId,
        provisioningKey: target.provisioningKey,
      }),
    ).toEqual({ outcome: 'alreadyPublished' });
    expect(await readFile(path)).toEqual(target.bytes);
  });

  it('serializes concurrent Staff image removal with post-commit promotion', async () => {
    const target = await stagedFixture();
    let entered!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = imageHarness.staging.promote.bind(imageHarness.staging);
    const spy = jest
      .spyOn(imageHarness.staging, 'promote')
      .mockImplementationOnce(async (row) => {
        entered();
        await blocked;
        return original(row);
      });
    const publishing = writer.publish(admin, {
      caseId: target.caseId,
      provisioningKey: target.provisioningKey,
    });
    try {
      await reached;
      const product = await prisma.product.findFirstOrThrow({
        where: { restaurantId: target.restaurantId },
      });
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '200ms'`;
          await tx.product.update({
            where: { id: product.id },
            data: { primaryImageAssetPath: null },
          });
        }),
      ).rejects.toThrow();
      release();
      expect(await publishing).toEqual({ outcome: 'published' });
      await prisma.product.update({
        where: { id: product.id },
        data: { primaryImageAssetPath: null },
      });
      if (!product.primaryImageAssetPath)
        throw new Error('Expected published image path');
      await imageHarness.files.deleteImage(product.primaryImageAssetPath);
      await expect(
        access(join(imageHarness.uploadDir, `${target.id}.png`)),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it.each(['before-commit', 'after-commit', 'after-link'] as const)(
    'recovers after a real process crash at %s without publishing staged bytes early',
    async (phase) => {
      const target = await stagedFixture();
      const publicFile = join(imageHarness.uploadDir, `${target.id}.png`);
      const worker = fork(
        join(__dirname, 'support/onboarding-menu-crash-worker.ts'),
        [],
        {
          cwd: process.cwd(),
          execArgv: [
            '-r',
            require.resolve('ts-node/register/transpile-only'),
            '-r',
            join(process.cwd(), 'scripts/nodenext-require-shim.js'),
          ],
          env: {
            ...process.env,
            ONBOARDING_CRASH_FIXTURE: JSON.stringify({
              ...target,
              uploadDir: imageHarness.uploadDir,
              admin,
              phase,
            }),
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      );
      let errors = '';
      worker.stderr?.on('data', (chunk: Buffer) => {
        errors += chunk.toString();
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error(`worker checkpoint timed out: ${errors}`)),
            20000,
          );
          worker.once('message', () => {
            clearTimeout(timeout);
            resolve();
          });
          worker.once('exit', (code) => {
            clearTimeout(timeout);
            reject(new Error(`worker exited ${code}: ${errors}`));
          });
        });
        const checkpoint = await prisma.onboardingCase.findUniqueOrThrow({
          where: { id: target.caseId },
        });
        if (phase === 'before-commit')
          expect(checkpoint.menuPublishedAt).toBeNull();
        else expect(checkpoint.menuPublishedAt).not.toBeNull();
        if (phase !== 'after-link')
          await expect(access(publicFile)).rejects.toMatchObject({
            code: 'ENOENT',
          });
        else await access(publicFile);
      } finally {
        if (worker.exitCode === null && worker.signalCode === null) {
          const exited = new Promise<void>((resolve) =>
            worker.once('exit', () => resolve()),
          );
          worker.kill('SIGKILL');
          await exited;
        }
      }
      if (phase === 'after-commit') {
        await imageHarness.images.sweep();
        await access(publicFile);
      }
      expect(
        await writer.publish(admin, {
          caseId: target.caseId,
          provisioningKey: target.provisioningKey,
        }),
      ).toEqual({
        outcome: phase === 'before-commit' ? 'published' : 'alreadyPublished',
      });
      await access(publicFile);
      expect(
        await prisma.product.count({
          where: { restaurantId: target.restaurantId },
        }),
      ).toBe(1);
      expect(
        await prisma.onboardingCaseMenuImage.count({
          where: { caseId: target.caseId },
        }),
      ).toBe(0);
    },
    30000,
  );

  it('concurrent retries commit one scoped graph, marker, revision bump and audit', async () => {
    const target = await fixture();
    const neighbor = await fixture();
    const input = {
      caseId: target.caseId,
      provisioningKey: target.provisioningKey,
    };
    const results = await Promise.all([
      writer.publish(admin, input),
      writer.publish(admin, input),
    ]);
    expect(results.map(({ outcome }) => outcome).sort()).toEqual([
      'alreadyPublished',
      'published',
    ]);

    const menu = await prisma.menu.findFirstOrThrow({
      where: { restaurantId: target.restaurantId },
      include: {
        translations: true,
        categories: {
          include: {
            products: {
              include: {
                variants: true,
                modifierGroups: {
                  include: { translations: true, options: true },
                },
              },
            },
          },
        },
      },
    });
    expect(
      await prisma.menu.count({ where: { restaurantId: target.restaurantId } }),
    ).toBe(1);
    expect(
      await prisma.menu.count({
        where: { restaurantId: neighbor.restaurantId },
      }),
    ).toBe(0);
    expect(menu).toMatchObject({
      isPrimary: true,
      status: 'ACTIVE',
      nameInternal: 'Brunch',
    });
    expect(menu.translations.map(({ locale }) => locale).sort()).toEqual([
      'ar',
      'en',
    ]);
    const [category] = menu.categories;
    const [product] = category.products;
    const [group] = product.modifierGroups;
    expect(
      [category, product, ...product.variants, group, ...group.options].every(
        ({ restaurantId }) => restaurantId === target.restaurantId,
      ),
    ).toBe(true);
    expect(product.publicId).toMatch(/^product-/);
    expect(product.basePrice.toFixed(2)).toBe('100.05');
    expect(
      product.variants.map(({ price }) => price.toFixed(2)).sort(),
    ).toEqual(['100.05', '120.00']);
    expect(group.translations[0].helperText).toBe('Choose one');
    expect(group.options[0].priceAdjustment.toFixed(2)).toBe('0.30');
    const saved = await prisma.onboardingCase.findUniqueOrThrow({
      where: { id: target.caseId },
    });
    expect(saved.revision).toBe(2);
    expect(saved.menuPublishedAt).toBeInstanceOf(Date);
    const entries = await prisma.platformAuditLog.findMany({
      where: { action, restaurantId: target.restaurantId },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].details).toEqual({
      caseId: target.caseId,
      imported: false,
      menus: 1,
      categories: 1,
      products: 1,
      variants: 2,
      modifierGroups: 1,
      modifierOptions: 1,
    });
  });

  it('does not write when the key, stage, restaurant or package is not eligible', async () => {
    const target = await fixture();
    const invalidStage = await fixture({ status: 'PROVISIONING' });
    const invalidRestaurant = await fixture({ restaurantProvisionedAt: null });
    const wrongPackage = await fixture({ packageId: target.packageId });
    expect(
      await writer.publish(admin, {
        caseId: target.caseId,
        provisioningKey: randomUUID(),
      }),
    ).toEqual({
      outcome: 'refused',
      code: 'ONBOARDING_PROVISIONING_KEY_CONFLICT',
    });
    expect(await writer.publish(admin, invalidStage)).toEqual({
      outcome: 'refused',
      code: 'ONBOARDING_INVALID_TRANSITION',
    });
    expect(await writer.publish(admin, invalidRestaurant)).toEqual({
      outcome: 'refused',
      code: 'ONBOARDING_RESTAURANT_NOT_ELIGIBLE',
    });
    expect(await writer.publish(admin, wrongPackage)).toEqual({
      outcome: 'refused',
      code: 'PACKAGE_NOT_AVAILABLE',
    });
    await prisma.package.update({
      where: { id: target.packageId },
      data: { status: 'ARCHIVED' },
    });
    expect(await writer.publish(admin, target)).toEqual({
      outcome: 'refused',
      code: 'PACKAGE_NOT_AVAILABLE',
    });
    expect(
      await prisma.menu.count({
        where: {
          restaurantId: {
            in: [
              target.restaurantId,
              invalidStage.restaurantId,
              invalidRestaurant.restaurantId,
              wrongPackage.restaurantId,
            ],
          },
        },
      }),
    ).toBe(0);
  });

  // A2 policy: Platform Onboarding import authorization is the case-scoped grant,
  // independent of the customer's package MENU_IMPORT entitlement. Staff Menu Import
  // entitlement is a separate concern and is not checked by this writer.
  describe('import authorization (A2 policy)', () => {
    const future = () => new Date(Date.now() + 60_000);
    const activeGrant = () => ({
      importGrantId: randomUUID(),
      importGrantExpiresAt: future(),
    });

    it.each([
      ['package MENU_IMPORT on, active grant', true, true, 'published'],
      ['package MENU_IMPORT off, active grant', false, true, 'published'],
      [
        'package MENU_IMPORT on, no grant',
        true,
        false,
        'ONBOARDING_IMPORT_GRANT_REQUIRED',
      ],
      [
        'package MENU_IMPORT off, no grant',
        false,
        false,
        'ONBOARDING_IMPORT_GRANT_REQUIRED',
      ],
    ])(
      'imported menu with %s',
      async (_label, packageEntitled, granted, expected) => {
        const row = await fixture(
          {
            importExpiresAt: future(),
            importReviewed: true,
            menuProvenance: 'IMPORTED',
            ...(granted ? activeGrant() : {}),
          },
          { importEntitled: packageEntitled },
        );
        const result = await writer.publish(admin, row);
        expect(result).toEqual(
          expected === 'published'
            ? { outcome: 'published' }
            : { outcome: 'refused', code: expected },
        );
      },
    );

    it('an active grant does not bypass the review gate', async () => {
      const unreviewed = await fixture(
        {
          importExpiresAt: future(),
          importReviewed: false,
          menuProvenance: 'IMPORTED',
          ...activeGrant(),
        },
        { importEntitled: true },
      );
      expect(await writer.publish(admin, unreviewed)).toEqual({
        outcome: 'refused',
        code: 'ONBOARDING_IMPORT_REVIEW_REQUIRED',
      });
    });

    it('an active grant does not bypass retention expiry', async () => {
      const expired = await fixture(
        {
          importExpiresAt: new Date(0),
          menuDraft: Prisma.DbNull,
          importReviewed: true,
          menuProvenance: 'IMPORTED',
          ...activeGrant(),
        },
        { importEntitled: true },
      );
      expect(await writer.publish(admin, expired)).toEqual({
        outcome: 'refused',
        code: 'ONBOARDING_IMPORT_EXPIRED',
      });
    });

    it('an active grant does not bypass active package validation', async () => {
      const inactivePackage = await fixture(
        {
          importExpiresAt: future(),
          importReviewed: true,
          menuProvenance: 'IMPORTED',
          ...activeGrant(),
        },
        { importEntitled: true },
      );
      await prisma.package.update({
        where: { id: inactivePackage.packageId },
        data: { status: 'ARCHIVED' },
      });
      expect(await writer.publish(admin, inactivePackage)).toEqual({
        outcome: 'refused',
        code: 'PACKAGE_NOT_AVAILABLE',
      });
    });

    it('an active grant does not bypass content validation', async () => {
      const blank = structuredClone(draft);
      blank.menus[0].categories[0].products[0].translations = [
        translation('   '),
      ];
      const row = await fixture(
        {
          importExpiresAt: future(),
          importReviewed: true,
          menuProvenance: 'IMPORTED',
          menuDraft: blank,
          ...activeGrant(),
        },
        { importEntitled: true },
      );
      expect(await writer.publish(admin, row)).toEqual({
        outcome: 'refused',
        code: 'ONBOARDING_MENU_INCOMPLETE',
        problems: ['menus[0].categories[0].products[0].translations'],
      });
    });

    // Production incident: text in a language the restaurant does not use (here the draft's Arabic menu name
    // while Arabic is switched off) used to refuse the whole publication and push the operator to enable it.
    it('publishes only the active languages and never enables another one', async () => {
      const row = await fixture(
        {
          importExpiresAt: future(),
          importReviewed: true,
          menuProvenance: 'IMPORTED',
          ...activeGrant(),
        },
        { importEntitled: true, extraLocale: false },
      );
      expect(await writer.publish(admin, row)).toEqual({
        outcome: 'published',
      });
      const menu = await prisma.menu.findFirstOrThrow({
        where: { restaurantId: row.restaurantId },
        include: { translations: true },
      });
      expect(menu.translations.map(({ locale }) => locale)).toEqual(['en']);
      const locales = await prisma.restaurantLocale.findMany({
        where: { restaurantId: row.restaurantId },
        orderBy: { locale: 'asc' },
        select: { locale: true, isActive: true },
      });
      expect(locales).toEqual([
        { locale: 'ar', isActive: false },
        { locale: 'en', isActive: true },
      ]);
      const [log] = await prisma.platformAuditLog.findMany({
        where: { restaurantId: row.restaurantId, action },
      });
      expect(log.details).toMatchObject({ ignoredLocales: ['ar'] });
    });

    it('recovers an already affected draft without a new import or another attempt', async () => {
      // Representative stored draft: Arabic-only restaurant with additional English size labels.
      const affected: OnboardingMenuDraft = {
        menus: [
          {
            translations: [{ locale: 'ar', name: 'المنيو' }],
            categories: [
              {
                translations: [{ locale: 'ar', name: 'بيتزا' }],
                products: [
                  {
                    translations: [{ locale: 'ar', name: 'مارجريتا' }],
                    price: '100.00',
                    variants: [
                      {
                        translations: [
                          { locale: 'ar', name: 'صغير' },
                          { locale: 'en', name: 'S' },
                        ],
                        price: '100.00',
                      },
                      {
                        translations: [
                          { locale: 'ar', name: 'كبير' },
                          { locale: 'en', name: 'L' },
                        ],
                        price: '150.00',
                      },
                    ],
                    modifierGroups: [],
                  },
                ],
              },
            ],
          },
        ],
      };
      const row = await fixture(
        {
          importExpiresAt: future(),
          importReviewed: true,
          importAttempts: 2,
          menuProvenance: 'IMPORTED',
          menuDraft: affected,
          ...activeGrant(),
        },
        { importEntitled: true, extraLocale: false },
      );
      await prisma.restaurant.update({
        where: { id: row.restaurantId },
        data: { defaultLocale: 'ar' },
      });
      await prisma.restaurantLocale.updateMany({
        where: { restaurantId: row.restaurantId },
        data: { isActive: false },
      });
      await prisma.restaurantLocale.update({
        where: {
          restaurantId_locale: { restaurantId: row.restaurantId, locale: 'ar' },
        },
        data: { isActive: true },
      });
      expect(await writer.publish(admin, row)).toEqual({
        outcome: 'published',
      });
      const variants = await prisma.productVariant.findMany({
        where: { restaurantId: row.restaurantId },
        orderBy: { displayOrder: 'asc' },
        include: { translations: true },
      });
      // Existing Arabic labels are published; inactive English labels remain in the draft.
      expect(
        variants.map((v) => v.translations.map((t) => [t.locale, t.name])),
      ).toEqual([[['ar', 'صغير']], [['ar', 'كبير']]]);
      expect(variants.map((v) => v.price.toString())).toEqual(['100', '150']);
      const after = await prisma.onboardingCase.findUniqueOrThrow({
        where: { id: row.caseId },
      });
      expect(after.importAttempts).toBe(2); // no extraction, no attempt consumed
    });

    it('manual-only drafts publish without any import grant', async () => {
      const manual = await fixture(
        { menuProvenance: 'MANUAL' },
        { importEntitled: false },
      );
      expect(await writer.publish(admin, manual)).toEqual({
        outcome: 'published',
      });
    });
  });

  it('does not attach to or replace an existing menu', async () => {
    const target = await fixture();
    const existing = await prisma.menu.create({
      data: {
        restaurantId: target.restaurantId,
        nameInternal: 'Already exists',
        status: 'ACTIVE',
        displayOrder: 0,
        isPrimary: true,
      },
    });
    expect(await writer.publish(admin, target)).toEqual({
      outcome: 'refused',
      code: 'ONBOARDING_MENU_TARGET_NOT_EMPTY',
    });
    expect(
      await prisma.menu.findMany({
        where: { restaurantId: target.restaurantId },
        select: { id: true, nameInternal: true },
      }),
    ).toEqual([{ id: existing.id, nameInternal: existing.nameInternal }]);
  });

  it('rolls back menu rows, marker and revision when audit fails; then retries successfully', async () => {
    const target = await fixture();
    const record = jest
      .spyOn(audit, 'record')
      .mockRejectedValueOnce(new Error('Test audit unavailable'));
    try {
      await expect(writer.publish(admin, target)).rejects.toThrow(
        'Test audit unavailable',
      );
      expect(
        await prisma.menu.count({
          where: { restaurantId: target.restaurantId },
        }),
      ).toBe(0);
      const row = await prisma.onboardingCase.findUniqueOrThrow({
        where: { id: target.caseId },
      });
      expect(row).toMatchObject({
        revision: 1,
        menuPublishedAt: null,
        status: 'MENU_SETUP',
      });
      expect(await writer.publish(admin, target)).toEqual({
        outcome: 'published',
      });
    } finally {
      record.mockRestore();
    }
  });
});
