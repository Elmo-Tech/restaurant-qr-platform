import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { guestPwaMode, guestManifest } from './guest-pwa.ts';

const input = { host: 'pizza-one.waytaapp.com', base: 'waytaapp.com', shareCode: 'pizza-one', qrType: 'GENERIC', preview: false, enabled: true };
test('installation is only offered on the current verified generic tenant host', () => {
  assert.deepEqual(guestPwaMode(input), { kind: 'install' });
  for (const host of ['waytaapp.com', 'other.waytaapp.com', 'staff.waytaapp.com', 'pizza-one.evil.test', 'localhost']) assert.equal(guestPwaMode({ ...input, host }), null);
  assert.equal(guestPwaMode({ ...input, preview: true }), null);
  assert.equal(guestPwaMode({ ...input, enabled: false }), null);
  assert.equal(guestPwaMode({ ...input, enabled: false, qrType: 'TABLE' }), null);
  assert.equal(guestPwaMode({ ...input, shareCode: null }), null);
});
test('Table QR offers only its generic restaurant URL, never a table or tracking session', () => {
  assert.deepEqual(guestPwaMode({ ...input, qrType: 'TABLE' }), { kind: 'link', href: 'https://pizza-one.waytaapp.com/' });
  assert.equal(guestPwaMode({ ...input, qrType: 'TABLE', shareCode: 'bad/slug' }), null);
});
test('manifest is tenant-origin relative and never opens a Staff, cart, QR or tracking path', () => {
  const manifest = guestManifest('مطعم', 'ar');
  assert.equal(manifest.name, 'مطعم');
  assert.equal(manifest.dir, 'rtl');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.id, '/');
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
});
test('guest worker only forwards root GET navigations and returns neutral offline HTML', async () => {
  const code = readFileSync(new URL('../../../public/guest-pwa-sw.js', import.meta.url), 'utf8');
  const handlers = new Map();
  const origin = 'https://pizza-one.waytaapp.com';
  let online = false;
  vm.runInNewContext(code, { URL, Response, self: { location: { origin }, addEventListener: (name, fn) => handlers.set(name, fn) }, fetch: async (_req, options) => {
    assert.equal(options.cache, 'no-store');
    if (!online) throw Error('offline');
    return new Response('live');
  }});
  const dispatch = (path, method = 'GET', mode = 'navigate') => {
    let response;
    handlers.get('fetch')({ request: { url: new URL(path, origin).href, method, mode }, respondWith: promise => { response = promise; } });
    return response;
  };
  for (const path of ['/q/table', '/staff', '/api/v1/public/qr/x/orders', '/media/logo.png', 'https://other.waytaapp.com/']) assert.equal(dispatch(path), undefined);
  assert.equal(dispatch('/', 'POST'), undefined);
  assert.equal(dispatch('/', 'GET', 'cors'), undefined);
  const response = await dispatch('/');
  assert.equal(response.status, 503);
  assert.match(await response.text(), /Reconnect to see current menu and prices/);
  online = true;
  assert.equal(await (await dispatch('/')).text(), 'live');
});
