/** Only our exact script and scope, never another application's worker. */
export async function unregisterPwaWorker(scriptPath: string, scopePath: string) {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const script = new URL(scriptPath, location.origin).href;
    const scope = new URL(scopePath, location.origin).href;
    await Promise.all(registrations.filter(registration =>
      registration.scope === scope &&
      [registration.active, registration.waiting, registration.installing].some(worker => worker?.scriptURL === script)
    ).map(registration => registration.unregister()));
  } catch { /* Browser/storage policy must not block ordinary web use. */ }
}
