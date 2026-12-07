import test from 'node:test';
import assert from 'node:assert/strict';
import { HELP_CATEGORIES, HELP_ENTRIES, helpEntryById } from './content/index.ts';
import { HELP_CATEGORY_IDS, HELP_DESTINATION_IDS } from './types.ts';
import { NEEDS } from './needs.ts';

const ARABIC = /[\u0600-\u06FF]/;
const LATIN = /[A-Za-z]/;
const needKeys = Object.keys(NEEDS);

test('every category has a label in both languages and at least two questions', () => {
  assert.deepEqual(HELP_CATEGORIES.map((category) => category.id), [...HELP_CATEGORY_IDS]);
  for (const category of HELP_CATEGORIES) {
    assert.ok(category.label.en && category.label.ar && category.description.en && category.description.ar, category.id);
    assert.ok(HELP_ENTRIES.filter((entry) => entry.category === category.id).length >= 2, `${category.id} is too thin`);
  }
});

test('the F2 scope is covered: menu, products, branches, WhatsApp, orders, QR, design, subscription', () => {
  for (const category of ['menu', 'products', 'branches', 'whatsapp', 'orders', 'qr', 'design', 'subscription']) {
    assert.ok(HELP_ENTRIES.some((entry) => entry.category === category), category);
  }
});

test('ids are unique and start with their category', () => {
  const ids = HELP_ENTRIES.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const entry of HELP_ENTRIES) assert.ok(entry.id.startsWith(`${entry.category}.`), entry.id);
});

test('every question, answer paragraph and keyword list exists in English AND Arabic, in the right script', () => {
  for (const entry of HELP_ENTRIES) {
    for (const locale of ['en', 'ar']) {
      assert.ok(entry.question[locale].trim().length > 5, `${entry.id} question ${locale}`);
      assert.ok(entry.answer.length >= 1, entry.id);
      for (const paragraph of entry.answer) assert.ok(paragraph[locale].trim().length > 20, `${entry.id} answer ${locale}`);
      assert.ok(entry.keywords[locale].length >= 3, `${entry.id} needs at least three ${locale} keywords`);
    }
    assert.match(entry.question.ar, ARABIC, `${entry.id} Arabic question must be Arabic`);
    assert.doesNotMatch(entry.question.en, ARABIC, `${entry.id} English question must not contain Arabic`);
    for (const paragraph of entry.answer) {
      assert.match(paragraph.ar, ARABIC, `${entry.id} Arabic paragraph`);
      assert.match(paragraph.en, LATIN, `${entry.id} English paragraph`);
    }
  }
});

test('follow-ups, destinations and needs all refer to something that exists; no entry follows itself', () => {
  for (const entry of HELP_ENTRIES) {
    for (const followUp of entry.followUps ?? []) {
      assert.ok(helpEntryById(followUp), `${entry.id} -> unknown follow-up ${followUp}`);
      assert.notEqual(followUp, entry.id);
    }
    for (const action of entry.actions ?? []) assert.ok(HELP_DESTINATION_IDS.includes(action.destination), `${entry.id} -> ${action.destination}`);
    for (const need of entry.needs ?? []) assert.ok(needKeys.includes(need), `${entry.id} -> unknown need ${need}`);
    for (const topic of entry.starterFor ?? []) assert.ok(HELP_CATEGORY_IDS.includes(topic), `${entry.id} starterFor ${topic}`);
  }
});

test('entries are read-only: they only link to destinations, never carry an action that could change something', () => {
  for (const entry of HELP_ENTRIES) {
    for (const action of entry.actions ?? []) {
      assert.deepEqual(Object.keys(action).sort().filter((key) => !['destination', 'label'].includes(key)), [], entry.id);
    }
  }
});

test('answers claim no invented capability (no AI / auto-fix / phone-support promises)', () => {
  const forbidden = /\b(I will change|I have changed|I can change|I can edit|automatically fix|call our support|phone support|live chat)\b/i;
  for (const entry of HELP_ENTRIES) {
    for (const paragraph of entry.answer) assert.doesNotMatch(paragraph.en, forbidden, entry.id);
  }
});

test('WhatsApp answers keep routing and tracking apart (DEC-078 / DEC-062)', () => {
  const branch = helpEntryById('whatsapp.branch-number');
  const tracking = helpEntryById('whatsapp.tracking');
  const text = [...branch.answer, ...tracking.answer].map((paragraph) => paragraph.en).join(' ');
  assert.match(text, /not tracked/i);
  assert.match(text, /confirm/i);
  assert.doesNotMatch(text, /guaranteed|always delivered/i);
});

test('notes functions return plain localized text and never throw for any access shape', async () => {
  const { contextFor } = await import('./test-fixtures.mjs');
  for (const options of [{}, { permissions: [] }, { allBranches: false }, { features: { WHATSAPP_ORDERING: false, TABLE_ORDERING: false } }]) {
    for (const entry of HELP_ENTRIES) {
      for (const note of entry.notes?.(contextFor(options)) ?? []) {
        assert.ok(['info', 'warning'].includes(note.tone));
        assert.ok(note.text.en && note.text.ar);
      }
    }
  }
});

test('the "missing page" answer names a non-operational restaurant as a possible reason, in both languages', () => {
  const entry = helpEntryById('subscription.access');
  assert.match(entry.answer[0].en, /four possible reasons/);
  assert.match(entry.answer[0].en, /inactive or suspended/);
  assert.match(entry.answer[0].ar, /أربعة أسباب/);
  assert.match(entry.answer[0].ar, /موقوفًا/);
});
