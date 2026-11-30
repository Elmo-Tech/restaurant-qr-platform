# Food image taxonomy — Phase 3 console UX

Status: implemented on draft PR #106. The locator-only correction at febebddd91c99b1af4fa214733c5fb52568e6756 passed all seven workflows, fourteen checks and all three Playwright scenarios. Owner visual QA remains pending. Phase 2 passed 7 workflows / 14 checks at 7c4320e4ae013ba6d9068c3b5be1ac47c2ba766a. No merge, deploy, production migration, live image edit or image matching.

## Interface

- Preserve the Platform Console's existing design tokens, typography, navigation and AR/EN UI locales. Italian labels and optional image names are supported in metadata/search; no new console locale.
- Search by original or translated name and canonical tag aliases. Status and classification filters plus dependent group/category/subcategory selects. A parent change clears the descendants. The multi-tag filter has AND semantics. No sector or presentation controls.
- Gallery shows one status, a classification summary and tag chips. Ready/incomplete draft is a UI hint, not review or publication authority. Current-page selection only; reset selection on filter, page, refresh or successful mutation.
- Metadata dialog shows the image without cropping it, original name, optional AR/EN/IT names, hierarchy and tags. Saving incomplete metadata is allowed and stays Draft; editing published metadata requires explicit confirmation that it will return to Draft. Approval requires a saved complete draft and is one explicit API action (no separate Review).
- An image with an old verified presentation can retain it by selecting the corresponding canonical tag. Exact legacy-state lookup only; deliberate confirmation before omitting it. Legacy import remains unchanged pending cutover.
- Bulk editor preserves classification by default; explicitly assign or clear category/subcategory, add/remove multiple tags. Prevent conflicting tag changes, keep unaffected tags. Approve all selected only if eligible, with explicit visual confirmation; archive and restore selected using revision batches.
- Native modal focus containment, Escape, scrollable contents, safe-area footer, responsive grids, semantic tokens in both themes. Retain bounded image uploads (up to 30, three workers), report uncertain failures accurately and offer list refresh. No destructive deletion or taxonomy CRUD.
- A failed list read must not show stale results as current. Localized network/session/permission and stale-revision errors with retry/refresh. No blind mutation retries.

## Browser evidence and safety

The existing food-library CI runs the production Next.js build against a local, in-memory fixture API on port 4009; the API has no database connection and binds only to loopback. Playwright tooling is pinned to the existing repository QA version in a temporary runner directory; no runtime dependency change. Tests cover desktop LTR/light and 360px RTL/dark, dependent filters, tag selection, metadata translations, legacy state tag, correct revision payloads, single and bulk approval, archive/restore, modal viewport and focus, network error and stale conflict. CI uploads synthetic screenshot/trace evidence; these are not live image assets. The real PostgreSQL backend HTTP/concurrency suite remains separate and mandatory. Device/browser visual review and actual inventory reconciliation remain release gates.

## Next gate

After current-head CI, review screenshot artifacts and complete owner QA. Prepare a reviewed per-image classification plan on an authorized isolated snapshot, including ambiguous items and preservation of existing publication status. Finalize importer compatibility, safe deletion policy and legacy field retirement only after evidence and owner decisions. Do not execute live seed/backfill/deploy without separate authorization.
