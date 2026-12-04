/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment --
 * supertest exposes `response.body` as `any`; the assertions below read the JSON envelope directly, exactly like the
 * other HTTP e2e specs in this folder. */
import {
  assertSandboxDatabase,
  assertSandboxIdentity,
  assertSandboxUrl,
  SANDBOX_MARKER,
  SANDBOX_URL,
} from './support/sandbox-guard';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { PasswordHasherService } from '../src/auth/password/password-hasher.service';
import { validationExceptionFactory } from '../src/common/http/validation-exception.factory';
import { PrismaService } from '../src/database/prisma.service';

/**
 * Rehearsal of the Onboarding V2 migrations on a database that is at CURRENT MAIN's schema, through the REAL
 * `prisma migrate deploy` path (the production `migrate` one-shot service runs exactly that), not by replaying SQL.
 *
 *   `20261203100000_onboarding_branding_assets`  (sorts BEFORE main's already-applied
 *   `20261203120000_menu_import_image_uploads`, i.e. it is an OUT-OF-ORDER pending migration for a main database)
 *   `20261203130000_onboarding_menu_workspace`
 *
 * Flow (every step is an `it`; they share one randomly named database, so they run in order):
 *   a. build "main": copy every migration directory EXCEPT the two PR migrations into a temp migrations folder and
 *      `prisma migrate deploy` it with a temp Prisma config -> `_prisma_migrations` records exactly main's state;
 *   b. seed pre-existing onboarding cases (all states) + a restaurant/menu/product with image paths, snapshot hashes;
 *   c. `prisma migrate deploy` with this branch's real config / full folder: out-of-order behaviour, recorded rows,
 *      untouched data, new tables / RLS / privileges / enums / indexes / CHECKs / FK cascade, idempotent re-run;
 *   d. boot the real Nest app on the migrated database and read / validate / submit the pre-V2 cases over HTTP;
 *   e. rollback rehearsal: the documented rollback SQL, data still identical, the main application path and the
 *      OLD build's `migrate deploy` still work, and what the leftover `_prisma_migrations` rows do.
 *
 * Isolation: see `support/sandbox-guard.ts`. A fresh `restaurant_qr_*_test` database is created next to the sandbox
 * (the sandbox database itself is never modified) and dropped in `afterAll`'s `finally`. Without
 * TABLE_SESSION_IT_DATABASE_URL the suite is skipped. Every fixture is fake (`@example.test`).
 *
 * Run with `NODE_OPTIONS=--experimental-vm-modules` like the other e2e suites (CI sets it): step (d) boots the real
 * Nest app, whose Prisma query compiler needs it. Steps (a)-(c) and (e) need only the sandbox URL and Prisma's CLI.
 */

const describeSandbox = SANDBOX_URL ? describe : describe.skip;

const API_ROOT = join(__dirname, '..');
const MIGRATIONS = join(API_ROOT, 'prisma', 'migrations');
const SCHEMA = join(API_ROOT, 'prisma', 'schema.prisma');
const BRANDING_DOC = join(
  API_ROOT,
  '..',
  '..',
  'docs',
  '02-technical',
  'ONBOARDING_V2_BRANDING.md',
);
const RUNBOOK = join(
  API_ROOT,
  '..',
  '..',
  'docs',
  '02-technical',
  'ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md',
);
const PRISMA_CLI = require.resolve('prisma/build/index.js');

/** The two migrations this PR adds on top of main (hard-coded exclusion list; everything else IS main). */
const BRANDING = '20261203100000_onboarding_branding_assets';
const MENU_WORKSPACE = '20261203130000_onboarding_menu_workspace';
const PR_MIGRATIONS = [BRANDING, MENU_WORKSPACE];
/** The last migration main already applied in production; BRANDING sorts before it. */
const MAIN_HEAD = '20261203120000_menu_import_image_uploads';

const NEW_TABLES = ['onboarding_case_assets', 'onboarding_case_menu_images'];
const NEW_TYPES = ['onboarding_asset_kind', 'onboarding_asset_status'];
const NEW_OBJECT =
  /onboarding_case_assets|onboarding_case_menu_images|onboarding_asset_(kind|status)/;

/** Rollback SQL for the menu-workspace migration (no enum, nothing else references the table). */
const MENU_WORKSPACE_ROLLBACK = 'DROP TABLE "onboarding_case_menu_images";';

const ADMIN_PASSWORD = 'Platform-Admin-Pw-1';

interface CliResult {
  code: number;
  out: string;
}

type Row = Record<string, unknown>;

describeSandbox(
  'Onboarding V2 migrations on a main-schema database (real prisma migrate deploy)',
  () => {
    const database = `restaurant_qr_onbv2_${randomUUID().replace(/-/g, '')}_test`;
    const databaseUrl = new URL(SANDBOX_URL!);
    databaseUrl.pathname = `/${database}`;
    const url = databaseUrl.toString();
    const platformOrigin =
      process.env.PLATFORM_ORIGIN ?? 'http://localhost:3001';

    const admin = new Client({ connectionString: SANDBOX_URL });
    const db = new Client({ connectionString: url });
    let created = false;
    let adminConnected = false;
    let dbConnected = false;
    let workDir = '';
    let mainConfig = '';
    let mainMigrations: string[] = [];
    let allMigrations: string[] = [];
    let mainTables: string[] = [];

    // Snapshots / state shared between the ordered steps.
    let seeded: Record<string, { id: string } & Row> = {};
    let ids = { restaurant: '', product: '' };
    let before: Snapshot;
    let mainSignature: string[] = [];
    let mainMigrationRows: Row[] = [];

    // ------------------------------------------------------------ helpers

    /** Runs the real Prisma CLI as a child process against the random database ONLY. */
    function prisma(args: string[], config?: string): Promise<CliResult> {
      return new Promise((resolve) => {
        execFile(
          process.execPath,
          [PRISMA_CLI, ...args, ...(config ? ['--config', config] : [])],
          {
            cwd: API_ROOT,
            env: {
              ...process.env,
              DATABASE_URL: url,
              PRISMA_HIDE_UPDATE_MESSAGE: '1',
            },
            timeout: 180_000,
            maxBuffer: 16 * 1024 * 1024,
          },
          (error, stdout, stderr) => {
            const out = `${stdout}${stderr}`;
            const code = error
              ? typeof error.code === 'number'
                ? error.code
                : 1
              : 0;
            // Belt and braces: whatever happened, the CLI must have addressed the random database.
            if (/Datasource "db"/.test(out)) {
              expect(out).toContain(`PostgreSQL database "${database}"`);
            }
            resolve({ code, out });
          },
        );
      });
    }

    const deployMain = () => prisma(['migrate', 'deploy'], mainConfig);
    const deployBranch = () => prisma(['migrate', 'deploy']);
    const statusBranch = () => prisma(['migrate', 'status']);

    const q = async (sql: string, params: unknown[] = []): Promise<Row[]> =>
      (await db.query(sql, params)).rows as Row[];

    /** Runs `fn` in a transaction that is ALWAYS rolled back (probes never leave data behind). */
    async function inTx<T>(fn: () => Promise<T>): Promise<T> {
      await db.query('BEGIN');
      try {
        return await fn();
      } finally {
        await db.query('ROLLBACK');
      }
    }

    async function dbError(
      fn: () => Promise<unknown>,
    ): Promise<{ code?: string; constraint?: string }> {
      try {
        await inTx(fn);
      } catch (error) {
        const e = error as { code?: string; constraint?: string };
        return { code: e.code, constraint: e.constraint };
      }
      return {};
    }

    async function insert(table: string, row: Row, json: string[] = []) {
      const columns = Object.keys(row);
      const placeholders = columns.map((c, i) =>
        json.includes(c) ? `$${i + 1}::jsonb` : `$${i + 1}`,
      );
      const values = columns.map((c) =>
        json.includes(c) && row[c] !== null ? JSON.stringify(row[c]) : row[c],
      );
      await db.query(
        `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders.join(', ')})`,
        values,
      );
    }

    interface Snapshot {
      tables: Record<string, { n: number; hash: string }>;
      rows: Record<string, Record<string, string>>;
    }
    const ROW_TABLES = [
      'onboarding_cases',
      'onboarding_import_usage',
      'restaurants',
      'menus',
      'categories',
      'products',
      'signup_leads',
      'packages',
    ];

    /** A stable content hash of EVERY listed table (whole-row text, order independent) plus per-row hashes. */
    async function snapshot(tables: string[]): Promise<Snapshot> {
      const out: Snapshot = { tables: {}, rows: {} };
      for (const table of tables) {
        const [r] = await q(
          `SELECT count(*)::int AS n,
                encode(sha256(convert_to(coalesce(string_agg(x::text, E'\\n' ORDER BY x::text), ''), 'UTF8')), 'hex') AS hash
           FROM "${table}" x`,
        );
        out.tables[table] = { n: r.n as number, hash: r.hash as string };
      }
      for (const table of ROW_TABLES) {
        out.rows[table] = Object.fromEntries(
          (
            await q(
              `SELECT id::text AS id, md5(x::text) AS h FROM "${table}" x`,
            )
          ).map((r) => [r.id as string, r.h as string]),
        );
      }
      return out;
    }

    /** One pg client runs one query at a time: never `Promise.all` queries on it. */
    async function sequentially<T>(steps: (() => Promise<T>)[]): Promise<T[]> {
      const out: T[] = [];
      for (const step of steps) out.push(await step());
      return out;
    }

    /** Columns, indexes, constraints, enums, RLS flags, ACLs and triggers of the public schema, as sorted lines. */
    async function signature(): Promise<string[]> {
      const lines = (
        await sequentially([
          () =>
            q(`SELECT 'col '||table_name||'.'||column_name||' '||udt_name||' '||is_nullable||' '||coalesce(column_default,'')||' '||coalesce(character_maximum_length::text,'') AS l
             FROM information_schema.columns WHERE table_schema = 'public'`),
          () =>
            q(
              `SELECT 'idx '||tablename||' '||indexdef AS l FROM pg_indexes WHERE schemaname = 'public'`,
            ),
          () =>
            q(`SELECT 'con '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) AS l
             FROM pg_constraint WHERE connamespace = 'public'::regnamespace`),
          () =>
            q(`SELECT 'enum '||t.typname||' '||string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS l
             FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
             JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' GROUP BY t.typname`),
          () =>
            q(`SELECT 'rel '||relname||' rls='||relrowsecurity||' force='||relforcerowsecurity||' acl='||coalesce(relacl::text,'') AS l
             FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')`),
          () =>
            q(
              `SELECT 'trg '||tgrelid::regclass::text||' '||tgname AS l FROM pg_trigger WHERE NOT tgisinternal`,
            ),
        ])
      ).flatMap((rows) => rows.map((r) => r.l as string));
      return lines.sort();
    }

    const withoutNewObjects = (lines: string[]) =>
      lines.filter((line) => !NEW_OBJECT.test(line));

    const publicTables = async () =>
      (
        await q(
          `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
          ORDER BY 1`,
        )
      ).map((r) => r.table_name as string);

    const migrationRows = () =>
      q(
        `SELECT migration_name, checksum, finished_at, rolled_back_at, applied_steps_count, logs, started_at
         FROM _prisma_migrations ORDER BY migration_name`,
      );

    const regclass = async (name: string) =>
      (await q(`SELECT to_regclass($1)::text AS r`, [name]))[0].r as
        string | null;

    // ------------------------------------------------------------ fixtures

    const translation = (locale: 'ar' | 'en', name: string) => ({
      locale,
      name,
    });
    /** A pre-V2 draft: no draft-local `key`s, no `image` references. */
    const menuDraft = (label: string) => ({
      menus: [
        {
          translations: [
            translation('ar', `قائمة ${label}`),
            translation('en', `${label} menu`),
          ],
          categories: [
            {
              translations: [
                translation('ar', 'مشروبات'),
                translation('en', 'Drinks'),
              ],
              products: [
                {
                  translations: [
                    translation('ar', 'قهوة'),
                    translation('en', 'Coffee'),
                  ],
                  price: '45.00',
                  variants: [],
                  modifierGroups: [],
                },
              ],
            },
          ],
        },
      ],
    });
    const details = (name: string, email: string) => ({
      restaurant: {
        name,
        businessType: 'CAFE',
        branchName: 'Main',
        countryCode: 'EG',
        currencyCode: 'EGP',
        timezone: 'Africa/Cairo',
        defaultLocale: 'ar',
        additionalLocales: ['en'],
        websiteUrl: 'https://example.test',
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

    async function seedRestaurant(name: string, extra: Row = {}) {
      const id = randomUUID();
      await insert('restaurants', {
        id,
        public_id: `onbv2-${randomUUID()}`,
        name,
        status: 'ACTIVE',
        default_locale: 'en',
        currency_code: 'EGP',
        updated_at: new Date('2026-11-01T10:00:00Z'),
        ...extra,
      });
      await insert('restaurant_locales', {
        id: randomUUID(),
        restaurant_id: id,
        locale: 'en',
        is_active: true,
      });
      return id;
    }

    async function seedMain(): Promise<void> {
      const package1 = randomUUID();
      await insert('packages', {
        id: package1,
        name_ar: 'باقة',
        name_ar_normalized: 'باقة',
        name_en: 'Onboarding V2 Rehearsal Package',
        name_en_normalized: 'onboarding v2 rehearsal package',
        status: 'ACTIVE',
        updated_at: new Date('2026-11-01T10:00:00Z'),
      });
      const lead = randomUUID();
      await insert('signup_leads', {
        id: lead,
        kind: 'TRIAL',
        name: 'Lead Person',
        email: 'lead@example.test',
        phone: '+201000000077',
        restaurant_name: 'Lead Bistro',
        locale: 'en',
        updated_at: new Date('2026-11-02T10:00:00Z'),
      });

      // An existing, published restaurant with a menu, a category, a product and image paths.
      const restaurant = await seedRestaurant('Existing Bistro', {
        package_id: package1,
        logo_asset_path: `/media/${randomUUID()}.png`,
        cover_asset_path: `/media/${randomUUID()}.jpg`,
      });
      const branchId = randomUUID();
      await insert('branches', {
        id: branchId,
        public_id: `onbv2-branch-${randomUUID()}`,
        restaurant_id: restaurant,
        name: 'Main',
        status: 'ACTIVE',
        timezone: 'Africa/Cairo',
        updated_at: new Date('2026-11-01T10:00:00Z'),
      });
      const menuId = randomUUID();
      await insert('menus', {
        id: menuId,
        restaurant_id: restaurant,
        name_internal: 'Main menu',
        status: 'ACTIVE',
        display_order: 0,
        is_primary: true,
        updated_at: new Date('2026-11-01T10:00:00Z'),
      });
      await insert('menu_translations', {
        id: randomUUID(),
        menu_id: menuId,
        locale: 'en',
        name: 'Main menu',
      });
      const categoryId = randomUUID();
      await insert('categories', {
        id: categoryId,
        restaurant_id: restaurant,
        menu_id: menuId,
        status: 'ACTIVE',
        display_order: 0,
        image_asset_path: `/media/${randomUUID()}.webp`,
        updated_at: new Date('2026-11-01T10:00:00Z'),
      });
      await insert('category_translations', {
        id: randomUUID(),
        category_id: categoryId,
        locale: 'en',
        name: 'Drinks',
      });
      const productId = randomUUID();
      await insert('products', {
        id: productId,
        public_id: `onbv2-product-${randomUUID()}`,
        restaurant_id: restaurant,
        category_id: categoryId,
        status: 'ACTIVE',
        availability: 'AVAILABLE',
        base_price: '45.00',
        primary_image_asset_path: `/media/${randomUUID()}.jpg`,
        display_order: 0,
        allow_customer_notes: true,
        featured: false,
        updated_at: new Date('2026-11-01T10:00:00Z'),
      });
      await insert('product_translations', {
        id: randomUUID(),
        product_id: productId,
        locale: 'en',
        name: 'Coffee',
        description: 'Fresh',
      });
      // A tenant created by a FAILED case before the menu was published, and a demo restaurant.
      const halfBuilt = await seedRestaurant('Half Built Cafe');
      const demo = await seedRestaurant('Demo Cafe', {
        is_demo: true,
        demo_expires_at: new Date('2099-01-01T00:00:00Z'),
        demo_label: 'Demo',
        demo_kind: 'cafe',
      });
      ids = { restaurant, product: productId };

      const at = new Date('2026-11-20T09:00:00Z');
      const base = {
        status: 'DRAFT',
        mode: 'REAL',
        revision: 1,
        details: {},
        mode_config: {},
        completed_steps: [],
        created_at: at,
        updated_at: at,
      };
      const json = ['details', 'mode_config', 'menu_draft', 'demo_history'];
      const grant = randomUUID();
      const plans: Record<string, Row> = {
        // DRAFT with a half-filled customer step and a partial menu draft.
        draftPartial: {
          revision: 3,
          details: { restaurant: { name: 'Partial Cafe' } },
          restaurant_name: 'Partial Cafe',
          mode_config: {},
          menu_draft: {
            menus: [
              {
                translations: [translation('en', 'Brunch')],
                categories: [],
              },
            ],
          },
          menu_provenance: 'LEGACY',
        },
        // DRAFT that is complete enough to be submitted for review.
        draftComplete: {
          revision: 4,
          details: details('Complete Cafe', 'complete@example.test'),
          restaurant_name: 'Complete Cafe',
          owner_email: 'complete@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          completed_steps: ['customer', 'mode'],
          menu_draft: menuDraft('Complete'),
          menu_provenance: 'MANUAL',
        },
        readyForReview: {
          status: 'READY_FOR_REVIEW',
          revision: 6,
          details: details('Review Cafe', 'review@example.test'),
          restaurant_name: 'Review Cafe',
          owner_email: 'review@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          completed_steps: ['customer', 'mode', 'menu'],
          menu_draft: menuDraft('Review'),
        },
        // REAL case with an imported menu draft, a reviewed import and an issued grant (+ usage rows below).
        realImport: {
          status: 'DRAFT',
          revision: 8,
          details: details('Import Cafe', 'import@example.test'),
          restaurant_name: 'Import Cafe',
          owner_email: 'import@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          completed_steps: ['customer', 'mode'],
          menu_draft: menuDraft('Import'),
          menu_provenance: 'IMPORTED',
          import_expires_at: new Date('2099-01-01T00:00:00Z'),
          import_reviewed: true,
          import_attempts: 1,
          import_grant_id: grant,
          import_grant_issued_at: new Date('2026-11-19T09:00:00Z'),
          import_draft_grant_id: grant,
          import_grant_expires_at: new Date('2099-01-01T00:00:00Z'),
        },
        demo: {
          mode: 'DEMO',
          details: details('Demo Draft', 'demo-draft@example.test'),
          restaurant_name: 'Demo Draft',
          owner_email: 'demo-draft@example.test',
          mode_config: { demoKind: 'cafe', demoHours: 24 },
          completed_steps: ['customer', 'mode'],
        },
        demoReady: {
          status: 'READY',
          mode: 'DEMO',
          revision: 5,
          details: details('Demo Cafe', 'demo-ready@example.test'),
          restaurant_name: 'Demo Cafe',
          owner_email: 'demo-ready@example.test',
          mode_config: { demoKind: 'cafe', demoHours: 24 },
          demo_id: demo,
          completed_steps: ['customer', 'mode'],
        },
        trialWithLead: {
          mode: 'TRIAL',
          revision: 2,
          details: details('Trial Cafe', 'trial@example.test'),
          restaurant_name: 'Trial Cafe',
          owner_email: 'trial@example.test',
          mode_config: { trialDays: 14 },
          lead_id: lead,
          completed_steps: ['customer', 'mode'],
        },
        provisioning: {
          status: 'PROVISIONING',
          revision: 9,
          details: details('Provisioning Cafe', 'prov@example.test'),
          restaurant_name: 'Provisioning Cafe',
          owner_email: 'prov@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          provisioning_key: randomUUID(),
          completed_steps: ['customer', 'mode', 'menu'],
          menu_draft: menuDraft('Provisioning'),
        },
        failed: {
          status: 'FAILED',
          revision: 10,
          details: details('Failed Cafe', 'failed@example.test'),
          restaurant_name: 'Failed Cafe',
          owner_email: 'failed@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          provisioning_key: randomUUID(),
          last_error_code: 'RESTAURANT_CREATE_FAILED',
          completed_steps: ['customer', 'mode', 'menu'],
          menu_draft: menuDraft('Failed'),
        },
        // FAILED after the tenant was created and before the menu was published (menu recoverable).
        failedRecoverable: {
          status: 'FAILED',
          revision: 11,
          details: details('Half Built Cafe', 'half@example.test'),
          restaurant_name: 'Half Built Cafe',
          owner_email: 'half@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          restaurant_id: halfBuilt,
          restaurant_provisioned_at: new Date('2026-11-21T09:00:00Z'),
          provisioning_key: randomUUID(),
          last_error_code: 'MENU_PUBLISH_FAILED',
          completed_steps: ['customer', 'mode', 'menu'],
          menu_draft: menuDraft('Half built'),
        },
        cancelled: {
          status: 'CANCELLED',
          revision: 7,
          details: details('Cancelled Cafe', 'cancelled@example.test'),
          restaurant_name: 'Cancelled Cafe',
          owner_email: 'cancelled@example.test',
          cancelled_at: new Date('2026-11-22T09:00:00Z'),
          archived_at: new Date('2026-11-23T09:00:00Z'),
        },
        // DELIVERED, referencing the real, published restaurant above.
        delivered: {
          status: 'DELIVERED',
          revision: 14,
          details: details('Existing Bistro', 'bistro@example.test'),
          restaurant_name: 'Existing Bistro',
          owner_email: 'bistro@example.test',
          mode_config: { packageId: package1 },
          package_id: package1,
          restaurant_id: restaurant,
          restaurant_provisioned_at: new Date('2026-11-10T09:00:00Z'),
          provisioning_key: randomUUID(),
          menu_published_at: new Date('2026-11-10T10:00:00Z'),
          delivered_at: new Date('2026-11-11T09:00:00Z'),
          completed_steps: ['customer', 'mode', 'menu'],
        },
      };
      seeded = {};
      for (const [label, plan] of Object.entries(plans)) {
        const id = randomUUID();
        const row: Row = { id, ...base, ...plan };
        await insert('onboarding_cases', row, json);
        seeded[label] = { id, ...row };
      }
      for (const [i, finished] of [true, true, false].entries()) {
        await insert('onboarding_import_usage', {
          id: randomUUID(),
          operator_id: randomUUID(),
          started_at: new Date(`2026-11-2${i}T09:00:00Z`),
          lease_until: new Date(`2026-11-2${i}T09:10:00Z`),
          finished_at: finished ? new Date(`2026-11-2${i}T09:05:00Z`) : null,
        });
      }
    }

    // ------------------------------------------------------------ lifecycle

    beforeAll(async () => {
      // Live identity of the sandbox on a raw connection (no Prisma, no app): only then is anything created.
      await assertSandboxDatabase(SANDBOX_URL);
      assertSandboxUrl(url);
      await admin.connect();
      adminConnected = true;
      // A fresh, randomly named database: nothing existing (the sandbox included) is modified.
      await admin.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
      created = true;
      // The marker lets the same live-identity guard the other suites use verify THIS database before the app boots.
      await admin.query(
        `COMMENT ON DATABASE "${database}" IS '${SANDBOX_MARKER}'`,
      );
      await db.connect();
      dbConnected = true;
      const [identity] = await q(
        'SELECT current_database() AS db, current_user AS usr',
      );
      expect(identity).toEqual({ db: database, usr: 'restaurant_qr_it' });

      allMigrations = readdirSync(MIGRATIONS, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      mainMigrations = allMigrations.filter(
        (name) => !PR_MIGRATIONS.includes(name),
      );
      workDir = mkdtempSync(join(tmpdir(), 'onb-v2-migration-'));
      const mainFolder = join(workDir, 'main-migrations');
      for (const name of mainMigrations)
        cpSync(join(MIGRATIONS, name), join(mainFolder, name), {
          recursive: true,
        });
      cpSync(
        join(MIGRATIONS, 'migration_lock.toml'),
        join(mainFolder, 'migration_lock.toml'),
      );
      // Prisma 7 config for the "main" folder (plain object: no package import needed outside the repo).
      mainConfig = join(workDir, 'prisma.main.config.mjs');
      writeFileSync(
        mainConfig,
        `export default {
  schema: ${JSON.stringify(SCHEMA)},
  migrations: { path: ${JSON.stringify(mainFolder)} },
  datasource: { url: process.env.DATABASE_URL },
};
`,
      );
    }, 120_000);

    afterAll(async () => {
      try {
        if (dbConnected) await db.end().catch(() => undefined);
        if (created) {
          // WITH (FORCE) also drops any connection a failed step left open.
          await admin.query(
            `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`,
          );
        }
      } finally {
        if (adminConnected) await admin.end().catch(() => undefined);
        if (workDir) rmSync(workDir, { recursive: true, force: true });
      }
    }, 120_000);

    // ------------------------------------------------------------ (a) main

    it('(a) builds the exact main schema with the real migration engine', async () => {
      // The scenario only exists because the first PR migration sorts before main's head.
      expect(allMigrations).toEqual(expect.arrayContaining(PR_MIGRATIONS));
      expect(mainMigrations).toContain(MAIN_HEAD);
      expect(BRANDING < MAIN_HEAD).toBe(true);
      expect(MENU_WORKSPACE > MAIN_HEAD).toBe(true);
      expect(mainMigrations).toHaveLength(allMigrations.length - 2);

      const deployed = await deployMain();
      expect(deployed.out).toContain(
        `${mainMigrations.length} migrations found in prisma/migrations`,
      );
      expect(deployed.out).toContain(
        'All migrations have been successfully applied.',
      );
      expect(deployed.code).toBe(0);

      const rows = await migrationRows();
      expect(rows.map((r) => r.migration_name)).toEqual(mainMigrations);
      for (const row of rows) {
        expect(row.finished_at).not.toBeNull();
        expect(row.rolled_back_at).toBeNull();
        expect(row.applied_steps_count).toBe(1);
      }
      mainMigrationRows = rows;
      for (const table of NEW_TABLES) expect(await regclass(table)).toBeNull();
      mainTables = await publicTables();
      expect(mainTables).toEqual(
        expect.arrayContaining(['onboarding_cases', 'onboarding_import_usage']),
      );
      mainSignature = await signature();

      // `migrate status` of the branch against main's database sees both as plain pending migrations.
      const status = await statusBranch();
      expect(status.code).toBe(1);
      expect(status.out).toContain(
        'Following migrations have not yet been applied:',
      );
      expect(status.out).toContain(BRANDING);
      expect(status.out).toContain(MENU_WORKSPACE);
    }, 240_000);

    // ------------------------------------------------------------ (b) seed

    it('(b) seeds realistic pre-existing data and snapshots it', async () => {
      await seedMain();
      before = await snapshot(mainTables);
      expect(before.tables.onboarding_cases.n).toBe(Object.keys(seeded).length);
      expect(before.tables.onboarding_import_usage.n).toBe(3);
      expect(before.tables.restaurants.n).toBe(3);
      expect(before.tables.products.n).toBe(1);
      expect(
        new Set(
          (await q('SELECT status FROM onboarding_cases')).map((r) => r.status),
        ),
      ).toEqual(
        new Set([
          'DRAFT',
          'READY_FOR_REVIEW',
          'READY',
          'PROVISIONING',
          'FAILED',
          'CANCELLED',
          'DELIVERED',
        ]),
      );
    });

    // ------------------------------------------------------------ (c) migrate

    it('(c1) `prisma migrate deploy` applies the out-of-order migrations without an error', async () => {
      const deployed = await deployBranch();
      // THE KEY FINDING: Prisma 7 `migrate deploy` does not refuse a pending migration that sorts before an
      // already-applied one; it applies it. (`migrate dev` is the command that detects history divergence.)
      expect(deployed.out).toContain(
        `${allMigrations.length} migrations found in prisma/migrations`,
      );
      expect(deployed.out).toContain(`Applying migration \`${BRANDING}\``);
      expect(deployed.out).toContain(
        `Applying migration \`${MENU_WORKSPACE}\``,
      );
      expect(deployed.out).toContain(
        'All migrations have been successfully applied.',
      );
      expect(deployed.out).not.toMatch(/error|P30\d\d|out of order|reorder/i);
      expect(deployed.code).toBe(0);
      expect(deployed.out.indexOf(BRANDING)).toBeLessThan(
        deployed.out.indexOf(MENU_WORKSPACE),
      );
    }, 240_000);

    it("(c2) records both migrations as finished and leaves main's history rows untouched", async () => {
      const rows = await migrationRows();
      expect(rows.map((r) => r.migration_name)).toEqual(allMigrations);
      for (const name of PR_MIGRATIONS) {
        const row = rows.find((r) => r.migration_name === name)!;
        expect(row.finished_at).not.toBeNull();
        expect(row.rolled_back_at).toBeNull();
        expect(row.applied_steps_count).toBe(1);
        expect(row.logs).toBeNull();
        expect(row.checksum).toBe(
          createHash('sha256')
            .update(readFileSync(join(MIGRATIONS, name, 'migration.sql')))
            .digest('hex'),
        );
      }
      // Main's rows are byte-identical (name, checksum, timestamps, steps, logs).
      expect(
        rows.filter((r) => !PR_MIGRATIONS.includes(r.migration_name as string)),
      ).toEqual(mainMigrationRows);
      // Applied AFTER main's head even though BRANDING sorts before it: history is by application time.
      const startedAt = (name: string) =>
        (
          rows.find((r) => r.migration_name === name)!.started_at as Date
        ).getTime();
      expect(startedAt(BRANDING)).toBeGreaterThan(startedAt(MAIN_HEAD));
      expect(startedAt(MENU_WORKSPACE)).toBeGreaterThanOrEqual(
        startedAt(BRANDING),
      );
    });

    it('(c3) changes no pre-existing table, row or object (hash + schema signature equal)', async () => {
      const after = await snapshot(mainTables);
      expect(after.tables).toEqual(before.tables);
      expect(after.rows).toEqual(before.rows);
      // Pre-existing tables keep identical columns, indexes, constraints, enums, RLS flags, ACLs and triggers.
      expect(withoutNewObjects(await signature())).toEqual(mainSignature);
      // The only additions are the two tables and the two enums.
      expect(
        (await publicTables()).filter((t) => !mainTables.includes(t)),
      ).toEqual([...NEW_TABLES].sort());
      expect(
        (
          await q(
            `SELECT t.typname FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY t.typname ORDER BY 1`,
          )
        )
          .map((r) => r.typname as string)
          .filter((n) => NEW_OBJECT.test(n)),
      ).toEqual([...NEW_TYPES].sort());
      for (const table of NEW_TABLES)
        expect(
          (await q(`SELECT count(*)::int AS n FROM "${table}"`))[0].n,
        ).toBe(0);
    });

    it('(c4) both new tables have RLS enabled and no PUBLIC / anon / authenticated privilege', async () => {
      const [reference] = await q(
        `SELECT relacl::text AS acl FROM pg_class WHERE oid = 'public.onboarding_cases'::regclass`,
      );
      for (const table of NEW_TABLES) {
        const [rel] = await q(
          `SELECT relrowsecurity, relacl::text AS acl FROM pg_class WHERE oid = $1::regclass`,
          [`public.${table}`],
        );
        expect(rel.relrowsecurity).toBe(true);
        // Same ACL as `onboarding_cases` (owner only): `REVOKE ALL ... FROM PUBLIC` materialised the ACL.
        expect(rel.acl).not.toBeNull();
        expect(rel.acl).toBe(reference.acl);
        const grantees = await q(
          `SELECT DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee
           FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = $1::regclass`,
          [`public.${table}`],
        );
        expect(grantees.map((g) => g.grantee)).toEqual(['restaurant_qr_it']);
        // Supabase-style roles, when the cluster has them.
        for (const role of (
          await q(
            `SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`,
          )
        ).map((r) => r.rolname as string)) {
          for (const privilege of [
            'SELECT',
            'INSERT',
            'UPDATE',
            'DELETE',
            'TRUNCATE',
            'REFERENCES',
            'TRIGGER',
          ]) {
            const [has] = await q(
              `SELECT has_table_privilege($1, $2, $3) AS ok`,
              [role, `public.${table}`, privilege],
            );
            expect({ table, role, privilege, ok: has.ok }).toEqual({
              table,
              role,
              privilege,
              ok: false,
            });
          }
        }
      }
    });

    it('(c5) enums, indexes, FKs and CHECK constraints exist as documented', async () => {
      const enums = async (type: string) =>
        (
          await q(
            `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
            [type],
          )
        ).map((r) => r.enumlabel);
      expect(await enums('onboarding_asset_kind')).toEqual(['LOGO', 'COVER']);
      expect(await enums('onboarding_asset_status')).toEqual([
        'STAGED',
        'ATTACHED',
        'DISCARDED',
      ]);

      const indexes = Object.fromEntries(
        (
          await q(
            `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = ANY($1)`,
            [NEW_TABLES],
          )
        ).map((r) => [r.indexname as string, r.indexdef as string]),
      );
      expect(Object.keys(indexes).sort()).toEqual(
        [
          'onboarding_case_assets_pkey',
          'onboarding_case_assets_active_key',
          'onboarding_case_assets_case_id_idx',
          'onboarding_case_assets_status_expires_at_idx',
          'onboarding_case_assets_cleanup_idx',
          'onboarding_case_menu_images_pkey',
          'onboarding_case_menu_images_case_id_idx',
          'onboarding_case_menu_images_expires_at_idx',
        ].sort(),
      );
      expect(indexes.onboarding_case_assets_active_key).toMatch(
        /CREATE UNIQUE INDEX .*\(case_id, kind\)/,
      );
      expect(indexes.onboarding_case_assets_active_key).toMatch(
        /WHERE \(status = ANY \(ARRAY\['STAGED'::onboarding_asset_status, 'ATTACHED'::onboarding_asset_status\]\)\)/,
      );
      expect(indexes.onboarding_case_assets_cleanup_idx).toMatch(
        /WHERE \(files_cleaned_at IS NULL\)/,
      );

      const fks = Object.fromEntries(
        (
          await q(
            `SELECT conname, confrelid::regclass::text AS ref, confdeltype AS del
             FROM pg_constraint WHERE contype = 'f' AND conrelid = ANY($1::regclass[])`,
            [NEW_TABLES.map((t) => `public.${t}`)],
          )
        ).map((r) => [
          r.conname as string,
          `${String(r.ref)}:${String(r.del)}`,
        ]),
      );
      expect(fks).toEqual({
        onboarding_case_assets_case_id_fkey: 'onboarding_cases:c',
        onboarding_case_assets_staged_by_admin_id_fkey: 'platform_admins:n',
        onboarding_case_assets_attached_restaurant_id_fkey: 'restaurants:n',
        onboarding_case_menu_images_case_id_fkey: 'onboarding_cases:c',
      });

      const checks = (
        await q(
          `SELECT conname FROM pg_constraint WHERE contype = 'c' AND conrelid = ANY($1::regclass[]) ORDER BY 1`,
          [NEW_TABLES.map((t) => `public.${t}`)],
        )
      ).map((r) => r.conname);
      expect(checks).toEqual(
        [
          'onboarding_case_assets_content_type_check',
          'onboarding_case_assets_size_check',
          'onboarding_case_assets_dimensions_check',
          'onboarding_case_assets_sha256_check',
          'onboarding_case_assets_expiry_check',
          'onboarding_case_assets_state_check',
          'onboarding_case_menu_images_mime_check',
          'onboarding_case_menu_images_size_check',
          'onboarding_case_menu_images_dimensions_check',
          'onboarding_case_menu_images_sha256_check',
        ].sort(),
      );
    });

    it('(c6) CHECKs reject inconsistent rows, the partial unique index and FK cascade behave (all rolled back)', async () => {
      const caseId = seeded.draftComplete.id;
      const sha = 'a'.repeat(64);
      const stagedAt = new Date('2026-12-01T10:00:00Z');
      const asset = (over: Row = {}): Row => ({
        id: randomUUID(),
        case_id: caseId,
        kind: 'LOGO',
        status: 'STAGED',
        content_type: 'image/png',
        size_bytes: 1000,
        width: 200,
        height: 200,
        sha256: sha,
        staged_at: stagedAt,
        expires_at: new Date('2026-12-02T10:00:00Z'),
        updated_at: stagedAt,
        ...over,
      });
      const attached = { status: 'ATTACHED', attached_at: stagedAt };
      const discarded = {
        status: 'DISCARDED',
        discarded_at: stagedAt,
        discard_reason: 'REPLACED',
      };
      const reject = async (table: string, row: Row, constraint: string) =>
        expect({
          row: Object.keys(row),
          ...(await dbError(() => insert(table, row))),
        }).toEqual({
          row: Object.keys(row),
          code: '23514',
          constraint,
        });

      // Lifecycle columns must agree with the status.
      await reject(
        'onboarding_case_assets',
        asset({ attached_at: stagedAt }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ discard_reason: 'REPLACED' }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ files_cleaned_at: stagedAt }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ status: 'ATTACHED' }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ ...attached, discarded_at: stagedAt }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ status: 'DISCARDED', discard_reason: 'REPLACED' }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ status: 'DISCARDED', discarded_at: stagedAt }),
        'onboarding_case_assets_state_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ ...discarded, attached_at: stagedAt }),
        'onboarding_case_assets_state_check',
      );
      // Value bounds.
      await reject(
        'onboarding_case_assets',
        asset({ content_type: 'image/svg+xml' }),
        'onboarding_case_assets_content_type_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ size_bytes: 0 }),
        'onboarding_case_assets_size_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ size_bytes: 5242881 }),
        'onboarding_case_assets_size_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ width: 0 }),
        'onboarding_case_assets_dimensions_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ height: 6001 }),
        'onboarding_case_assets_dimensions_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ sha256: 'A'.repeat(64) }),
        'onboarding_case_assets_sha256_check',
      );
      await reject(
        'onboarding_case_assets',
        asset({ expires_at: stagedAt }),
        'onboarding_case_assets_expiry_check',
      );
      const image = (over: Row = {}): Row => ({
        id: randomUUID(),
        case_id: caseId,
        mime_type: 'image/webp',
        size_bytes: 1000,
        width: 10,
        height: 10,
        sha256: sha,
        expires_at: new Date('2099-01-01T00:00:00Z'),
        ...over,
      });
      await reject(
        'onboarding_case_menu_images',
        image({ mime_type: 'image/gif' }),
        'onboarding_case_menu_images_mime_check',
      );
      await reject(
        'onboarding_case_menu_images',
        image({ size_bytes: 0 }),
        'onboarding_case_menu_images_size_check',
      );
      await reject(
        'onboarding_case_menu_images',
        image({ size_bytes: 5242881 }),
        'onboarding_case_menu_images_size_check',
      );
      await reject(
        'onboarding_case_menu_images',
        image({ width: 0 }),
        'onboarding_case_menu_images_dimensions_check',
      );
      await reject(
        'onboarding_case_menu_images',
        image({ sha256: 'xyz' }),
        'onboarding_case_menu_images_sha256_check',
      );

      // Foreign keys reject an unknown case.
      expect(
        await dbError(() =>
          insert('onboarding_case_assets', asset({ case_id: randomUUID() })),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'onboarding_case_assets_case_id_fkey',
      });
      expect(
        await dbError(() =>
          insert(
            'onboarding_case_menu_images',
            image({ case_id: randomUUID() }),
          ),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'onboarding_case_menu_images_case_id_fkey',
      });

      // One ACTIVE (STAGED / ATTACHED) asset per case + kind.
      const duplicate = (second: Row) =>
        dbError(async () => {
          await insert('onboarding_case_assets', asset());
          await insert('onboarding_case_assets', second);
        });
      const unique = {
        code: '23505',
        constraint: 'onboarding_case_assets_active_key',
      };
      expect(await duplicate(asset())).toEqual(unique);
      expect(await duplicate(asset(attached))).toEqual(unique);
      // ... but other kinds and DISCARDED history rows coexist, and a replacement is discard + stage.
      expect(
        await dbError(async () => {
          await insert('onboarding_case_assets', asset());
          await insert('onboarding_case_assets', asset({ kind: 'COVER' }));
          await insert('onboarding_case_assets', asset(discarded));
          await insert('onboarding_case_assets', asset(discarded));
        }),
      ).toEqual({});
      expect(
        await dbError(async () => {
          const first = asset();
          await insert('onboarding_case_assets', first);
          await db.query(
            `UPDATE onboarding_case_assets SET status = 'DISCARDED', discarded_at = now(), discard_reason = 'REPLACED' WHERE id = $1`,
            [first.id],
          );
          await insert('onboarding_case_assets', asset());
        }),
      ).toEqual({});

      // ON DELETE CASCADE from onboarding_cases; SET NULL from admins / restaurants. (A throw-away case and admin.)
      const outcome = await inTx(async () => {
        const throwaway = randomUUID();
        await insert('onboarding_cases', {
          id: throwaway,
          mode: 'REAL',
          details: JSON.stringify({}),
          updated_at: stagedAt,
        });
        const adminId = randomUUID();
        await insert('platform_admins', {
          id: adminId,
          email: 'cascade@example.test',
          email_normalized: 'cascade@example.test',
          password_hash: 'x',
          display_name: 'Cascade',
          status: 'ACTIVE',
          updated_at: stagedAt,
        });
        const restaurantId = await seedRestaurant('Cascade Cafe');
        const a = asset({
          case_id: throwaway,
          staged_by_admin_id: adminId,
          ...attached,
          attached_restaurant_id: restaurantId,
        });
        await insert('onboarding_case_assets', a);
        await insert(
          'onboarding_case_menu_images',
          image({ case_id: throwaway }),
        );
        await db.query('DELETE FROM platform_admins WHERE id = $1', [adminId]);
        await db.query(
          'DELETE FROM restaurant_locales WHERE restaurant_id = $1',
          [restaurantId],
        );
        await db.query('DELETE FROM restaurants WHERE id = $1', [restaurantId]);
        const [afterSetNull] = await q(
          `SELECT staged_by_admin_id, attached_restaurant_id FROM onboarding_case_assets WHERE id = $1`,
          [a.id],
        );
        await db.query('DELETE FROM onboarding_cases WHERE id = $1', [
          throwaway,
        ]);
        return {
          afterSetNull,
          assets: (
            await q(`SELECT count(*)::int AS n FROM onboarding_case_assets`)
          )[0].n,
          images: (
            await q(
              `SELECT count(*)::int AS n FROM onboarding_case_menu_images`,
            )
          )[0].n,
        };
      });
      expect(outcome).toEqual({
        afterSetNull: {
          staged_by_admin_id: null,
          attached_restaurant_id: null,
        },
        assets: 0,
        images: 0,
      });
      // The probes rolled back: still no row, and not one pre-existing row changed.
      for (const table of NEW_TABLES)
        expect(
          (await q(`SELECT count(*)::int AS n FROM "${table}"`))[0].n,
        ).toBe(0);
      expect((await snapshot(mainTables)).tables).toEqual(before.tables);
    });

    it('(c7) a second deploy is a no-op and `migrate status` is up to date', async () => {
      const rowsBefore = await migrationRows();
      const again = await deployBranch();
      expect(again.out).toContain('No pending migrations to apply.');
      expect(again.code).toBe(0);
      const status = await statusBranch();
      expect(status.out).toContain('Database schema is up to date!');
      expect(status.code).toBe(0);
      expect(await migrationRows()).toEqual(rowsBefore);
    }, 240_000);

    // ------------------------------------------------------------ (d) app

    describe('boot-level sanity on the migrated database', () => {
      let app: INestApplication<App>;
      let nest: PrismaService;
      let cookie = '';
      let submittedId = '';
      const api = (path: string) => `/api/v1/platform${path}`;
      const get = (path: string) =>
        request(app.getHttpServer())
          .get(api(path))
          .set('Cookie', cookie)
          .set('Origin', platformOrigin);
      const post = (path: string, body: Row) =>
        request(app.getHttpServer())
          .post(api(path))
          .set('Cookie', cookie)
          .set('Origin', platformOrigin)
          .send(body);

      afterAll(async () => {
        await app?.close();
      });

      it('(d1) the real app boots on it and reads every pre-V2 case unchanged', async () => {
        // The Nest app's Prisma query compiler needs `--experimental-vm-modules` (CI sets it for every e2e suite).
        expect(process.env.NODE_OPTIONS ?? '').toContain(
          '--experimental-vm-modules',
        );
        // AppModule reads DATABASE_URL (ConfigModule) when it is imported: point it at the random database first.
        process.env.DATABASE_URL = url;
        try {
          const { AppModule } = await import('../src/app.module.js');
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
        } finally {
          process.env.DATABASE_URL = SANDBOX_URL;
        }
        nest = app.get(PrismaService);
        await assertSandboxIdentity(nest, database);

        const email = `pa-${randomUUID()}@example.test`;
        await nest.platformAdmin.create({
          data: {
            email,
            emailNormalized: email,
            passwordHash: await app
              .get(PasswordHasherService)
              .hashPassword(ADMIN_PASSWORD),
            displayName: 'Rehearsal Operator',
            status: 'ACTIVE',
          },
        });
        const login = await request(app.getHttpServer())
          .post(api('/auth/login'))
          .set('Origin', platformOrigin)
          .send({ email, password: ADMIN_PASSWORD });
        expect(login.status).toBe(200);
        const name =
          process.env.PLATFORM_SESSION_COOKIE_NAME ?? 'platform_session';
        cookie = (
          (login.headers['set-cookie'] as unknown as string[]).find((c) =>
            c.startsWith(`${name}=`),
          ) ?? ''
        ).split(';')[0];

        for (const [label, row] of Object.entries(seeded)) {
          const res = await get(`/onboarding-cases/${row.id}`);
          expect({ label, status: res.status }).toEqual({ label, status: 200 });
          const view = res.body.data;
          expect({
            label,
            status: view.status,
            mode: view.mode,
            revision: view.revision,
          }).toEqual({
            label,
            status: row.status,
            mode: row.mode,
            revision: row.revision,
          });
          // V2 additions are inert for a case that predates them.
          expect({
            label,
            branding: view.branding?.logo?.present,
            cover: view.branding?.cover?.present,
          }).toEqual({
            label,
            branding: false,
            cover: false,
          });
          expect({ label, warnings: view.brandingWarnings }).toEqual({
            label,
            warnings: [],
          });
          expect({
            label,
            hasOperationsProblems: 'operations' in view.problems,
          }).toEqual({
            label,
            hasOperationsProblems: false,
          });
          if (row.mode === 'DEMO') expect(view.operations).toBeNull();
          else expect(view.operations).not.toBeNull();
          expect(view.menuProvenance).toBe(row.menu_provenance ?? 'MANUAL');
          const restaurantName =
            (row.details as { restaurant?: { name?: string } }).restaurant
              ?.name ?? null;
          expect(view.details.restaurant.name).toBe(restaurantName);
        }

        // Existing review semantics: exactly the pre-V2 problems / completed steps.
        const view = async (label: string): Promise<Record<string, any>> =>
          (await get(`/onboarding-cases/${seeded[label].id}`)).body
            .data as Record<string, any>;
        const partial = await view('draftPartial');
        expect(partial.problems.customer.length).toBeGreaterThan(0);
        expect(partial.problems.mode).toEqual(['PACKAGE_REQUIRED']);
        expect(partial.completedSteps).not.toContain('customer');
        const ready = await view('readyForReview');
        expect(ready.problems).toMatchObject({
          customer: [],
          mode: [],
          menu: [],
        });
        expect(ready.completedSteps).toEqual(
          expect.arrayContaining(['customer', 'mode', 'menu']),
        );
        expect(ready.menuDraft.menus[0].categories[0].products[0].price).toBe(
          '45.00',
        );
        const imported = await view('realImport');
        expect(imported).toMatchObject({
          menuProvenance: 'IMPORTED',
          importReviewed: true,
        });
        expect(imported.importGrant.status).toBe('ACTIVE');
        expect((await view('draftPartial')).menuProvenance).toBe('LEGACY');
        expect((await view('cancelled')).archivedAt).not.toBeNull();
        expect((await view('delivered')).status).toBe('DELIVERED');
        expect((await view('failedRecoverable')).menuRecoverable).toBe(true);
        expect((await view('failed')).menuRecoverable).toBe(false);

        // The lists see them (active list + archived list).
        const active = await get('/onboarding-cases?pageSize=50');
        expect(active.status).toBe(200);
        const archived = await get(
          '/onboarding-cases?pageSize=50&archived=true',
        );
        const listed = new Set(
          [...active.body.data, ...archived.body.data].map(
            (c: { id: string }) => c.id,
          ),
        );
        for (const row of Object.values(seeded))
          expect(listed.has(row.id)).toBe(true);
      }, 180_000);

      it('(d2) submit-for-review keeps its pre-V2 gates (incomplete refused, complete accepted, repeat refused)', async () => {
        const incomplete = await post(
          `/onboarding-cases/${seeded.draftPartial.id}/submit-for-review`,
          {
            revision: seeded.draftPartial.revision,
          },
        );
        expect(incomplete.status).toBe(422);
        expect(incomplete.body.error.code).toBe('ONBOARDING_INCOMPLETE');
        expect(incomplete.body.error.problems).toEqual(
          expect.arrayContaining(['PACKAGE_REQUIRED']),
        );
        // Exactly the pre-V2 customer / mode problems of that case's own view: no V2 (operations) problem leaks in
        // (`BRANCH_NAME_INVALID` is the pre-V2 customer-step code for the main branch name).
        const partialView = (
          await get(`/onboarding-cases/${seeded.draftPartial.id}`)
        ).body.data;
        expect(incomplete.body.error.problems).toEqual([
          ...partialView.problems.customer,
          ...partialView.problems.mode,
        ]);

        const ok = await post(
          `/onboarding-cases/${seeded.draftComplete.id}/submit-for-review`,
          {
            revision: seeded.draftComplete.revision,
          },
        );
        expect(ok.status).toBe(200);
        expect(ok.body.data).toMatchObject({
          status: 'READY_FOR_REVIEW',
          revision: (seeded.draftComplete.revision as number) + 1,
        });
        submittedId = seeded.draftComplete.id;
        const again = await post(
          `/onboarding-cases/${submittedId}/submit-for-review`,
          {
            revision: (seeded.draftComplete.revision as number) + 1,
          },
        );
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe('ONBOARDING_INVALID_TRANSITION');
        const [row] = await q(
          'SELECT status, revision FROM onboarding_cases WHERE id = $1',
          [seeded.draftPartial.id],
        );
        expect(row).toEqual({ status: 'DRAFT', revision: 3 });
      });

      it('(d3) no new-table row exists after reading, and every other pre-existing row is still identical', async () => {
        for (const table of NEW_TABLES)
          expect(
            (await q(`SELECT count(*)::int AS n FROM "${table}"`))[0].n,
          ).toBe(0);
        await app.close();
        const after = await snapshot(mainTables);
        for (const table of ROW_TABLES) {
          const expected = { ...before.rows[table] };
          const actual = { ...after.rows[table] };
          if (table === 'onboarding_cases') {
            // The one case this suite submitted for review is the only intended change.
            expect(actual[submittedId]).not.toBe(expected[submittedId]);
            delete expected[submittedId];
            delete actual[submittedId];
          }
          expect({ table, rows: actual }).toEqual({ table, rows: expected });
        }
      });
    });

    // ------------------------------------------------------------ (e) rollback

    describe('rollback rehearsal', () => {
      const brandingRollback = (): string => {
        const doc = readFileSync(BRANDING_DOC, 'utf8');
        const section = doc.slice(doc.indexOf('## 7. Migration and rollback'));
        const match = /```sql\n([\s\S]*?)```/.exec(section);
        expect(match).not.toBeNull();
        return match![1].trim();
      };
      let preRollback: Snapshot;
      // The one case (d2) submitted for review is the only pre-existing row allowed to differ from the seed.
      const submittedIdOf = () => seeded.draftComplete.id;

      it('(e1) the documented branding rollback SQL (verbatim from the doc) is the expected statement', () => {
        expect(brandingRollback()).toBe(
          'DROP TABLE "onboarding_case_assets"; DROP TYPE "onboarding_asset_status"; DROP TYPE "onboarding_asset_kind";',
        );
      });

      it('(e2) rolling both back (with V2 rows present) drops only V2 objects and no pre-existing data changes', async () => {
        // V2 usage that exists at rollback time: staged / attached / discarded assets and staged menu images.
        const at = new Date('2026-12-02T09:00:00Z');
        const sha = 'b'.repeat(64);
        const caseId = seeded.readyForReview.id;
        const asset = (over: Row) => ({
          id: randomUUID(),
          case_id: caseId,
          kind: 'LOGO',
          status: 'STAGED',
          content_type: 'image/png',
          size_bytes: 10,
          width: 10,
          height: 10,
          sha256: sha,
          staged_at: at,
          expires_at: new Date('2099-01-01T00:00:00Z'),
          updated_at: at,
          ...over,
        });
        await insert('onboarding_case_assets', asset({}));
        await insert(
          'onboarding_case_assets',
          asset({
            kind: 'COVER',
            status: 'ATTACHED',
            attached_at: at,
            attached_restaurant_id: ids.restaurant,
          }),
        );
        await insert(
          'onboarding_case_assets',
          asset({
            status: 'DISCARDED',
            discarded_at: at,
            discard_reason: 'REPLACED',
          }),
        );
        await insert('onboarding_case_menu_images', {
          id: randomUUID(),
          case_id: caseId,
          mime_type: 'image/jpeg',
          size_bytes: 10,
          width: 10,
          height: 10,
          sha256: sha,
          expires_at: new Date('2099-01-01T00:00:00Z'),
        });
        preRollback = await snapshot(mainTables);

        await db.query('BEGIN');
        try {
          await db.query(brandingRollback());
          await db.query(MENU_WORKSPACE_ROLLBACK);
          await db.query('COMMIT');
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        }

        for (const table of NEW_TABLES)
          expect(await regclass(table)).toBeNull();
        expect(
          await q(`SELECT 1 FROM pg_type WHERE typname = ANY($1)`, [NEW_TYPES]),
        ).toEqual([]);
        // Pre-existing data and schema are exactly what they were before the rollback AND before the migrations.
        const after = await snapshot(mainTables);
        expect(after).toEqual(preRollback);
        expect(await signature()).toEqual(mainSignature);
        for (const table of ROW_TABLES) {
          const expected = { ...before.rows[table] };
          const actual = { ...after.rows[table] };
          if (table === 'onboarding_cases') {
            delete expected[submittedIdOf()];
            delete actual[submittedIdOf()];
          }
          expect({ table, rows: actual }).toEqual({ table, rows: expected });
        }
      });

      it('(e3) the main application path still works on the rolled-back schema (writes rolled back)', async () => {
        const outcome = await inTx(async () => {
          const id = randomUUID();
          // What the main build does: create a case, edit it with the revision guard, submit, cancel, create a restaurant.
          await insert(
            'onboarding_cases',
            {
              id,
              mode: 'REAL',
              details: details('Main Path Cafe', 'main-path@example.test'),
              updated_at: new Date(),
            },
            ['details'],
          );
          const edited = await db.query(
            `UPDATE onboarding_cases SET restaurant_name = 'Main Path Cafe', revision = revision + 1, updated_at = now()
            WHERE id = $1 AND revision = 1`,
            [id],
          );
          const submitted = await db.query(
            `UPDATE onboarding_cases SET status = 'READY_FOR_REVIEW', revision = revision + 1 WHERE id = $1 AND status = 'DRAFT'`,
            [id],
          );
          const cancelled = await db.query(
            `UPDATE onboarding_cases SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
            [id],
          );
          await seedRestaurant('Main Path Restaurant');
          await db.query(`DELETE FROM onboarding_cases WHERE id = $1`, [id]);
          return [edited.rowCount, submitted.rowCount, cancelled.rowCount];
        });
        expect(outcome).toEqual([1, 1, 1]);
      });

      it("(e4) the OLD build's `migrate deploy` (main folder) is a no-op and `status` is up to date although the two rows remain", async () => {
        const rows = await migrationRows();
        expect(rows.map((r) => r.migration_name)).toEqual(allMigrations);
        const deployed = await deployMain();
        expect(deployed.out).toContain(
          `${mainMigrations.length} migrations found in prisma/migrations`,
        );
        expect(deployed.out).toContain('No pending migrations to apply.');
        expect(deployed.code).toBe(0);
        const status = await prisma(['migrate', 'status'], mainConfig);
        expect(status.out).toContain('Database schema is up to date!');
        expect(status.code).toBe(0);
        expect(await migrationRows()).toEqual(rows);
      }, 240_000);

      it('(e5) HAZARD: with the rows left in `_prisma_migrations`, a later roll-forward is silently a no-op; deleting the two rows fixes it', async () => {
        // Tables are gone but the history still says "applied": Prisma neither re-applies nor notices.
        const stale = await deployBranch();
        expect(stale.out).toContain('No pending migrations to apply.');
        expect(stale.code).toBe(0);
        expect((await statusBranch()).out).toContain(
          'Database schema is up to date!',
        );
        for (const table of NEW_TABLES)
          expect(await regclass(table)).toBeNull();
        // `migrate resolve --rolled-back` is not the tool: it only accepts FAILED migrations.
        const resolved = await prisma([
          'migrate',
          'resolve',
          '--rolled-back',
          BRANDING,
        ]);
        expect(resolved.code).toBe(1);
        expect(resolved.out).toContain('P3012');

        // Operator step after the SQL rollback: forget the two migrations so they are pending again.
        const deleted = await db.query(
          `DELETE FROM _prisma_migrations WHERE migration_name = ANY($1)`,
          [PR_MIGRATIONS],
        );
        expect(deleted.rowCount).toBe(2);
        const status = await statusBranch();
        expect(status.code).toBe(1);
        expect(status.out).toContain(
          'Following migrations have not yet been applied:',
        );
        const forward = await deployBranch();
        expect(forward.out).toContain(`Applying migration \`${BRANDING}\``);
        expect(forward.out).toContain(
          `Applying migration \`${MENU_WORKSPACE}\``,
        );
        expect(forward.code).toBe(0);
        // Same end state as the first time: both tables back and empty, schema equal to the migrated one, data intact.
        for (const table of NEW_TABLES) {
          expect(await regclass(table)).toBe(table);
          expect(
            (await q(`SELECT count(*)::int AS n FROM "${table}"`))[0].n,
          ).toBe(0);
        }
        expect(withoutNewObjects(await signature())).toEqual(mainSignature);
        expect((await snapshot(mainTables)).tables).toEqual(preRollback.tables);
        expect((await statusBranch()).out).toContain(
          'Database schema is up to date!',
        );
      }, 300_000);

      it('(e6) executes the runbook transaction verbatim and rolls back a mid-block failure', async () => {
        const doc = readFileSync(RUNBOOK, 'utf8');
        const section = doc.split('**Optional schema rollback**')[1];
        const sql = /```sql\n([\s\S]*?)```/.exec(section)?.[1].trim();
        expect(sql).toBeDefined();
        expect(sql).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
        const history = await migrationRows();
        // Inject a failing statement immediately before COMMIT; PostgreSQL must undo both DDL and history deletion.
        const interrupted = sql!.replace(/COMMIT;$/, 'SELECT 1 / 0; COMMIT;');
        await expect(db.query(interrupted)).rejects.toThrow();
        await db.query('ROLLBACK');
        for (const table of NEW_TABLES)
          expect(await regclass(table)).toBe(table);
        expect(await migrationRows()).toEqual(history);
        await db.query(sql!);
        for (const table of NEW_TABLES)
          expect(await regclass(table)).toBeNull();
        expect(await migrationRows()).toEqual(mainMigrationRows);
        expect(await signature()).toEqual(mainSignature);
        expect((await snapshot(mainTables)).tables).toEqual(preRollback.tables);
        const forward = await deployBranch();
        expect(forward.code).toBe(0);
        for (const table of NEW_TABLES)
          expect(await regclass(table)).toBe(table);
      }, 300_000);
    });
  },
);
