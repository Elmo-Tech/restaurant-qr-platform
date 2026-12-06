# Onboarding V2 — Menu import languages and import authorization

**Status:** implemented in the Onboarding V2 PR. Code: `apps/api/src/platform/onboarding/onboarding-menu-locales.ts`
(pure rules), `onboarding-menu.ts` (`validateOnboardingMenuDraft`), `onboarding-menu-writer.service.ts` (publication),
`onboarding-menu-import.service.ts` (`extractionToMenu`, `languageHintFor`), `apps/api/src/menu-import/menu-import-sheet.ts`.

## 1. Production incident — reproduced failure mechanism

A menu that reportedly contained no English produced a draft with 45 validation errors, mostly on size (variant)
translations; enabling English let the operator continue.

Trace across the pipeline:

| Stage | Behaviour | Defect? |
|---|---|---|
| AI extraction / Excel parsing | Extraction can label text in different languages per item; an Excel sheet without a category column got a placeholder category named in **both** Arabic and English. | The placeholder added an unnecessary English name (fixed). The incident source file and extraction response were not available. |
| `normalizeExtraction` | Keeps every language any field uses, including size labels and category names, so the language set can contain English although no product name does. | No (by design: nothing is lost). |
| `extractionToMenu` (draft conversion) | Copies every supported language into the draft, regardless of which languages the restaurant uses. | The Staff importer filters by the restaurant's languages (`keepActiveText`); the onboarding path did not. |
| `validateOnboardingMenuDraft` | Required every translation entry to be in an **active** language: one `…translations[n].locale` error **per entry**. | This reproduces the reported symptom when a draft contains inactive-language entries. Without the production draft we cannot establish the exact cause of its 45 errors. |
| Publication | The writer inserted every draft translation. | Would have written rows in a language the restaurant does not use. |

Enabling English "fixed" it only because it turned those entries into active-language entries. That is exactly the
workaround that must never be required: it silently changes the restaurant's languages.

Reproduction: `onboarding-menu-locales.spec.ts` ("reproduces the incident shape"). Against the previous validation it
fails with one `…variants[n].translations[0].locale` error per size label.

## 2. Rules (validation and publication share them)

1. Text in an **active** language is used.
2. Text in a language the restaurant **does not use** stays in the draft (nothing is lost; enabling the language later
   brings it back) but is **never published** and is **not an error**. No language is ever enabled automatically.
3. Every entity needs a non-blank default-language name. A missing name blocks publication; the operator must enter it
   or explicitly copy a name into that locale. The system never silently relabels another language's text.
4. Missing names are reported at `….translations`; a default language that is not among the enabled languages is
   reported as `menuDraft` with its own actionable message.
5. Arabic-only, English-only and bilingual restaurants follow the same rules; a restaurant with a single language also
   passes that language as the reader's hint (`languageHintFor`). The hint never forbids other languages in the file.
6. Excel: a sheet with no category column gets a placeholder category written only in the languages the sheet uses.

`menuLanguageNotes { ignoredLocales, missingDefaultCount }` is an additive field of the case view (null without a
draft). The publication audit adds `ignoredLocales` when non-empty.

## 3. Recovery of already affected drafts

Problems are recomputed on every read, so an affected draft stored before this change is re-validated by the new rules
without re-importing or consuming another extraction attempt (`importAttempts` unchanged), and without touching a grant,
lease or usage row. Products, prices, sizes and translations remain in the draft. If a default-language name is missing,
the operator must enter or explicitly copy it. The operator reviews the draft again (`POST …/menu-import/review`). A case that failed at publication with `ONBOARDING_MENU_PUBLISH_FAILED` for this
reason resumes through the existing retry. Verified in `onboarding-menu-writer.e2e-spec.ts` ("recovers an already
affected draft…").

## 4. Import authorization (requirement 2) — unchanged

The operator confirmed the authorization is intentional protection. Nothing in the grant policy changed: the case grant,
its default 24-hour expiry, the three-attempt case quota, operator/global daily and concurrency ceilings, Platform
permissions, audit, case-lock concurrency and package independence. Staging, review and
publication still call `requireImportGrant` / `importGrantStatus`. Manual entry, discarding, language fixes and the
food image library do not need a grant and consume no attempt. The grant, import-quota and migration regressions
(`onboarding-import-grants*.e2e-spec.ts`) pass unmodified; the existing grant console copy already states what the
authorization covers, so no UI change was necessary.
