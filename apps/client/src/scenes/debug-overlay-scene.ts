/**
 * The debug overlay.
 *
 * Runs as its own always-on-top scene so it survives gameplay scene restarts and
 * never participates in world camera transforms. Toggled with F3.
 *
 * One bar, not a corner overlay plus a separate HUD: full width, opaque, a fixed
 * height regardless of area (`hud-layout.ts`). `center` carries the always-on driving
 * HUD (car identity, speed, gear, or the avatar's own state on foot) and is visible
 * regardless of F3. `left` and `right` spread the nerdier telemetry — world state,
 * tyre and steering detail — either side of it, and only show while F3 debug is on.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import { surfaceWidth } from '../game/viewport.js';
import { LINE_ADVANCE, createPixelText, drawable, measureText } from '../ui/pixel-font.js';
import type { DebugAnchor } from '../ui/debug-hud.js';
import { collectDebugLines, labelled, registerDebugSection } from '../ui/debug-hud.js';
import { HUD_HEIGHT_PX, hudTopPx } from '../ui/hud-layout.js';

export const DEBUG_OVERLAY_SCENE_KEY = 'debug-overlay';

const MARGIN = 4;

/** Refresh interval in ms. Faster than this and the numbers are unreadable. */
const REFRESH_MS = 100;

/** How a column's text is set against the bar, left/right pulled to the edges. */
const COLUMN_ALIGN: Readonly<Record<DebugAnchor, 'start' | 'center' | 'end'>> = {
  left: 'start',
  center: 'center',
  right: 'end',
};

const ANCHORS: readonly DebugAnchor[] = ['left', 'center', 'right'];

interface Pool {
  lines: Phaser.GameObjects.BitmapText[];
}

export class DebugOverlayScene extends Phaser.Scene {
  private backdrop!: Phaser.GameObjects.Rectangle;
  private readonly columns = new Map<DebugAnchor, Pool>();
  /** F3 toggle. Gates `left`/`right` only — `center` and the backdrop stay on. */
  private debugVisible = true;
  private sinceRefresh = 0;
  /** The row the bar was last laid out on, so a swipe can be followed frame by frame. */
  private laidOutTop = Number.NaN;
  private disposeCoreSection: (() => void) | null = null;

  constructor() {
    super({ key: DEBUG_OVERLAY_SCENE_KEY, active: false });
  }

  create(): void {
    const backdropColour = Number.parseInt(getPaletteColour('ui_00').hex.slice(1), 16);
    this.backdrop = this.add.rectangle(0, 0, 1, 1, backdropColour, 1).setOrigin(0, 0);
    for (const anchor of ANCHORS) this.columns.set(anchor, { lines: [] });

    this.disposeCoreSection = registerDebugSection('core', () => this.coreLines(), 50, 'left');

    this.input.keyboard?.on('keydown-F3', () => {
      this.debugVisible = !this.debugVisible;
      for (const side of ['left', 'right'] as const) this.setColumnVisible(side, this.debugVisible);
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.disposeCoreSection?.();
      this.disposeCoreSection = null;
    });

    this.refresh();
  }

  /** Renderer-level readouts. Simulation sections are registered by their own systems. */
  private coreLines(): readonly string[] {
    return [labelled('FPS', this.game.loop.actualFps.toFixed(0))];
  }

  override update(_time: number, delta: number): void {
    /*
     * Two clocks, deliberately. The *content* refreshes ten times a second because any
     * faster and the numbers are unreadable; the bar's *position* has to follow every
     * frame, because hiding it is an animation (`hud-layout.ts`) and a bar that stepped
     * down in tenth-of-a-second jumps while the world slid smoothly under it would look
     * like two separate faults.
     *
     * Both go through `refresh`, which lays the whole bar out in one pass and is cheap
     * enough at this size not to be worth splitting for the eleven frames a swipe lasts.
     */
    if (hudTopPx() !== this.laidOutTop) {
      this.sinceRefresh = 0;
      this.refresh();
      return;
    }
    this.sinceRefresh += delta;
    if (this.sinceRefresh < REFRESH_MS) return;
    this.sinceRefresh = 0;
    this.refresh();
  }

  /**
   * Lay out the whole bar in one pass.
   *
   * The bar's own position and height are fixed (`hud-layout.ts`), not derived from
   * any column's content or the world's geometry — every column still clamps its line
   * count to what that fixed height leaves room for, a safety net against a future
   * column growing past the space `hud-layout.ts` was sized for rather than a normal-
   * case necessity. All three share one row grid, aligned from the tallest column's
   * top, so a short column simply runs out of rows instead of drifting to its own
   * centre.
   */
  private refresh(): void {
    const colour = getPaletteColour('ui_05').hex;
    const text: Record<DebugAnchor, string[]> = {
      left: collectDebugLines('left'),
      center: collectDebugLines('center'),
      right: collectDebugLines('right'),
    };

    const requestedLines = Math.max(...ANCHORS.map((anchor) => text[anchor].length));
    const maxLines = Math.max(0, Math.floor(HUD_HEIGHT_PX / LINE_ADVANCE));
    const contentHeight = Math.min(requestedLines, maxLines) * LINE_ADVANCE;
    const hudTop = hudTopPx();
    const verticalStart = hudTop + (HUD_HEIGHT_PX - contentHeight) / 2;

    let anyVisible = false;
    for (const anchor of ANCHORS) {
      const shown = text[anchor].slice(0, maxLines);
      if (shown.length > 0) anyVisible = true;
      this.renderColumn(anchor, shown, colour, verticalStart);
    }

    this.backdrop.setPosition(0, hudTop).setSize(surfaceWidth(), HUD_HEIGHT_PX).setVisible(anyVisible);
    this.laidOutTop = hudTop;
  }

  /** Lay out one column's lines against the shared row grid. */
  private renderColumn(
    anchor: DebugAnchor,
    shown: readonly string[],
    colour: string,
    verticalStart: number,
  ): void {
    const pool = this.columns.get(anchor);
    if (pool === undefined) return;

    while (pool.lines.length < shown.length) {
      pool.lines.push(createPixelText(this, 0, 0, '', colour).setDepth(10));
    }

    const align = COLUMN_ALIGN[anchor];
    const visible = anchor === 'center' || this.debugVisible;

    pool.lines.forEach((line, index) => {
      const raw = shown[index];
      if (raw === undefined) {
        line.setVisible(false);
        return;
      }
      const drawn = drawable(raw);
      const lineWidth = measureText(drawn);
      const x =
        align === 'start'
          ? MARGIN
          : align === 'end'
            ? surfaceWidth() - MARGIN - lineWidth
            : Math.round((surfaceWidth() - lineWidth) / 2);

      line.setText(drawn);
      line.setPosition(x, verticalStart + index * LINE_ADVANCE);
      line.setVisible(visible);
    });
  }

  private setColumnVisible(anchor: DebugAnchor, visible: boolean): void {
    const pool = this.columns.get(anchor);
    if (pool === undefined) return;
    for (const line of pool.lines) line.setVisible(visible);
  }
}
