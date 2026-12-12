/**
 * The interaction prompt (P2-T7).
 *
 * A one-line label above whatever the avatar is standing next to: the car they can get
 * into, the door they can go through, the seat they would take. Pinned to the viewport
 * rather than to the world, so it stays legible at any speed and never lands on a
 * fractional pixel.
 *
 * The text is *given* to it, not worked out here. What is in reach is decided once, by
 * `resolveBoarding` and the region's entrance query, so the prompt cannot offer
 * something the server would refuse — a prompt that names a seat you cannot have is
 * worse than no prompt at all.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import { surfaceWidth } from '../game/viewport.js';
import { GLYPH_HEIGHT, createPixelText, measureText } from './pixel-font.js';
import { hudTopPx } from './hud-layout.js';
import type { PromptContent } from './interaction-prompt-logic.js';

export {
  VEHICLE_DRIVING_SPEED_MS,
  VEHICLE_EXIT_PROMPT_DRIVE_S,
  VEHICLE_EXIT_PROMPT_IDLE_S,
  VEHICLE_STOPPED_SPEED_MS,
  VEHICLE_STOP_SETTLE_S,
  VehiclePromptTracker,
  boardingPrompt,
  engineStartPrompt,
  entrancePrompt,
  exitPrompt,
  promptText,
} from './interaction-prompt-logic.js';
export type { InteractionKind, PromptContent } from './interaction-prompt-logic.js';

/** Native pixels between the prompt's text and the edge of its plate. */
const PADDING_X = 6;
const PADDING_Y = 3;

/** Native pixels between the keycap token (`[F]`) and the action text. */
const KEY_ACTION_GAP_PX = 4;

/** Clearance between the prompt's plate and the fixed HUD strip below it. */
const HUD_GAP_PX = 8;

/** Backing plate opacity at full visibility. */
const PLATE_ALPHA = 0.88;

/** Fade durations, seconds. Quick to appear, gentle to leave. */
const FADE_IN_SECONDS = 0.14;
const FADE_OUT_SECONDS = 0.32;

/** Depth above every parallax layer, so the prompt is never occluded by scenery. */
const PROMPT_DEPTH = 1_000_000;

/** Parse a palette `#rrggbb` string to a Phaser integer colour. */
function paletteHexInt(id: string): number {
  return Number.parseInt(getPaletteColour(id).hex.slice(1), 16);
}

/**
 * A prompt that can be shown, hidden and re-labelled without rebuilding itself.
 *
 * One plate and two text objects (keycap + action) for the life of the scene. Creating
 * fresh labels every time the player walks past a door would allocate Phaser objects
 * several times a second, which is exactly the churn the object pool exists to avoid.
 */
export class InteractionPrompt {
  private readonly plate: Phaser.GameObjects.Rectangle;
  private readonly keyLabel: Phaser.GameObjects.BitmapText;
  private readonly actionLabel: Phaser.GameObjects.BitmapText;
  private readonly borderNormal: number;
  private readonly borderUrgent: number;
  private readonly keyTintNormal: number;
  private readonly keyTintUrgent: number;

  private currentKey: string | null = null;
  private plateHeight = GLYPH_HEIGHT + PADDING_Y * 2;
  private innerWidth = 0;
  private keyWidth = 0;
  /** Where the plate is centred on screen, native pixels, before the camera's zoom. */
  private screenX = 0;
  private screenY = 0;
  private zoom = 1;
  private viewX = 0;
  private viewY = 0;
  private alpha = 0;
  private targetAlpha = 0;

  constructor(scene: Phaser.Scene) {
    const y = hudTopPx() - HUD_GAP_PX;
    this.borderNormal = paletteHexInt('ui_02');
    this.borderUrgent = paletteHexInt('alert_01');
    this.keyTintNormal = paletteHexInt('ui_accent_01');
    this.keyTintUrgent = paletteHexInt('alert_01');

    this.plate = scene.add
      .rectangle(0, 0, 1, 1, paletteHexInt('ui_00'), PLATE_ALPHA)
      .setStrokeStyle(1, this.borderNormal, 0.95)
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(PROMPT_DEPTH)
      .setVisible(false);

    this.keyLabel = createPixelText(scene, 0, y, '', getPaletteColour('ui_accent_01').hex)
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(PROMPT_DEPTH + 1)
      .setVisible(false);

    this.actionLabel = createPixelText(scene, 0, y, '', getPaletteColour('ui_05').hex)
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(PROMPT_DEPTH + 1)
      .setVisible(false);
  }

  /**
   * Show a prompt, or hide it when given `null`.
   *
   * When `immediate` is true, hiding snaps alpha straight to zero (used when the player
   * toggles the entire HUD off so nothing lingers mid-fade).
   */
  set(content: PromptContent | null, immediate = false): void {
    if (content === null) {
      this.targetAlpha = 0;
      if (immediate) {
        this.currentKey = null;
        this.alpha = 0;
        this.applyVisibility();
      }
      return;
    }

    const urgent = content.urgent === true;
    const keyToken = `[${content.binding}]`;
    const actionText =
      content.subject === undefined || content.subject.length === 0
        ? content.action
        : `${content.action} ${content.subject}`;
    const cacheKey = `${urgent ? '!' : ''}${keyToken} ${actionText}`;

    this.targetAlpha = 1;
    // Re-laying out unchanged text every frame is wasted work and can shimmer.
    if (cacheKey === this.currentKey) return;
    this.currentKey = cacheKey;

    this.keyLabel.setText(keyToken).setTint(urgent ? this.keyTintUrgent : this.keyTintNormal);
    this.actionLabel.setText(actionText);
    this.plate.setStrokeStyle(1, urgent ? this.borderUrgent : this.borderNormal, 0.95);

    this.keyWidth = measureText(keyToken);
    const actionWidth = measureText(actionText);
    this.innerWidth = this.keyWidth + KEY_ACTION_GAP_PX + actionWidth;
    const width = this.innerWidth + PADDING_X * 2;
    this.plateHeight = GLYPH_HEIGHT + PADDING_Y * 2;

    this.plate.setSize(width, this.plateHeight);
    this.syncScreenAnchor();
    this.place();
  }

  /** Advance the fade animation and keep the prompt tracking the sliding HUD bar. */
  update(deltaSeconds: number): void {
    if (this.alpha !== this.targetAlpha) {
      const duration = this.targetAlpha > this.alpha ? FADE_IN_SECONDS : FADE_OUT_SECONDS;
      const step = duration > 0 ? Math.max(0, deltaSeconds) / duration : 1;
      this.alpha =
        this.alpha < this.targetAlpha
          ? Math.min(this.targetAlpha, this.alpha + step)
          : Math.max(this.targetAlpha, this.alpha - step);
      if (this.alpha === 0) this.currentKey = null;
      this.applyVisibility();
    }

    if (this.alpha > 0 && this.syncScreenAnchor()) {
      this.place();
    }
  }

  /**
   * Keep the prompt where it was put on the *screen*, whatever the camera is doing.
   *
   * It lives in the world scene, so the main camera's zoom window applies to it like
   * everything else there. Undoing that here — the window's top-left plus the screen
   * point divided by the zoom, drawn at the inverse scale — composes back to exactly
   * 1:1, so the prompt reads the same at any zoom rather than swelling or shrinking with
   * the street.
   */
  pinToScreen(zoom: number, viewX: number, viewY: number): void {
    if (zoom === this.zoom && viewX === this.viewX && viewY === this.viewY) return;
    this.zoom = zoom;
    this.viewX = viewX;
    this.viewY = viewY;
    this.place();
  }

  private syncScreenAnchor(): boolean {
    const nextX = Math.round(surfaceWidth() / 2);
    const nextY = Math.round(hudTopPx() - HUD_GAP_PX - this.plateHeight / 2);
    if (nextX === this.screenX && nextY === this.screenY) return false;
    this.screenX = nextX;
    this.screenY = nextY;
    return true;
  }

  private applyVisibility(): void {
    const visible = this.alpha > 0;
    this.plate.setVisible(visible).setAlpha(this.alpha * PLATE_ALPHA);
    this.keyLabel.setVisible(visible).setAlpha(this.alpha);
    this.actionLabel.setVisible(visible).setAlpha(this.alpha);
  }

  private place(): void {
    const scale = 1 / this.zoom;
    const centreX = this.viewX + this.screenX / this.zoom;
    const centreY = this.viewY + this.screenY / this.zoom;
    const leftScreenX = Math.round(this.screenX - this.innerWidth / 2);
    const keyX = this.viewX + leftScreenX / this.zoom;
    const actionX = this.viewX + (leftScreenX + this.keyWidth + KEY_ACTION_GAP_PX) / this.zoom;

    this.plate.setPosition(centreX, centreY).setScale(scale);
    this.keyLabel.setPosition(keyX, centreY).setScale(scale);
    this.actionLabel.setPosition(actionX, centreY).setScale(scale);
  }

  destroy(): void {
    this.plate.destroy();
    this.keyLabel.destroy();
    this.actionLabel.destroy();
  }
}
