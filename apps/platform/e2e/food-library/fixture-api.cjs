/* eslint-disable @typescript-eslint/no-require-imports -- isolated browser fixture, no production backend */
"use strict";
const http = require("node:http");
const assert = require("node:assert/strict");

const id = (n) => "f1000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ids = {
  cafe: id(1),
  restaurants: id(2),
  cold: id(3),
  pizza: id(4),
  smoothieSub: id(5),
  margheritaSub: id(6),
  smoothieTag: id(7),
  strawberryTag: id(8),
  readyTag: id(9),
  pizzaTag: id(10),
  cheeseTag: id(11),
  legacy: id(12),
  draft: id(13),
  published: id(14),
  archived: id(15),
};
const labels = (id, code, nameAr, nameEn, nameIt) => ({
  id,
  code,
  nameAr,
  nameEn,
  nameIt,
  sortOrder: 0,
});
const sub = (id, code, nameAr, nameEn, nameIt, categoryId) => ({
  ...labels(id, code, nameAr, nameEn, nameIt),
  categoryId,
});
const smoothieSub = sub(
  ids.smoothieSub,
  "COLD_DRINKS__SMOOTHIE",
  "سموذي",
  "Smoothie",
  "Frullato",
  ids.cold,
);
const margheritaSub = sub(
  ids.margheritaSub,
  "PIZZAS__MARGHERITA_PIZZA",
  "مارغريتا",
  "Margherita",
  "Margherita",
  ids.pizza,
);
const cold = {
  ...labels(
    ids.cold,
    "COLD_DRINKS",
    "مشروبات باردة",
    "Cold beverages",
    "Bevande fredde",
  ),
  groupId: ids.cafe,
  subcategories: [smoothieSub],
};
const pizza = {
  ...labels(ids.pizza, "PIZZAS", "بيتزا", "Pizza", "Pizza"),
  groupId: ids.restaurants,
  subcategories: [margheritaSub],
};
const groups = [
  {
    ...labels(
      ids.restaurants,
      "RESTAURANTS",
      "مطاعم",
      "Restaurants",
      "Ristoranti",
    ),
    categories: [pizza],
  },
  {
    ...labels(
      ids.cafe,
      "CAFES_BEVERAGES",
      "كافيهات ومشروبات",
      "Cafés & beverages",
      "Caffetterie e bevande",
    ),
    categories: [cold],
  },
];
const tags = [
  {
    ...labels(ids.smoothieTag, "SMOOTHIE", "سموذي", "Smoothie", "Frullato"),
    group: "DRINK",
  },
  {
    ...labels(
      ids.strawberryTag,
      "STRAWBERRY",
      "فراولة",
      "Strawberry",
      "Fragola",
    ),
    group: "INGREDIENT",
  },
  {
    ...labels(
      ids.readyTag,
      "READY_TO_SERVE",
      "جاهز للتقديم",
      "Ready to serve",
      "Pronto da servire",
    ),
    group: "PREPARATION",
  },
  {
    ...labels(ids.pizzaTag, "PIZZA", "بيتزا", "Pizza", "Pizza"),
    group: "DISH",
  },
  {
    ...labels(
      ids.cheeseTag,
      "MOZZARELLA",
      "موزاريلا",
      "Mozzarella",
      "Mozzarella",
    ),
    group: "INGREDIENT",
  },
];
const tag = (value) => tags.find((item) => item.id === value);
function classify(image, categoryId, subcategoryId) {
  const group = groups.find((g) =>
    g.categories.some((c) => c.id === categoryId),
  );
  const category = group?.categories.find((c) => c.id === categoryId);
  assert(!categoryId || category);
  const subcategory = category?.subcategories.find(
    (s) => s.id === subcategoryId,
  );
  assert(!subcategoryId || subcategory);
  return {
    ...image,
    categoryId,
    subcategoryId,
    group: group
      ? labels(group.id, group.code, group.nameAr, group.nameEn, group.nameIt)
      : null,
    category: category ?? null,
    subcategory: subcategory ?? null,
  };
}
function image(id, name, extra = {}) {
  return {
    id,
    name,
    nameAr: null,
    nameEn: null,
    nameIt: null,
    revision: 0,
    taxonomyManaged: false,
    categoryId: null,
    subcategoryId: null,
    group: null,
    category: null,
    subcategory: null,
    originalFilename: "fixture.webp",
    assetPath: "/media/fixture.webp",
    status: "DRAFT",
    presentation: "UNSPECIFIED",
    sectors: [],
    tags: [],
    reviewedAt: null,
    publishedAt: null,
    createdAt: "2026-11-29T12:00:00.000Z",
    ...extra,
  };
}
function initialImages() {
  return [
    image(ids.legacy, "Legacy smoothie", {
      nameAr: "سموذي قديم",
      presentation: "READY_TO_SERVE",
      sectors: ["CAFE"],
      tags: [tag(ids.smoothieTag)],
    }),
    classify(
      image(ids.draft, "Margherita draft", {
        nameAr: "مارغريتا",
        taxonomyManaged: true,
        revision: 3,
        tags: [tag(ids.pizzaTag), tag(ids.cheeseTag)],
      }),
      ids.pizza,
      ids.margheritaSub,
    ),
    classify(
      image(ids.published, "Published pizza", {
        nameAr: "بيتزا منشورة",
        status: "PUBLISHED",
        taxonomyManaged: true,
        revision: 5,
        tags: [tag(ids.pizzaTag)],
        reviewedAt: "2026-11-29T12:00:00.000Z",
        publishedAt: "2026-11-29T12:00:00.000Z",
      }),
      ids.pizza,
      null,
    ),
    classify(
      image(ids.archived, "Archived smoothie", {
        nameAr: "سموذي مؤرشف",
        status: "ARCHIVED",
        taxonomyManaged: true,
        revision: 2,
        tags: [tag(ids.smoothieTag)],
      }),
      ids.cold,
      ids.smoothieSub,
    ),
  ];
}
const ORIGIN = "http://127.0.0.1:3001";
const PORT = 4009;
const BASE = "http://127.0.0.1:" + PORT;
module.exports = { ids, BASE, ORIGIN };

if (require.main === module) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.WAYTA_FOOD_BROWSER_FIXTURE, "1");
  let rows = initialImages();
  let calls = [];
  let pending = [];
  let failCleanup = false;
  const matches = (item, q) =>
    !q ||
    [item.code, item.name, item.nameAr, item.nameEn, item.nameIt].some(
      (v) => typeof v === "string" && v.toLowerCase().includes(q.toLowerCase()),
    );
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, BASE);
    const route = url.pathname;
    const method = req.method;
    res.setHeader("Access-Control-Allow-Origin", ORIGIN);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
    res.setHeader("Cache-Control", "no-store");
    const json = (data, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const fail = (code, status = 409) =>
      json({ error: { code, message: code } }, status);
    try {
      if (method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (route === "/__qa/health") return json({ ok: true });
      if (route === "/__qa/reset" && method === "POST") {
        rows = initialImages();
        calls = [];
        pending = [];
        failCleanup = false;
        return json({ ok: true });
      }
      if (route === "/__qa/state") return json({ rows, calls, pending });
      if (route === "/__qa/fail-cleanup" && method === "POST") {
        failCleanup = true;
        return json({ ok: true });
      }
      if (route === "/__qa/stale" && method === "POST") {
        const row = rows.find((item) => item.id === ids.draft);
        row.revision++;
        return json({ ok: true });
      }
      if (route === "/api/v1/platform/auth/me")
        return json({
          data: {
            id: id(99),
            email: "qa@example.test",
            displayName: "Browser fixture",
          },
        });
      if (route === "/api/v1/platform/food-tags")
        return json({
          data: tags.filter((item) =>
            matches(item, url.searchParams.get("search")),
          ),
        });
      if (route === "/api/v1/platform/food-tags/suggest")
        return json({ data: tags.filter((item) => item.code === "SMOOTHIE") });
      const path = route.replace(/^\/api\/v1\/platform\/food-images/, "");
      if (!route.startsWith("/api/v1/platform/food-images"))
        return fail("NOT_FOUND", 404);
      if (method === "GET" && path === "/pending-deletions")
        return json({ data: pending });
      if (method === "GET" && path === "/taxonomy")
        return json({ data: groups });
      if (method === "GET" && path === "") {
        const q = url.searchParams;
        const selected = (q.get("tagIds") ?? "").split(",").filter(Boolean);
        const result = rows.filter(
          (row) =>
            (!q.get("status") || row.status === q.get("status")) &&
            (!q.get("groupId") || row.group?.id === q.get("groupId")) &&
            (!q.get("categoryId") || row.categoryId === q.get("categoryId")) &&
            (!q.get("subcategoryId") ||
              row.subcategoryId === q.get("subcategoryId")) &&
            (!q.get("classification") ||
              (q.get("classification") === "CLASSIFIED"
                ? !!row.categoryId
                : !row.categoryId)) &&
            selected.every((id) => row.tags.some((tag) => tag.id === id)) &&
            (matches(row, q.get("search")) ||
              row.tags.some((tag) => matches(tag, q.get("search")))),
        );
        calls.push({ method, path, query: Object.fromEntries(q) });
        const page = Number(q.get("page") ?? 1),
          pageSize = Number(q.get("pageSize") ?? 24);
        return json({
          data: {
            items: result.slice((page - 1) * pageSize, page * pageSize),
            total: result.length,
            page,
            pageSize,
          },
        });
      }
      const [, imageId, operation] = path.split("/");
      if (method === "GET" && operation === "preview") {
        // Synthetic fixture tile, not a real food photo. Never contacts the image library.
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        res.end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#e3c8a3"/><circle cx="200" cy="150" r="92" fill="#faf6ee"/><circle cx="200" cy="150" r="68" fill="#bd784f"/><path d="M155 160L205 100L251 161L195 208Z" fill="#d9b96e"/></svg>',
        );
        return;
      }
      if (method === "GET" && imageId) {
        const row = rows.find((item) => item.id === imageId);
        return row ? json({ data: row }) : fail("FOOD_IMAGE_NOT_FOUND", 404);
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      calls.push({ method, path, body });
      if (method === "POST" && operation === "permanent-delete") {
        const row = rows.find((item) => item.id === imageId);
        if (!row) return fail("FOOD_IMAGE_NOT_FOUND", 404);
        if (row.revision !== body.expectedRevision)
          return fail("FOOD_IMAGE_CHANGED");
        if (row.status !== "ARCHIVED") return fail("FOOD_IMAGE_NOT_ARCHIVED");
        if (body.confirmation !== "DELETE") return fail("CONFIRMATION_REQUIRED", 400);
        rows = rows.filter((item) => item.id !== imageId);
        if (failCleanup) {
          pending.push({
            imageId,
            name: row.name,
            requestedAt: "2026-11-30T00:00:00.000Z",
          });
          failCleanup = false;
          return json({ data: { id: imageId, cleanupPending: true } });
        }
        return json({ data: { id: imageId, cleanupPending: false } });
      }
      if (method === "POST" && operation === "retry-delete-cleanup") {
        pending = pending.filter((row) => row.imageId !== imageId);
        return json({ data: { id: imageId, cleanupPending: false } });
      }
      if (method === "PATCH" && operation === "metadata") {
        const current = rows.find((item) => item.id === imageId);
        if (!current) return fail("FOOD_IMAGE_NOT_FOUND", 404);
        if (current.revision !== body.expectedRevision)
          return fail("FOOD_IMAGE_CHANGED");
        const updated = classify(
          {
            ...current,
            name: body.name,
            nameAr: body.nameAr,
            nameEn: body.nameEn,
            nameIt: body.nameIt,
            tags: body.tagIds.map(tag),
            taxonomyManaged: true,
            status: "DRAFT",
            revision: current.revision + 1,
            reviewedAt: null,
            publishedAt: null,
          },
          body.categoryId,
          body.subcategoryId,
        );
        rows = rows.map((item) => (item.id === imageId ? updated : item));
        return json({ data: updated });
      }
      if (
        method === "POST" &&
        [
          "/approve-and-publish",
          "/taxonomy-bulk-apply",
          "/bulk-archive",
          "/bulk-restore",
        ].includes(path)
      ) {
        const batch = body.images.map((ref) =>
          rows.find((row) => row.id === ref.id),
        );
        if (
          batch.some(
            (row, i) =>
              !row || row.revision !== body.images[i].expectedRevision,
          )
        )
          return fail("FOOD_IMAGE_CHANGED");
        if (
          path === "/approve-and-publish" &&
          batch.some(
            (row) =>
              row.status !== "DRAFT" ||
              !row.taxonomyManaged ||
              !row.categoryId ||
              !row.tags.length,
          )
        )
          return fail("FOOD_IMAGE_METADATA_REQUIRED");
        rows = rows.map((row) => {
          if (!batch.some((item) => item.id === row.id)) return row;
          const changed = { ...row, revision: row.revision + 1 };
          if (path === "/bulk-archive")
            return { ...changed, status: "ARCHIVED" };
          if (path === "/bulk-restore")
            return {
              ...changed,
              status: "DRAFT",
              reviewedAt: null,
              publishedAt: null,
            };
          if (path === "/approve-and-publish")
            return {
              ...changed,
              status: "PUBLISHED",
              reviewedAt: "2026-11-30T00:00:00.000Z",
              publishedAt: "2026-11-30T00:00:00.000Z",
            };
          const wanted = new Set([
            ...row.tags.map((t) => t.id),
            ...(body.addTagIds ?? []),
          ]);
          if (!row.taxonomyManaged && row.presentation === "READY_TO_SERVE")
            wanted.add(ids.readyTag);
          for (const remove of body.removeTagIds ?? []) wanted.delete(remove);
          const updated = {
            ...changed,
            status: "DRAFT",
            reviewedAt: null,
            publishedAt: null,
            tags: [...wanted].map(tag),
            taxonomyManaged: true,
          };
          return body.categoryId === undefined
            ? updated
            : classify(updated, body.categoryId, body.subcategoryId ?? null);
        });
        return json({
          data: {
            published: batch.length,
            archived: batch.length,
            restored: batch.length,
            updated: batch.length,
          },
        });
      }
      return fail("UNEXPECTED_FIXTURE_ROUTE", 404);
    } catch (error) {
      console.error(error);
      return fail("FIXTURE_ERROR", 500);
    }
  });
  server.listen(PORT, "127.0.0.1");
}
