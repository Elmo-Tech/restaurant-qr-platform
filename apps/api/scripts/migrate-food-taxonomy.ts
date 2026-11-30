/**
 * Reviewed classification backfill, isolated rehearsal ONLY.
 * No implicit DATABASE_URL / dotenv, no production switch, no media writes.
 * The review manifest defaults every image to DEFER. A reviewer explicitly
 * selects the desired classification and approves the exact manifest bytes.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Client } from 'pg';
import { z } from 'zod';
import { createPrismaPgAdapter } from '../src/database/postgres-connection';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client';
import { FOOD_TAG_CATALOG } from '../src/platform/food-library/food-tag-catalog';
import {
  buildFoodTaxonomyCatalog,
  planLegacyFoodImage,
  type FoodImageClassificationPlan,
} from '../src/platform/food-library/food-taxonomy-catalog';

export class BackfillRefusal extends Error {}

const DB_ENV = 'WAYTA_FOOD_TAXONOMY_MIGRATION_DATABASE_URL';
const APPLY_ENV = 'WAYTA_FOOD_TAXONOMY_BACKFILL_APPLY';
const ROLE = 'restaurant_qr_it';
const MARKER = 'restaurant-qr-integration-sandbox';
const STATE_CODES = ['RAW', 'COOKED', 'READY_TO_SERVE'] as const;
const MAX_BATCH = 100;
const MAX_INVENTORY = 10_000;
const MAX_REVISION = 2_147_483_646;
const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

const uuid = z.string().uuid();
const code = z.string().min(1).max(80);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const targetSchema = z.strictObject({
  categoryCode: code.nullable(),
  subcategoryCode: code.nullable(),
});
const beforeSchema = z.strictObject({
  revision: z.number().int().min(0).max(2_147_483_647),
  updatedAt: z.string().datetime(),
  taxonomyManaged: z.boolean(),
  categoryId: uuid.nullable(),
  subcategoryId: uuid.nullable(),
  categoryCode: code.nullable(),
  subcategoryCode: code.nullable(),
  tagCodes: z.array(code),
  invariantHash: digest,
});
const entrySchema = z.strictObject({
  id: uuid,
  name: z.string().max(160),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
  legacyPresentation: z.enum(['UNSPECIFIED', ...STATE_CODES]),
  legacySectors: z.array(z.string()),
  before: beforeSchema,
  suggestion: z.strictObject({
    categoryCode: code.nullable(),
    subcategoryCode: code.nullable(),
    reason: z.enum([
      'EXISTING',
      'MATCHED',
      'CATEGORY_ONLY',
      'AMBIGUOUS',
      'NO_MATCH',
    ]),
    addPresentationTag: code.nullable(),
    presentationConflict: z.boolean(),
  }),
  blockers: z.array(z.string()),
  decision: z.enum(['DEFER', 'APPLY']),
  target: targetSchema,
});
export const manifestSchema = z.strictObject({
  version: z.literal(1),
  database: z.string(),
  generatedAt: z.string().datetime(),
  reviewedByAdminId: uuid.nullable(),
  summary: z.record(z.string(), z.number().int().nonnegative()),
  entries: z.array(entrySchema).max(MAX_INVENTORY),
});

type Entry = z.infer<typeof entrySchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type Tx = Prisma.TransactionClient;
const include = {
  category: { select: { code: true } },
  subcategory: { select: { code: true } },
  tags: { include: { tag: { select: { code: true } } } },
} as const;
type Image = Prisma.FoodImageAssetGetPayload<{ include: typeof include }>;

function tagCodes(image: Image) {
  return image.tags.map(({ tag }) => tag.code).sort();
}

/** Hash the fields that the migration must NEVER change, including the
 * original tag link IDs/timestamps. Do not export file paths or file hashes. */
function invariantHash(image: Image, addedCode: string | null = null) {
  const originalLinks = image.tags
    .filter(({ tag }) => tag.code !== addedCode)
    .map(({ tagId, tag, createdAt }) => [
      tag.code,
      tagId,
      createdAt.toISOString(),
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return sha256(
    JSON.stringify([
      image.id,
      image.name,
      image.nameAr,
      image.nameEn,
      image.nameIt,
      image.originalFilename,
      image.assetPath,
      image.sha256,
      image.mimeType,
      image.sizeBytes,
      image.status,
      image.presentation,
      [...image.sectors],
      image.reviewedAt?.toISOString() ?? null,
      image.reviewedByAdminId,
      image.publishedAt?.toISOString() ?? null,
      image.createdAt.toISOString(),
      originalLinks,
    ]),
  );
}

function capture(image: Image): Entry['before'] {
  return {
    revision: image.revision,
    updatedAt: image.updatedAt.toISOString(),
    taxonomyManaged: image.taxonomyManaged,
    categoryId: image.categoryId,
    subcategoryId: image.subcategoryId,
    categoryCode: image.category?.code ?? null,
    subcategoryCode: image.subcategory?.code ?? null,
    tagCodes: tagCodes(image),
    invariantHash: invariantHash(image),
  };
}

function blockers(image: Image, suggestion: FoodImageClassificationPlan) {
  if (image.taxonomyManaged) return ['ALREADY_MANAGED'];
  const issues: string[] = [];
  if (suggestion.presentationConflict) issues.push('PRESENTATION_CONFLICT');
  if (
    image.status === 'PUBLISHED' &&
    (!image.reviewedAt || !image.reviewedByAdminId || !image.publishedAt)
  )
    issues.push('MISSING_PUBLISHED_REVIEW');
  const count = image.tags.length + Number(!!suggestion.addPresentationTag);
  if (!count || count > 30) issues.push('TAG_COUNT_INVALID');
  if (image.name.trim().length < 2) issues.push('INVALID_NAME');
  if (image.revision > MAX_REVISION) issues.push('REVISION_LIMIT');
  return issues;
}

function propose(image: Image): Entry {
  const before = capture(image);
  const suggestion = image.taxonomyManaged
    ? {
        categoryCode: before.categoryCode,
        subcategoryCode: before.subcategoryCode,
        reason: 'EXISTING' as const,
        addPresentationTag: null,
        presentationConflict: false,
      }
    : planLegacyFoodImage({
        presentation: image.presentation,
        tagCodes: before.tagCodes,
        categoryCode: before.categoryCode,
        subcategoryCode: before.subcategoryCode,
      });
  return {
    id: image.id,
    name: image.name,
    status: image.status,
    legacyPresentation: image.presentation,
    legacySectors: image.sectors,
    before,
    suggestion,
    blockers: blockers(image, suggestion),
    decision: 'DEFER',
    target: {
      categoryCode: suggestion.categoryCode,
      subcategoryCode: suggestion.subcategoryCode,
    },
  };
}

function assertTarget(raw: string, expected: string) {
  if (
    process.env.NODE_ENV !== 'test' ||
    !/^restaurant_qr_food_[a-z0-9_]+_test$/.test(expected)
  )
    throw new BackfillRefusal(
      'Only an explicitly named food-library integration test database is allowed.',
    );
  const url = new URL(raw);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/' + expected ||
    decodeURIComponent(url.username) !== ROLE ||
    !url.password ||
    url.hash ||
    [...url.searchParams].some(
      ([key, value]) => key !== 'schema' || value !== 'public',
    ) ||
    url.searchParams.getAll('schema').length > 1
  )
    throw new BackfillRefusal('Refusing unexpected migration database URL.');
  const effective = new Client({ connectionString: raw });
  if (
    effective.host !== url.hostname ||
    effective.port !== Number(url.port || 5432) ||
    effective.database !== expected ||
    effective.user !== ROLE
  )
    throw new BackfillRefusal(
      'Effective PostgreSQL target does not match the approved sandbox URL.',
    );
}

async function assertIdentity(tx: Tx, database: string) {
  const rows = await tx.$queryRaw<
    {
      db: string;
      usr: string;
      marker: string | null;
      schema: string;
      timezone: string;
    }[]
  >`
    SELECT current_database()::text AS db, current_user::text AS usr,
      shobj_description(d.oid, 'pg_database') AS marker,
      current_schema()::text AS schema, current_setting('TimeZone') AS timezone
    FROM pg_database d WHERE d.datname = current_database()
  `;
  if (
    !isDeepStrictEqual(rows, [
      {
        db: database,
        usr: ROLE,
        marker: MARKER,
        schema: 'public',
        timezone: 'UTC',
      },
    ])
  )
    throw new BackfillRefusal(
      'Refusing an unmarked or unexpected connected database.',
    );
}

/** Resolve stable codes, validate seed presence and all parent relationships. */
async function taxonomy(tx: Tx) {
  const [groups, categories, subcategories, states] = await Promise.all([
    tx.foodImageGroup.findMany({ select: { id: true, code: true } }),
    tx.foodImageCategory.findMany({
      select: { id: true, code: true, groupId: true },
    }),
    tx.foodImageSubcategory.findMany({
      select: { id: true, code: true, categoryId: true },
    }),
    tx.foodTag.findMany({
      where: { code: { in: [...STATE_CODES] } },
      select: { id: true, code: true },
    }),
  ]);
  const groupMap = new Map(groups.map((row) => [row.code, row]));
  const allCats = new Map(categories.map((row) => [row.code, row]));
  const allSubs = new Map(subcategories.map((row) => [row.code, row]));
  const stateMap = new Map(states.map((row) => [row.code, row.id]));
  const allowedCats = new Map<string, (typeof categories)[number]>();
  const allowedSubs = new Map<string, (typeof subcategories)[number]>();
  for (const group of buildFoodTaxonomyCatalog(FOOD_TAG_CATALOG)) {
    const parent = groupMap.get(group.code);
    if (!parent)
      throw new BackfillRefusal('Missing seeded group: ' + group.code);
    for (const category of group.categories) {
      const saved = allCats.get(category.code);
      if (!saved || saved.groupId !== parent.id)
        throw new BackfillRefusal(
          'Missing or invalid seeded category: ' + category.code,
        );
      allowedCats.set(category.code, saved);
      for (const child of category.subcategories) {
        const sub = allSubs.get(child.code);
        if (!sub || sub.categoryId !== saved.id)
          throw new BackfillRefusal(
            'Missing or invalid seeded subcategory: ' + child.code,
          );
        allowedSubs.set(child.code, sub);
      }
    }
  }
  for (const state of STATE_CODES)
    if (!stateMap.has(state))
      throw new BackfillRefusal('Missing canonical state tag: ' + state);
  return {
    categories: allowedCats,
    subcategories: allowedSubs,
    states: stateMap,
  };
}

export async function createPlan(tx: Tx, database: string): Promise<Manifest> {
  await taxonomy(tx);
  const entries: Entry[] = [];
  let cursor: string | undefined;
  for (;;) {
    const images = await tx.foodImageAsset.findMany({
      take: 200,
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include,
    });
    for (const image of images) entries.push(propose(image));
    if (entries.length > MAX_INVENTORY)
      throw new BackfillRefusal(
        'Inventory exceeds the rehearsal report limit.',
      );
    if (images.length < 200) break;
    cursor = images[images.length - 1].id;
  }
  return {
    version: 1,
    database,
    generatedAt: new Date().toISOString(),
    reviewedByAdminId: null,
    summary: {
      total: entries.length,
      draft: entries.filter((row) => row.status === 'DRAFT').length,
      published: entries.filter((row) => row.status === 'PUBLISHED').length,
      archived: entries.filter((row) => row.status === 'ARCHIVED').length,
      alreadyManaged: entries.filter((row) => row.before.taxonomyManaged)
        .length,
      proposed: entries.filter(
        (row) => !row.blockers.length && !!row.suggestion.categoryCode,
      ).length,
      needsClassification: entries.filter(
        (row) => !row.blockers.length && !row.suggestion.categoryCode,
      ).length,
      blocked: entries.filter(
        (row) => row.blockers.length && !row.before.taxonomyManaged,
      ).length,
      presentationConflicts: entries.filter(
        (row) => row.suggestion.presentationConflict,
      ).length,
    },
    entries,
  };
}

type Resolved = {
  entry: Entry;
  categoryId: string;
  subcategoryId: string | null;
  addCode: string | null;
  addTagId: string | null;
  afterTags: string[];
  alreadyApplied: boolean;
};

function rowError(entry: Entry, message: string): never {
  throw new BackfillRefusal(entry.id + ': ' + message);
}

type ProductionEvidence = {
  releaseSha: string;
  databaseBackupRef: string;
  uploadsBackupRef: string;
  verifyMedia: (image: Image) => Promise<boolean>;
};

export async function reconcile(
  tx: Tx,
  manifest: Manifest,
  manifestSha256: string,
  write: boolean,
  production?: ProductionEvidence,
) {
  if (
    new Set(manifest.entries.map((row) => row.id)).size !==
    manifest.entries.length
  )
    throw new BackfillRefusal('Duplicate image ID in the review manifest.');
  const approved = manifest.entries.filter((row) => row.decision === 'APPLY');
  if (!approved.length || approved.length > MAX_BATCH)
    throw new BackfillRefusal(
      'Explicitly approve 1–100 distinct images per atomic batch.',
    );
  if (!manifest.reviewedByAdminId)
    throw new BackfillRefusal('A reviewing Platform Admin ID is required.');
  const reviewer = await tx.platformAdmin.findUnique({
    where: { id: manifest.reviewedByAdminId },
    select: { id: true, email: true, status: true },
  });
  if (!reviewer || reviewer.status !== 'ACTIVE')
    throw new BackfillRefusal(
      'The recorded reviewer must be an active Platform Admin.',
    );
  const seed = await taxonomy(tx);
  const images = await tx.foodImageAsset.findMany({
    where: { id: { in: approved.map((row) => row.id) } },
    orderBy: { id: 'asc' },
    include,
  });
  const byId = new Map(images.map((row) => [row.id, row]));
  const resolved: Resolved[] = [];

  // Validate EVERY approved entry before writing any of them.
  for (const entry of [...approved].sort((a, b) => a.id.localeCompare(b.id))) {
    const image = byId.get(entry.id);
    if (!image) rowError(entry, 'Image missing; regenerate the plan.');
    const before = entry.before;
    if (before.taxonomyManaged || before.revision > MAX_REVISION)
      rowError(
        entry,
        'Image was already managed or has exhausted its revision.',
      );
    if (new Set(before.tagCodes).size !== before.tagCodes.length)
      rowError(entry, 'Invalid original tag set.');
    if (
      image.name !== entry.name ||
      image.status !== entry.status ||
      image.presentation !== entry.legacyPresentation ||
      !isDeepStrictEqual(image.sectors, entry.legacySectors)
    )
      rowError(entry, 'Image metadata changed; regenerate and re-review.');
    const category = seed.categories.get(entry.target.categoryCode ?? '');
    const child = entry.target.subcategoryCode
      ? seed.subcategories.get(entry.target.subcategoryCode)
      : undefined;
    if (
      !category ||
      (entry.target.subcategoryCode &&
        (!child || child.categoryId !== category.id))
    )
      rowError(
        entry,
        'Approved classification has an invalid category/subcategory.',
      );
    if (
      before.categoryCode &&
      (before.categoryCode !== category.code ||
        before.subcategoryCode !== (child?.code ?? null) ||
        before.categoryId !== category.id ||
        before.subcategoryId !== (child?.id ?? null))
    )
      rowError(
        entry,
        'Existing classification is protected; do not overwrite it in a backfill.',
      );

    // The manifest's suggestions/blockers are informational, NOT authority.
    // Recompute only from original canonical tags and the actual legacy state.
    const original = planLegacyFoodImage({
      presentation: image.presentation,
      tagCodes: before.tagCodes,
      categoryCode: before.categoryCode,
      subcategoryCode: before.subcategoryCode,
    });
    if (original.presentationConflict)
      rowError(
        entry,
        'Conflicting presentation tags require separate human resolution.',
      );
    const addCode = original.addPresentationTag;
    const addTagId = addCode ? seed.states.get(addCode) : null;
    if (addCode && !addTagId)
      rowError(entry, 'Canonical presentation tag missing.');
    const afterTags = [
      ...before.tagCodes,
      ...(addCode ? [addCode] : []),
    ].sort();
    if (
      !afterTags.length ||
      afterTags.length > 30 ||
      image.name.trim().length < 2 ||
      (image.status === 'PUBLISHED' &&
        (!image.reviewedAt || !image.reviewedByAdminId || !image.publishedAt))
    )
      rowError(
        entry,
        'Missing required metadata or original publication audit.',
      );

    // A retry is a no-op only for the exact expected after-state, including
    // original immutable facts and unchanged original tag-link timestamps.
    const alreadyApplied =
      image.taxonomyManaged &&
      image.revision === before.revision + 1 &&
      image.categoryId === category.id &&
      image.subcategoryId === (child?.id ?? null) &&
      isDeepStrictEqual(tagCodes(image), afterTags) &&
      invariantHash(image, addCode) === before.invariantHash;
    if (!alreadyApplied && !isDeepStrictEqual(capture(image), before))
      rowError(
        entry,
        'Stale or altered source snapshot; regenerate and re-review.',
      );
    if (production && !(await production.verifyMedia(image)))
      rowError(entry, 'Stored file is missing or changed; batch refused.');
    resolved.push({
      entry,
      categoryId: category.id,
      subcategoryId: child?.id ?? null,
      addCode,
      addTagId: addTagId ?? null,
      afterTags,
      alreadyApplied,
    });
  }

  const pending = resolved.filter((row) => !row.alreadyApplied);
  if (production && resolved.some((row) => row.alreadyApplied)) {
    // A production replay must prove the exact approved manifest was committed
    // by this operation, not just that another writer produced similar values.
    const evidence = await tx.platformAuditLog.findMany({
      where: {
        action: 'platform.food_images_taxonomy_migrated',
        adminId: reviewer.id,
        details: { path: ['manifestSha256'], equals: manifestSha256 },
      },
      select: { details: true },
    });
    const complete = evidence.some(({ details }) =>
      isDeepStrictEqual(details, {
        manifestSha256,
        count: resolved.length,
        imageIds: resolved.map((row) => row.entry.id),
        rehearsal: false,
        releaseSha: production.releaseSha,
        databaseBackupRef: production.databaseBackupRef,
        uploadsBackupRef: production.uploadsBackupRef,
      }),
    );
    if (pending.length || !complete)
      throw new BackfillRefusal(
        'Production replay has no matching complete audit; stop and reconcile.',
      );
  }
  if (write) {
    for (const row of pending) {
      const result = await tx.foodImageAsset.updateMany({
        where: {
          id: row.entry.id,
          revision: row.entry.before.revision,
          taxonomyManaged: false,
          status: row.entry.status,
        },
        data: {
          categoryId: row.categoryId,
          subcategoryId: row.subcategoryId,
          taxonomyManaged: true,
          revision: { increment: 1 },
        },
      });
      if (result.count !== 1)
        rowError(row.entry, 'Concurrent change; batch rolled back.');
      if (row.addTagId)
        await tx.foodImageTag.create({
          data: { imageId: row.entry.id, tagId: row.addTagId },
        });
      const saved = await tx.foodImageAsset.findUniqueOrThrow({
        where: { id: row.entry.id },
        include,
      });
      if (
        !saved.taxonomyManaged ||
        saved.revision !== row.entry.before.revision + 1 ||
        saved.categoryId !== row.categoryId ||
        saved.subcategoryId !== row.subcategoryId ||
        !isDeepStrictEqual(tagCodes(saved), row.afterTags) ||
        invariantHash(saved, row.addCode) !== row.entry.before.invariantHash
      )
        rowError(row.entry, 'Postcondition failed; batch rolled back.');
    }
    if (pending.length)
      await tx.platformAuditLog.create({
        data: {
          adminId: reviewer.id,
          adminEmail: reviewer.email,
          action: 'platform.food_images_taxonomy_migrated',
          details: {
            manifestSha256,
            count: pending.length,
            imageIds: pending.map((row) => row.entry.id),
            rehearsal: !production,
            ...(production
              ? {
                  releaseSha: production.releaseSha,
                  databaseBackupRef: production.databaseBackupRef,
                  uploadsBackupRef: production.uploadsBackupRef,
                }
              : {}),
          },
        },
      });
  }
  return {
    mode: write
      ? production
        ? 'PRODUCTION_APPLIED'
        : 'SANDBOX_APPLIED'
      : 'READ_ONLY_VERIFY',
    database: manifest.database,
    manifestSha256,
    approved: resolved.length,
    deferred: manifest.entries.length - approved.length,
    ready: write ? 0 : pending.length,
    applied: write ? pending.length : 0,
    alreadyApplied: resolved.length - pending.length,
  };
}

function argsOf(args: string[]) {
  const mode = args[0];
  if (!['--plan', '--verify', '--apply-reviewed'].includes(mode))
    throw new BackfillRefusal(
      'Select --plan, --verify or --apply-reviewed. No default write mode.',
    );
  const values = new Map<string, string>();
  for (let i = 1; i < args.length; i += 2) {
    const [key, value] = [args[i], args[i + 1]];
    if (
      !['--expected-database-name', '--manifest', '--manifest-sha256'].includes(
        key,
      ) ||
      !value ||
      value.startsWith('--') ||
      values.has(key)
    )
      throw new BackfillRefusal(
        'Unsupported, missing or repeated CLI argument.',
      );
    values.set(key, value);
  }
  const database = values.get('--expected-database-name');
  if (!database)
    throw new BackfillRefusal('An explicit database name is required.');
  const file = values.get('--manifest');
  const hash = values.get('--manifest-sha256');
  if (mode === '--plan' ? !!(file || hash) : !file || !hash)
    throw new BackfillRefusal(
      'Verify/apply require the exact reviewed manifest and its SHA-256.',
    );
  return { mode, database, file, hash };
}

async function main() {
  const { mode, database, file, hash } = argsOf(process.argv.slice(2));
  const write = mode === '--apply-reviewed';
  if (write && process.env[APPLY_ENV] !== '1')
    throw new BackfillRefusal(
      'Explicit sandbox backfill apply opt-in is missing.',
    );
  let manifest: Manifest | undefined;
  if (file) {
    const bytes = readFileSync(file);
    if (bytes.length > 32 * 1024 * 1024 || sha256(bytes) !== hash)
      throw new BackfillRefusal(
        'Reviewed manifest SHA-256 does not match, or file is too large.',
      );
    manifest = manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (manifest.database !== database)
      throw new BackfillRefusal('Manifest database does not match the target.');
  }
  const raw = process.env[DB_ENV];
  if (!raw)
    throw new BackfillRefusal(
      DB_ENV + ' is required; DATABASE_URL is never used.',
    );
  assertTarget(raw, database);
  const prisma = new PrismaClient({ adapter: createPrismaPgAdapter(raw) });
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        if (!write) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await assertIdentity(tx, database);
        return manifest
          ? reconcile(tx, manifest, hash!, write)
          : createPlan(tx, database);
      },
      {
        isolationLevel: write ? 'Serializable' : 'RepeatableRead',
        timeout: 60_000,
      },
    );
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module)
  void main().catch((error: unknown) => {
    // Prisma error messages may include raw data. Do not echo a connection URL.
    console.error(
      error instanceof z.ZodError
        ? 'Invalid reviewed manifest schema.'
        : error instanceof BackfillRefusal
          ? error.message
          : 'Backfill refused or rolled back. Inspect the isolated sandbox and regenerate the review.',
    );
    process.exitCode = 1;
  });
