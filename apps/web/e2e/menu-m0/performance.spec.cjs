/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-7 -- list performance. The same spec is the measurement and the regression net: it prints the request
 * pattern of the workspace and the editor for a 50- and a 200-Product catalogue, and it asserts the request
 * pattern that must hold afterwards. Run it before and after a change and compare the printed lines.
 *
 * The numbers are UI evidence against the in-memory stub (no database, no real Backend): they say how many
 * requests a step makes and how much it transfers, not how fast a real deployment is. The dev server runs every
 * mount effect twice (React StrictMode), so the mount step counts two of everything the first render asks for.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.cjs');
const { msg } = h;
const { seedLargeCatalogue, pid, ID } = require('./stub-api.cjs');

const CATEGORY_COUNT = 4;
const SIZES = [50, 200];

/** A restaurant-wide Product read: `GET /products` without a `categoryId` -- the whole catalogue. */
function isFullCatalogueRead(call) {
  return call.method === 'GET' && call.path.endsWith('/products') && !call.query.includes('categoryId');
}

/** The requests of one step, with the bytes they transferred. */
function stepCalls(stub, from) {
  const calls = stub.state.calls.slice(from);
  const reads = calls.filter((call) => call.method === 'GET');
  return {
    requests: calls.length,
    reads: reads.length,
    fullCatalogueReads: reads.filter(isFullCatalogueRead).length,
    bytes: calls.reduce((sum, call) => sum + (call.answer?.bytes ?? 0), 0),
    paths: reads.map((call) => `${call.path}${call.query || ''}`),
  };
}

/** One measured step: an action and the wait that ends it. */
async function measure(stub, action, settle) {
  const from = stub.state.calls.length;
  const started = Date.now();
  await action();
  await settle();
  const ms = Date.now() - started;
  return { ms, ...stepCalls(stub, from) };
}

function report(line) {
  console.log(`[perf] ${line}`);
  const file = process.env.K2_MEASURE_OUT;
  if (file) {
    require('node:fs').appendFileSync(file, `${line}\n`);
  }
}

for (const size of SIZES) {
  const perCategory = Math.ceil(size / CATEGORY_COUNT);

  test.describe(`catalogue of ${size} products`, () => {
    test('the workspace reads the whole catalogue once and the editor only what it needs', async ({ page, context }) => {
      const catalogue = seedLargeCatalogue({ count: size, categoryCount: CATEGORY_COUNT });
      const stub = await h.start(context, { catalogue });

      // 1. The workspace opens on "All products" (the default view of a fresh workspace).
      const from = stub.state.calls.length;
      const started = Date.now();
      await page.goto(h.PAGE);
      await h.rows(page).first().waitFor();
      const open = { ms: Date.now() - started, ...stepCalls(stub, from) };
      report(`size=${size} step=open requests=${open.requests} reads=${open.reads} full=${open.fullCatalogueReads} bytes=${open.bytes} ms=${open.ms} paths=${JSON.stringify(open.paths)}`);

      // 2. A Category opens: only that Category's Products are needed.
      const category = await measure(
        stub,
        () => h.categoryButton(page, 'Category 2').click(),
        async () => {
          await expect.poll(() => h.rows(page).count()).toBe(perCategory);
        },
      );
      report(`size=${size} step=category requests=${category.requests} reads=${category.reads} full=${category.fullCatalogueReads} bytes=${category.bytes} ms=${category.ms} paths=${JSON.stringify(category.paths)}`);

      // 3. "All products" opens: every Product of the Menu -- from the catalogue the rail's counts already read.
      const all = await measure(
        stub,
        () => h.allProductsButton(page).click(),
        async () => {
          await expect.poll(() => h.rows(page).count()).toBe(size);
        },
      );
      report(`size=${size} step=all requests=${all.requests} reads=${all.reads} full=${all.fullCatalogueReads} bytes=${all.bytes} ms=${all.ms} paths=${JSON.stringify(all.paths)}`);

      // The workspace's own reads: the whole catalogue is read once per visit, whatever the User opens.
      const workspaceReads = stub.state.calls.filter(isFullCatalogueRead).length;
      expect(workspaceReads, `the workspace must read the whole catalogue once per visit (size ${size})`).toBe(1);

      // 4. The editor opens one Product. Phase 6A-7: the editor still reads the Restaurant's whole catalogue
      //    (the Suggestions candidates are the Menu's whole Product list, and the API can only scope Products to a
      //    Category), so the single-Product read is deferred to D8 -- see the Phase 6 plan document.
      const editor = await measure(
        stub,
        () => page.goto(h.EDIT(pid(1000))),
        () => h.saveButton(page).waitFor(),
      );
      report(`size=${size} step=editor requests=${editor.requests} reads=${editor.reads} full=${editor.fullCatalogueReads} bytes=${editor.bytes} ms=${editor.ms} paths=${JSON.stringify(editor.paths)}`);

      // ---- the request pattern that must hold ----------------------------------------------
      // A Category never needs the whole catalogue.
      expect(category.fullCatalogueReads, `a Category view must not read the whole catalogue (size ${size})`).toBe(0);
      // The editor's own read is the documented D8 deferral: it is counted here, not forbidden.
      expect(editor.fullCatalogueReads, `the editor reads the catalogue once per open (size ${size})`).toBeLessThanOrEqual(2);
    });
  });
}

test('switching Menu and opening a Category of it does not read the whole catalogue again', async ({ page, context }) => {
  const stub = await h.openMenu(page, context, { wait: 'list' });
  const before = stub.state.calls.filter(isFullCatalogueRead).length;

  // Another Menu: its Categories are read, the Restaurant's Product catalogue is not.
  const switched = await measure(
    stub,
    () => page.getByRole('combobox', { name: msg('en', 'menu.menus.label') }).selectOption(ID.menuBrunch),
    async () => {
      await expect(h.categoryButton(page, 'Brunch Plates')).toBeVisible();
    },
  );
  report(`size=default step=menu-switch requests=${switched.requests} reads=${switched.reads} full=${switched.fullCatalogueReads} bytes=${switched.bytes} ms=${switched.ms}`);
  expect(switched.fullCatalogueReads, 'another Menu must not read the whole catalogue').toBe(0);

  // And its Category: one scoped read, no catalogue.
  const category = await measure(
    stub,
    () => h.categoryButton(page, 'Brunch Plates').click(),
    async () => {
      await expect.poll(() => h.rows(page).count()).toBe(1);
    },
  );
  report(`size=default step=other-menu-category requests=${category.requests} reads=${category.reads} full=${category.fullCatalogueReads} bytes=${category.bytes} ms=${category.ms}`);
  expect(category.fullCatalogueReads, 'a Category of another Menu must not read the whole catalogue').toBe(0);

  const after = stub.state.calls.filter(isFullCatalogueRead).length;
  expect(after, 'the whole visit reads the catalogue once').toBe(before);
});
