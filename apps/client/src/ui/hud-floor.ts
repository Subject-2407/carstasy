/**
 * Where the bottom HUD's top edge sits, in absolute screen pixels.
 *
 * A tiny registry rather than a constant because the answer depends on the loaded
 * region's own near-side pavement — `world-scene.ts` computes it from that pavement's
 * band and registers a provider, mirroring how `debug-hud.ts` sections are published.
 * The overlay reads it every refresh so the HUD's top always meets the world's near
 * pavement exactly: no overlap, no gap, however that pavement is sized.
 */

export type HudFloorProvider = () => number;

let provider: HudFloorProvider | null = null;

/**
 * Register the provider, returning a disposer. Registering again replaces the
 * previous provider, so a scene restart cannot leave a stale closure in place.
 */
export function registerHudFloor(getFloorPx: HudFloorProvider): () => void {
  provider = getFloorPx;
  return () => {
    if (provider === getFloorPx) provider = null;
  };
}

/** The registered floor row, or `fallback` when nothing has registered one yet. */
export function getHudFloorPx(fallback: number): number {
  if (provider === null) return fallback;
  try {
    return provider();
  } catch {
    return fallback;
  }
}
