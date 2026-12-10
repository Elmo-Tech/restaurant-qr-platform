import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Source-level guarantees of the F2 help assistant: wiring, read-only, accessibility hooks, RTL and theme rules.
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(src, ...parts), 'utf8');
const listFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );

const componentFiles = listFiles(path.join(src, 'components', 'help')).filter((file) => /\.tsx?$/.test(file));
const libFiles = listFiles(here).filter((file) => /\.ts$/.test(file));
const productSources = [...componentFiles, ...libFiles];

test('the shell mounts the assistant for every Staff page and the server layout derives its access from the Membership', () => {
  const layout = read('app', 'staff', 'restaurants', '[restaurantId]', 'layout.tsx');
  assert.match(layout, /helpAccess=\{buildHelpAccess\(membership\)\}/);
  const shell = read('components', 'staff', 'StaffShell.tsx');
  assert.match(shell, /<HelpAssistantProvider restaurantId=\{restaurantId\} access=\{helpAccess\}>/);
  assert.match(shell, /endSlot=\{hasStickyMobileActions\(pathname, base\) \? <HelpHeaderEntry \/> : null\}/);
});

test('read-only: no network, no storage, no HTML injection, no navigation other than links', () => {
  for (const file of productSources) {
    const text = fs.readFileSync(file, 'utf8');
    const name = path.relative(src, file);
    assert.doesNotMatch(text, /\bfetch\s*\(/, `${name} must not call the network`);
    assert.doesNotMatch(text, /XMLHttpRequest|WebSocket|navigator\.sendBeacon/, name);
    assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie/, `${name} must not persist anything`);
    assert.doesNotMatch(text, /dangerouslySetInnerHTML|innerHTML/, `${name} must render plain text only`);
    assert.doesNotMatch(text, /from ['"][./]*\/(lib\/)?api\//, `${name} must not use the API client`);
    assert.doesNotMatch(text, /router\.(push|replace)|window\.location|\beval\(|new Function/, name);
  }
});

test('the dialog is accessible: role, modal, name, Escape, Tab trap, backdrop, focus in and back', () => {
  const panel = read('components', 'help', 'HelpPanel.tsx');
  assert.match(panel, /role="dialog"/);
  assert.match(panel, /aria-modal="true"/);
  assert.match(panel, /aria-labelledby=\{titleId\}/);
  assert.match(panel, /event\.key === 'Escape'/);
  assert.match(panel, /event\.key !== 'Tab'/);
  assert.match(panel, /panelRef\.current\?\.focus\(\)/);
  assert.match(panel, /onClick=\{\(\) => onClose\(\)\}/);
  assert.match(panel, /<label htmlFor=\{inputId\} className="sr-only">/);
  assert.match(panel, /role="log"/);
  const provider = read('components', 'help', 'HelpAssistant.tsx');
  assert.match(provider, /openerRef\.current\?\.focus\(\)/);
  assert.match(provider, /aria-haspopup="dialog"/);
  assert.match(provider, /aria-expanded=\{isOpen\}/);
  assert.match(provider, /close\(\{ restoreFocus: false \}\)/, 'a route change closes it without stealing the new page\'s focus');
});

test('every control is at least 44px on touch widths', () => {
  const panel = read('components', 'help', 'HelpPanel.tsx');
  const launcher = read('components', 'help', 'HelpAssistant.tsx');
  assert.match(panel, /min-h-11/);
  assert.match(panel, /size-11/);
  assert.match(panel, /h-11/);
  assert.match(launcher, /size-12/);
});

test('RTL: logical properties only, and the arrow mirrors', () => {
  for (const file of componentFiles) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /(^|[\s"'`:])(-?m[lr]|-?p[lr]|left|right|text-left|text-right|rounded-[lr]|rounded-[tb][lr]|border-[lr]|float-(left|right))-/m, `${path.basename(file)} uses a physical direction`);
  }
  assert.match(read('components', 'help', 'HelpPanel.tsx'), /rtl:rotate-180/);
});

test('themes: only Staff design tokens, no raw colours', () => {
  for (const file of componentFiles) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /#[0-9a-fA-F]{3,8}\b/, `${path.basename(file)} has a hex colour`);
    assert.doesNotMatch(text, /\b(bg|text|border|ring)-(white|black|gray|slate|zinc|neutral|stone|red|green|blue|amber|orange)\b/, path.basename(file));
    assert.doesNotMatch(text, /\bdark:/, `${path.basename(file)}: theme comes from the tokens, not from dark: variants`);
  }
});

test('the launcher steps aside where its corner is taken, and never overlaps the Guest-menu button slot', () => {
  const launcher = read('components', 'help', 'HelpAssistant.tsx');
  assert.match(launcher, /keyboardUp \? 'hidden'/);
  assert.match(launcher, /hiddenOnPhone \? 'max-lg:hidden'/);
  // The Guest-menu button sits at bottom 5.25rem (phone) / 1.5rem (desktop) and is 3rem tall.
  assert.match(launcher, /bottom-\[calc\(9\.25rem\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(launcher, /lg:bottom-\[5\.5rem\]/);
  const fab = read('components', 'menu', 'GuestMenuFab.tsx');
  assert.match(fab, /bottom-\[calc\(5\.25rem\+env\(safe-area-inset-bottom\)\)\][^`]*lg:bottom-6/);
});

test('the launcher and the header entry wear the animated Wayta cloche: reduced motion gets the still mark, nobody gets a forever loop', () => {
  const provider = read('components', 'help', 'HelpAssistant.tsx');
  assert.match(provider, /from '\.\.\/brand\/WaytaClocheTile'/);
  assert.doesNotMatch(provider, /IconChat/, 'the generic chat icon is gone from both entries');
  assert.equal((provider.match(/<WaytaClocheTile /g) ?? []).length, 2, 'launcher + header entry');
  // The accessible name stays on the control; the artwork is decorative.
  assert.match(provider, /aria-label=\{t\('help\.launcher'\)\}/);
  const tile = read('components', 'brand', 'WaytaClocheTile.tsx');
  assert.match(tile, /aria-hidden="true"/);
  assert.match(tile, /\/brand\/wayta-loader-light\.gif/);
  // Motion only behind motion-safe (so reduced-motion visitors neither see nor download the GIF); the still mark otherwise.
  assert.match(tile, /hidden motion-safe:bg-\[url\('\/brand\/wayta-loader-light\.gif'\)\][^"]*motion-safe:block/);
  assert.match(tile, /motion-safe:hidden/);
  assert.match(tile, /<WaytaMark /);
  // WCAG 2.2.2: the animation stops by itself within 5 seconds and the tile rests on the still mark.
  const play = Number(/CLOCHE_PLAY_MS = (\d+)/.exec(tile)?.[1]);
  assert.ok(play > 0 && play <= 5000, 'plays for at most 5 s');
  assert.match(tile, /setResting\(true\)/);
  assert.match(tile, /clearTimeout/);
  assert.doesNotMatch(tile, /from ['"]motion|framer-motion/, 'no new animation dependency');
});

test('the UI text exists in English and Arabic with identical keys', () => {
  const source = read('lib', 'i18n', 'messages', 'help.ts');
  const arAt = source.indexOf('\n  ar: {');
  const keys = (block) => [...block.matchAll(/'(help\.[\w.]+)':/g)].map((match) => match[1]).sort();
  const en = keys(source.slice(0, arAt));
  const ar = keys(source.slice(arAt));
  assert.ok(en.length > 20);
  assert.deepEqual(ar, en);
  assert.match(read('lib', 'i18n', 'messages', 'index.ts'), /\.\.\.helpMessages\.en/);
  assert.match(read('lib', 'i18n', 'messages', 'index.ts'), /\.\.\.helpMessages\.ar/);
});

test('no Guest surface mounts the assistant', () => {
  const guestFiles = listFiles(path.join(src, 'app', 'q')).filter((file) => /\.tsx?$/.test(file));
  for (const file of guestFiles) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /HelpAssistant|lib\/help/, path.relative(src, file));
});

test('settings that the assistant describes refresh the shell after a SUCCESSFUL save, with the existing router.refresh() and no polling', () => {
  const settings = ['app', 'staff', 'restaurants', '[restaurantId]', 'settings'];
  const cases = [
    { file: [...settings, 'profile', 'ContactCard.tsx'], call: 'settingsApi.updateContact(' },
    { file: [...settings, 'guest-qr', 'OrderingOptionsCard.tsx'], call: 'settingsApi.updateOrderingOptions(' },
  ];
  for (const { file, call } of cases) {
    const text = read(...file);
    const name = file[file.length - 1];
    assert.match(text, /import \{ useRouter \} from 'next\/navigation';/, name);
    assert.match(text, /const router = useRouter\(\);/, name);
    const tryBlock = text.slice(text.indexOf(call), text.indexOf('} catch', text.indexOf(call)));
    assert.match(tryBlock, /router\.refresh\(\);/, `${name}: refresh after the save succeeded`);
    // Never on the failure path: a refused save changed nothing to re-read.
    const catchBlock = text.slice(text.indexOf('} catch', text.indexOf(call)), text.indexOf('} finally', text.indexOf(call)));
    assert.doesNotMatch(catchBlock, /router\.refresh/, `${name}: no refresh on failure`);
    assert.doesNotMatch(text, /setInterval|setTimeout\([^)]*refresh/, `${name}: no polling`);
  }
});

test('the assistant never fetches settings itself: it only reads the access the layout derived from /auth/me', () => {
  const provider = read('components', 'help', 'HelpAssistant.tsx');
  assert.match(provider, /access: HelpAccess/);
  assert.doesNotMatch(provider, /useEffect\([^)]*refresh/);
  const layout = read('app', 'staff', 'restaurants', '[restaurantId]', 'layout.tsx');
  assert.match(layout, /helpAccess=\{buildHelpAccess\(membership\)\}/);
});
