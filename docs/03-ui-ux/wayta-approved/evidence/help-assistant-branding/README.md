# Help Assistant branding evidence (2026-12-10)

Real Next.js Staff UI on the F2 harness (stub API), Node 24.23.0. `contact-sheet.png` (4x): launcher with animated cloche
(EN), launcher under `prefers-reduced-motion` (still mark), launcher in AR / RTL (inline-end corner), mobile header entry.
The animated frame is one frame of the existing GIF. Source: `apps/web/src/components/brand/WaytaClocheTile.tsx`.

Motion rules: reduced motion never applies the GIF; everyone else sees it for 4 s (`CLOCHE_PLAY_MS`) and then the tile rests
on the still `WaytaMark` (WCAG 2.2.2 - nothing loops forever beside the work). The tile is `aria-hidden`; the launcher /
header entry keep their accessible name, 48 px / 44 px targets and focus behaviour.

Tests: `apps/web/e2e/help-f2/launcher.spec.cjs` (last four cases) and
`apps/web/src/lib/help/help-assistant.contract.test.mjs`. Not covered: physical devices, screen readers, formal audit.
