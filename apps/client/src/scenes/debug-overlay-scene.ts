/**
 * The bottom HUD & debug overlay.
 *
 * Runs as its own always-on-top scene so it survives gameplay scene restarts and
 * never participates in world camera transforms. `F3` (or Settings) toggles the left and
 * right developer telemetry columns; the centre driving HUD and its 60 Hz colour
 * shift-light bar stay active whenever the player is in a car.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import {
  getPlayerSettings,
  onPlayerSettingsChange,
  updatePlayerSettings,
} from '../game/player-settings.js';
import { surfaceWidth } from '../game/viewport.js';
import { LINE_ADVANCE, createPixelText, drawable, measureText } from '../ui/pixel-font.js';
import type { DebugAnchor } from '../ui/debug-hud.js';
import { collectDebugLines, labelled, registerDebugSection } from '../ui/debug-hud.js';
import {
  sampleDrivingHud,
  type DrivingHudSnapshot,
  type HudBannerTone,
} from '../ui/driving-hud-state.js';
import { HUD_HEIGHT_PX, hudTopPx } from '../ui/hud-layout.js';

export const DEBUG_OVERLAY_SCENE_KEY = 'debug-overlay';

const MARGIN = 4;

/** Text refresh interval in ms (20 Hz). Fast enough for crisp digits, slow enough to read. */
const REFRESH_MS = 50;

/** 60 Hz shift-light bar geometry, native pixels. */
const RPM_BAR_MAX_WIDTH = 440;
const RPM_BAR_HEIGHT = 6;
const RPM_BAR_SEGMENTS = 24;
const RPM_BAR_GAP = 2;
const RPM_BAR_TOP_INSET = 2;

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

function hexInt(id: string): number {
  return Number.parseInt(getPaletteColour(id).hex.slice(1), 16);
}

export class DebugOverlayScene extends Phaser.Scene {
  private backdrop!: Phaser.GameObjects.Rectangle;
  private rpmBar!: Phaser.GameObjects.Graphics;
  private indicatorLabels: {
    thr: Phaser.GameObjects.BitmapText;
    clu: Phaser.GameObjects.BitmapText;
    up: Phaser.GameObjects.BitmapText;
    down: Phaser.GameObjects.BitmapText;
  } | null = null;
  private readonly columns = new Map<DebugAnchor, Pool>();
  /** F3 / Settings toggle. Gates `left`/`right` only — `center` and the backdrop stay on. */
  private debugVisible = false;
  private sinceRefresh = 0;
  private pulseClockS = 0;
  /** The row the bar was last laid out on, so a swipe can be followed frame by frame. */
  private laidOutTop = Number.NaN;
  private disposeCoreSection: (() => void) | null = null;
  private disposeSettings: (() => void) | null = null;

  private colPlain = 0xffffff;
  private colBlue = 0x5fb0f2;
  private colAccent = 0xffcc44;
  private colGold = 0xffd15c;
  private colGood = 0x55dd77;
  private colWarn = 0xffaa33;
  private colBad = 0xff4444;
  private colUnlit = 0x222222;
  private colWindowMark = 0x444444;
  private colFlash = 0xffffff;

  constructor() {
    super({ key: DEBUG_OVERLAY_SCENE_KEY, active: false });
  }

  create(): void {
    this.colPlain = hexInt('ui_05');
    this.colBlue = hexInt('accent_blue_03');
    this.colAccent = hexInt('ui_accent_01');
    this.colGold = hexInt('fx_warm_03');
    this.colGood = hexInt('alert_02');
    this.colWarn = hexInt('alert_01');
    this.colBad = hexInt('alert_00');
    this.colUnlit = hexInt('ui_01');
    this.colWindowMark = hexInt('ui_02');
    this.colFlash = hexInt('white_02');

    this.debugVisible = getPlayerSettings().debugTelemetry;

    const backdropColour = hexInt('ui_00');
    this.backdrop = this.add.rectangle(0, 0, 1, 1, backdropColour, 1).setOrigin(0, 0);
    this.rpmBar = this.add.graphics().setDepth(12);
    const dimHex = getPaletteColour('ui_03').hex;
    this.indicatorLabels = {
      thr: createPixelText(this, 0, 0, 'THR', dimHex).setDepth(13).setVisible(false),
      clu: createPixelText(this, 0, 0, 'CLU', dimHex).setDepth(13).setVisible(false),
      up: createPixelText(this, 0, 0, 'E+', dimHex).setDepth(13).setVisible(false),
      down: createPixelText(this, 0, 0, 'Q-', dimHex).setDepth(13).setVisible(false),
    };
    for (const anchor of ANCHORS) this.columns.set(anchor, { lines: [] });

    this.disposeCoreSection = registerDebugSection('core', () => this.coreLines(), 50, 'left');

    this.input.keyboard?.on('keydown-F3', () => {
      updatePlayerSettings({ debugTelemetry: !getPlayerSettings().debugTelemetry });
    });

    this.disposeSettings = onPlayerSettingsChange((settings) => {
      if (this.debugVisible !== settings.debugTelemetry) {
        this.debugVisible = settings.debugTelemetry;
        for (const side of ['left', 'right'] as const) this.setColumnVisible(side, this.debugVisible);
      }
      this.refresh();
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.disposeCoreSection?.();
      this.disposeCoreSection = null;
      this.disposeSettings?.();
      this.disposeSettings = null;
    });

    this.refresh();
  }

  /** Renderer-level readouts. Simulation sections are registered by their own systems. */
  private coreLines(): readonly string[] {
    return [labelled('FPS', this.game.loop.actualFps.toFixed(0))];
  }

  override update(_time: number, delta: number): void {
    this.pulseClockS += delta / 1000;
    const live = sampleDrivingHud();
    const hudTop = hudTopPx();

    // Graphical RPM & shift-light strip runs at full 60 Hz every frame.
    this.drawRpmBar(live, hudTop);

    /*
     * Two clocks, deliberately. Text columns refresh at 20 Hz so digits stay legible;
     * the bar's position follows every frame during HUD hide/show slides.
     */
    if (hudTop !== this.laidOutTop) {
      this.sinceRefresh = 0;
      this.refresh(live);
      return;
    }
    this.sinceRefresh += delta;
    if (this.sinceRefresh < REFRESH_MS) return;
    this.sinceRefresh = 0;
    this.refresh(live);
  }

  private drawRpmBar(live: DrivingHudSnapshot | null, hudTop: number): void {
    this.rpmBar.clear();
    if (live === null || live.maxRpm <= 0) {
      if (this.indicatorLabels !== null) {
        this.indicatorLabels.thr.setVisible(false);
        this.indicatorLabels.clu.setVisible(false);
        this.indicatorLabels.up.setVisible(false);
        this.indicatorLabels.down.setVisible(false);
      }
      return;
    }

    const width = Math.min(RPM_BAR_MAX_WIDTH, Math.max(80, surfaceWidth() - 16));
    const startX = Math.round((surfaceWidth() - width) / 2);
    const y = hudTop + RPM_BAR_TOP_INSET;

    const totalGaps = (RPM_BAR_SEGMENTS - 1) * RPM_BAR_GAP;
    const segW = Math.max(2, Math.floor((width - totalGaps) / RPM_BAR_SEGMENTS));
    const drawnWidth = segW * RPM_BAR_SEGMENTS + totalGaps;
    const originX = Math.round(startX + (width - drawnWidth) / 2);

    const rpmFrac = Math.max(0, Math.min(1, live.rpm / live.maxRpm));
    const litCount = Math.round(rpmFrac * RPM_BAR_SEGMENTS);
    const winLowFrac = Math.max(0, Math.min(1, live.shiftLowRpm / live.maxRpm));
    const winHighFrac = Math.max(0, Math.min(1, live.shiftHighRpm / live.maxRpm));
    const redlineFrac = Math.max(0, Math.min(1, live.redlineRpm / live.maxRpm));

    const flashPhase = Math.floor(this.pulseClockS * 16) % 2 === 0;
    const carstasyActive = live.carstasyActive;
    const inShiftWindow =
      live.engineRunning &&
      live.canUpshift &&
      live.rpm >= live.shiftLowRpm &&
      live.rpm <= live.shiftHighRpm;

    for (let i = 0; i < RPM_BAR_SEGMENTS; i++) {
      const segFrac = (i + 0.5) / RPM_BAR_SEGMENTS;
      const inWindowBand = live.canUpshift && segFrac >= winLowFrac && segFrac <= winHighFrac;
      const x = originX + i * (segW + RPM_BAR_GAP);

      if (carstasyActive) {
        // Bright golden pulse across the entire bar on hidden Carstasy!
        this.rpmBar.fillStyle(flashPhase ? this.colFlash : this.colGold, 1);
        this.rpmBar.fillRect(x, y, segW, RPM_BAR_HEIGHT);
        continue;
      }

      if (i < litCount) {
        let colour = this.colPlain;
        if (live.revLimiterLatched) {
          colour = flashPhase ? this.colBad : this.colWarn;
        } else if (inWindowBand) {
          // Green = actual Carstasy shift window (matches `>> SHIFT <<`).
          colour = inShiftWindow && flashPhase ? this.colFlash : this.colGood;
        } else if (segFrac >= redlineFrac) {
          colour = this.colBad;
        }
        this.rpmBar.fillStyle(colour, 1);
        this.rpmBar.fillRect(x, y, segW, RPM_BAR_HEIGHT);
      } else {
        this.rpmBar.fillStyle(inWindowBand ? this.colWindowMark : this.colUnlit, 1);
        this.rpmBar.fillRect(x, y, segW, inWindowBand ? RPM_BAR_HEIGHT : RPM_BAR_HEIGHT - 1);
      }
    }

    // 60 Hz input indicators flanking the RPM bar: [THR] [CLU] on left, [E+] [Q-] on right.
    // Shows the actual inputs sent to the car (including Auto-Carstasy's lift/clutch/shift).
    if (this.indicatorLabels !== null && surfaceWidth() >= drawnWidth + 240) {
      const pillH = 14;
      const pillY = hudTop + 14;
      const drawPill = (
        label: Phaser.GameObjects.BitmapText,
        x: number,
        w: number,
        active: boolean,
        activeColour: number,
        fillFrac = active ? 1 : 0,
      ): void => {
        this.rpmBar.fillStyle(this.colUnlit, 1);
        this.rpmBar.fillRect(x, pillY, w, pillH);
        if (fillFrac > 0.01) {
          this.rpmBar.fillStyle(activeColour, active ? 0.85 : 0.4);
          this.rpmBar.fillRect(x, pillY, Math.round(w * Math.min(1, fillFrac)), pillH);
        }
        this.rpmBar.lineStyle(1, active ? activeColour : this.colWindowMark, 1);
        this.rpmBar.strokeRect(x, pillY, w, pillH);
        const textW = measureText(label.text);
        label
          .setPosition(Math.round(x + (w - textW) / 2), pillY + 1)
          .setTint(active ? this.colFlash : this.colWindowMark)
          .setVisible(true);
      };

      const thrActive = live.throttleInput >= 0.05;
      const cluOpen = live.clutchInput >= 0.05 || live.clutchEngagement < 0.85;
      const cluFrac = Math.max(live.clutchInput, 1 - live.clutchEngagement);
      const upActive = live.shiftUpFlashS > 0;
      const downActive = live.shiftDownFlashS > 0;

      const leftEdge = originX - 10;
      drawPill(this.indicatorLabels.clu, leftEdge - 42, 42, cluOpen, this.colAccent, cluFrac);
      drawPill(this.indicatorLabels.thr, leftEdge - 90, 42, thrActive, this.colGood, live.throttleInput);

      const rightEdge = originX + drawnWidth + 10;
      drawPill(this.indicatorLabels.up, rightEdge, 34, upActive, this.colFlash, upActive ? 1 : 0);
      drawPill(this.indicatorLabels.down, rightEdge + 40, 34, downActive, this.colWarn, downActive ? 1 : 0);
    } else if (this.indicatorLabels !== null) {
      this.indicatorLabels.thr.setVisible(false);
      this.indicatorLabels.clu.setVisible(false);
      this.indicatorLabels.up.setVisible(false);
      this.indicatorLabels.down.setVisible(false);
    }
  }

  private toneColour(tone: HudBannerTone): number {
    switch (tone) {
      case 'gold':
        return this.colGold;
      case 'blue':
        return this.colBlue;
      case 'accent':
        return this.colAccent;
      case 'good':
        return this.colGood;
      case 'warn':
        return this.colWarn;
      case 'bad':
        return this.colBad;
      default:
        return this.colPlain;
    }
  }

  /** Lay out the whole bar in one pass. */
  private refresh(live: DrivingHudSnapshot | null = sampleDrivingHud()): void {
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
    const topOffset = live !== null ? RPM_BAR_TOP_INSET + RPM_BAR_HEIGHT + 2 : 0;
    const verticalStart =
      hudTop + topOffset + Math.max(0, (HUD_HEIGHT_PX - topOffset - contentHeight) / 2);

    const bannerTone = live?.banner.tone ?? 'plain';
    const bannerTint = this.toneColour(bannerTone);

    let anyVisible = false;
    for (const anchor of ANCHORS) {
      const shown = text[anchor].slice(0, maxLines);
      if (shown.length > 0) anyVisible = true;
      this.renderColumn(
        anchor,
        shown,
        colour,
        verticalStart,
        anchor === 'center' && live !== null ? bannerTint : null,
      );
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
    lastLineTint: number | null,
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
      line.setTint(lastLineTint !== null && index === shown.length - 1 ? lastLineTint : this.colPlain);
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
