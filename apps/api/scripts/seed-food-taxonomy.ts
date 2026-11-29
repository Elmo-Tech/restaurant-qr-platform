/**
 * First milestone: catalog bootstrap and read-only legacy classification plan.
 * Default: offline validation (no DB connection). Explicit dev-only seed.
 * The legacy image backfill is deliberately NOT applied in this milestone.
 */
import path from 'node:path';
import dotenv from 'dotenv';
import { createPrismaPgAdapter } from '../src/database/postgres-connection';
import { PrismaClient } from '../src/generated/prisma/client';
import { FOOD_TAG_CATALOG } from '../src/platform/food-library/food-tag-catalog';
import {
  buildFoodTaxonomyCatalog,
  planLegacyFoodImage,
  type SeedGroup,
} from '../src/platform/food-library/food-taxonomy-catalog';

type Mode = 'offline' | 'seed' | 'plan';
function parseArgs(args: string[]): { mode: Mode; expectedName?: string } {
  const modes = args.filter(
    (arg) => arg === '--apply-seed' || arg === '--plan-existing',
  );
  if (modes.length > 1) throw new Error('Select one mode only.');
  const mode =
    modes[0] === '--apply-seed'
      ? 'seed'
      : modes[0] === '--plan-existing'
        ? 'plan'
        : 'offline';
  let expectedName: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--apply-seed' || arg === '--plan-existing') continue;
    if (
      arg === '--expected-database-name' &&
      !expectedName &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
    ) {
      expectedName = args[++i];
      continue;
    }
    throw new Error('Unsupported or repeated argument: ' + arg);
  }
  if (mode === 'offline' && expectedName)
    throw new Error('No database is needed for offline validation.');
  return { mode, expectedName };
}

/** Local isolated development only; no production bypass in this command. */
function assertIsolatedDevelopmentDatabase(
  connectionString: string,
  expectedName: string | undefined,
  write: boolean,
) {
  if (!expectedName || !/^[a-zA-Z0-9_]+_(dev|test|qa)$/.test(expectedName)) {
    throw new Error(
      'An explicit isolated database name ending in _dev, _test or _qa is required.',
    );
  }
  if (!['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
    throw new Error(
      'NODE_ENV must be development or test. Production is not supported.',
    );
  }
  const url = new URL(connectionString);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    decodeURIComponent(url.pathname.slice(1)) !== expectedName
  ) {
    throw new Error(
      'DATABASE_URL is not the expected local isolated PostgreSQL database.',
    );
  }
  if (write && process.env.WAYTA_FOOD_TAXONOMY_DEV_APPLY !== '1') {
    throw new Error(
      'Set WAYTA_FOOD_TAXONOMY_DEV_APPLY=1 only after verifying the isolated development target.',
    );
  }
}

const labels = ({ code, nameAr, nameEn, nameIt, sortOrder }: SeedGroup) => ({
  code,
  nameAr,
  nameEn,
  nameIt,
  sortOrder,
});

async function seed(prisma: PrismaClient, catalog: SeedGroup[]) {
  // All seed rows are updated atomically. IDs and parent relationships are stable.
  // Re-parenting existing codes needs an explicit migration; never silently move images.
  await prisma.$transaction(
    async (tx) => {
      for (const group of catalog) {
        const data = labels(group);
        const savedGroup = await tx.foodImageGroup.upsert({
          where: { code: group.code },
          create: data,
          update: {
            nameAr: data.nameAr,
            nameEn: data.nameEn,
            nameIt: data.nameIt,
            sortOrder: data.sortOrder,
          },
          select: { id: true },
        });
        for (const category of group.categories) {
          const { code, nameAr, nameEn, nameIt, sortOrder } = category;
          const existing = await tx.foodImageCategory.findUnique({
            where: { code },
            select: { groupId: true },
          });
          if (existing && existing.groupId !== savedGroup.id)
            throw new Error('Category parent changed: ' + code);
          const savedCategory = await tx.foodImageCategory.upsert({
            where: { code },
            create: {
              code,
              nameAr,
              nameEn,
              nameIt,
              sortOrder,
              groupId: savedGroup.id,
            },
            update: { nameAr, nameEn, nameIt, sortOrder },
            select: { id: true },
          });
          for (const subcategory of category.subcategories) {
            const { code, nameAr, nameEn, nameIt, sortOrder } = subcategory;
            const current = await tx.foodImageSubcategory.findUnique({
              where: { code },
              select: { categoryId: true },
            });
            if (current && current.categoryId !== savedCategory.id)
              throw new Error('Subcategory parent changed: ' + code);
            await tx.foodImageSubcategory.upsert({
              where: { code },
              create: {
                code,
                nameAr,
                nameEn,
                nameIt,
                sortOrder,
                categoryId: savedCategory.id,
              },
              update: { nameAr, nameEn, nameIt, sortOrder },
            });
          }
        }
      }
    },
    { timeout: 60_000, isolationLevel: 'Serializable' },
  );
}

async function report(prisma: PrismaClient, catalog: SeedGroup[]) {
  const expectedCategories = new Set(
    catalog.flatMap((g) => g.categories.map((c) => c.code)),
  );
  const expectedSubcategories = new Set(
    catalog.flatMap((g) =>
      g.categories.flatMap((c) => c.subcategories.map((s) => s.code)),
    ),
  );
  const report = await prisma.$transaction(
    async (tx) => {
      // Read-only statements; explicitly enforce read-only at the PostgreSQL session.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const [categories, subcategories, presentationTags] = await Promise.all([
        tx.foodImageCategory.findMany({ select: { code: true } }),
        tx.foodImageSubcategory.findMany({ select: { code: true } }),
        tx.foodTag.findMany({
          where: { code: { in: ['RAW', 'COOKED', 'READY_TO_SERVE'] } },
          select: { code: true },
        }),
      ]);
      const dbCategories = new Set(categories.map((category) => category.code));
      const dbSubcategories = new Set(
        subcategories.map((subcategory) => subcategory.code),
      );
      const dbTags = new Set(presentationTags.map((tag) => tag.code));
      const missingSeedCodes = [
        ...[...expectedCategories].filter((code) => !dbCategories.has(code)),
        ...[...expectedSubcategories].filter(
          (code) => !dbSubcategories.has(code),
        ),
        ...['RAW', 'COOKED', 'READY_TO_SERVE'].filter(
          (code) => !dbTags.has(code),
        ),
      ];
      const rows = [];
      let cursor: string | undefined;
      // Keyset batching: do not fetch image bytes, storage paths or tenant data.
      for (;;) {
        const images = await tx.foodImageAsset.findMany({
          take: 200,
          orderBy: { id: 'asc' },
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: {
            id: true,
            name: true,
            status: true,
            presentation: true,
            taxonomyManaged: true,
            revision: true,
            sectors: true,
            category: { select: { code: true } },
            subcategory: { select: { code: true } },
            tags: { select: { tag: { select: { code: true } } } },
          },
        });
        for (const image of images) {
          const tagCodes = image.tags.map(({ tag }) => tag.code).sort();
          const plan = planLegacyFoodImage({
            presentation: image.taxonomyManaged
              ? 'UNSPECIFIED'
              : image.presentation,
            tagCodes,
            categoryCode: image.category?.code,
            subcategoryCode: image.subcategory?.code,
          });
          rows.push({
            id: image.id,
            name: image.name,
            status: image.status,
            revision: image.revision,
            taxonomyManaged: image.taxonomyManaged,
            legacyPresentation: image.presentation,
            legacySectors: image.sectors,
            tagCodes,
            ...plan,
            // Managed assets have already made the cutover; never re-derive their tags or classification.
            ...(image.taxonomyManaged
              ? {
                  categoryCode: image.category?.code ?? null,
                  subcategoryCode: image.subcategory?.code ?? null,
                  reason: 'EXISTING' as const,
                  addPresentationTag: null,
                  presentationConflict: false,
                }
              : {}),
          });
        }
        if (images.length < 200) break;
        cursor = images[images.length - 1].id;
      }
      return { missingSeedCodes, rows };
    },
    { isolationLevel: 'RepeatableRead', timeout: 60_000 },
  );
  const summary = {
    total: report.rows.length,
    matched: report.rows.filter((row) => row.reason === 'MATCHED').length,
    categoryOnly: report.rows.filter((row) => row.reason === 'CATEGORY_ONLY')
      .length,
    alreadyClassified: report.rows.filter((row) => row.reason === 'EXISTING')
      .length,
    ambiguous: report.rows.filter((row) => row.reason === 'AMBIGUOUS').length,
    noMatch: report.rows.filter((row) => row.reason === 'NO_MATCH').length,
    presentationTagsToAdd: report.rows.filter((row) => row.addPresentationTag)
      .length,
    presentationConflicts: report.rows.filter((row) => row.presentationConflict)
      .length,
  };
  console.log(
    JSON.stringify({ mode: 'READ_ONLY', summary, ...report }, null, 2),
  );
  if (report.missingSeedCodes.length) process.exitCode = 1;
}

async function main() {
  const { mode, expectedName } = parseArgs(process.argv.slice(2));
  const catalog = buildFoodTaxonomyCatalog(FOOD_TAG_CATALOG);
  if (mode === 'offline') {
    const categories = catalog.flatMap((group) => group.categories);
    console.log(
      JSON.stringify({
        mode: 'OFFLINE_DRY_RUN',
        groups: catalog.length,
        categories: categories.length,
        subcategories: categories.flatMap((category) => category.subcategories)
          .length,
      }),
    );
    return;
  }
  // dotenv is deliberately not loaded in the offline mode.
  dotenv.config({
    path: path.resolve(__dirname, '..', '..', '..', '.env'),
    quiet: true,
  });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  assertIsolatedDevelopmentDatabase(
    connectionString,
    expectedName,
    mode === 'seed',
  );
  const prisma = new PrismaClient({
    adapter: createPrismaPgAdapter(connectionString),
  });
  try {
    if (mode === 'seed') {
      await seed(prisma, catalog);
      console.log(
        'APPLIED: taxonomy seeded in the explicitly selected isolated development database. Existing images untouched.',
      );
    } else {
      await report(prisma, catalog);
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Unexpected taxonomy failure.',
  );
  process.exitCode = 1;
});
