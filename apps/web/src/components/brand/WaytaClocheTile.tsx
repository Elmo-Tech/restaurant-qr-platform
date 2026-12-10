'use client';

import { useEffect, useState } from 'react';
import { WaytaMark } from './Wayta';

/** The animation plays for this long after the tile appears, then rests on the still mark (WCAG 2.2.2: <= 5 s). */
export const CLOCHE_PLAY_MS = 4000;

/**
 * The existing animated Wayta cloche (`/brand/wayta-loader-light.gif`, the same asset `BrandLoader` ships) as a small
 * round tile -- used by the Staff help assistant's launcher and header entry. The GIF's cream background is baked in,
 * so it is shown as a disc rather than floated on the page, exactly as `BrandLoader` does. No new asset, library or
 * request: the GIF is cached after the first Staff page.
 *
 * Motion rules, because this tile is on screen on every Staff page:
 *  - `prefers-reduced-motion`: the GIF is a CSS background that only exists under `motion-safe`, so these visitors get
 *    the still `WaytaMark` and the tile never asks for the GIF (a GIF itself cannot honour the preference);
 *  - everyone else: the animation plays for `CLOCHE_PLAY_MS`, then the tile rests on the still mark. An animation that
 *    loops forever beside the work cannot be paused by the user, so it is not left running.
 * Purely decorative: the control that wraps the tile carries the accessible name.
 *
 * `className` sizes the disc (`size-full` inside a sized button, or `size-6`); `markSize` is the still mark's height
 * in px for that disc.
 */
export function WaytaClocheTile({ className, markSize }: { className: string; markSize: number }) {
  const [resting, setResting] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setResting(true), CLOCHE_PLAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <span
      aria-hidden="true"
      data-wayta-cloche-tile
      data-resting={resting ? 'true' : 'false'}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#FBF6EE] ${className}`}
    >
      {/* 125% of the 320 px artwork shows a 256 px window bottom-aligned (the cloche sits in the lower half of the canvas): the whole cloche and plate, the steam clipped by the disc. */}
      {resting ? null : (
        <span className="absolute inset-0 hidden motion-safe:bg-[url('/brand/wayta-loader-light.gif')] bg-[length:125%] bg-bottom bg-no-repeat motion-safe:block" />
      )}
      <span className={resting ? 'flex' : 'flex motion-safe:hidden'}>
        <WaytaMark tone="light" size={markSize} />
      </span>
    </span>
  );
}
