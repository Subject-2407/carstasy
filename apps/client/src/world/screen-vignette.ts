/**
 * Lightweight screen-space vignette for the game viewport (never covers the DOM HUD).
 *
 * Uses a single cached radial texture (`VFX_TEXTURES.vignette`) tinted from the master
 * palette (`ink_02`) — zero per-frame canvas redraws or post-FX shader passes.
 *
 * Maps the visible game rectangle `(0, 0) .. (surfaceWidth, floorY)` straight into the
 * main camera's zoom window (`viewX`, `viewY`, `zoom`), so it adapts seamlessly when:
 * - zooming in/out or panning with Free Look,
 * - switching between Dynamic and Default camera modes,
 * - sliding or hiding the HUD bar (expands cleanly to full viewport height).
 */

import type Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import { clamp01 } from '@carstasy/utilities';
import { surfaceWidth } from '../game/viewport.js';
import type { StreakWindow } from './speed-streaks.js';

/** Procedural texture key shared with `light-textures.ts`. */
export const VIGNETTE_TEXTURE_KEY = 'vfx_vignette';

/** Just above world particles and speed streaks, still inside the Phaser world scene (below DOM HUD). */
const DEPTH = 9_100;

/** Subtle resting opacity so the centre stays crisp while edges gain atmospheric depth. */
export const VIGNETTE_BASE_ALPHA = 0.5;

/** Slight additional edge focus at high speed (`wind = 1`). */
export const VIGNETTE_WIND_BOOST_ALPHA = 1.0;

export interface VignetteRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Project the screen-space game viewport `(0, 0, widthPx, heightPx)` into the camera's
 * zoom window, with a 1-screen-pixel bleed so fractional zooms never leave an edge seam.
 */
export function vignetteRectFor(
  view: StreakWindow,
  widthPx: number,
  heightPx: number,
): VignetteRect {
  const zoom = Math.max(0.05, view.zoom);
  const pad = 1 / zoom;
  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);
  return {
    x: view.viewX - pad,
    y: view.viewY - pad,
    width: w / zoom + pad * 2,
    height: h / zoom + pad * 2,
  };
}

/** Resolve vignette opacity for the current speed-wind factor (`0..1`). */
export function vignetteAlphaFor(wind: number): number {
  return VIGNETTE_BASE_ALPHA + clamp01(wind) * VIGNETTE_WIND_BOOST_ALPHA;
}

export class ScreenVignette {
  private readonly image: Phaser.GameObjects.Image;

  constructor(scene: Phaser.Scene) {
    const inkTint = Number.parseInt(getPaletteColour('ink_02').hex.slice(1), 16);
    this.image = scene.add
      .image(0, 0, VIGNETTE_TEXTURE_KEY)
      .setScrollFactor(0)
      .setOrigin(0, 0)
      .setTint(inkTint)
      .setDepth(DEPTH)
      .setAlpha(VIGNETTE_BASE_ALPHA);
  }

  /**
   * Align the vignette to the visible game viewport above the HUD (or full height when HUD is hidden).
   *
   * @param view camera zoom window (`{ zoom, viewX, viewY }`).
   * @param floorY bottom row of the visible game viewport (`hudTopPx()`).
   * @param wind optional `0..1` high-speed camera wind factor for gentle speed focus.
   */
  update(view: StreakWindow, floorY: number, wind = 0): void {
    if (!this.image.visible) return;
    const rect = vignetteRectFor(view, surfaceWidth(), floorY);
    this.image
      .setPosition(rect.x, rect.y)
      .setDisplaySize(rect.width, rect.height)
      .setAlpha(vignetteAlphaFor(wind));
  }

  setVisible(visible: boolean): void {
    this.image.setVisible(visible);
  }

  destroy(): void {
    this.image.destroy();
  }
}
