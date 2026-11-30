// Production-shaped entrypoint integration QA on a NEW disposable clone of
// the synthetic Actions DB. Never use real production metadata or credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { Client } = require("pg");
const sharp = require("sharp");

const sandboxName = "restaurant_qr_food_library_test";
const fixtureName = "wayta_food_release_fixture";
const role = "restaurant_qr_it";
const reviewer = "c2000000-0000-4000-8000-000000000099";
const uploadRoot = "/var/lib/restaurant-qr/uploads";
const releaseSha = "a".repeat(40);
const urlEnv = "WAYTA_FOOD_TAXONOMY_PRODUCTION_DATABASE_URL";
const allowEnv = "WAYTA_FOOD_TAXONOMY_PRODUCTION_ALLOW";
const digest = (v) => createHash("sha256").update(v).digest("hex");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.NODE_ENV, "test");
assert.ok(process.env.RUNNER_TEMP);
const source = new URL(process.env.DATABASE_URL);
assert.equal(source.hostname, "127.0.0.1");
assert.equal(source.pathname, "/" + sandboxName);
assert.equal(source.username, role);
const privateUrl = new URL(source);
privateUrl.hostname = "postgres";
privateUrl.pathname = "/" + fixtureName;
const temp = fs.mkdtempSync(
  path.join(process.env.RUNNER_TEMP, "food-release-"),
);
const files = [];

function run(target, mode, opts = {}) {
  const args = [
    mode,
    "--expected-database-name",
    fixtureName,
    "--expected-database-user",
    role,
    "--expected-cluster-id",
    opts.cluster ?? target.cluster,
    "--expected-database-oid",
    target.oid,
    "--release-sha",
    releaseSha,
    "--database-backup-ref",
    "ci-db-backup",
    "--uploads-backup-ref",
    "ci-media-backup",
  ];
  if (opts.manifest) {
    const file = path.join(temp, "manifest.json");
    const body = JSON.stringify(opts.manifest);
    fs.writeFileSync(file, body, { mode: 0o600 });
    args.push(
      "--manifest",
      file,
      "--manifest-sha256",
      opts.hash ?? digest(body),
    );
  }
  if (mode === "--apply-reviewed")
    args.push(
      "--confirm-production",
      opts.confirm ?? "WAYTA_PRODUCTION_CLASSIFICATION_ONLY",
    );
  const child = spawnSync(
    "npm",
    [
      "run",
      "--silent",
      "release:food-taxonomy",
      "--workspace=apps/api",
      "--",
      ...args,
    ],
    {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        NODE_ENV: "production",
        UPLOAD_LOCAL_DIR: uploadRoot,
        [urlEnv]: privateUrl.toString(),
        [allowEnv]: "CLASSIFICATION_ONLY",
        ...opts.env,
      },
      encoding: "utf8",
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (child.error) throw child.error;
  if (opts.fail) {
    assert.notEqual(child.status, 0, "Unsafe release operation succeeded");
    assert.match(child.stderr, opts.fail);
    return;
  }
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}
async function snapshot(db) {
  const result = {};
  for (const table of [
    "food_image_assets",
    "food_image_tags",
    "platform_audit_log",
  ])
    result[table] = (
      await db.query(
        "SELECT to_jsonb(t) AS row FROM " +
          table +
          " t ORDER BY to_jsonb(t)::text",
      )
    ).rows;
  return result;
}
async function main() {
  const admin = new Client({ connectionString: source.toString() });
  await admin.connect();
  let db;
  try {
    const identity = (
      await admin.query(
        "SELECT current_database() AS db, current_user AS usr, shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
      )
    ).rows[0];
    assert.deepEqual(identity, {
      db: sandboxName,
      usr: role,
      marker: "restaurant-qr-integration-sandbox",
    });
    assert.equal(
      (
        await admin.query(
          "SELECT count(*)::int AS n FROM pg_database WHERE datname=$1",
          [fixtureName],
        )
      ).rows[0].n,
      0,
    );
    // Copy only the synthetic CI database; connect via the production-shaped
    // private hostname to the new disposable database, not the marked sandbox.
    const maintenanceUrl = new URL(source);
    maintenanceUrl.pathname = "/postgres";
    await admin.end();
    const maintenance = new Client({
      connectionString: maintenanceUrl.toString(),
    });
    await maintenance.connect();
    try {
      await maintenance.query(
        "CREATE DATABASE wayta_food_release_fixture TEMPLATE restaurant_qr_food_library_test",
      );
    } finally {
      await maintenance.end();
    }
    const fixtureUrl = new URL(source);
    fixtureUrl.pathname = "/" + fixtureName;
    db = new Client({ connectionString: fixtureUrl.toString() });
    await db.connect();
    const target = (
      await db.query(
        "SELECT current_database() AS db,current_user AS usr,(pg_control_system()).system_identifier::text AS cluster,oid::text AS oid,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
      )
    ).rows[0];
    assert.equal(target.db, fixtureName);
    assert.equal(target.usr, role);
    assert.equal(target.marker, null);
    const ids = [];
    for (const [name, state, color] of [
      ["release_draft", "DRAFT", "#c1121f"],
      ["release_published", "PUBLISHED", "#1261c1"],
    ]) {
      const id = randomUUID(),
        filename = randomUUID() + ".png";
      const bytes = await sharp({
        create: { width: 8, height: 8, channels: 3, background: color },
      })
        .png()
        .toBuffer();
      const file = path.join(uploadRoot, filename);
      fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
      files.push(file);
      ids.push(id);
      await db.query(
        "INSERT INTO food_image_assets (id,name,original_filename,asset_path,sha256,mime_type,size_bytes,status,presentation,sectors,reviewed_at,reviewed_by_admin_id,published_at,updated_at) VALUES ($1,$2,$3,$4,$5,'image/png',$6,$7::food_image_status,'READY_TO_SERVE',ARRAY['RESTAURANT'::food_sector],now(),$8,CASE WHEN $7='PUBLISHED' THEN now() ELSE NULL END,now())",
        [
          id,
          name,
          filename,
          "/media/" + filename,
          digest(bytes),
          bytes.length,
          state,
          reviewer,
        ],
      );
      await db.query(
        "INSERT INTO food_image_tags (image_id,tag_id) SELECT $1,id FROM food_tags WHERE code='PIZZA'",
        [id],
      );
    }
    const initial = await snapshot(db);
    const plan = run(target, "--plan");
    assert.ok(plan.manifest.entries.every((r) => r.decision === "DEFER"));
    assert.equal(plan.manifest.reviewedByAdminId, null);
    assert.deepEqual(await snapshot(db), initial);
    const approved = JSON.parse(JSON.stringify(plan));
    approved.manifest.reviewedByAdminId = reviewer;
    for (const row of approved.manifest.entries)
      if (ids.includes(row.id)) row.decision = "APPLY";
    run(target, "--plan", { cluster: "1", fail: /identity does not match/ });
    run(target, "--plan", {
      env: { [urlEnv]: "" },
      fail: /no DATABASE_URL fallback/,
    });
    run(target, "--plan", {
      env: { [urlEnv]: privateUrl.toString() + "&host=127.0.0.1" },
      fail: /Unexpected private production/,
    });
    run(target, "--apply-reviewed", {
      manifest: approved,
      env: { [allowEnv]: "" },
      fail: /opt-in/,
    });
    run(target, "--apply-reviewed", {
      manifest: approved,
      confirm: "NO",
      fail: /confirmation phrase/,
    });
    run(target, "--verify", {
      manifest: approved,
      hash: "0".repeat(64),
      fail: /SHA-256/,
    });
    const otherBackup = JSON.parse(JSON.stringify(approved));
    otherBackup.databaseBackupRef = "another-backup";
    run(target, "--verify", {
      manifest: otherBackup,
      fail: /backup references differ/,
    });
    const changed = JSON.parse(JSON.stringify(approved));
    changed.sourceHashes[0].sha256 = "0".repeat(64);
    run(target, "--verify", {
      manifest: changed,
      fail: /Inventory IDs or file hashes changed/,
    });
    const bytes = fs.readFileSync(files[1]);
    fs.unlinkSync(files[1]);
    try {
      run(target, "--apply-reviewed", {
        manifest: approved,
        fail: /Stored file is missing or changed/,
      });
    } finally {
      fs.writeFileSync(files[1], bytes, { flag: "wx", mode: 0o600 });
    }
    assert.deepEqual(
      await snapshot(db),
      initial,
      "Rejected production operations changed DB",
    );
    const verified = run(target, "--verify", { manifest: approved });
    assert.equal(verified.ready, 2);
    assert.deepEqual(await snapshot(db), initial);
    const applied = run(target, "--apply-reviewed", { manifest: approved });
    assert.equal(applied.mode, "PRODUCTION_APPLIED");
    assert.equal(applied.applied, 2);
    const after = await snapshot(db);
    const beforeRows = initial.food_image_assets.map((r) => r.row),
      afterRows = after.food_image_assets.map((r) => r.row);
    for (const before of beforeRows) {
      const saved = afterRows.find((r) => r.id === before.id);
      assert.ok(saved);
      if (!ids.includes(before.id)) {
        assert.deepEqual(saved, before);
        continue;
      }
      assert.equal(saved.taxonomy_managed, true);
      assert.equal(saved.revision, before.revision + 1);
      for (const key of Object.keys(before))
        if (
          ![
            "taxonomy_managed",
            "revision",
            "category_id",
            "subcategory_id",
            "updated_at",
          ].includes(key)
        )
          assert.deepEqual(saved[key], before[key]);
    }
    for (const link of initial.food_image_tags)
      assert.ok(
        after.food_image_tags.some(
          (r) => JSON.stringify(r) === JSON.stringify(link),
        ),
      );
    const audit = after.platform_audit_log.filter(
      (r) =>
        r.row.action === "platform.food_images_taxonomy_migrated" &&
        r.row.details.rehearsal === false,
    );
    assert.equal(audit.length, 1);
    assert.equal(
      audit[0].row.details.manifestSha256,
      digest(JSON.stringify(approved)),
    );
    assert.equal(audit[0].row.details.count, 2);
    assert.equal(audit[0].row.admin_id, reviewer);
    const replay = run(target, "--apply-reviewed", { manifest: approved });
    assert.equal(replay.applied, 0);
    assert.equal(replay.alreadyApplied, 2);
    assert.deepEqual(await snapshot(db), after);
    const altered = JSON.parse(JSON.stringify(approved));
    altered.manifest.generatedAt = new Date(0).toISOString();
    run(target, "--apply-reviewed", {
      manifest: altered,
      fail: /no matching complete audit/,
    });
    assert.deepEqual(await snapshot(db), after);
    console.log(
      "PASS: production-shaped CLI on disposable CI fixture; identity and backup binding, manifest and storage refusal, read-only verify, preservation, audit-bound replay",
    );
  } finally {
    if (db) await db.end();
    for (const f of files) fs.rmSync(f, { force: true });
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
