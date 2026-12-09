# 6A-10 design-review prototype

`index.html` is one self-contained file (plain HTML/CSS/vanilla JS, no CDN, no network, no build). Open it by double-click (`file://`). It compares three editing approaches for the Menu & Products ProductEditor, drawn with the existing Wayta Staff design language:

- **A** Focused editor (current behaviour)
- **B** Optional product navigator (collapsed by default; overlays the editor; pin only at content width >= 1500)
- **C** Persistent split editor (list column + editor + preview docked only if the editor column stays >= 640px)

**Prototype — static data, no API. Not application code.** Nothing here is a spec, an approved decision or a user test. The click/page counters are a prototype click count, **not user testing**.

## How to use

- Top bar (magenta rule, monospace) is the review chrome: approach, viewport (1365 / 1440 / 1920 / 1024 / 768 / 390), language (EN LTR / AR RTL), product, "Show measurements", Fit/100%, Hide (button or `H` key; hover the top-right corner or press `H` to bring it back).
- The stage is a frame of the exact CSS width and a realistic height (768 / 900 / 1080 / 768 / 1024 / 844), scaled with `transform` if the browser window is smaller (the scale is stated in the chrome). The layout inside uses JS-set classes and the frame width, never window media queries, so 1920 can be reviewed on a laptop.
- "Show measurements" draws labelled boxes (sidebar, content, list column, editor column, preview column, navigator overlay) from live `getBoundingClientRect()`; the editor column is red when < 560px ("too narrow for the form") and amber when < 640px.
- Counters: `clicks` (every click inside the stage), `page changes` (list <-> editor route changes), `product switches` (any product opened, including in-place swaps in B/C). Reset zeroes them and returns to the Burgers list. The task card does not automate anything.
- C-only options: "Force-dock preview" (shows the squeeze) and list-column width (default 320).

## Hash URL

`#a=B&w=1440&l=en&p=combo` — keys:

| key | values |
| --- | --- |
| `a` | `A` / `B` / `C` |
| `w` | `1365` `1440` `1920` `1024` `768` `390` |
| `l` | `en` / `ar` (Staff UI language) |
| `p` | `combo` `pizza` `platter` `lemonade` `hidden` (editor) or any filler id (`classic`, `crispy`, `mushroom`, `veggie`, `pepperoni`, `fourcheese`, `mixedgrill`, `kofta`, `icedcoffee`, `smoothie`, `cola`, `ummali`) |
| `s` | `list` = list screen (default when `p` is absent) |
| `cl` | `ar` = Arabic content-language tab |
| `v` | `page` = guest preview "Product page" |
| `m` | `1` measurements on |
| `h` | `1` chrome hidden |
| `o` | `1` B navigator open |
| `pin` | `1` B navigator pinned (only honoured at content >= 1500) |
| `fd` | `1` C force-dock preview |
| `lw` | C list column width (240–420) |
| `c` | list category: `all` `burgers` `pizza` `grills` `drinks` `desserts` |

## What is implemented

- One data model (from `capture/fixtures.cjs`: 5 featured products + 12 fillers, categories, sizes, add-on groups incl. size-scoped, Arabic names, 15% and fixed-amount scheduled discounts) and one editor renderer shared by A/B/C.
- List screen (tabs, menu bar, categories rail 260px at >= 1280, search/status/availability filters, row click or pencil opens the editor, availability switches).
- Editor: sticky header (Back to Menu, dirty indicator with `aria-live`, Save changes, section pills that scroll), Basics (content-language tabs switch real fields), Pricing & discount (live preview box), Sizes (name/price/toggles/reorder/delete/add), Visibility, Add-ons (scoped groups; Deactivate/Delete work, Edit/Add are not simulated), Suggestions, Guest preview (Card | Product page driven by the data, Phone/Wide, Light/Dark, size radios on the product page, truncated size names at 380px).
- Unsaved guard (A: Back to Menu; B/C: switching product): `role="dialog"`, `aria-modal`, focus trap, Esc = Stay, focus returned.
- B navigator: search, category chips, 2-line rows with text status badges, ArrowUp/Down/Home/End, Enter, Esc, Tab trap, focus return, prev/next with "n of N in Category", Pin >= 1500.
- C split with the preview-docking rule, slide-over preview (modal, Esc), fallback below 1365 to A, scroll/search/category kept in the list column.
- Below 1024 (768 / 390): mobile header + bottom nav, sticky Save above the nav, identical in A/B/C; touch targets >= 44px; at 1024 A and B apply, C falls back. Logical CSS properties throughout; RTL is a real mirrored layout. Reduced motion: only 120ms switch transitions, disabled under `prefers-reduced-motion`.

## What is faked / assumptions

- No API, no persistence beyond the page session; "Save changes" only copies the draft into the in-memory data. "Today" is fixed to 2026-12-09 so the scheduled discount is deterministic.
- Money display math uses integer cents in JS for the preview only (not business logic).
- Image upload/suggest/replace buttons, Edit and Add-option/Add-modifier dialogs, Dashboard/More/tabs, the chat bubble and the "Back to Electronic Menu" link only show a toast.
- Add-on group actions (Deactivate/Delete) are applied immediately and are not marked dirty (they are "Saved immediately" in the real UI). Any other input in the form, including the size rows, marks the form dirty to exercise the guard; the real app saves sizes immediately, so this is a review assumption.
- The product page preview is a simplified rendition (options are native radios/checkboxes; only the size choice changes the shown groups). Product images are generated SVG placeholders in the fixture colours.
- **Font:** IBM Plex Sans is unavailable offline, so the system-ui fallback is used; text is slightly wider than the real app, so heights differ by a few percent (combo at 1440 measures about 6400px against 6513px captured; Sizes + Add-ons are about 60% of the page, as in the real UI).
- List and navigator show product/category names in the default language (English), as `list-ar-1440.png` does. The "From" label in the navigator shows when a product has more than one size.
- The page container is capped at 1600px like the real UI, so at 1920 the content is 1520px.

## Prototype-only Arabic copy (no real Staff string found)

Staff-UI strings (written by the prototype): Help button (`مساعدة`), status filter options Active/Inactive, availability filter option labels, Add image, Deactivate / Activate / Inactive tag, Suggestions description, the whole unsaved-guard title/buttons (`تغييرات غير محفوظة`, `حفظ`, `تجاهل التغييرات`, `البقاء هنا`), navigator strings (Products, Search, Category, Pin/Unpin/Close, "n of N in …", Hidden/Available/Sold out, "n products", "From"), "Guest preview" button label (`معاينة الضيف`), the slide-over close label, the "not simulated" toasts, and the "Enter a size name." toast. Guest-card strings in Arabic (`أضف`, `مميز`, `نفد`, `غير متاح الآن`, `الحجم`, `اختر 1`, `إلزامي`, `اختياري`, `حتى {n}`, `خصم {p}%`) are also prototype-only. Category and product names stay in English (default language) as in the real Arabic list screenshot. Strings copied from `messages/*.ts` or visible in the screenshots are not listed here.

## Verification

Screenshots in `shots/` were produced with a throwaway Playwright script (kept out of the repo under `.tmp/`) opening `index.html` through `file://` with the chrome hidden; `shots/measurements-prototype.json` holds the measured widths. Not tested in browsers other than Chromium.
