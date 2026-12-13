import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { parsePwaTarget, staffLaunchHref, blockStaffOfflineWrite } from './pwa-launch.ts';

const manifest = JSON.parse(readFileSync(new URL('../../../public/staff-pwa/manifest.webmanifest', import.meta.url), 'utf8'));
const worker = readFileSync(new URL('../../../public/staff-pwa-sw.js', import.meta.url), 'utf8');
const origin = 'https://waytaapp.com';

function setup(fetch) {
  const handlers = new Map();
  vm.runInNewContext(worker, { URL, Response, fetch, self: { location: { origin }, addEventListener: (name, fn) => handlers.set(name, fn) } });
  return (path, method = 'GET', mode = 'navigate') => {
    let response;
    handlers.get('fetch')({ request: { url: new URL(path, origin).href, method, mode }, respondWith: result => { response = result; } });
    return response;
  };
}

test('manifest pins the shared staff identity, never a restaurant or guest QR', () => {
  assert.equal(manifest.id, '/staff');
  assert.equal(manifest.start_url, '/staff');
  assert.equal(manifest.scope, '/staff');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  assert.ok(manifest.icons.some(icon => icon.purpose.includes('maskable')));
  assert.deepEqual(manifest.shortcuts.map(shortcut => shortcut.url), ['/staff?open=orders', '/staff?open=kitchen']);
});

test('only exact Staff GET navigations are intercepted; every other request is untouched', () => {
  let calls = 0;
  const dispatch = setup(async () => { calls++; return new Response('network'); });
  for (const path of ['/staff', '/staff/restaurants/123/orders']) assert.ok(dispatch(path));
  for (const path of ['/staff-pwa/manifest.webmanifest', '/staffish', '/login', '/q/guest', '/api/v1/auth/me', '/media/tenant.jpg', 'https://other.example/staff']) {
    assert.equal(dispatch(path), undefined, path);
  }
  assert.equal(dispatch('/staff', 'POST'), undefined);
  assert.equal(dispatch('/staff', 'GET', 'cors'), undefined);
  assert.equal(calls, 2);
});

test('online responses including authorization failures are passed through unchanged', async () => {
  const answer = new Response('forbidden', { status: 403 });
  const dispatch = setup(async (_request, options) => {
    assert.equal(options.cache, 'no-store');
    return answer;
  });
  assert.equal(await dispatch('/staff'), answer);
});

test('offline navigation never exposes tenant data or queues a request; reconnect performs a fresh network read', async () => {
  let connected = false;
  let calls = 0;
  const dispatch = setup(async () => {
    calls++;
    if (!connected) throw new Error('offline');
    return new Response('fresh', { status: 200 });
  });
  const fallback = await dispatch('/staff/restaurants/private-tenant/orders');
  assert.equal(fallback.status, 503);
  assert.equal(fallback.headers.get('Cache-Control'), 'no-store');
  const html = await fallback.text();
  assert.match(html, /Connection unavailable/);
  assert.match(html, /Retry/);
  assert.doesNotMatch(html, /private-tenant/);
  connected = true;
  assert.equal(await (await dispatch('/staff')).text(), 'fresh');
  assert.equal(calls, 2);
});

test('shortcuts only open fixed authorized destinations for a current active membership', () => {
  const base = '/staff/restaurants/tenant%2Fid';
  const allowed = { active: true, orders: true, kitchen: true };
  assert.equal(staffLaunchHref('tenant/id', parsePwaTarget('orders'), allowed), base + '/orders');
  assert.equal(staffLaunchHref('tenant/id', parsePwaTarget('kitchen'), allowed), base + '/kitchen');
  assert.equal(staffLaunchHref('tenant/id', parsePwaTarget('orders'), { ...allowed, orders: false }), base);
  assert.equal(staffLaunchHref('tenant/id', parsePwaTarget('kitchen'), { ...allowed, active: false }), base);
  for (const input of ['https://outside.example', '../account', ['orders'], undefined]) {
    assert.equal(parsePwaTarget(input), null);
    assert.equal(staffLaunchHref('tenant/id', parsePwaTarget(input), allowed), base);
  }
});

test('only a definitely offline Staff write is blocked before transport', () => {
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    assert.equal(blockStaffOfflineWrite('/staff/restaurants/a', method, false), true);
    assert.equal(blockStaffOfflineWrite('/staff', method, true), false);
    assert.equal(blockStaffOfflineWrite('/q/guest', method, false), false);
    assert.equal(blockStaffOfflineWrite('/staffish', method, false), false);
  }
  assert.equal(blockStaffOfflineWrite('/staff', 'GET', false), false);
});
