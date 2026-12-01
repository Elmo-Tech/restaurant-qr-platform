import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const panel = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../app/staff/restaurants/[restaurantId]/dashboard/WhatsappOrdersPanel.tsx'), 'utf8');
test('bounded reads and visibility refresh have cleanup and explicit UTC copy', () => {
  assert.match(panel, /timeoutMs = 10000/);
  assert.match(panel, /Promise\.race\(\[request, deadline\]\)/);
  assert.match(panel, /controller\.abort\(\)/);
  assert.match(panel, /removeEventListener\('visibilitychange', onVisibility\)/);
  assert.match(panel, /controllers\.forEach\(controller => controller\.abort\(\)\)/);
  assert.match(panel, /UTC today · Received does not mean fulfilled/);
  assert.doesNotMatch(panel, /method:\s*['"](?:POST|PATCH|PUT|DELETE)/);
});
