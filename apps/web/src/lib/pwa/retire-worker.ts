// Serve a successful JS update at the ORIGINAL worker URL. A 404 alone
// cannot reliably retire an installed worker. No cache deletion of other
// apps, no navigation/reload, no fetch or push handlers.
export const RETIRE_WORKER = "self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));\nself.addEventListener('activate', event => event.waitUntil(self.registration.unregister()));\n";
