// GitHub Actions only: exercise the additive migration on pre-existing metadata.
// No real image bytes or restaurant records are accessed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const expectedDb = "restaurant_qr_food_library_test";
const expectedUser = "restaurant_qr_it";
const temp = process.env.RUNNER_TEMP;
const url = new URL(process.env.DATABASE_URL || "postgresql://invalid");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.NODE_ENV, "test");
assert.ok(temp);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/" + expectedDb);
assert.equal(url.username, expectedUser);

const fixtures = [
  ["smoothie", "DRAFT", "READY_TO_SERVE", "CAFE", ["SMOOTHIE", "STRAWBERRY"]],
  ["raw_beef", "PUBLISHED", "RAW", "BUTCHER", ["BEEF", "RIBEYE"]],
  ["pizza", "ARCHIVED", "COOKED", "RESTAURANT", ["PIZZA", "MOZZARELLA"]],
  ["ambiguous", "DRAFT", "READY_TO_SERVE", "RESTAURANT", ["PIZZA", "SALAD"]],
  ["unknown", "DRAFT", "UNSPECIFIED", "RESTAURANT", ["CHICKEN"]],
  ["conflict", "DRAFT", "RAW", "BUTCHER", ["BEEF", "COOKED"]],
];
const id = (i) => "c1000000-0000-4000-8000-" + String(i + 1).padStart(12, "0");
const ids = fixtures.map((_, i) => id(i));
const file = (name) => path.join(temp, "wayta-food-" + name + ".json");
const save = (name, value) =>
  fs.writeFileSync(file(name), JSON.stringify(value));
const load = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));

async function snapshot(db) {
  const assets = await db.query(
    "SELECT to_jsonb(a)-'category_id'-'subcategory_id'-'name_ar'-'name_en'-'name_it'-'revision'-'taxonomy_managed' AS asset FROM food_image_assets a WHERE id=ANY($1::uuid[]) ORDER BY id",
    [ids],
  );
  const tags = await db.query(
    "SELECT t.image_id, t.tag_id, t.created_at::text AS created_at FROM food_image_tags t WHERE t.image_id=ANY($1::uuid[]) ORDER BY t.image_id,t.tag_id",
    [ids],
  );
  return { assets: assets.rows, tags: tags.rows };
}
async function taxonomy(db) {
  const result = {};
  for (const table of [
    "food_image_groups",
    "food_image_categories",
    "food_image_subcategories",
  ]) {
    result[table] = (
      await db.query("SELECT * FROM " + table + " ORDER BY code")
    ).rows;
  }
  return result;
}

async function legacy(db) {
  const existingColumn = await db.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='food_image_assets' AND column_name='category_id'",
  );
  assert.equal(
    existingColumn.rowCount,
    0,
    "fixtures must precede taxonomy migration",
  );
  for (let i = 0; i < fixtures.length; i++) {
    const [name, status, presentation, sector, tags] = fixtures[i];
    const reviewed = status === "DRAFT" ? null : "2026-11-20T10:00:00Z";
    const published = status === "DRAFT" ? null : "2026-11-20T11:00:00Z";
    await db.query(
      "INSERT INTO food_image_assets (id,name,original_filename,asset_path,sha256,mime_type,size_bytes,status,presentation,sectors,reviewed_at,reviewed_by_admin_id,published_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,100,$7,$8,ARRAY[$9::food_sector],$10,$11,$12,now())",
      [
        id(i),
        name,
        name + ".webp",
        "/media/ci-taxonomy-" + name + ".webp",
        (i + 1).toString(16).padStart(64, "0"),
        "image/webp",
        status,
        presentation,
        sector,
        reviewed,
        reviewed ? "c2000000-0000-4000-8000-000000000001" : null,
        published,
      ],
    );
    const inserted = await db.query(
      "INSERT INTO food_image_tags (image_id,tag_id) SELECT $1,id FROM food_tags WHERE code=ANY($2::text[])",
      [id(i), tags],
    );
    assert.equal(inserted.rowCount, tags.length);
  }
  const snap = await snapshot(db);
  assert.equal(snap.assets.length, fixtures.length);
  save("legacy", snap);
  console.log("PASS: six legacy assets inserted before taxonomy migration");
}

async function seeded(db) {
  assert.deepEqual(
    await snapshot(db),
    load("legacy"),
    "migration/seed changed legacy assets or tags",
  );
  const tree = await taxonomy(db);
  assert.equal(tree.food_image_groups.length, 4);
  assert.ok(tree.food_image_categories.length >= 35);
  assert.ok(tree.food_image_subcategories.length >= 250);
  for (const rows of Object.values(tree)) {
    assert.equal(new Set(rows.map((r) => r.code)).size, rows.length);
    assert.ok(rows.every((r) => r.name_ar && r.name_en && r.name_it));
  }
  const nulls = await db.query(
    "SELECT count(*)::int AS n FROM food_image_assets WHERE id=ANY($1::uuid[]) AND category_id IS NULL AND subcategory_id IS NULL",
    [ids],
  );
  assert.equal(nulls.rows[0].n, fixtures.length);
  const cats = Object.fromEntries(
    tree.food_image_categories.map((r) => [r.code, r.id]),
  );
  const subs = Object.fromEntries(
    tree.food_image_subcategories.map((r) => [r.code, r.id]),
  );
  await assert.rejects(
    db.query(
      "UPDATE food_image_assets SET category_id=$1,subcategory_id=$2 WHERE id=$3",
      [cats.GRILLS, subs.COLD_DRINKS__SMOOTHIE, id(0)],
    ),
    { code: "23503" },
  );
  await assert.rejects(
    db.query("UPDATE food_image_assets SET subcategory_id=$1 WHERE id=$2", [
      subs.COLD_DRINKS__SMOOTHIE,
      id(0),
    ]),
    { code: "23514" },
  );
  await assert.rejects(
    db.query("UPDATE food_image_assets SET status='PUBLISHED' WHERE id=$1", [
      id(0),
    ]),
    { code: "23514" },
  );
  await db.query(
    "UPDATE food_image_assets SET category_id=$1,subcategory_id=$2 WHERE id=$3",
    [cats.COLD_DRINKS, subs.COLD_DRINKS__SMOOTHIE, id(0)],
  );
  save("taxonomy", tree);
  save(
    "classified",
    (
      await db.query(
        "SELECT id,category_id,subcategory_id FROM food_image_assets WHERE id=ANY($1::uuid[]) ORDER BY id",
        [ids],
      )
    ).rows,
  );
  console.log("PASS: legacy metadata preserved, FK/check constraints enforced");
}

async function verify(db) {
  assert.deepEqual(
    await taxonomy(db),
    load("taxonomy"),
    "reseed changed IDs, hierarchy or labels",
  );
  assert.deepEqual(
    await snapshot(db),
    load("legacy"),
    "reseed or planner changed legacy assets/tags",
  );
  const actual = (
    await db.query(
      "SELECT id,category_id,subcategory_id FROM food_image_assets WHERE id=ANY($1::uuid[]) ORDER BY id",
      [ids],
    )
  ).rows;
  assert.deepEqual(
    actual,
    load("classified"),
    "reseed or planner changed classifications",
  );
  const plan = load("plan");
  assert.equal(plan.mode, "READ_ONLY");
  assert.deepEqual(plan.missingSeedCodes, []);
  assert.equal(plan.summary.total, fixtures.length);
  const byName = Object.fromEntries(plan.rows.map((r) => [r.name, r]));
  for (const [name, reason, category, subcategory, state] of [
    [
      "smoothie",
      "EXISTING",
      "COLD_DRINKS",
      "COLD_DRINKS__SMOOTHIE",
      "READY_TO_SERVE",
    ],
    ["raw_beef", "MATCHED", "MEAT_CUTS", "MEAT_CUTS__RIBEYE", "RAW"],
    ["pizza", "CATEGORY_ONLY", "PIZZAS", null, "COOKED"],
    ["ambiguous", "AMBIGUOUS", null, null, "READY_TO_SERVE"],
    ["unknown", "NO_MATCH", null, null, null],
    ["conflict", "AMBIGUOUS", null, null, null],
  ]) {
    const r = byName[name];
    assert.ok(r, name);
    assert.deepEqual(
      [r.reason, r.categoryCode, r.subcategoryCode, r.addPresentationTag],
      [reason, category, subcategory, state],
      name,
    );
  }
  assert.equal(byName.conflict.presentationConflict, true);
  console.log(
    "PASS: idempotent taxonomy seed and non-mutating legacy classification plan",
  );
}

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const identity = (
      await db.query("SELECT current_database() AS db,current_user AS usr")
    ).rows[0];
    assert.deepEqual(identity, { db: expectedDb, usr: expectedUser });
    const mode = process.argv[2];
    assert.ok(["legacy", "seeded", "verify"].includes(mode));
    await { legacy, seeded, verify }[mode](db);
  } finally {
    await db.end();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
