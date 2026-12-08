# F2 — Staff Help Assistant (interactive FAQ chatbot)

Status: **Merged** — PR #134, merge commit `74e15d003ba26e58dba4f3b159f7eecbbe742ed0`, final reviewed head `b2c3d8d2a1234523d97f1335aed617880ee62419`. Production deployment not independently verified. Final CI: 17/17 after rerun of an existing clock-dependent WhatsApp D1 test; 71/71 Help browser and 460/460 Menu browser verified from GitHub logs; 76 Help unit tests reported locally. Rule-based MVP, frontend only: no LLM, no external
API, no new endpoint, no database or schema change, no dependency.

Context: F1 (DEC-078 Branch-level WhatsApp routing, PR #133, merge commit `5a614b85…`) and Phase 6A-8 (PR #131, merge
commit `d5b10bf4…`) are merged and are the base of this work (`main` at `5a614b855a6431355a8ecf9b0be9f2269685f13a`).
F3 is not started and is paused by the owner as of 2026-12-08, alongside F4. See [Development handoff](../00-product/DEVELOPMENT_HANDOFF.md) for the resumed UX track.

## 1. What it is

A floating **Help assistant** for the Restaurant Staff Dashboard (`/staff/restaurants/[restaurantId]/…`). Staff open a
chat-style dialog, pick a suggested question, a category or type a question, and get a short curated answer, with
buttons that open the **existing** page that does the job.

It is **read-only**. It explains and links. It never calls the Backend, never changes anything, never stores anything
(no cookie, `localStorage` or `sessionStorage`; the conversation lives in memory until the page is reloaded) and never
claims a capability the product does not have. It is **not** a Guest chatbot and is not mounted on any Guest route.
It is separate from the Guest AI assistant of `docs/04-ai/` (n8n, model, Backend tools): nothing here uses any of that.

## 2. Behaviour

| Area | Behaviour |
| --- | --- |
| Launcher | A 48 px round button at the inline-end corner, on every Staff page, stacked **above** the Guest-menu button's slot so the two never overlap. Hidden while the on-screen keyboard is up. On a phone, pages that carry their own sticky action bar (Menu import review, the Product editor, the Kitchen) show the same entry in the **page header** instead (the same trade the Guest-menu button already makes), so the floating button never sits on a Save / ticket action. |
| Dialog | Modal on every width: a bottom sheet on phones (≤ 90 dvh), a 26 rem card in the inline-end corner from `lg`. Focus moves in on open, Tab / Shift+Tab stay inside, Escape, the close button and the backdrop dismiss it, focus returns to what opened it, the page behind does not scroll. A route change (Back / Forward, an action link) closes it and leaves focus with the page reached. |
| Conversation | Welcome, suggested questions (ranked by the current page), eight categories (Menu, Products, Branches, WhatsApp, Orders, QR codes, Design, Subscription), follow-up questions after each answer, a "related answers" message when a search has several matches, free-text search, "Start over". Messages are stored as data (entry id / query), so every answer is rendered in the language and context of the moment. |
| Fallback | When nothing matches: a clear "I could not find an answer" message, the suggested questions and the topics. No invented answer, no guess. Support contacts are deliberately **not** mentioned: the product has no documented support channel for this. |
| Languages | English LTR and Arabic RTL (the Staff UI language). Both languages are searched whichever UI language is active; the answer is in the UI language. Logical CSS properties only, mirrored arrow, `dir="auto"` on the user's text. |
| Themes | Only Staff design tokens (`bg-card`, `text-foreground`, `bg-muted`, …); no raw colours and no `dark:` variants. **The Staff dashboard has no dark theme today** (a permanently dark sidebar beside a light workspace, `globals.css`): the browser tests re-theme the tokens to a dark set and assert ≥ 4.5:1 contrast, which proves the assistant follows the tokens; it does not mean a dark Staff theme exists. |
| Mobile | 320–430 px: the dialog fits, no sideways overflow, every control ≥ 44 × 44 px, 16 px search font (no iOS zoom), the launcher clear of the bottom navigation, safe-area aware. |

## 3. Context awareness

`buildHelpAccess(membership)` (`lib/help/access.ts`) flattens what `/auth/me` already provides, using the **same
capability functions** as the sidebar, the mobile navigation and the pages (`canViewMenu`, `canManageMenu`,
`canManageLanguages`, `canCreateBranch`, `usesTableOrdering`, …). It is computed in the server layout and passed to the
shell as plain booleans. Nothing is inferred from role names or package names.

- **Current page** — `resolveHelpPage` maps the path to a heading and to the categories the page is about; they rank the
  suggestions and break ties between close search results. A page never *creates* a match.
- **Permissions** — a button appears only when the user can open that page (`destinations.ts` mirrors each page's own
  guard). An action the user cannot take is explained in the answer ("changing this needs …, ask an owner or a manager").
  The full explanation is always shown, whatever the access.
- **Branch scope** — `menu.manage` (and the other whole-restaurant grants) on assigned branches only is reported as a
  *branch limit*, not as a missing role. Branch-scoped managers keep their links to Branches (DEC-078: they edit every
  other branch field).
- **Package entitlements** — a feature the package lacks (WhatsApp ordering, table ordering, dashboard orders, Kitchen,
  Offers, Promotions, one design only) is explained and its page is not offered. Menu import is opt-in and never offered
  in a demo restaurant, each with its own reason.
- **Current settings** — pickup / delivery / table / WhatsApp switches and a missing restaurant WhatsApp number from
  `/auth/me` shape the relevant answers. They stay current without a full reload: the Contact card and the ordering
  switches call the existing `router.refresh()` after a **successful** save (as the Profile page already did), which
  re-renders the server layout and hands the shell a fresh `HelpAccess`. A refused save changes nothing and refreshes
  nothing. There is no polling and no new endpoint.
- **Restaurant status** — while a Restaurant is `INACTIVE` or `SUSPENDED` every Staff page except the Dashboard and the
  account page answers "not operational" (each page's own guard), whatever the permissions or package say. The assistant
  mirrors that: `destinationAvailability` closes every destination but the Dashboard (`restaurantStatus`), the header
  shows a status badge, and each answer carries **one** note naming the actual restriction (and "contact your Restaurant
  owner"), instead of the permission / package / settings notes, which would suggest fixes that would open nothing. The
  how-to explanation itself is kept. The "missing page" answer lists a non-operational restaurant as a fourth reason.

`destinations.test.mjs` pins the section roots (Orders, Tables, Kitchen, Menu, Staff, Settings, Subscription) to
`buildDesktopNavigation` for every permission × package combination, so the assistant and the sidebar cannot disagree.

## 4. Grounding

Every answer is written from an existing page or an approved document, and links only to a route that exists:

| Category | Source |
| --- | --- |
| Menu, Products | Menus & Products, product editor, Modifier Library, Offers, Promotions, Menu import and Start fresh pages and their on-screen help texts (`lib/i18n/messages/menu*.ts`, `product.ts`, `variants.ts`, `presets.ts`, `menuImport.ts`, `offers.ts`, `promotions.ts`); `PHASE_6_MENU_PRODUCTS_PLAN.md` |
| Branches | Restaurant Settings → Branches, Opening hours, Delivery zones (`branches.ts`, `hours.ts`, `settings.ts`); DEC-078 |
| WhatsApp | `settings.ordering.*`, `contact.ts`, `branches.whatsapp.*`; `BRANCH_WHATSAPP_ROUTING.md` (**routing is not tracking**), DEC-042 / DEC-062 / DEC-078 |
| Orders | Order lifecycle (`orders/transitions.ts`, manual acceptance), Tables & QR sessions, Kitchen |
| QR codes | Share Menu & QR, Tables & QR, `settings.qr.*`, `tables.generic.*` |
| Design | Menu Design, Restaurant identity & contact, Announcements |
| Subscription | My subscription (plan, compare, request upgrade / renewal: nothing changes until the Wayta team agrees it) |

## 5. Extending the FAQ

Content is data, one file per category in `apps/web/src/lib/help/content/`. To add a question, append an entry:

```ts
{
  id: 'products.example',            // '<category>.<slug>', unique
  category: 'products',
  starterFor: ['products'],          // optional: a good first question for pages about these topics
  question: L('How do I …?', 'كيف …؟'),
  answer: [L('Short paragraph.', 'فقرة قصيرة.')],   // plain text, both languages
  keywords: { en: ['phrase', 'words'], ar: ['عبارة', 'كلمات'] },
  needs: ['menuWrite'],              // what the user must be able to do; unmet needs are explained, never hidden
  actions: [{ destination: 'menus' }],              // the first action is the primary page
  followUps: ['products.add'],
  notes: ({ access }) => [],         // optional situation-specific notes (current settings, scope)
}
```

A new link target is added once in `destinations.ts` with the rule of its page's guard; a new "need" once in
`needs.ts`. `content.test.mjs` fails on a duplicate id, a missing language, a wrong script, an unknown follow-up,
destination or need. Keywords are matched after normalisation (case, Arabic diacritics / alef / ya / ta-marbuta folding,
digits, stop words, light stemming, a four-letter prefix); multi-word keywords count more when their words sit side by
side. Search is deterministic: the same words always rank the same entries.

## 6. Tests

Unit (`node --experimental-strip-types --test apps/web/src/lib/help/*.test.mjs`): access flattening, destination rules
(including the sidebar contract), content invariants, search (English / Arabic, normalisation, no-match, no
hallucinated match, determinism, bounds), the engine (permission / Branch scope / package / settings, "a link is never
offered to a page the user cannot open", suggestions), page context, and a source contract (wiring, read-only, ARIA /
focus hooks, 44 px targets, logical properties, tokens only, en/ar key parity, no Guest mount).

Browser (`apps/web/e2e/help-f2/run.sh`, the shared K2 runner against the Menu suite's in-process stub API; real Next.js
UI, no database): launcher, focus trap, Escape / backdrop / close, keyboard-only use, persistence, chat, fallback,
hostile text, "no request is sent", permission-aware navigation (view-only, no permissions, Branch-scoped, package
off, demo), page-ranked suggestions, 320 / 360 / 390 / 430 px and 1365 px in English LTR and Arabic RTL, sticky-action
pages, light / dark token contrast; and (stabilization) `settings.spec.cjs` (a saved WhatsApp number / order-type switch
is visible in the next answer with no reload, a failed save refreshes nothing, no polling, Arabic, in-app navigation)
and `status.spec.cjs` (INACTIVE and SUSPENDED, English and Arabic, 360 px). The menu suite's stub gained two additive
routes (`PATCH /contact`, `PATCH /ordering-options`) whose saved values come back through `/auth/me`.

## 7. Not done / limits

- No formal accessibility audit, no screen-reader pass, no real-device RTL or on-screen-keyboard review: the browser
  tests assert the mechanics above, not compliance (WCAG 2.2 AA is a target, not a claim).
- The stub API cannot render the real Orders, Tables, Kitchen or Settings pages, so the tests there assert the launcher,
  the dialog and the links (hrefs), not the destination pages' content. One real navigation (to the Product editor) is
  followed end to end.
- The launcher keeps its fixed slot above the Guest-menu button even where that button is hidden (Orders, Dashboard,
  Tables, Profile), leaving a small gap there.
- The dialog is modal on desktop too (simplest correct focus behaviour); a non-modal desktop panel was not built.
- Answers describe the product at the merge base; when a page changes, the entry and its keywords change with it.
