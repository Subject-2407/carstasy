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
import { SeatRole } from '@carstasy/shared-types';
import { GLYPH_HEIGHT, createPixelText, measureText } from './pixel-font.js';
import { hudTopPx } from './hud-layout.js';

/** Native pixels between the prompt's text and the edge of its plate. */
const PADDING_X = 3;
const PADDING_Y = 2;

/** Clearance between the prompt's plate and the fixed HUD strip below it. */
const HUD_GAP_PX = 6;

/** Depth above every parallax layer, so the prompt is never occluded by scenery. */
const PROMPT_DEPTH = 1_000_000;

export type InteractionKind = 'vehicle' | 'interior' | 'none';

export interface PromptContent {
  kind: InteractionKind;
  /** The key or button to press, already resolved from the player's own bindings. */
  binding: string;
  /** What pressing it does. */
  action: string;
  /** What it acts on. Empty for a prompt that needs no object. */
  subject?: string;
}

/** The prompt for a boarding offer, or `null` when there is nothing to board. */
export function boardingPrompt(
  offer: { role: SeatRole } | null,
  binding: string,
): PromptContent | null {
  if (offer === null) return null;
  return {
    kind: 'vehicle',
    binding,
    action: 'GET IN',
    subject: offer.role === SeatRole.Driver ? 'DRIVER' : 'PASSENGER',
  };
}

/** The prompt for a door, or `null`. */
export function entrancePrompt(
  entrance: { building: { id: string } } | null,
  binding: string,
  label?: string,
): PromptContent | null {
  if (entrance === null) return null;
  const subject = label ?? entrance.building.id.replace(/^building_/, '').toUpperCase();
  return { kind: 'interior', binding, action: 'ENTER', subject };
}

/** The prompt for getting out of whatever the player is in. */
export function exitPrompt(binding: string, subject: string): PromptContent {
  return { kind: 'vehicle', binding, action: 'GET OUT', subject };
}

/** Render a prompt to its single line of text. */
export function promptText(content: PromptContent): string {
  const head = `[${content.binding}] ${content.action}`;
  return content.subject === undefined || content.subject.length === 0
    ? head
    : `${head} ${content.subject}`;
}

/**
 * A prompt that can be shown, hidden and re-labelled without rebuilding itself.
 *
 * One text object and one plate for the life of the scene. Creating a fresh label
 * every time the player walks past a door would allocate a Phaser object several times
 * a second, which is exactly the churn the object pool exists to avoid elsewhere.
 */
export class InteractionPrompt {
  private readonly plate: Phaser.GameObjects.Rectangle;
  private readonly label: Phaser.GameObjects.BitmapText;
  private current: string | null = null;
  /** Where the plate is centred on screen, native pixels, before the camera's zoom. */
  private screenX = 0;
  private screenY = 0;
  private zoom = 1;
  private viewX = 0;
  private viewY = 0;

  constructor(scene: Phaser.Scene) {
    const y = hudTopPx() - HUD_GAP_PX;

    this.plate = scene.add
      .rectangle(0, 0, 1, 1, Number.parseInt(getPaletteColour('ui_01').hex.slice(1), 16), 0.85)
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(PROMPT_DEPTH)
      .setVisible(false);

    this.label = createPixelText(scene, 0, y, '', getPaletteColour('ui_05').hex)
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(PROMPT_DEPTH + 1)
      .setVisible(false);
  }

  /** Show a prompt, or hide it when given `null`. */
  set(content: PromptContent | null): void {
    if (content === null) {
      if (this.current === null) return;
      this.current = null;
      this.plate.setVisible(false);
      this.label.setVisible(false);
      return;
    }

    const text = promptText(content);
    // Re-laying out unchanged text every frame is wasted work and can shimmer.
    if (text === this.current) return;
    this.current = text;

    this.label.setText(text);
    const width = measureText(text) + PADDING_X * 2;
    const height = GLYPH_HEIGHT + PADDING_Y * 2;
    // Snapped, like everything else that reaches the screen.
    const centreX = Math.round(surfaceWidth() / 2);
    const centreY = Math.round(hudTopPx() - HUD_GAP_PX - height / 2);

    this.screenX = centreX;
    this.screenY = centreY;
    this.plate.setSize(width, height).setVisible(true);
    this.label.setVisible(true);
    this.place();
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

  private place(): void {
    const x = this.viewX + this.screenX / this.zoom;
    const y = this.viewY + this.screenY / this.zoom;
    const scale = 1 / this.zoom;
    this.plate.setPosition(x, y).setScale(scale);
    this.label.setPosition(x, y).setScale(scale);
  }

  destroy(): void {
    this.plate.destroy();
    this.label.destroy();
  }
}
