/**
 * Production-only reviewed classification operation. No automatic execution,
 * no dotenv, no default mode, no schema/seed/file writes.
 * The separate sandbox CLI keeps its original guard.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { z } from 'zod';
import type { EnvConfig } from '../src/config/env.schema';
import { createPrismaPgAdapter } from '../src/database/postgres-connection';
import { PrismaClient } from '../src/generated/prisma/client';
import { ImageStorageService } from '../src/storage/image-storage.service';
import {
  BackfillRefusal,
  createPlan,
  manifestSchema,
  reconcile,
  type Tx,
} from './migrate-food-taxonomy';

const URL_ENV = 'WAYTA_FOOD_TAXONOMY_PRODUCTION_DATABASE_URL';
const ALLOW_ENV = 'WAYTA_FOOD_TAXONOMY_PRODUCTION_ALLOW';
const CONFIRM = 'WAYTA_PRODUCTION_CLASSIFICATION_ONLY';
const ROOT = '/var/lib/restaurant-qr/uploads';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/);
const targetSchema = z.strictObject({
  database: z.string().regex(/^[a-zA-Z0-9_]{1,63}$/),
  role: z.string().regex(/^[a-zA-Z0-9_]{1,63}$/),
  clusterId: z.string().regex(/^[0-9]{1,20}$/),
  databaseOid: z.string().regex(/^[0-9]{1,10}$/),
  releaseSha: z.string().regex(/^[a-f0-9]{40}$/),
});
const releaseSchema = z.strictObject({
  kind: z.literal('WAYTA_PRODUCTION_TAXONOMY_REVIEW_V1'),
  target: targetSchema,
  databaseBackupRef: ref,
  uploadsBackupRef: ref,
  sourceHashes: z
    .array(z.strictObject({ id: z.string().uuid(), sha256: digest }))
    .max(10000),
  manifest: manifestSchema,
});
type Target = z.infer<typeof targetSchema>;
type Release = z.infer<typeof releaseSchema>;

function refuse(message: string): never {
  throw new BackfillRefusal(message);
}

function parse(args: string[]) {
  const mode = args[0];
  if (!['--plan', '--verify', '--apply-reviewed'].includes(mode))
    refuse('Select explicit --plan, --verify or --apply-reviewed.');
  const allowed = [
    '--expected-database-name',
    '--expected-database-user',
    '--expected-cluster-id',
    '--expected-database-oid',
    '--release-sha',
    '--database-backup-ref',
    '--uploads-backup-ref',
    '--manifest',
    '--manifest-sha256',
    '--confirm-production',
  ];
  const values = new Map<string, string>();
  for (let i = 1; i < args.length; i += 2) {
    const [key, value] = [args[i], args[i + 1]];
    if (
      !allowed.includes(key) ||
      !value ||
      value.startsWith('--') ||
      values.has(key)
    )
      refuse('Invalid, missing or repeated argument.');
    values.set(key, value);
  }
  const target = targetSchema.parse({
    database: values.get('--expected-database-name'),
    role: values.get('--expected-database-user'),
    clusterId: values.get('--expected-cluster-id'),
    databaseOid: values.get('--expected-database-oid'),
    releaseSha: values.get('--release-sha'),
  });
  const databaseBackupRef = ref.parse(values.get('--database-backup-ref'));
  const uploadsBackupRef = ref.parse(values.get('--uploads-backup-ref'));
  if (databaseBackupRef === uploadsBackupRef)
    refuse('Distinct verified DB and uploads backup references are required.');
  const file = values.get('--manifest');
  const hash = values.get('--manifest-sha256');
  const confirm = values.get('--confirm-production');
  const write = mode === '--apply-reviewed';
  if (mode === '--plan' ? file || hash : !file || !hash)
    refuse('Verify/apply require the exact reviewed manifest and SHA-256.');
  if (write ? confirm !== CONFIRM : !!confirm)
    refuse('Production confirmation phrase is required only for apply.');
  if (write && process.env[ALLOW_ENV] !== 'CLASSIFICATION_ONLY')
    refuse('Explicit production classification-only opt-in is missing.');
  return {
    mode,
    target,
    databaseBackupRef,
    uploadsBackupRef,
    file,
    hash,
    write,
  };
}

function checkConnection(raw: string, target: Target) {
  if (process.env.NODE_ENV !== 'production')
    refuse('Production release requires NODE_ENV=production.');
  if (/(_test|_dev|_qa|_staging)$/i.test(target.database))
    refuse('Use the sandbox command for non-production databases.');
  const url = new URL(raw);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.hostname !== 'postgres' ||
    (url.port && url.port !== '5432') ||
    decodeURIComponent(url.pathname.slice(1)) !== target.database ||
    decodeURIComponent(url.username) !== target.role ||
    !url.password ||
    url.hash ||
    [...url.searchParams].some(
      ([key, value]) => key !== 'schema' || value !== 'public',
    ) ||
    url.searchParams.getAll('schema').length > 1
  )
    refuse('Unexpected private production PostgreSQL target.');
  const effective = new Client({ connectionString: raw });
  if (
    effective.host !== 'postgres' ||
    effective.port !== 5432 ||
    effective.database !== target.database ||
    effective.user !== target.role
  )
    refuse('Effective connection target differs from reviewed identity.');
}

async function assertIdentity(tx: Tx, target: Target) {
  const rows = await tx.$queryRaw<
    {
      db: string;
      role: string;
      cluster: string;
      oid: string;
      marker: string | null;
      schema: string;
      timezone: string;
      recovery: boolean;
    }[]
  >`
    SELECT current_database()::text AS db, current_user::text AS "role",
      (pg_control_system()).system_identifier::text AS cluster,
      d.oid::text AS oid, shobj_description(d.oid, 'pg_database') AS marker,
      current_schema()::text AS schema, current_setting('TimeZone') AS timezone,
      pg_is_in_recovery() AS recovery
    FROM pg_database d WHERE d.datname=current_database()
  `;
  const row = rows[0];
  if (
    rows.length !== 1 ||
    row.db !== target.database ||
    row.role !== target.role ||
    row.cluster !== target.clusterId ||
    row.oid !== target.databaseOid ||
    row.marker === 'restaurant-qr-integration-sandbox' ||
    row.schema !== 'public' ||
    row.timezone !== 'UTC' ||
    row.recovery
  )
    refuse('Connected production database identity does not match.');
}

async function sourceHashes(tx: Tx) {
  const rows = await tx.foodImageAsset.findMany({
    orderBy: { id: 'asc' },
    take: 10001,
    select: { id: true, sha256: true },
  });
  if (rows.length > 10000) refuse('Inventory exceeds release review limit.');
  return rows;
}

async function main() {
  const options = parse(process.argv.slice(2));
  const { target, write, databaseBackupRef, uploadsBackupRef } = options;
  const raw = process.env[URL_ENV];
  if (!raw) refuse(URL_ENV + ' is required; no DATABASE_URL fallback.');
  checkConnection(raw, target);
  if (process.env.UPLOAD_LOCAL_DIR !== ROOT || !statSync(ROOT).isDirectory())
    refuse('Expected existing production uploads mount is unavailable.');
  const storage = new ImageStorageService(
    new ConfigService<EnvConfig, true>({ UPLOAD_LOCAL_DIR: ROOT }),
  );
  let approved: Release | undefined;
  if (options.file) {
    if (statSync(options.file).size > 32 * 1024 * 1024)
      refuse('Reviewed manifest is too large.');
    const bytes = readFileSync(options.file);
    if (
      bytes.length > 32 * 1024 * 1024 ||
      createHash('sha256').update(bytes).digest('hex') !== options.hash
    )
      refuse('Reviewed manifest SHA-256 does not match or file is too large.');
    approved = releaseSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (
      !isDeepStrictEqual(approved.target, target) ||
      approved.databaseBackupRef !== databaseBackupRef ||
      approved.uploadsBackupRef !== uploadsBackupRef ||
      approved.manifest.database !== target.database
    )
      refuse('Manifest identity, release SHA or backup references differ.');
  }
  const prisma = new PrismaClient({ adapter: createPrismaPgAdapter(raw) });
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        if (!write) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SET LOCAL row_security = off`;
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '45s'`;
        await assertIdentity(tx, target);
        const hashes = await sourceHashes(tx);
        if (!approved)
          return {
            kind: 'WAYTA_PRODUCTION_TAXONOMY_REVIEW_V1',
            target,
            databaseBackupRef,
            uploadsBackupRef,
            sourceHashes: hashes,
            manifest: await createPlan(tx, target.database),
          };
        const ids = approved.manifest.entries.map((row) => row.id).sort();
        if (
          !isDeepStrictEqual(approved.sourceHashes, hashes) ||
          !isDeepStrictEqual(ids, hashes.map((row) => row.id).sort())
        )
          refuse(
            'Inventory IDs or file hashes changed; regenerate and review.',
          );
        return reconcile(tx, approved.manifest, options.hash!, write, {
          releaseSha: target.releaseSha,
          databaseBackupRef,
          uploadsBackupRef,
          verifyMedia: (image) => storage.verifyImageIntegrity(image),
        });
      },
      {
        isolationLevel: write ? 'Serializable' : 'RepeatableRead',
        timeout: 60000,
      },
    );
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof BackfillRefusal
      ? error.message
      : error instanceof z.ZodError
        ? 'Invalid release manifest or required argument.'
        : 'Production operation refused or outcome uncertain. Inspect audit and verify before any retry.',
  );
  process.exitCode = 1;
});
