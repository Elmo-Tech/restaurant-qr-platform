# WAYTA — Smart Product Image Matching: owner-approved discovery handoff

**Date:** 2026-11-30  
**Repository:** `Elmo-Tech/restaurant-qr-platform`  
**Feature branch:** `feat/smart-product-image-matching`  
**Branch base at creation:** `f73b8517aaa8c00764549c80197408a99bf13330` (latest main verified immediately before branch creation)  
**Status:** Owner authorized feature-branch implementation after UX review. The scope amendment at the end supersedes automatic matching and expands to Categories. No production database writes, merge to main or deployment authorized.  
**Next conversation:** Read this entire handoff and the relevant live repository sources, discuss the technical plan, and wait for explicit owner approval before implementation. Do not restart the functional discovery.

## 1. Goal and boundaries

Use the existing centrally curated WAYTA Food Image Library to suggest appropriate existing photographs to restaurant staff when creating/editing a Product or importing a Menu. No external matching API, paid API key, generative image model, arbitrary Internet image retrieval, or new infrastructure is approved. Use the existing NestJS/PostgreSQL/Prisma and Next.js npm-workspace architecture. The server owns matching, authorization, assignment, and lifecycle validation. Treat this as a deterministic image recommendation feature, not an AI generation feature.

Keep the restaurant's Menu -> Category -> Product model unchanged. The library's Group -> Category -> optional Subcategory and Tags are internal search metadata, not new restaurant concepts. Never create or force restaurant Groups, Subcategories, Tags, or library taxonomy mappings on the restaurant's categories/products. No new columns on Product or Category for this feature; reuse the existing Product.primaryImageAssetPath. Do not modify Excel columns, restaurant translation model, Guest template rendering, variants, modifiers, discounts, availability, pricing, or checkout behavior. Preserve the customer's existing workflows.

## 2. Owner-approved functional decisions

| Decision | Approved behavior |
| --- | --- |
| Entitlement | Available to every plan that already allows menu management; no separate paid/add-on entitlement introduced by this task. Existing actual feature grants, restaurant overrides and scoped permissions still apply. MENU_IMPORT entitlement continues to gate starting an import. Do not derive access solely from package or role names. |
| Product editor | Automatic suggestions for new products and existing products without images, after sufficient name input. Existing image is never silently overwritten. For an existing image, changing it is explicit via a suggestion action (e.g. "اقتراح صور أخرى") or the existing upload action. |
| Library exposure | Suggestions only; no staff library browsing, manual library search, taxonomy selector, tag picker, or general catalog screen. |
| Matching | Strict semantic matching against product type and decisive ingredients/preparation, using multilingual names, context and approved library metadata. Prefer no match to a misleading photo. |
| User approval | Product staff explicitly choose an image. No automatic assignment to a live product. |
| Menu import | Stay on the existing Import Review screen. Two paths: "استيراد بدون صور" (unchanged original flow), or "اقتراح صور" (loads suggestions into the same review). No separate wizard page. |
| Bulk selection | Best strong matching photo selected by default in the review only; staff can deselect each photo, select/deselect all eligible photos, review and explicitly import the selected images together. Products with no match import normally. |
| Alternatives | Under a suggested thumbnail, show "بدائل أكثر" only when another suitable published candidate exists. Open a small product-specific Modal on desktop / Bottom Sheet on mobile; choose from the matching photos, confirm or cancel. No manual browsing or search inside this selector. |
| Storage | Shared reference only. Store the same canonical relative library assetPath in the existing primaryImageAssetPath. One physical photo, not one copy per product or restaurant. Same image may be selected by multiple products in one or multiple restaurants. No hard-link/copy-based workaround. |
| Archive | Archived library images stop appearing in new suggestions/assignments but remain served to already-linked products. |
| Deletion/replacement | Removing or replacing a shared product image removes/changes the reference only; never unlink the library file. A library image in use cannot be permanently deleted. An archived unused image can be deleted by the existing guarded process after revalidating all references. |
| Stale suggestions | If a proposed image becomes unavailable before approval, report the affected selection and allow continuation without that image after explicit review. Do not substitute a different photo invisibly or silently overwrite a product. |
| Scope | Restaurant Dashboard create/edit Product and Menu Import only. Platform Onboarding import integration deferred. No unrelated feature changes. |

The owner approved these functional points in the discussion on 2026-11-30, including the last review of strict matching, default strong-match selection, existing-photo behavior, shared-media lifecycle and deferred onboarding. The exact technical design remains open. The owner explicitly instructed: do not begin coding until they say so.

## 3. UX contract (approved direction, not a pixel-perfect implementation)

Preserve the existing Staff dashboard design language. Reuse current components, typography, spacing, semantic colors and button styles. Avoid visual AI slop: no decorative gradients, AI sparkles, excessive pills, generic card grids, unnecessary marketing text or disruptive large dialogs. Maintain responsive desktop and phone layouts, RTL/LTR, light/dark, keyboard navigation, visible focus, accessible dialogs, safe areas and no sticky-control overlap.

### Product create/edit

- Keep the existing image area and upload/remove controls. Suggestions appear naturally after a meaningful product name is entered for a product lacking an image. Name/category/description context is derived from existing form state; no additional mandatory form fields.
- Initial proposal: up to three strong images in a compact row; the exact cap, debounce and lazy fetching are technical/UX parameters to validate. A suggested ~600 ms debounce is not an approved hard requirement. Cancel/ignore stale responses, including locale, category and name changes.
- If there is no eligible match, hide the suggestions block; uploading an image still works. Existing photo persists unless explicitly changed. Changing the name refreshes suggestions, not the selected/saved image; distinguish stale choices if the new name invalidates the previous suggestion and require an explicit review where needed.
- In create mode the choice is staged until product creation/save succeeds (similar to the current pending upload); in edit mode preserve the existing photo-edit interaction contract and confirm deliberate replacement. Define exact failure/retry behavior in the plan, including a product saved without an optional image.
- A selected image is a choice, not an automatic mutation from a search response. A failed image lookup must not prevent normal product creation/edit/upload.

### Menu import — one review screen

Retain file upload, extraction, review/edit/include/exclude, price and translation validation, and product status controls. Change the approval area, not the import model or extraction format.

Initial actions (only when the existing review is otherwise eligible):
- **استيراد بدون صور** — original approval path, no matching requests required.
- **اقتراح صور** — request batch candidates for included import rows; show results inline without navigating away.

After suggestions load:
- Each existing product row shows a compact thumbnail (roughly 80 px in the mockup), current product name, price, selection state, and photo-only checkbox. Preserve the existing independent inclusion/exclusion control; toggling a photo must not exclude the product.
- Strong matches are preselected within the draft review. A count of selected photos and select-all/deselect-all applies only to eligible included rows. A row without a match shows a neutral empty state, no alternative button, and remains importable.
- Under the thumbnail show **بدائل أكثر** when there is more than one suitable image. Open a small selector titled with the product name, a compact grid of matching candidates, current selection, cancel and confirm. No global library search/filter. The alternative choice replaces the draft selection, not the physical file. The same source can be used for multiple products.
- Bottom actions: **استيراد بدون صور** and **استيراد مع [N] صور**. The latter count means selected product-image assignments, not distinct files. Selection/alternative changes remain review-only until the explicit import action.
- Keep controls in the current approval area; verify compact mobile treatment and safe scrolling. Avoid adding another mandatory step. Preserve all existing draft edits and status selection when suggestions load or fail.
- If a name/description/category, inclusion, underlying import draft or image state changes, invalidate/re-evaluate the affected candidate/selection, preserve valid reviewed choices and show a clear resolution path. Avoid loss of the user's review on reload/retry. Technical persistence strategy is NOT yet decided.
- Example mockup: Chicken Burger, Beef Burger, Double Chicken Burger each with photo thumbnail, alternatives and checkbox; a special unnamed meal without match; three selected assignments and two import actions. The sample images were illustrative, not verified live library images.

## 4. Live-code findings at branch base

Read the exact files again before implementing; older comments/spec status lines may predate merged releases.

| Area | Source and verified current behavior |
| --- | --- |
| Governing docs | AGENTS.md; apps/web/AGENTS.md; docs/00-product/PROJECT_DECISIONS.md DEC-073 and its amendments; docs/01-domain/PLATFORM_FOOD_IMAGE_LIBRARY_SPEC.md; FOOD_IMAGE_SAFE_DELETION.md; MENU_IMPORT_SPEC.md; MENU_SPEC.md. DEC-073 previously explicitly excluded tenant assignment; this handoff captures the new owner-approved scope and the next agent must record an explicit amendment before implementing. |
| Existing library | apps/api/src/platform/food-library/food-tag-matcher.ts has normalizeFoodText and suggestFoodTagCodes; deterministic full token/phrase matching, normalization of Arabic and accents, ambiguous cross-language aliases skipped. Extend/reuse carefully; no existing full Product Image Matching service. |
| Live dictionary | food-tag-dictionary.service.ts and food-tag-catalog.ts: AR/EN/IT labels and aliases; unique locale+normalized alias; editable dictionary; related-tag hints are NOT synonyms or evidence of ingredients/preparation. Read live DB metadata rather than assuming seed catalog never changes. |
| Taxonomy / status | apps/api/prisma/schema.prisma FoodImageAsset, FoodImageTag, FoodTagAlias, FoodImageCategory, FoodImageSubcategory; optional taxonomy for legacy rows; taxonomyManaged and revision; indexes by category/subcategory/status and tagId. FoodImageAsset has assetPath and sha256, status, human review/publication metadata, original and optional multilingual names. |
| Product image API | apps/api/src/menu/products.controller.ts POST/DELETE :productId/image; preflight tenant ownership, save generated UUID file, setProductImage / clearProductImage, then delete previous path best-effort. Product DTO never accepts arbitrary image path; keep this guarantee. |
| Product data | apps/api/src/menu/products.service.ts createProduct initially sets primaryImageAssetPath=null; setProductImage and clearProductImage currently read old path and update. Existing Product schema must not gain taxonomy/image-source columns. Review concurrency rather than assuming read-then-update is sufficient. |
| File operations | apps/api/src/storage/image-storage.service.ts saveImage, verifyImageIntegrity, deleteImage, deleteImageBestEffort, deleteFoodLibraryFile. Generic unlink is currently NOT shared-ownership aware. This is a hard blocker for direct path reuse, not a reason to disable safeguards. Audit all ordinary and maintenance deletion callers, not just Product controller. |
| Shared-path fence | apps/api/prisma/migrations/20261201120000_food_image_safe_deletion/migration.sql; food_library_reject_shared_path trigger currently refuses new live/deleted library path references, including products. food_library_path_in_use scans product, category, offer, restaurant branding, template settings, onboarding/contract JSON, promotion snapshots, menu-import price-options. Preserve all other fences and deleted identity reservations. Only narrowly extend authorized Product assignment with a forward migration, never edit an already-applied migration. |
| Library deletion | apps/api/src/platform/food-library/food-image-deletion.service.ts; archived-only, exact revision, reference check, receipt and audit committed before verified physical cleanup/retry. New assignment and permanent deletion must be serialized consistently. |
| Product editor | apps/web/src/app/staff/restaurants/[restaurantId]/menu/products/ProductEditor.tsx; ImageField, pendingImageFile, uploadImageNow, handleRemoveImage; create then upload and existing imageError partial-success handling. SuggestionsSection.tsx is EXISTING Guest cross-sell logic, not food photo suggestions; do not overwrite it. |
| Menu import Backend | apps/api/src/menu-import/menu-import.controller.ts, menu-import.service.ts, menu-import-feature.guard.ts. Start is gated by MENU_IMPORT; read/edit/approve guards use authenticated restaurant context and menu.manage, mutations require CSRF and all-branches scope. ApproveImportDto currently contains productStatus. Approval claims READY_FOR_REVIEW atomically, revalidates stored draft and creates/reuses categories, products and variants in one transaction. Product primaryImageAssetPath currently null. Second approval conflicts; don't create duplicates or split the existing atomic approval contract. |
| Menu import Frontend | apps/web/src/app/staff/restaurants/[restaurantId]/menu/import/ImportReview.tsx, MenuImportWorkspace.tsx and apps/web/src/lib/menu-import/{api,types,access}.ts. Review saves edits on blur and reloads the draft. DraftProduct has row id, included, localized names/descriptions, price/sizes/flags, matchedProductId. Prisma MenuImportProduct tracks createdProductId; no persisted photo selection field today. |
| Authorization | apps/web/src/lib/menu/capabilities.ts canManageMenu requires actual menu.manage permission and allBranches. Backend AuthGuard/RestaurantAccessGuard/PermissionGuard/AllBranchesRequiredGuard/CSRF authoritative. Reuse entitlement logic; never pass client-supplied restaurant IDs as authority. |
| Onboarding | apps/api/src/platform/onboarding/onboarding-menu-import.service.ts and onboarding-menu-writer.service.ts have a separate grant-controlled flow. Deferred, do not change. |

## 5. Non-negotiable shared-media safety

Owner chose reference-only to minimize storage, overriding the earlier assistant's copy recommendation. This changes the existing DEC-073 media-sharing contract; document and approve a narrow forward-compatible amendment. It does not authorize removing the safety fence broadly.

Plan a single authoritative assignment/cleanup contract that:
1. Accepts an opaque library image ID and version/expected identity as appropriate; resolves its canonical relative assetPath on the server after validating current PUBLISHED eligibility and file/provenance availability. Never accept an arbitrary user URL/path as image assignment authority. Verify the Product or draft row belongs to the authenticated restaurant and the caller is permitted to manage it.
2. Uses the existing Product.primaryImageAssetPath, no copies and no changes to Product/Category schema. Distinguishes library-owned (including archived or reserved/deleted library identities) from tenant-owned media for physical unlink. A restaurant must never delete shared storage, even on clear, replace, failed save, reset, maintenance or concurrent requests. Fail closed on uncertainty; do not trust only a browser flag.
3. Handles assignment/archive/delete and replace/clear races with a consistent locking/transaction protocol, including DB fence and deletion receipt handling. The current reference scan alone is not enough without compatible synchronization. Plan how to prevent direct path assignment to Draft/Archived/deleted media and preserve unrelated fences. The exact locking mechanism, index needs and migration design are not approved yet.
4. Allows existing archived links to render, blocks new assignments to archived assets, blocks permanent removal while any live/persisted reference remains (including legacy locations). Physical deletion is exclusively library-owned, using existing receipt, fingerprint verification and audit workflow. Preserve current uploaded tenant image behavior; cleanup a replaced private upload only after confirmed successful write and safe ownership/reference check.
5. Preserves source rights/provenance and publication review. Archive is not retroactive revocation of an assigned file; a legal/safety takedown or replacement across all restaurants is a separate unapproved design. Do not claim that public /media URLs make drafts confidential; the current static delivery model is unchanged. Staff APIs must not expose Draft/Archived metadata as candidates or disclose internal licensing/audit or other tenant data.
6. For import, validate selected included draft-row IDs and image IDs against the same job, restaurant and fresh stored draft; recheck at final approval in the existing all-or-nothing DB transaction. No filesystem copies or per-product browser fetch storm. If a selection is stale, allow explicit correction/skip; do not silently pick a replacement. Preserve original no-image path and duplicate-approval behavior.

## 6. Matching contract and cases

Use a common Backend matcher for Product Editor and batch import. Existing normalized multilingual aliases, names, Category/Subcategory and Tags give a strong basis. Actual scoring/thresholds/ranking are deferred to the technical plan; no numerical accuracy claims or percentage confidence without a measured evaluation set. No random fallback, related tag expansion treated as equivalence, or broad category override of explicit product identity. Use locale-aware resolution and conservative handling of ambiguous/mixed-language names. Taxonomy classification and recipe/preparation evidence are internal; do not infer RAW/COOKED from protein or restaurant type alone.

Expected behavior examples (only if appropriate eligible published photos exist):
- تشيكن برجر -> Chicken Burger, not beef; Beef Burger -> beef, not chicken.
- بيتزا مارجريتا -> Margherita; بيتزا سي فود must NOT receive Margherita merely because both are pizzas.
- فراولة + restaurant category عصائر -> strawberry juice; فراولة + ice cream -> strawberry ice cream when context supports it. If context is insufficient, no suggestion.
- ستيك مشوي -> suitable grilled steak, not raw beef; explicit raw ingredient names and prepared dishes must remain distinct.
- وجبة رقم 1 / سبيشيال ميكس without meaningful context -> no match.
- Generic names may use appropriate generic type photos, but do not introduce unverified decisive ingredients. Exact subtype and incompatible distinguishing ingredients/preparation matter.
- Two compatible products can deliberately reuse the same source image. Do not assume size variants make different preparation/ingredient claims.
- No eligible photo => zero candidates; never fill the result cap with poor matches. Alternative photos are also suitable, not a weaker generic/random fallback.

Consider bounded batch requests and paged/limited candidate queries using existing PostgreSQL indexes. Avoid N+1, repeated scans/dictionary reads per import row and new services such as Redis, pgvector, Elasticsearch or model inference without demonstrated need. Choose measured limits, timeouts, debounce, cache freshness/invalidation and ranking tests in the technical plan. The previous rough 100–200-item import example is a UX scenario, not a guaranteed throughput benchmark.

## 7. Production context (do not confuse with implementation authorization)

PR #106 merged at `ed3acc7884f14dc5c974d019d318a39bb3703853`. All 14 PR checks passed; GHCR build and the operator's deployment workflow succeeded. Production schema was applied. Operator verified taxonomy/tag seed output: 4 groups, 38 categories, 311 subcategories, 378 total tags (377 canonical + one existing custom), 71 photos. The previous production inventory was 70 Draft, 1 Published; the only published legacy asset was not one of the 68 proposed classified Draft assets. Human review confirmed 68 proposals and read-only verification returned approved=68, deferred=3, ready=68, applied=0, alreadyApplied=0. Last supplied apply terminal stopped at the backup confirmation prompt; no successful apply/post-verify output or off-server restore evidence was supplied in this conversation. Do NOT claim the backfill completed or that the photos are published. Recheck actual current inventory with approved read-only access before any production rollout of matching. Three deferred cases were generic COFFEE, custom raw-meat image, and an untagged Screenshot. Classification does not publish images. Only eligible published images may be suggested; the catalog may currently yield few or no matches. Legacy published assets with incomplete classification/metadata need an explicit eligibility policy; recommend excluding them until reviewed/classified, not publishing or reclassifying them implicitly. The original 69-photo owner quality/rights attestation is not independent third-party license verification. Preserve authorized sourcing and separate approval for publication. Do not publish, delete, backfill or access private production backups as part of this feature without separate authorization.

The feature branch was created from latest main `f73b8517aaa8c00764549c80197408a99bf13330`, not from the production deployment SHA or old library branch. Other work may continue on main; recheck branch divergence, exact base/head and CI before coding/merging. Never merge FOLIO draft PR #8 as part of this task. Do not reuse old CI results as evidence for new code.

## 8. What the new chat must do BEFORE implementation

Read this handoff, AGENTS.md and relevant domain/technical/UI specs plus the actual latest code. Compare feature branch and main, report material changes/conflicts. Present a detailed technical design for discussion, NOT implementation: matching algorithm and strict eligibility, narrow shared-media fence/ownership and concurrency design, API request/response shapes and permissions, import selection storage and approval consistency, editor and import UX/async states, migration compatibility, observability and rollback. Clearly distinguish approved behavior above from proposed engineering decisions. Do not silently add a new product relation, column, automatic mutation, external provider, entitlement or workflow. Propose acceptance criteria and test plan; agree outstanding engineering trade-offs with owner first. Record explicit decision/spec amendment once approved. No code until explicit owner instruction. When authorized, work in small reviewed checkpoints on this branch, isolated dev DB for migrations, test actual PG, never deploy or merge without separate instruction.

Minimum future acceptance coverage (not executed tests): multilingual strict matching, ambiguous/no-match, published/classified eligibility and stale responses; no cross-tenant/branch access; ID/path injection refusal; existing and archived linked image rendering; concurrent assignment vs archive/delete and concurrent replace/clear; retained single shared file across multiple tenants; refusal of deletion while referenced; preserved receipt/fences/legacy media behavior; optional-image and failure/retry create/edit; original import without images; batch suggestion select/deselect/alternative, included rows only, changed/stale selection, all-or-nothing approval and duplicate submission; no pricing/variant/add-on/checkout regressions; mobile RTL/LTR, light/dark, keyboard and accessibility. Use existing Playwright, Jest and real PostgreSQL integration patterns. No claims of tests passing before evidence.

## 9. ERP and handoff record

Title: Prepare Smart Product Image Matching Discovery Handoff  
Description: Record the owner-approved product-image suggestion experience for Product Editor and Menu Import, shared-file reference lifecycle, strict multilingual matching boundaries, unchanged restaurant product model, repository findings and remaining technical design/QA gates; establish a dedicated branch from current main without implementation.

Future ERP feature breakdown is to be agreed with the technical plan, not represented as completed work. This file is the living functional handoff. Update it and the approved decision/spec records when the next design decisions are made. The only authorized change in this checkpoint is this Markdown document on the dedicated branch.


## Smart Image Matching — owner-approved scope amendment (2026-11-30)

The owner has explicitly authorized implementation on `feat/smart-product-image-matching`, after reviewing the interactive prototypes. This amendment supersedes the earlier automatic-on-name-entry proposal and the Platform-only/assignment prohibition in DEC-073 **only for Restaurant Staff Product and Category images and Restaurant Menu Import**.

- Product and Category create/edit: keep existing ImageField, layout, fields, typography and mobile/RTL behavior. Suggestions start **only** after pressing the existing-style “Suggest images” button (“Suggest other images” for an existing image). Never search automatically on typing. Offer at most three suitable reviewed choices, explicit selection, existing upload/remove behavior, no-match/error feedback, no required image. Existing image is not overwritten without explicit confirmation. Changing the matching context invalidates a pending choice, not the already saved image.
- Menu Import: keep the existing review and no-image approval path. One batch suggestion action for included products and newly created categories. Strong candidates selected in review only, photo checkbox on each thumbnail, alternatives only for eligible candidates, select/deselect all and combined assignment count. Existing categories selected for reuse retain their images. No live change until approval; stale choices require explicit skip or review; no replacement by guessing.
- Shared reference: store the canonical library assetPath in existing Product.primaryImageAssetPath and Category.imageAssetPath. No copies, hard links or restaurant taxonomy mappings; no Product/Category schema changes. Only currently PUBLISHED, taxonomy-managed, reviewed and intact eligible photos. Use IDs/revisions, server-side authorization and matching; never accept an arbitrary path as assignment authority. Keep archived references valid and protect library-owned/deleted paths from generic cleanup; preserve permanent deletion safeguards and unrelated DB fences. No staff library browse or external provider. Onboarding import remains excluded.
- Technical delivery: conservative deterministic matching against live multilingual reviewed names, taxonomy and canonical aliases/tags; full identity, no broad fallback, no related-tag inference. Prefer no match to an inaccurate suggestion. Stage safety foundation, staff API and UI, import transaction/selection handling and real PostgreSQL/regression/browser verification. Exact-name/canonical-alias matching is an initial conservative slice; contextual ingredient-only matching and broader coverage require explicit safe evidence and tests. No accuracy or production inventory claims. No merge/deployment or production database change authorized.

Implementation status: this amendment records owner-approved behavior; feature not yet release-ready. The original discovery and previously applied migrations remain historical records.
