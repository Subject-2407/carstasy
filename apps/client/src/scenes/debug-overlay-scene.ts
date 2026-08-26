/**
 * The debug overlay.
 *
 * Runs as its own always-on-top scene so it survives gameplay scene restarts and
 * never participates in world camera transforms. Toggled with F3.
 */

import Phaser from 'phaser';
import { NATIVE_HEIGHT, getPaletteColour } from '@carstasy/game-data';
import { LINE_ADVANCE, createPixelText, drawable, measureText } from '../ui/pixel-font.js';
import { collectDebugLines, labelled, registerDebugSection } from '../ui/debug-hud.js';

export const DEBUG_OVERLAY_SCENE_KEY = 'debug-overlay';

const MARGIN = 4;
/** Refresh interval in ms. Faster than this and the numbers are unreadable. */
const REFRESH_MS = 100;

export class DebugOverlayScene extends Phaser.Scene {
  private lines: Phaser.GameObjects.BitmapText[] = [];
  private backdrop!: Phaser.GameObjects.Rectangle;
  private visible = true;
  private sinceRefresh = 0;
  private disposeCoreSection: (() => void) | null = null;

  constructor() {
    super({ key: DEBUG_OVERLAY_SCENE_KEY, active: false });
  }

  create(): void {
    const backdropColour = Number.parseInt(getPaletteColour('ui_00').hex.slice(1), 16);
    this.backdrop = this.add.rectangle(0, 0, 1, 1, backdropColour, 0.65).setOrigin(0, 0);

    this.disposeCoreSection = registerDebugSection('core', () => this.coreLines(), 0);

    this.input.keyboard?.on('keydown-F3', () => {
      this.visible = !this.visible;
      this.backdrop.setVisible(this.visible);
      for (const line of this.lines) line.setVisible(this.visible);
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.disposeCoreSection?.();
      this.disposeCoreSection = null;
    });

    this.refresh();
  }

  /** Renderer-level readouts. Simulation sections are registered by their own systems. */
  private coreLines(): readonly string[] {
    const { zoom } = this.scale;
    const canvas = this.game.canvas;
    return [
      'CARSTASY DEBUG  F3',
      labelled('FPS', this.game.loop.actualFps.toFixed(0)),
      labelled('NATIVE', `${canvas.width}X${canvas.height}`),
      labelled('ZOOM', `${zoom}X  ${canvas.width * zoom}X${canvas.height * zoom}`),
    ];
  }

  override update(_time: number, delta: number): void {
    if (!this.visible) return;
    this.sinceRefresh += delta;
    if (this.sinceRefresh < REFRESH_MS) return;
    this.sinceRefresh = 0;
    this.refresh();
  }

  private refresh(): void {
    const text = collectDebugLines();
    const colour = getPaletteColour('ui_05').hex;

    // Grow the pool as sections appear; reuse rather than recreating text objects,
    // which would churn textures every refresh.
    while (this.lines.length < text.length) {
      const index = this.lines.length;
      this.lines.push(
        createPixelText(this, MARGIN, MARGIN + index * LINE_ADVANCE, '', colour).setDepth(10),
      );
    }

    let widest = 0;
    this.lines.forEach((line, index) => {
      const value = text[index];
      if (value === undefined) {
        line.setVisible(false);
        return;
      }
      const drawn = drawable(value);
      line.setText(drawn);
      line.setVisible(this.visible);
      widest = Math.max(widest, measureText(drawn));
    });

    this.backdrop
      .setSize(widest + MARGIN * 2, Math.min(NATIVE_HEIGHT, text.length * LINE_ADVANCE + MARGIN * 2))
      .setVisible(this.visible);
  }
}
