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
export const VIGNETTE_BASE_ALPHA = 0.6;

/** Slight additional edge focus at high speed (`wind = 1`). */
export const VIGNETTE_WIND_BOOST_ALPHA = 1.0;

/** Maximum extra vignette intensity added by a full-severity (`1.0`) car crash impact. */
export const VIGNETTE_IMPACT_BOOST_ALPHA = 0.54;

/** Adaptive decay duration bounds for a crash vignette pulse (light tap -> heavy wreck), seconds. */
const IMPACT_DECAY_MIN_SECONDS = 0.5;
const IMPACT_DECAY_MAX_SECONDS = 2.4;

/** Adaptive vignette decay duration in seconds: harder crashes linger longer. */
export function impactDecaySecondsFor(severity: number): number {
  const s = clamp01(severity);
  return IMPACT_DECAY_MIN_SECONDS + (IMPACT_DECAY_MAX_SECONDS - IMPACT_DECAY_MIN_SECONDS) * s;
}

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

/** Resolve vignette opacity for the current speed-wind (`0..1`) and crash impact pulse (`0..1`). */
export function vignetteAlphaFor(wind: number, impactPulse = 0): number {
  return clamp01(
    VIGNETTE_BASE_ALPHA +
      clamp01(wind) * VIGNETTE_WIND_BOOST_ALPHA +
      clamp01(impactPulse) * VIGNETTE_IMPACT_BOOST_ALPHA,
  );
}

/** Decay a crash impact pulse (`0..1`) smoothly toward `0` over `deltaSeconds`. */
export function decayVignetteImpact(
  impactPulse: number,
  deltaSeconds: number,
  decaySeconds = IMPACT_DECAY_MAX_SECONDS,
): number {
  if (impactPulse <= 0 || deltaSeconds <= 0) return Math.max(0, impactPulse);
  const next = impactPulse - deltaSeconds / Math.max(0.05, decaySeconds);
  return next <= 0 ? 0 : next;
}

/**
 * Extra stacked impact-layer alpha (`0..1`) so heavy car crashes can push vignette darkness
 * past the single-layer `1.0` ceiling without affecting normal driving.
 */
export function impactOverlayAlphaFor(easedImpact: number): number {
  return clamp01(easedImpact * 1.15);
}

export class ScreenVignette {
  private readonly image: Phaser.GameObjects.Image;
  /** Stacked second pass reusing `VIGNETTE_TEXTURE_KEY`, visible only during crash impacts. */
  private readonly impactImage: Phaser.GameObjects.Image;
  private impactPulse = 0;
  private impactDecaySeconds = IMPACT_DECAY_MAX_SECONDS;
  private visible = true;

  constructor(scene: Phaser.Scene, depth = DEPTH) {
    const inkTint = Number.parseInt(getPaletteColour('ink_02').hex.slice(1), 16);
    this.image = scene.add
      .image(0, 0, VIGNETTE_TEXTURE_KEY)
      .setScrollFactor(0)
      .setOrigin(0, 0)
      .setTint(inkTint)
      .setDepth(depth)
      .setAlpha(VIGNETTE_BASE_ALPHA);
    this.impactImage = scene.add
      .image(0, 0, VIGNETTE_TEXTURE_KEY)
      .setScrollFactor(0)
      .setOrigin(0, 0)
      .setTint(inkTint)
      .setDepth(depth + 1)
      .setVisible(false);
  }

  /** Trigger an adaptive crash-impact vignette pulse scaled by collision `severity` (`0..1`). */
  triggerImpact(severity: number): void {
    const strength = clamp01(severity);
    if (strength <= 0) return;
    // Slight curve so even moderate bumps register clearly while heavy wrecks peak hard.
    const curved = Math.sqrt(strength);
    const decayS = impactDecaySecondsFor(strength);
    if (curved >= this.impactPulse) {
      this.impactPulse = curved;
      this.impactDecaySeconds = decayS;
    }
  }

  /**
   * Align the vignette to the visible game viewport above the HUD (or full height when HUD is hidden).
   *
   * @param view camera zoom window (`{ zoom, viewX, viewY }`).
   * @param floorY bottom row of the visible game viewport (`hudTopPx()`).
   * @param wind optional `0..1` high-speed camera wind factor for gentle speed focus.
   * @param deltaSeconds frame delta for decaying any active crash impact pulse.
   */
  update(view: StreakWindow, floorY: number, wind = 0, deltaSeconds = 0): void {
    this.impactPulse = decayVignetteImpact(this.impactPulse, deltaSeconds, this.impactDecaySeconds);
    if (!this.visible) {
      this.impactImage.setVisible(false);
      return;
    }
    const rect = vignetteRectFor(view, surfaceWidth(), floorY);
    // Ease out the pulse quadratically so the hit punches hard and recovers smoothly.
    const easedImpact = this.impactPulse * this.impactPulse;
    this.image
      .setPosition(rect.x, rect.y)
      .setDisplaySize(rect.width, rect.height)
      .setAlpha(vignetteAlphaFor(wind, easedImpact));

    const overlayAlpha = impactOverlayAlphaFor(easedImpact);
    if (overlayAlpha > 0.005) {
      this.impactImage
        .setVisible(true)
        .setPosition(rect.x, rect.y)
        .setDisplaySize(rect.width, rect.height)
        .setAlpha(overlayAlpha);
    } else {
      this.impactImage.setVisible(false);
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.image.setVisible(visible);
    if (!visible) this.impactImage.setVisible(false);
  }

  destroy(): void {
    this.image.destroy();
    this.impactImage.destroy();
  }
}
