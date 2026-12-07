import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = path => readFileSync(resolve(sourceRoot, path), 'utf8');
const settings = 'app/staff/restaurants/[restaurantId]/settings/branches';
const dialog = read(`${settings}/BranchFormDialog.tsx`);
const workspace = read(`${settings}/BranchesWorkspace.tsx`);
const api = read('lib/branches/api.ts');
const capabilities = read('lib/branches/capabilities.ts');
const page = read(`${settings}/page.tsx`);
const messages = read('lib/i18n/messages/branches.ts');
const guestApi = read('lib/public-menu/orders-api.ts');
const guestCopy = read('lib/public-menu/copy.ts');
const guestView = read('app/q/[publicCode]/PublicMenuView.tsx');

test('the Branch number reuses the existing international phone field, validation and normalization', () => {
  assert.match(dialog, /import \{ InternationalPhoneField \} from '.*components\/staff\/InternationalPhoneField'/);
  assert.match(dialog, /normalizePhoneDraft,\s*phoneDraftFromStored/);
  assert.match(dialog, /normalizePhoneDraft\(whatsapp\)/);
  assert.match(dialog, /contact\.error\.whatsapp/);
  // No second phone parser or regex for the Branch number.
  assert.doesNotMatch(dialog, /libphonenumber|parsePhoneNumber|\/\^\\\+/);
});

test('only an edited number is sent; clearing or Reset sends null so the Restaurant number applies', () => {
  assert.match(dialog, /whatsapp\.edited\)/);
  assert.match(dialog, /whatsappNumber === undefined\s*\? values\s*: \{\s*\.\.\.values,\s*whatsappNumber,/);
  assert.match(dialog, /setWhatsapp\(\{ country: DEFAULT_PHONE_COUNTRY, national: '', edited: true \}\)/);
  assert.match(dialog, /branches\.form\.whatsappReset/);
  assert.match(api, /values\.whatsappNumber !== undefined/);
  assert.match(api, /confirmedWhatsappDestination: values\.confirmedWhatsappDestination/);
  // create and update both carry it
  assert.equal(api.match(/whatsappNumber: values\.whatsappNumber/g)?.length, 2);
});

test('the effective number and the tracking caveat are visible in the form and on each Branch card', () => {
  assert.match(dialog, /data-testid="branch-whatsapp-effective"/);
  assert.match(dialog, /branches\.form\.whatsappEffective/);
  assert.match(dialog, /branches\.whatsapp\.untrackedHelp/);
  assert.match(workspace, /branch\.whatsappRouting\.effectiveNumber/);
  assert.match(workspace, /tracking === 'NOT_CONNECTED'/);
  assert.match(workspace, /source === 'NONE'/);
  assert.match(workspace, /data-testid=\{`branch-whatsapp-\$\{branch\.id\}`\}/);
});

test('every new Branch WhatsApp message exists in English and Arabic', () => {
  const keys = [...messages.matchAll(/'(branches\.(?:whatsapp|form\.whatsapp)[A-Za-z.]*)':/g)].map(match => match[1]);
  const unique = [...new Set(keys)];
  assert.ok(unique.length >= 10);
  for (const key of unique) {
    assert.equal(keys.filter(candidate => candidate === key).length, 2, `${key} must be defined once per locale`);
  }
  const arabic = messages.slice(messages.indexOf('  ar: {'));
  assert.match(arabic, /'branches\.form\.whatsapp':\s*'[^']*[\u0600-\u06FF]/);
  assert.match(arabic, /'branches\.whatsapp\.untrackedHelp':\s*'[^']*[\u0600-\u06FF]/);
});

test('the Guest handles an unusable destination explicitly and never claims a WhatsApp order was received', () => {
  assert.match(guestApi, /WHATSAPP_DESTINATION_UNAVAILABLE/);
  assert.match(guestApi, /outcome: 'whatsappDestinationUnavailable'/);
  assert.match(guestView, /result\.outcome === 'whatsappDestinationUnavailable'/);
  assert.match(guestView, /copy\.whatsappDestinationUnavailable/);
  const english = guestCopy.match(/whatsappDestinationUnavailable: '([^']*)'/g) ?? [];
  assert.equal(english.length, 2);
  for (const line of english) assert.doesNotMatch(line, /\b(received|confirmed|placed)\b/i);
  // The handoff stays "prepare and open WhatsApp", never an order-confirmed state.
  assert.match(guestCopy, /Opening the chat alone does not place an order/);
});

test('DEC-078: only all-branches managers get the WhatsApp field; branch-scoped managers keep the other fields', () => {
  assert.match(capabilities, /export function canEditBranchWhatsapp[\s\S]*canManageBranches\(membership\) && membership\.allBranches === true/);
  assert.match(page, /canEditWhatsapp=\{canEditBranchWhatsapp\(membership\)\}/);
  assert.match(workspace, /canEditWhatsapp=\{canEditWhatsapp\}/);
  // The input and the reset action exist only inside the permitted branch; the restricted note replaces them.
  assert.match(dialog, /\{canEditWhatsapp \? \(\s*<>\s*<InternationalPhoneField/);
  assert.match(dialog, /data-testid="branch-whatsapp-restricted"/);
  // Nothing about the number is ever sent unless the permitted editor changed it.
  assert.match(dialog, /if \(canEditWhatsapp && whatsapp\.edited\)/);
});

test('DEC-078: a changed or cleared effective destination is saved only after an explicit second action', () => {
  assert.match(dialog, /digitsOf\(from\) !== digitsOf\(to\)/);
  assert.match(dialog, /setPendingConfirm\(\{ from, to, refreshed: false \}\);\s*return;/);
  assert.match(dialog, /branches\.form\.whatsappConfirmSubmit/);
  assert.match(dialog, /data-testid="branch-whatsapp-confirm"/);
  // Editing or resetting withdraws a pending confirmation; the Backend 409 reopens it.
  assert.equal(dialog.match(/setPendingConfirm\(null\)/g)?.length, 2);
  assert.match(dialog, /WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED/);
});

test('DEC-078: the confirmation is bound to the exact pair and a 409 pair is authoritative (no stale-dialog loop)', () => {
  // The confirmation sent is the PENDING pair (form snapshot or Backend 409), never recomputed from the snapshot.
  assert.match(
    dialog,
    /if \(pendingConfirm\) \{\s*confirmedPair = \{ currentNumber: pendingConfirm\.from, nextNumber: pendingConfirm\.to \};\s*\} else \{/,
  );
  // The local snapshot comparison only runs when nothing is pending.
  assert.match(dialog, /\} else \{\s*const from = isCreate/);
  // A Backend 409 replaces the pending pair with ITS current/next and flags it refreshed.
  assert.match(dialog, /from: typeof details\.currentNumber === 'string' \? details\.currentNumber : null/);
  assert.match(dialog, /to: typeof details\.nextNumber === 'string' \? details\.nextNumber : null,\s*refreshed: true/);
  assert.match(dialog, /confirmedWhatsappDestination: confirmedPair/);
  // No boolean flag and no automatic resend anywhere.
  assert.doesNotMatch(dialog, /confirmWhatsappDestinationChange/);
  assert.doesNotMatch(api, /confirmWhatsappDestinationChange/);
  assert.equal(dialog.match(/branchesApi\.(createBranch|updateBranch)\(/g)?.length, 2);
  assert.match(dialog, /whatsappConfirmChanged/);
});

test('Tracking labels follow the number: an override equal to the Restaurant number is the connected, trackable number', () => {
  assert.match(dialog, /const trackable = [^;]*digitsOf\(effective\.number\) === digitsOf\(restaurantNumber/);
  assert.match(dialog, /sameAsRestaurant/);
  assert.match(dialog, /\{effective\?\.number && !trackable \?/);
  assert.match(workspace, /matchesRestaurantNumber && branch\.whatsappRouting\.source === 'BRANCH'/);
  assert.match(workspace, /tracking === 'NOT_CONNECTED'/);
});
