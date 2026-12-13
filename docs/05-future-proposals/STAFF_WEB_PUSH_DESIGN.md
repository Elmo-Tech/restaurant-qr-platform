# Staff Web Push — implementation contract and release gates (proposed)

Owner requested a single eventual PWA rollout including order and kitchen notifications. This document does not claim push implementation or operational acceptance. The existing API has no durable push subscription, sender, VAPID configuration or event delivery module. Do not simulate background delivery using a foreground timer or browser sound.

## Scope and behavior

- Explicit device opt-in from Staff account; explain lock-screen delivery and opt-out. Only active, authenticated, non-demo staff; no Guest or Platform enrollment. Browser capability detection; unsupported or denied permission is not a successful subscription. iOS requires installed Home Screen app on supported iOS versions.
- New APP order notification for eligible orders-view staff; committed transition to ACCEPTED for kitchen-view staff with Kitchen entitlement. No notification on quote, dry run, duplicate idempotency replay, rejected transaction or chat-open alone. Distinguish verified WhatsApp receipt from a real APP order; do not infer an order from the current tracked metrics.
- Use existing order status history / transactional event evidence; a durable, deduplicated dispatch mechanism must consume committed events. No network call inside order transaction. Sender outage does not fail order creation/transition. No new infrastructure service unless necessary and approved.
- Generic bilingual notification content without customer, restaurant, price, branch, table or order identifiers on lock screen. Click opens a fixed /staff?open=orders or /staff?open=kitchen launch intent; current authentication and access checks govern actual screen. No automatic order acceptance or payment.
- Badge only when an authoritative current scoped count exists and the browser supports the API. Do not increment from duplicate push events; avoid stale badges after logout/permission change.

## Persistence, sender and security

- Additive Prisma migration for per-device subscription linked to current user/auth session, endpoint hash unique, encryption material protected, revocable, bounded lifetime and cleanup; ownership changes must be explicit. Do not persist credentials in the client or log subscription endpoints or key material. Decide whether expiry is tied to session expiry or a shorter lifetime, with logout/password change/revocation tested.
- AuthGuard + CsrfGuard on writes, strict request validation, size limits and rate limits. Re-check ACTIVE restaurant/user/session, current membership, branch and permissions/entitlements at **dispatch**, not only subscription time. Devices with no current authorization get no event. Use explicit supported push-service HTTPS destinations, block redirects/private IPs and DNS-rebinding/SSRF risk; no arbitrary outbound URLs.
- Use maintained standards-compliant Web Push library, dependency and lockfile review; do not implement encryption by hand. Separate VAPID keys for development and production, configured server-only private key; public key via authenticated capability endpoint. Feature defaults OFF until complete configuration. Missing config disables enrollment cleanly. Treat 404/410 as revoked subscriptions, 429/5xx as bounded retry, deduplicate by event/device, keep error logs sanitized. At-least-once transport cannot promise exactly-once delivery.
- Explicit unsubscribe, clear notification/badge where supported, server revocation on logout and permission removal; fail closed if revoke fails. Consider already-delivered notifications cannot be recalled reliably. No secrets in source or chat.

## Acceptance

API + disposable Postgres: migrations from current main, user/session ownership, wrong-tenant/branch access, role/entitlement changes, device transfer, logout/password reset, subscription validation/SSRF, duplicate and concurrent committed events, disabled config, retries, 410 cleanup and sender outage. Frontend: explicit gesture, rejected/unsupported permission, subscribe/unsubscribe and failure recovery, fixed click destination, no sensitive payload, no forced update or lost draft. Browser/device: actual HTTPS staging delivery with app closed on Android/desktop and installed iOS, two accounts/tenants on shared device, revocation and duplicate events. Verify deployment configuration, backup/restore, migration compatibility and rollback before production. Push must be separately reviewed before adding dependency/schema and enabling live delivery.

References:
- https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
- https://developer.mozilla.org/en-US/docs/Web/API/Push_API
- Repository REALTIME_SPEC.md, AUTH_TENANCY_SPEC.md and ORDER_LIFECYCLE_SPEC.md.
