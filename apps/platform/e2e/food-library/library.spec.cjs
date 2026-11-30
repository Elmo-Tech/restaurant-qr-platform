/* eslint-disable @typescript-eslint/no-require-imports -- isolated Playwright tests */
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { ids, BASE, ORIGIN } = require("./fixture-api.cjs");

const evidence = process.env.WAYTA_FOOD_BROWSER_ARTIFACTS;
const state = async (request) =>
  (await request.get(BASE + "/__qa/state")).json();
const card = (page, name) =>
  page
    .locator("article")
    .filter({ has: page.getByRole("button", { name, exact: true }) });
const snapshot = (page, name) =>
  page.screenshot({ path: path.join(evidence, name + ".png"), fullPage: true });
async function open(page, locale = "en", dark = false) {
  await page
    .context()
    .addCookies([{ name: "platform_ui_locale", value: locale, url: ORIGIN }]);
  await page.addInitScript(
    (mode) => localStorage.setItem("platform_theme", mode),
    dark ? "dark" : "light",
  );
  await page.goto("/food-library");
  await expect(page.locator("article")).toHaveCount(4);
  const group = page.getByLabel(locale === "ar" ? "المجموعة" : "Group", { exact: true });
  if (page.viewportSize().width < 640) {
    await expect(group).toBeHidden();
    await page.getByRole("button", { name: locale === "ar" ? "الفلاتر" : "Filters", exact: true }).click();
  }
  await expect(group).toBeEnabled();
}
async function noOverflow(page) {
  const size = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }));
  expect(size.scroll).toBeLessThanOrEqual(size.width + 1);
}
async function modalFits(dialog, page) {
  await expect(dialog).toBeVisible();
  const rect = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height + 1);
}
test.beforeEach(async ({ request }) => {
  expect((await request.post(BASE + "/__qa/reset")).ok()).toBeTruthy();
});

test("desktop LTR: dependent filters, legacy state as tag, multilingual draft and single approval", async ({
  page,
  request,
}) => {
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await noOverflow(page);
  await expect(page.getByLabel("Sector", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Photo state", { exact: true })).toHaveCount(0);
  await page.getByLabel("Group", { exact: true }).selectOption(ids.cafe);
  await page.getByLabel("Category", { exact: true }).selectOption(ids.cold);
  await page
    .getByLabel("Subcategory", { exact: true })
    .selectOption(ids.smoothieSub);
  await expect(page.locator("article")).toHaveCount(1);
  await expect(card(page, "Archived smoothie")).toBeVisible();
  await page.getByLabel("Group", { exact: true }).selectOption(ids.restaurants);
  await expect(page.getByLabel("Category", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Subcategory", { exact: true })).toBeDisabled();
  await expect(page.locator("article")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Filter by tags", exact: true })
    .click();
  await page.getByLabel("Filter by tags", { exact: true }).fill("Mozzarella");
  await page.getByRole("button", { name: /Mozzarella MOZZARELLA/ }).click();
  await expect(page.getByLabel("Filter by tags", { exact: true })).toHaveValue("");
  await expect(page.locator("article")).toHaveCount(1);
  await expect(card(page, "Margherita draft")).toBeVisible();
  await page
    .getByRole("button", { name: "Reset filters", exact: true })
    .click();
  await expect(page.locator("article")).toHaveCount(4);
  await snapshot(page, "desktop-en-light-gallery");
  await page
    .getByRole("button", { name: "Edit image: Legacy smoothie", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Image details" });
  await expect(dialog).toBeVisible();
  await modalFits(dialog, page);
  await expect(
    dialog.getByRole("button", { name: "Approve & publish", exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel("Group", { exact: true }).selectOption(ids.cafe);
  await dialog.getByLabel("Category", { exact: true }).selectOption(ids.cold);
  await dialog
    .getByLabel("Subcategory", { exact: true })
    .selectOption(ids.smoothieSub);
  await dialog
    .getByText("Optional names (Arabic, English, Italian)", { exact: true })
    .click();
  await dialog
    .getByLabel("Italian name", { exact: true })
    .fill("Frullato fragola");
  await dialog
    .getByRole("button", { name: "+ Ready to serve", exact: true })
    .click();
  await dialog.getByLabel("Canonical tags", { exact: true }).fill("Strawberry");
  await dialog.getByRole("button", { name: /Strawberry STRAWBERRY/ }).click();
  await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    dialog.getByText("Draft saved.", { exact: false }),
  ).toBeVisible();
  const data = await state(request);
  expect(data.rows.find((row) => row.id === ids.legacy)).toMatchObject({
    revision: 1,
    status: "DRAFT",
    taxonomyManaged: true,
    categoryId: ids.cold,
    subcategoryId: ids.smoothieSub,
    nameIt: "Frullato fragola",
  });
  const save = data.calls.find((call) => call.method === "PATCH");
  expect(save.body).toMatchObject({
    expectedRevision: 0,
    categoryId: ids.cold,
    subcategoryId: ids.smoothieSub,
  });
  expect(save.body.tagIds).toEqual(
    expect.arrayContaining([ids.smoothieTag, ids.strawberryTag, ids.readyTag]),
  );
  expect(save.body).not.toHaveProperty("presentation");
  expect(save.body).not.toHaveProperty("sectors");
  await snapshot(page, "desktop-en-editor");
  page.once("dialog", (event) => event.accept());
  await dialog
    .getByRole("button", { name: "Approve & publish", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    card(page, "Legacy smoothie").getByText("Published", { exact: true }),
  ).toBeVisible();
  const published = await state(request);
  expect(published.rows.find((row) => row.id === ids.legacy)).toMatchObject({
    status: "PUBLISHED",
    revision: 2,
  });
  expect(
    published.calls.find((call) => call.path === "/approve-and-publish").body,
  ).toEqual({ images: [{ id: ids.legacy, expectedRevision: 1 }] });
  expect(
    published.calls.some((call) => /\/review$|^\/publish$/.test(call.path)),
  ).toBe(false);
});

test("360px RTL dark: bulk tags, approval confirmation, archive and restore", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, "ar", true);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await noOverflow(page);
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: مارغريتا", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: سموذي قديم", exact: true })
    .check();
  await expect(
    page.getByRole("button", { name: "اعتماد ونشر المحدد", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: سموذي قديم", exact: true })
    .uncheck();
  await page.getByRole("button", { name: "تعديل جماعي", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await modalFits(dialog, page);
  await dialog.getByLabel("إضافة وسوم", { exact: true }).fill("Ready to serve");
  await dialog
    .getByRole("button", { name: /جاهز للتقديم READY_TO_SERVE/ })
    .click();
  await dialog.getByLabel("إزالة وسوم", { exact: true }).fill("Mozzarella");
  await dialog.getByRole("button", { name: /موزاريلا MOZZARELLA/ }).click();
  await snapshot(page, "mobile-ar-dark-bulk");
  await dialog
    .getByRole("button", { name: "تطبيق على المحدد", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("article")).toHaveCount(4);
  let data = await state(request);
  expect(
    data.calls.find((call) => call.path === "/taxonomy-bulk-apply").body,
  ).toEqual({
    images: [{ id: ids.draft, expectedRevision: 3 }],
    addTagIds: [ids.readyTag],
    removeTagIds: [ids.cheeseTag],
  });
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: مارغريتا", exact: true })
    .check();
  await page
    .getByRole("button", { name: "اعتماد ونشر المحدد", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await modalFits(dialog, page);
  await expect(
    dialog.getByRole("button", { name: "اعتماد ونشر المحدد", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await snapshot(page, "mobile-ar-dark-confirm");
  await dialog
    .getByRole("button", { name: "اعتماد ونشر المحدد", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    card(page, "مارغريتا").getByText("منشورة", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: مارغريتا", exact: true })
    .check();
  await page.getByRole("button", { name: "أرشفة المحدد", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "أرشفة المحدد", exact: true })
    .click();
  await expect(
    card(page, "مارغريتا").getByText("مؤرشفة", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: "تحديد الصورة: مارغريتا", exact: true })
    .check();
  await page
    .getByRole("button", { name: "استعادة المحدد", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "استعادة المحدد", exact: true })
    .click();
  await expect(
    card(page, "مارغريتا").getByText("مسودة", { exact: true }),
  ).toBeVisible();
  data = await state(request);
  expect(data.rows.find((row) => row.id === ids.draft)).toMatchObject({
    status: "DRAFT",
    revision: 7,
    reviewedAt: null,
    publishedAt: null,
  });
  await noOverflow(page);
  await snapshot(page, "mobile-ar-dark-gallery");
  const opener = page.getByRole("button", {
    name: "تعديل الصورة: مارغريتا",
    exact: true,
  });
  await opener.click();
  dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await modalFits(dialog, page);
  await snapshot(page, "mobile-ar-dark-editor");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
});

test("network failure is retryable and stale approval is refused", async ({
  page,
  request,
}) => {
  await open(page);
  await page.route(
    (url) =>
      url.origin === BASE && url.pathname === "/api/v1/platform/food-images",
    (route) => route.abort("failed"),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  // Next.js also renders a route-announcer with role="alert".
  // Assert the specific, visible library error rather than every page alert.
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not reach the API. Try again." }),
  ).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.locator("article")).toHaveCount(4);
  await page
    .getByRole("checkbox", {
      name: "Select image: Margherita draft",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Approve & publish selected", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").check();
  await request.post(BASE + "/__qa/stale");
  await dialog
    .getByRole("button", { name: "Approve & publish selected", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "This image changed elsewhere",
  );
  expect(
    (await state(request)).rows.find((row) => row.id === ids.draft).status,
  ).toBe("DRAFT");
  await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("article")).toHaveCount(4);
  await expect(
    page.getByRole("checkbox", {
      name: "Select image: Margherita draft",
      exact: true,
    }),
  ).not.toBeChecked();
});

for (const width of [390, 430]) {
  test(width + "px mobile filter collapse and keyboard focus", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "ar", width === 430);
    await noOverflow(page);
    const toggle = page.getByRole("button", { name: "الفلاتر", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByLabel("المجموعة", { exact: true })).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByLabel("المجموعة", { exact: true })).toBeVisible();
    await noOverflow(page);
    await snapshot(page, "mobile-ar-filters-" + width);
  });
}

test("archived-only permanent deletion, explicit confirmation and pending cleanup retry", async ({ page, request }) => {
  await open(page);
  await page.getByRole("button", { name: "Edit image: Margherita draft", exact: true }).click();
  let editor = page.getByRole("dialog", { name: "Image details" });
  await expect(editor.getByRole("button", { name: "Delete permanently" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Edit image: Archived smoothie", exact: true }).click();
  editor = page.getByRole("dialog", { name: "Image details" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await editor.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(editor).toBeVisible();
  expect((await state(request)).rows).toHaveLength(4);
  await request.post(BASE + "/__qa/fail-cleanup");
  page.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.locator("article")).toHaveCount(3);
  await expect(page.getByText("Pending file cleanup", { exact: true })).toBeVisible();
  const deletion = (await state(request)).calls.find((call) => call.path.endsWith("/permanent-delete"));
  expect(deletion.body).toEqual({ expectedRevision: 2, confirmation: "DELETE" });
  await page.getByRole("button", { name: "Retry file cleanup", exact: true }).click();
  await expect(page.getByText("Pending file cleanup", { exact: true })).toHaveCount(0);
  expect((await state(request)).pending).toHaveLength(0);
});
