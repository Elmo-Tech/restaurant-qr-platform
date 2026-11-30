// Runs ONLY against the synthetic food-library GitHub Actions sandbox.
// Exercise the operator-facing CLI, not a separate implementation.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const expectedDb = "restaurant_qr_food_library_test";
const role = "restaurant_qr_it";
const marker = "restaurant-qr-integration-sandbox";
const reviewer = "c2000000-0000-4000-8000-000000000099";
const auditAction = "platform.food_images_taxonomy_migrated";
const dbEnv = "WAYTA_FOOD_TAXONOMY_MIGRATION_DATABASE_URL";
const applyEnv = "WAYTA_FOOD_TAXONOMY_BACKFILL_APPLY";
const raw = process.env[dbEnv];
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env[applyEnv], "1");
assert.ok(process.env.RUNNER_TEMP);
assert.ok(raw);
const url = new URL(raw);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/" + expectedDb);
assert.equal(url.username, role);
assert.deepEqual([...url.searchParams], [["schema", "public"]]);
const temp = fs.mkdtempSync(
  path.join(process.env.RUNNER_TEMP, "food-backfill-"),
);
const repo = path.resolve(__dirname, "..");

function run(mode, options = {}) {
  const args = [
    mode,
    "--expected-database-name",
    options.database ?? expectedDb,
  ];
  if (options.manifest) {
    const file = path.join(temp, "manifest.json");
    const bytes = JSON.stringify(options.manifest);
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    args.push(
      "--manifest",
      file,
      "--manifest-sha256",
      options.hash ?? createHash("sha256").update(bytes).digest("hex"),
    );
  }
  const env = { ...process.env, ...options.env };
  // Invoke the actual npm workspace command. Linux CI only.
  const child = spawnSync(
    "npm",
    [
      "run",
      "--silent",
      "migrate:food-taxonomy",
      "--workspace=apps/api",
      "--",
      ...args,
    ],
    {
      cwd: repo,
      env,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (child.error) throw child.error;
  if (options.fail) {
    assert.notEqual(
      child.status,
      0,
      "unsafe/invalid command unexpectedly succeeded",
    );
    assert.match(child.stderr, options.fail);
    return;
  }
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

async function snapshot(db) {
  return {
    assets: (
      await db.query(
        "SELECT to_jsonb(a) AS asset FROM food_image_assets a ORDER BY id",
      )
    ).rows.map((row) => row.asset),
    links: (
      await db.query(
        "SELECT image_id,tag_id,created_at::text AS created_at FROM food_image_tags ORDER BY image_id,tag_id",
      )
    ).rows,
    audits: (
      await db.query(
        "SELECT id,admin_id,action,details FROM platform_audit_log WHERE action=$1 ORDER BY id",
        [auditAction],
      )
    ).rows,
  };
}
const copy = (value) => JSON.parse(JSON.stringify(value));
const byName = (manifest, name) => {
  const row = manifest.entries.find((entry) => entry.name === name);
  assert.ok(row, "missing synthetic fixture " + name);
  return row;
};
function approve(manifest, name, target) {
  const row = byName(manifest, name);
  row.decision = "APPLY";
  if (target) row.target = target;
}

async function main() {
  const db = new Client({ connectionString: raw });
  await db.connect();
  try {
    const identity = (
      await db.query(
        "SELECT current_database() AS db,current_user AS usr,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
      )
    ).rows[0];
    assert.deepEqual(identity, { db: expectedDb, usr: role, marker });
    await db.query(
      "INSERT INTO platform_admins (id,email,email_normalized,password_hash,display_name,status,updated_at) VALUES ($1,$2,$2,'not-a-login-hash','Synthetic backfill reviewer','ACTIVE',now())",
      [reviewer, "food-backfill-ci@example.test"],
    );
    // A published legacy asset with no historical reviewer is valid in the
    // OLD contract, but cannot be converted without fabricating an approval.
    const missingReviewerId = "c1000000-0000-4000-8000-000000000099";
    await db.query(
      "INSERT INTO food_image_assets (id,name,original_filename,asset_path,sha256,mime_type,size_bytes,status,presentation,sectors,reviewed_at,published_at,updated_at) VALUES ($1,'missing_reviewer','missing.webp','/media/ci-missing.webp',$2,'image/webp',100,'PUBLISHED','COOKED',ARRAY['RESTAURANT'::food_sector],now(),now(),now())",
      [missingReviewerId, "9".repeat(64)],
    );
    await db.query(
      "INSERT INTO food_image_tags (image_id,tag_id) SELECT $1,id FROM food_tags WHERE code='PIZZA'",
      [missingReviewerId],
    );

    const initial = await snapshot(db);
    const plan = run("--plan");
    assert.equal(plan.version, 1);
    assert.equal(plan.summary.total, 7);
    assert.equal(plan.reviewedByAdminId, null);
    assert.ok(plan.entries.every((row) => row.decision === "DEFER"));
    assert.equal(byName(plan, "smoothie").suggestion.reason, "EXISTING");
    assert.equal(
      byName(plan, "raw_beef").suggestion.subcategoryCode,
      "MEAT_CUTS__RIBEYE",
    );
    assert.equal(byName(plan, "pizza").suggestion.reason, "CATEGORY_ONLY");
    assert.equal(byName(plan, "ambiguous").suggestion.reason, "AMBIGUOUS");
    assert.equal(byName(plan, "unknown").suggestion.reason, "NO_MATCH");
    assert.ok(
      byName(plan, "conflict").blockers.includes("PRESENTATION_CONFLICT"),
    );
    assert.ok(
      byName(plan, "missing_reviewer").blockers.includes(
        "MISSING_PUBLISHED_REVIEW",
      ),
    );
    assert.deepEqual(await snapshot(db), initial, "plan must be read-only");

    const approved = copy(plan);
    approved.reviewedByAdminId = reviewer;
    for (const name of ["smoothie", "raw_beef", "pizza"])
      approve(approved, name);
    // Explicit synthetic reviewer choice for a case the classifier could not
    // decide. The production plan must never choose this automatically.
    approve(approved, "ambiguous", {
      categoryCode: "SALADS",
      subcategoryCode: null,
    });

    run("--apply-reviewed", {
      manifest: approved,
      env: { [applyEnv]: "0" },
      fail: /opt-in/,
    });
    run("--apply-reviewed", {
      manifest: approved,
      hash: "0".repeat(64),
      fail: /SHA-256/,
    });
    run("--plan", { env: { [dbEnv]: "" }, fail: /DATABASE_URL is required/ });
    run("--plan", {
      env: { [dbEnv]: raw.replace("127.0.0.1", "192.0.2.1") },
      fail: /unexpected migration database URL/,
    });
    run("--plan", {
      env: { [dbEnv]: raw + "&host=192.0.2.1" },
      fail: /unexpected migration database URL/,
    });
    run("--plan", {
      database: "restaurant_qr_food_production",
      fail: /integration test database/,
    });
    run("--apply-reviewed", { manifest: plan, fail: /Explicitly approve/ });

    const missingAdmin = copy(approved);
    missingAdmin.reviewedByAdminId = "c2000000-0000-4000-8000-000000000098";
    run("--apply-reviewed", {
      manifest: missingAdmin,
      fail: /active Platform Admin/,
    });
    const wrongParent = copy(approved);
    byName(wrongParent, "pizza").target.subcategoryCode =
      "COLD_DRINKS__SMOOTHIE";
    run("--apply-reviewed", {
      manifest: wrongParent,
      fail: /invalid category\/subcategory/,
    });
    const overwrite = copy(approved);
    byName(overwrite, "smoothie").target = {
      categoryCode: "PIZZAS",
      subcategoryCode: null,
    };
    run("--apply-reviewed", {
      manifest: overwrite,
      fail: /Existing classification is protected/,
    });
    const conflict = copy(approved);
    approve(conflict, "conflict", {
      categoryCode: "MEAT_CUTS",
      subcategoryCode: null,
    });
    run("--apply-reviewed", {
      manifest: conflict,
      fail: /Conflicting presentation tags/,
    });
    const noReview = copy(approved);
    approve(noReview, "missing_reviewer");
    run("--apply-reviewed", {
      manifest: noReview,
      fail: /Missing required metadata or original publication audit/,
    });
    const duplicate = copy(approved);
    duplicate.entries.push(copy(duplicate.entries[0]));
    run("--apply-reviewed", {
      manifest: duplicate,
      fail: /Duplicate image ID/,
    });
    assert.deepEqual(
      await snapshot(db),
      initial,
      "rejected batches changed data or audit",
    );

    // The live marker matters, not just the URL. Restore it even if refusal fails.
    await db.query(
      "COMMENT ON DATABASE restaurant_qr_food_library_test IS 'not-a-sandbox'",
    );
    try {
      run("--plan", { fail: /unmarked or unexpected connected database/ });
    } finally {
      await db.query(
        "COMMENT ON DATABASE restaurant_qr_food_library_test IS 'restaurant-qr-integration-sandbox'",
      );
    }
    // Force failure after earlier image writes within the same transaction.
    // This is an intentionally synthetic trigger in the isolated test database.
    await db.query(
      "CREATE FUNCTION food_taxonomy_ci_force_rollback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.taxonomy_managed AND OLD.name = 'pizza' THEN RAISE EXCEPTION 'synthetic migration rollback'; END IF; RETURN NEW; END; $$",
    );
    await db.query(
      "CREATE TRIGGER food_taxonomy_ci_force_rollback BEFORE UPDATE ON food_image_assets FOR EACH ROW EXECUTE FUNCTION food_taxonomy_ci_force_rollback()",
    );
    try {
      run("--apply-reviewed", {
        manifest: approved,
        fail: /Backfill refused or rolled back/,
      });
    } finally {
      await db.query(
        "DROP TRIGGER food_taxonomy_ci_force_rollback ON food_image_assets",
      );
      await db.query("DROP FUNCTION food_taxonomy_ci_force_rollback()");
    }
    assert.deepEqual(
      await snapshot(db),
      initial,
      "mid-batch database failure partially committed",
    );

    // Force an actual competing metadata revision after the review.
    await db.query(
      "UPDATE food_image_assets SET revision=revision+1 WHERE name='pizza'",
    );
    const changed = await snapshot(db);
    run("--apply-reviewed", {
      manifest: approved,
      fail: /Stale or altered source snapshot/,
    });
    assert.deepEqual(
      await snapshot(db),
      changed,
      "stale batch partially wrote changes",
    );

    const refreshed = run("--plan");
    refreshed.reviewedByAdminId = reviewer;
    for (const name of ["smoothie", "raw_beef", "pizza"])
      approve(refreshed, name);
    approve(refreshed, "ambiguous", {
      categoryCode: "SALADS",
      subcategoryCode: null,
    });
    const verify = run("--verify", { manifest: refreshed });
    assert.deepEqual(
      [verify.ready, verify.applied, verify.alreadyApplied],
      [4, 0, 0],
    );
    assert.deepEqual(await snapshot(db), changed, "verify must be read-only");

    const result = run("--apply-reviewed", { manifest: refreshed });
    assert.deepEqual(
      [result.applied, result.alreadyApplied, result.deferred],
      [4, 0, 3],
    );
    const migrated = await snapshot(db);
    const originalById = new Map(changed.assets.map((row) => [row.id, row]));
    const selected = new Set(
      refreshed.entries
        .filter((row) => row.decision === "APPLY")
        .map((row) => row.id),
    );
    const stripChanged = (asset) => {
      const clone = { ...asset };
      for (const key of [
        "revision",
        "updated_at",
        "taxonomy_managed",
        "category_id",
        "subcategory_id",
      ])
        delete clone[key];
      return clone;
    };
    for (const row of migrated.assets) {
      const before = originalById.get(row.id);
      assert.ok(before);
      if (!selected.has(row.id)) assert.deepEqual(row, before);
      else {
        assert.deepEqual(
          stripChanged(row),
          stripChanged(before),
          "original metadata changed",
        );
        assert.equal(row.taxonomy_managed, true);
        assert.equal(row.revision, before.revision + 1);
        assert.ok(row.category_id);
      }
    }
    // No original tag link is deleted or rewritten.
    for (const link of changed.links)
      assert.ok(
        migrated.links.some(
          (row) => JSON.stringify(row) === JSON.stringify(link),
        ),
      );
    assert.equal(migrated.links.length, changed.links.length + 4);
    assert.equal(migrated.audits.length, 1);
    assert.equal(migrated.audits[0].admin_id, reviewer);
    assert.equal(migrated.audits[0].details.count, 4);
    assert.equal(
      migrated.audits[0].details.manifestSha256,
      result.manifestSha256,
    );
    const classifications = (
      await db.query(
        "SELECT a.name,a.status,c.code AS category,s.code AS subcategory FROM food_image_assets a JOIN food_image_categories c ON c.id=a.category_id LEFT JOIN food_image_subcategories s ON s.id=a.subcategory_id ORDER BY a.name",
      )
    ).rows;
    assert.deepEqual(
      classifications.map((row) => [
        row.name,
        row.status,
        row.category,
        row.subcategory,
      ]),
      [
        ["ambiguous", "DRAFT", "SALADS", null],
        ["pizza", "ARCHIVED", "PIZZAS", null],
        ["raw_beef", "PUBLISHED", "MEAT_CUTS", "MEAT_CUTS__RIBEYE"],
        ["smoothie", "DRAFT", "COLD_DRINKS", "COLD_DRINKS__SMOOTHIE"],
      ],
    );
    const retry = run("--apply-reviewed", { manifest: refreshed });
    assert.deepEqual([retry.applied, retry.alreadyApplied], [0, 4]);
    assert.deepEqual(
      await snapshot(db),
      migrated,
      "retry modified rows/timestamps/audit",
    );
    const final = run("--plan");
    assert.equal(final.summary.alreadyManaged, 4);
    assert.equal(final.summary.total, 7);
    assert.ok(final.entries.every((row) => row.decision === "DEFER"));
    // Once a previously converted asset is changed, the same manifest must
    // not treat it as a successful retry or overwrite the newer edit.
    await db.query(
      "UPDATE food_image_assets SET revision=revision+1 WHERE name='smoothie'",
    );
    const newer = await snapshot(db);
    run("--apply-reviewed", {
      manifest: refreshed,
      fail: /Stale or altered source snapshot/,
    });
    assert.deepEqual(await snapshot(db), newer);
    console.log(
      "PASS: reviewed backfill CLI; explicit approval, guarded sandbox, atomic refusal, stale protection, original status and media/review/tag preservation, audit and idempotent retry",
    );
  } finally {
    await db.end();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
