# PWA production-only pilot (owner-approved)

Default is OFF. Runtime web environment (Coolify existing production app, not build args):
- WAYTA_PWA_MODE=off (missing/invalid is off)
- WAYTA_PWA_STAFF_IDS= (comma-separated exact Restaurant UUIDs)
- WAYTA_PWA_GUEST_SLUGS= (comma-separated exact published restaurant slugs)

For one pilot, use mode pilot and the actual confirmed restaurant UUID and matching slug; leave both lists empty for first disabled deployment if not confirmed. Do not invent tenant IDs. Staff pilot only admits accounts with exactly one active, non-demo membership in the ID list. Guest pilot only advertises on matching canonical tenant. Explicit all mode exists for a later separately approved rollout, not the initial deployment. No secrets or build-time NEXT_PUBLIC flag.

OFF hides manifests/installation surfaces, blocks PWA shortcuts and offline write guard, and disables the badge. Worker URL returns a 200 no-store retirement script without fetch/push handlers when global Staff rollout is off or the Guest host is removed. A disabled Staff/Guest page attempts to unregister only its own exact script/scope. Browser worker updates require a subsequent online visit/update; existing home-screen icons cannot be remotely removed. In Staff pilot the worker scope is shared on the apex; already-controlled windows can continue to use the generic network-only fallback until unregister/update/navigation, not a tenant authorization mechanism. No cached data, no forced reload or deletion of unrelated browser storage.

Deploy using existing exact-SHA GHCR and Coolify backup/capacity/release gates. First deploy OFF, check normal guest/staff routes, original worker URLs return retirement JS, no manifests on ordinary pages. For pilot, set the three variables in the existing Coolify app and recreate web with the same approved image SHA via established deployment procedure. Confirm the runtime env reached the web container; no new image build should be needed for flag change. Test allowed and disallowed Staff account, two restaurant hosts, real device install, order/quote/tracking, table QR, logout/tenant isolation, offline/reconnect. For rollback set mode off and redeploy same image first; leave retirement code reachable at original URLs rather than immediately reverting to an image without them. Confirm worker retirement on next online visit, no business data cache. Actual user devices and production configuration not verified by CI.

Staff server push enrollment/dispatch remains unimplemented; no live notifications in this pilot. Guest push not in scope. Do not mark full PWA release complete. No backend/schema/dependency changes.
