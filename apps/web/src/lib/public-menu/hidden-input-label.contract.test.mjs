import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';

/**
 * A native radio / checkbox hidden with `sr-only` is `position: absolute`. When the label that wraps it is not
 * positioned, its containing block is the full-screen Guest overlay, outside the scrolling body, so focusing a deep
 * option makes the browser scroll the dialog panel itself (header gone, blank band under the footer). Every such label
 * must be `relative`. (The browser regressions in e2e/guest-menu-hotfix/overlay-controls.spec.cjs measure the behaviour;
 * this keeps a newly added option list from forgetting the one class.) The input also carries a scroll margin so a
 * keyboard-focused row is scrolled fully into view, not only its 1px input.
 */
const guestRoot = new URL('../../app/q/[publicCode]/', import.meta.url);

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const url = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? '/' : ''), dir);
    if (statSync(url).isDirectory()) return sourceFiles(url);
    return name.endsWith('.tsx') ? [url] : [];
  });
}

const hiddenInputs = [];
for (const file of sourceFiles(guestRoot)) {
  const source = readFileSync(file, 'utf8');
  // The hidden-control idiom is `className="peer sr-only ..."` on the input (`peer` drives the sibling's checked styling).
  for (const match of source.matchAll(/className="([^"]*\bpeer\b[^"]*\bsr-only\b[^"]*)"/g)) {
    const labelStart = source.lastIndexOf('<label', match.index);
    hiddenInputs.push({ file: file.pathname.split('/q/')[1], label: source.slice(labelStart, match.index), classes: match[1] });
  }
}

test('the scan finds the Guest option lists that hide a native input', () => {
  assert.ok(hiddenInputs.length >= 4, `expected the product, offer and checkout lists, found ${hiddenInputs.length}`);
});

test('every label wrapping an sr-only input is positioned, so the overlay panel never scrolls', () => {
  for (const { file, label } of hiddenInputs) {
    assert.ok(label.startsWith('<label'), `${file}: a hidden input must sit inside a label`);
    assert.match(label, /\brelative\b/, `${file}: the label around an sr-only input needs \`relative\``);
  }
});

test('every sr-only input has a scroll margin so keyboard focus shows the whole row', () => {
  for (const { file, classes } of hiddenInputs) assert.match(classes, /\bscroll-my-\d+\b/, `${file}: missing scroll margin`);
});
