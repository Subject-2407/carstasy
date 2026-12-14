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
import { ShiftGrade } from '@carstasy/physics';
import {
  sampleDrivingHud,
  type DrivingHudSnapshot,
  type HudBannerTone,
  type ShiftFeedbackPopup,
} from '../ui/driving-hud-state.js';
import { HUD_HEIGHT_PX, hudTopPx, isHudHiddenByPlayer } from '../ui/hud-layout.js';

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
  private shiftPopupGfx!: Phaser.GameObjects.Graphics;
  private shiftPopupLabels: {
    titleShadow: Phaser.GameObjects.BitmapText;
    title: Phaser.GameObjects.BitmapText;
    sub: Phaser.GameObjects.BitmapText;
  } | null = null;
  private indicatorLabels: {
    thr: Phaser.GameObjects.BitmapText;
    clu: Phaser.GameObjects.BitmapText;
    slip: Phaser.GameObjects.BitmapText;
    up: Phaser.GameObjects.BitmapText;
    down: Phaser.GameObjects.BitmapText;
    modeCap: Phaser.GameObjects.BitmapText;
    modeVal: Phaser.GameObjects.BitmapText;
    abs: Phaser.GameObjects.BitmapText;
    tcs: Phaser.GameObjects.BitmapText;
    fuel: Phaser.GameObjects.BitmapText;
    lights: Phaser.GameObjects.BitmapText;
    highBeam: Phaser.GameObjects.BitmapText;
    stalled: Phaser.GameObjects.BitmapText;
  } | null = null;
  /** Pooled glyph labels for the centre graphical gear selector strip (`R`, `N`, `1..N`). */
  private readonly gearCellLabels: Phaser.GameObjects.BitmapText[] = [];
  /** Widest currently rendered text line in the centre HUD column, native pixels. */
  private centerMaxTextWidth = 0;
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
    this.shiftPopupGfx = this.add.graphics().setDepth(20);
    const dimHex = getPaletteColour('ui_03').hex;
    const darkHex = getPaletteColour('ui_00').hex;
    this.shiftPopupLabels = {
      titleShadow: createPixelText(this, 0, 0, '', darkHex).setDepth(21).setVisible(false),
      title: createPixelText(this, 0, 0, '', dimHex).setDepth(22).setVisible(false),
      sub: createPixelText(this, 0, 0, '', dimHex).setDepth(22).setVisible(false),
    };
    this.gearCellLabels.length = 0;
    this.indicatorLabels = {
      thr: createPixelText(this, 0, 0, 'THR', dimHex).setDepth(13).setVisible(false),
      clu: createPixelText(this, 0, 0, 'CLU', dimHex).setDepth(13).setVisible(false),
      slip: createPixelText(this, 0, 0, 'SLIP', dimHex).setDepth(13).setVisible(false),
      up: createPixelText(this, 0, 0, 'E+', dimHex).setDepth(13).setVisible(false),
      down: createPixelText(this, 0, 0, 'Q-', dimHex).setDepth(13).setVisible(false),
      modeCap: createPixelText(this, 0, 0, 'SHIFT', dimHex).setDepth(13).setVisible(false),
      modeVal: createPixelText(this, 0, 0, 'MANUAL', dimHex).setDepth(13).setVisible(false),
      abs: createPixelText(this, 0, 0, 'ABS', dimHex).setDepth(13).setVisible(false),
      tcs: createPixelText(this, 0, 0, 'TCS', dimHex).setDepth(13).setVisible(false),
      fuel: createPixelText(this, 0, 0, 'FUEL 100%', dimHex).setDepth(13).setVisible(false),
      lights: createPixelText(this, 0, 0, 'V:OFF', dimHex).setDepth(13).setVisible(false),
      highBeam: createPixelText(this, 0, 0, 'B:HI', dimHex).setDepth(13).setVisible(false),
      stalled: createPixelText(this, 0, 0, 'STALL', dimHex).setDepth(13).setVisible(false),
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

    // Graphical RPM & shift-light strip and above-HUD shift feedback popup run at 60 Hz.
    this.drawRpmBar(live, hudTop);
    this.drawShiftFeedbackPopup(live, hudTop);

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

  private hideShiftPopup(): void {
    this.shiftPopupGfx.clear();
    if (this.shiftPopupLabels !== null) {
      this.shiftPopupLabels.titleShadow.setVisible(false);
      this.shiftPopupLabels.title.setVisible(false);
      this.shiftPopupLabels.sub.setVisible(false);
    }
  }

  /**
   * Draw the animated pixel-art shift feedback plaque right above the top edge of the HUD.
   * Slides up out of the HUD on entry, holds with grade-specific pixel flair, then glides
   * up and fades away.
   */
  private drawShiftFeedbackPopup(live: DrivingHudSnapshot | null, hudTop: number): void {
    if (
      live === null ||
      live.shiftFeedback === null ||
      this.shiftPopupLabels === null ||
      isHudHiddenByPlayer()
    ) {
      this.hideShiftPopup();
      return;
    }

    const popup: ShiftFeedbackPopup = live.shiftFeedback;
    const gfx = this.shiftPopupGfx;
    gfx.clear();

    const isCarstasy = popup.grade === ShiftGrade.Carstasy;
    const isPerfect = popup.grade === ShiftGrade.Perfect;
    const isBad = popup.grade === ShiftGrade.Bad;
    const isRevMatch = popup.grade === ShiftGrade.RevMatch;

    const titleText = drawable(popup.title);
    const subText = popup.subtitle !== null ? drawable(popup.subtitle) : null;
    const titleW = measureText(titleText);
    const subW = subText !== null ? measureText(subText) : 0;

    // Sizing tailored per grade while staying data-driven on text width.
    const padX = isCarstasy ? 24 : isPerfect ? 18 : 14;
    const padTop = isCarstasy ? 8 : 6;
    const padBottom = isCarstasy ? 8 : 6;
    const lineGap = subText !== null ? 4 : 0;
    const contentW = Math.max(titleW, subW);
    const cardW = Math.max(isCarstasy ? 176 : 124, contentW + padX * 2);
    const cardH = padTop + 12 + (subText !== null ? lineGap + 12 : 0) + padBottom;

    // Slide-out -> hold -> slide-away lifecycle (integer-snapped to native pixels).
    const slideInS = isCarstasy ? 0.13 : 0.11;
    const slideOutS = 0.18;
    const liftAboveHud = isCarstasy ? 16 : 10;
    const restY = hudTop - cardH - liftAboveHud;
    const startY = hudTop + 2;

    let y = restY;
    let alpha = 1;
    let enterProgress = 1;

    if (popup.elapsedS < slideInS) {
      const t = Math.max(0, Math.min(1, popup.elapsedS / slideInS));
      enterProgress = t;
      const eased = 1 - Math.pow(1 - t, 3);
      const overshoot = (isCarstasy || isPerfect) ? Math.sin(t * Math.PI) * 3 : 0;
      y = Math.round(startY + (restY - startY) * eased - overshoot);
      alpha = Math.min(1, t * 1.7);
    } else if (popup.elapsedS > popup.durationS - slideOutS) {
      const u = Math.max(
        0,
        Math.min(1, (popup.elapsedS - (popup.durationS - slideOutS)) / slideOutS),
      );
      const easedOut = u * u;
      y = Math.round(restY - 12 * easedOut);
      alpha = Math.max(0, 1 - u);
    }

    // Subtle crisp pixel shake on entry for Bad shifts.
    const shakeX =
      isBad && popup.elapsedS < 0.18
        ? Math.round(Math.sin(popup.elapsedS * 90) * 2)
        : 0;
    const x = Math.round((surfaceWidth() - cardW) / 2) + shakeX;
    const bgCol = hexInt('ui_00');
    const flashPhase = Math.floor(this.pulseClockS * 14) % 2 === 0;

    // Helper: crisp chamfered pixel plaque (no anti-aliased curves).
    const drawChamferedPlaque = (
      px: number,
      py: number,
      pw: number,
      ph: number,
      cut: number,
      fillCol: number,
      fillAlpha: number,
      borderCol: number,
    ): void => {
      gfx.fillStyle(fillCol, fillAlpha * alpha);
      gfx.fillRect(px + cut, py, pw - cut * 2, ph);
      gfx.fillRect(px, py + cut, pw, ph - cut * 2);

      // 1 px pixel-crisp stepped border
      gfx.fillStyle(borderCol, alpha);
      gfx.fillRect(px + cut, py, pw - cut * 2, 1);
      gfx.fillRect(px + cut, py + ph - 1, pw - cut * 2, 1);
      gfx.fillRect(px, py + cut, 1, ph - cut * 2);
      gfx.fillRect(px + pw - 1, py + cut, 1, ph - cut * 2);
      for (let c = 1; c < cut; c++) {
        gfx.fillRect(px + cut - c, py + c, 1, 1);
        gfx.fillRect(px + pw - 1 - (cut - c), py + c, 1, 1);
        gfx.fillRect(px + cut - c, py + ph - 1 - c, 1, 1);
        gfx.fillRect(px + pw - 1 - (cut - c), py + ph - 1 - c, 1, 1);
      }
    };

    let titleTint = this.colFlash;
    let subTint = this.colPlain;
    let showShadow = false;

    if (isCarstasy) {
      // Championship golden emblem with animated pixel speed-wings, gleam, sparkles & surge bar.
      const wingSpread = Math.round(enterProgress * 22);
      const wingPulse = Math.round(Math.sin(this.pulseClockS * 16) * 2);
      const wingLengths = [wingSpread + 12 + wingPulse, wingSpread + 6, wingSpread];
      const wingYOffsets = [6, Math.floor(cardH / 2) - 1, cardH - 9];
      for (let i = 0; i < wingLengths.length; i++) {
        const wLen = Math.max(4, wingLengths[i]!);
        const wy = y + wingYOffsets[i]!;
        const wCol = i === 1 ? this.colFlash : i === 0 ? this.colGold : this.colAccent;
        gfx.fillStyle(wCol, (i === 1 ? 0.95 : 0.78) * alpha);
        gfx.fillRect(x - 3 - wLen, wy, wLen, 2);
        gfx.fillRect(x + cardW + 3, wy, wLen, 2);
      }

      // Outer dark-gold shadow base + inner glowing gold frame.
      drawChamferedPlaque(x - 2, y - 2, cardW + 4, cardH + 4, 4, bgCol, 0.92, this.colAccent);
      drawChamferedPlaque(x, y, cardW, cardH, 3, bgCol, 0.96, flashPhase ? this.colFlash : this.colGold);

      // Warm golden interior wash + bright top bevel.
      gfx.fillStyle(this.colGold, 0.16 * alpha);
      gfx.fillRect(x + 2, y + 2, cardW - 4, cardH - 4);
      gfx.fillStyle(this.colFlash, 0.45 * alpha);
      gfx.fillRect(x + 4, y + 2, cardW - 8, 1);

      // Continuous diagonal pixel gleam sweeping across the gold face.
      const gleamCycle = (popup.elapsedS * 1.35) % 1.3;
      if (gleamCycle < 0.75) {
        const gleamFrac = gleamCycle / 0.75;
        const gx = x + 4 + Math.round(gleamFrac * (cardW - 14));
        gfx.fillStyle(this.colFlash, 0.24 * alpha);
        for (let row = 2; row < cardH - 4; row += 2) {
          const rx = gx - Math.floor(row / 3);
          if (rx >= x + 3 && rx + 5 <= x + cardW - 3) {
            gfx.fillRect(rx, y + row, 5, 2);
          }
        }
      }

      // Corner pixel gems (2x2) in bright white-gold.
      gfx.fillStyle(this.colFlash, alpha);
      gfx.fillRect(x + 3, y + 3, 2, 2);
      gfx.fillRect(x + cardW - 5, y + 3, 2, 2);
      gfx.fillRect(x + 3, y + cardH - 5, 2, 2);
      gfx.fillRect(x + cardW - 5, y + cardH - 5, 2, 2);

      // Twinkling 4-point pixel stars around the emblem.
      const stars: ReadonlyArray<readonly [number, number, number]> = [
        [x - 10, y - 5, 0],
        [x + cardW + 9, y - 4, 1.4],
        [x + Math.round(cardW * 0.22), y - 7, 2.3],
        [x + Math.round(cardW * 0.78), y - 6, 3.7],
        [x - 16, y + Math.round(cardH * 0.65), 4.6],
        [x + cardW + 15, y + Math.round(cardH * 0.6), 5.4],
      ];
      for (const [sx, sy, phase] of stars) {
        const twinkle = Math.sin(this.pulseClockS * 12 + phase);
        if (twinkle <= 0.1) continue;
        const big = twinkle > 0.65;
        gfx.fillStyle(big ? this.colFlash : this.colGold, alpha);
        gfx.fillRect(sx, sy, 1, 1);
        gfx.fillRect(sx - 1, sy, 3, 1);
        gfx.fillRect(sx, sy - 1, 1, 3);
        if (big) {
          gfx.fillRect(sx - 2, sy, 5, 1);
          gfx.fillRect(sx, sy - 2, 1, 5);
        }
      }

      titleTint = flashPhase ? this.colFlash : this.colGold;
      subTint = this.colGold;
      showShadow = true;
    } else if (isPerfect) {
      // Emerald double-bordered plaque with bright L-brackets & one-shot entry shimmer.
      drawChamferedPlaque(x, y, cardW, cardH, 2, bgCol, 0.94, this.colGood);
      gfx.fillStyle(this.colGood, 0.18 * alpha);
      gfx.fillRect(x + 2, y + 2, cardW - 4, cardH - 4);
      gfx.fillStyle(this.colFlash, 0.35 * alpha);
      gfx.fillRect(x + 3, y + 1, cardW - 6, 1);

      // Crisp 4 px corner brackets.
      gfx.fillStyle(this.colFlash, 0.9 * alpha);
      gfx.fillRect(x + 2, y + 2, 4, 1);
      gfx.fillRect(x + 2, y + 2, 1, 4);
      gfx.fillRect(x + cardW - 6, y + 2, 4, 1);
      gfx.fillRect(x + cardW - 3, y + 2, 1, 4);
      gfx.fillRect(x + 2, y + cardH - 3, 4, 1);
      gfx.fillRect(x + 2, y + cardH - 6, 1, 4);
      gfx.fillRect(x + cardW - 6, y + cardH - 3, 4, 1);
      gfx.fillRect(x + cardW - 3, y + cardH - 6, 1, 4);

      // One-shot pixel shimmer sweep on entry.
      if (popup.elapsedS >= 0.06 && popup.elapsedS <= 0.44) {
        const sFrac = (popup.elapsedS - 0.06) / 0.38;
        const sx = x + 3 + Math.round(sFrac * (cardW - 10));
        gfx.fillStyle(this.colFlash, 0.22 * alpha);
        gfx.fillRect(sx, y + 2, 4, cardH - 4);
      }

      titleTint = this.colFlash;
      showShadow = true;
    } else if (isRevMatch) {
      // Sleek sky-blue twin-chevron downshift badge.
      drawChamferedPlaque(x, y, cardW, cardH, 2, bgCol, 0.92, this.colBlue);
      gfx.fillStyle(this.colBlue, 0.16 * alpha);
      gfx.fillRect(x + 2, y + 2, cardW - 4, cardH - 4);
      // Pixel downshift pips (« on left, » on right).
      const midY = y + Math.floor(cardH / 2);
      gfx.fillStyle(this.colBlue, 0.95 * alpha);
      gfx.fillRect(x + 5, midY, 2, 1);
      gfx.fillRect(x + 7, midY - 1, 1, 3);
      gfx.fillRect(x + cardW - 7, midY, 2, 1);
      gfx.fillRect(x + cardW - 8, midY - 1, 1, 3);
      // Thin bottom accent bar.
      gfx.fillStyle(this.colBlue, 0.85 * alpha);
      gfx.fillRect(x + 4, y + cardH - 3, cardW - 8, 1);
      titleTint = this.colFlash;
    } else if (isBad) {
      // Crimson warning plaque with left/right hazard bars and reason subtitle.
      drawChamferedPlaque(x, y, cardW, cardH, 2, bgCol, 0.94, this.colBad);
      gfx.fillStyle(this.colBad, 0.16 * alpha);
      gfx.fillRect(x + 2, y + 2, cardW - 4, cardH - 4);
      // 3 px vertical hazard bars on left and right sides.
      gfx.fillStyle(this.colBad, 0.95 * alpha);
      gfx.fillRect(x + 2, y + 3, 3, cardH - 6);
      gfx.fillRect(x + cardW - 5, y + 3, 3, cardH - 6);
      titleTint = this.colBad;
      subTint = this.colWarn;
      showShadow = true;
    } else {
      // Good shift: clean bevelled steel-blue pixel badge with subtle side pips.
      drawChamferedPlaque(x, y, cardW, cardH, 2, bgCol, 0.9, this.colBlue);
      gfx.fillStyle(this.colBlue, 0.14 * alpha);
      gfx.fillRect(x + 2, y + 2, cardW - 4, cardH - 4);
      const midY = y + Math.floor(cardH / 2);
      gfx.fillStyle(this.colBlue, 0.85 * alpha);
      gfx.fillRect(x + 5, midY - 1, 2, 2);
      gfx.fillRect(x + cardW - 7, midY - 1, 2, 2);
      titleTint = this.colFlash;
    }

    const titleX = Math.round(x + (cardW - titleW) / 2);
    const titleY = y + padTop;

    if (showShadow) {
      this.shiftPopupLabels.titleShadow
        .setText(titleText)
        .setPosition(titleX + 1, titleY + 1)
        .setAlpha(0.85 * alpha)
        .setVisible(true);
    } else {
      this.shiftPopupLabels.titleShadow.setVisible(false);
    }

    this.shiftPopupLabels.title
      .setText(titleText)
      .setPosition(titleX, titleY)
      .setTint(titleTint)
      .setAlpha(alpha)
      .setVisible(true);

    if (subText !== null) {
      this.shiftPopupLabels.sub
        .setText(subText)
        .setPosition(Math.round(x + (cardW - subW) / 2), titleY + 12 + lineGap)
        .setTint(subTint)
        .setAlpha(0.95 * alpha)
        .setVisible(true);
    } else {
      this.shiftPopupLabels.sub.setVisible(false);
    }
  }

  private hideIndicators(): void {
    if (this.indicatorLabels !== null) {
      this.indicatorLabels.thr.setVisible(false);
      this.indicatorLabels.clu.setVisible(false);
      this.indicatorLabels.slip.setVisible(false);
      this.indicatorLabels.up.setVisible(false);
      this.indicatorLabels.down.setVisible(false);
      this.indicatorLabels.modeCap.setVisible(false);
      this.indicatorLabels.modeVal.setVisible(false);
      this.indicatorLabels.abs.setVisible(false);
      this.indicatorLabels.tcs.setVisible(false);
      this.indicatorLabels.fuel.setVisible(false);
      this.indicatorLabels.lights.setVisible(false);
      this.indicatorLabels.highBeam.setVisible(false);
      this.indicatorLabels.stalled.setVisible(false);
    }
    for (const cell of this.gearCellLabels) cell.setVisible(false);
  }

  private drawRpmBar(live: DrivingHudSnapshot | null, hudTop: number): void {
    this.rpmBar.clear();
    if (live === null || live.maxRpm <= 0) {
      this.hideIndicators();
      return;
    }

    // Crisp 1 px top hairline separating the bottom HUD bar from the world above.
    this.rpmBar.fillStyle(this.colWindowMark, 0.85);
    this.rpmBar.fillRect(0, hudTop, surfaceWidth(), 1);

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
    const revLimiterWarning = live.revLimiterLatched || live.gearHitRevLimiter;
    const inShiftWindow =
      live.engineRunning &&
      live.canUpshift &&
      !revLimiterWarning &&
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
        if (revLimiterWarning) {
          colour = flashPhase ? this.colBad : this.colWarn;
        } else if (inWindowBand) {
          // Green = everyday powerband shift zone.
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

    // Centre graphical gear selector strip: [R] [N] [1] [2] ... [N] with active cell highlight.
    const gearFootprintW = this.drawGearStrip(live, hudTop, flashPhase, inShiftWindow);

    // 60 Hz flanking indicator panels positioned strictly outside the widest centre content
    // (RPM bar, vitals/header text, or gear strip + optional STALL alert) so numbers and
    // badges never overlap regardless of fitted parts (boost, NOS) or gearbox count.
    //   Left  (156 px) — Row 1: [THR] [CLU] [SLIP/SPIN/LOCK];  Row 2: [ABS] [TCS];  Row 3: [FUEL 100%]
    //   Right (126 px) — Row 1: [E+] [Q-];                     Row 2: [SHIFT | MANUAL/AUTO];  Row 3: [V:LOW] [B:HI]
    const centerHalfW = Math.ceil(Math.max(drawnWidth, this.centerMaxTextWidth, gearFootprintW) / 2);
    const screenMidX = Math.round(surfaceWidth() / 2);
    const panelGap = 16;
    const leftColW = 156;
    const rightColW = 126;
    const leftEdge = screenMidX - centerHalfW - panelGap;
    const rightEdge = screenMidX + centerHalfW + panelGap;
    const fitsFlanking = leftEdge - leftColW >= 8 && rightEdge + rightColW <= surfaceWidth() - 8;

    if (this.indicatorLabels !== null && fitsFlanking) {
      const pillH = 18;
      const row1Y = hudTop + 20;
      const row2Y = hudTop + 46;
      const drawPill = (
        label: Phaser.GameObjects.BitmapText,
        x: number,
        yPos: number,
        w: number,
        active: boolean,
        activeColour: number,
        fillFrac = active ? 1 : 0,
        dimmed = false,
      ): void => {
        this.rpmBar.fillStyle(this.colUnlit, dimmed ? 0.55 : 1);
        this.rpmBar.fillRect(x, yPos, w, pillH);
        if (fillFrac > 0.01) {
          const fillW = Math.max(2, Math.round((w - 2) * Math.min(1, fillFrac)));
          this.rpmBar.fillStyle(activeColour, active ? 0.82 : 0.35);
          this.rpmBar.fillRect(x + 1, yPos + 1, fillW, pillH - 2);
        }
        // Subtle 1 px top accent bar inside active pills for a crisp pixel-bevel look.
        if (active) {
          this.rpmBar.fillStyle(this.colFlash, 0.25);
          this.rpmBar.fillRect(x + 1, yPos + 1, w - 2, 1);
        }
        this.rpmBar.lineStyle(1, active ? activeColour : this.colWindowMark, dimmed ? 0.5 : 1);
        this.rpmBar.strokeRect(x, yPos, w, pillH);
        const textW = measureText(label.text);
        label
          .setPosition(Math.round(x + (w - textW) / 2), yPos + 3)
          .setTint(active ? this.colFlash : this.colWindowMark)
          .setAlpha(dimmed ? 0.5 : 1)
          .setVisible(true);
      };

      const thrActive = live.throttleInput >= 0.05;
      const cluOpen = live.clutchInput >= 0.05 || live.clutchEngagement < 0.85;
      const cluFrac = Math.max(live.clutchInput, 1 - live.clutchEngagement);
      const upActive = live.shiftUpFlashS > 0;
      const downActive = live.shiftDownFlashS > 0;

      // Live tyre slip / wheelspin / brake-lockup gauge scaled to the fitted tyre's peak slip.
      const peakSlip = Math.max(0.05, live.peakSlipRatio);
      const absSlip = Math.abs(live.slipRatio);
      const slipPastPeak = absSlip > peakSlip;
      const slipMild = absSlip >= 0.04;
      const slipFill = Math.min(1, absSlip / (peakSlip * 1.5));
      const slipText = slipPastPeak ? (live.slipRatio > 0 ? 'SPIN' : 'LOCK') : 'SLIP';
      const slipColour = slipPastPeak
        ? flashPhase
          ? this.colBad
          : this.colWarn
        : this.colWarn;
      this.indicatorLabels.slip.setText(slipText);

      // Left Row 1 (156 px): [THR 48] [CLU 48] [SLIP/SPIN/LOCK 48] with 6 px gaps.
      const leftStart = leftEdge - leftColW;
      drawPill(
        this.indicatorLabels.thr,
        leftStart,
        row1Y,
        48,
        thrActive,
        this.colGood,
        live.throttleInput,
      );
      drawPill(
        this.indicatorLabels.clu,
        leftStart + 54,
        row1Y,
        48,
        cluOpen,
        this.colAccent,
        cluFrac,
        !live.hasClutchPedal && !cluOpen,
      );
      drawPill(
        this.indicatorLabels.slip,
        leftStart + 108,
        row1Y,
        48,
        slipPastPeak || slipMild,
        slipColour,
        slipMild ? Math.max(0.18, slipFill) : 0,
        !slipMild,
      );

      // Left Row 2 (156 px): [ABS 75] [TCS 75] — highlights brightly while actively intervening.
      drawPill(
        this.indicatorLabels.abs,
        leftStart,
        row2Y,
        75,
        live.hasAbs,
        live.absActive ? (flashPhase ? this.colFlash : this.colWarn) : this.colBlue,
        live.absActive ? 1 : live.hasAbs ? 0.25 : 0,
        !live.hasAbs,
      );
      drawPill(
        this.indicatorLabels.tcs,
        leftStart + 81,
        row2Y,
        75,
        live.hasTractionControl,
        live.tcsActive ? (flashPhase ? this.colFlash : this.colWarn) : this.colGood,
        live.tcsActive ? 1 : live.hasTractionControl ? 0.25 : 0,
        !live.hasTractionControl,
      );

      // Right Row 1 (126 px): [E+ 60] [Q- 60] shift flash pills.
      drawPill(this.indicatorLabels.up, rightEdge, row1Y, 60, upActive, this.colFlash, upActive ? 1 : 0);
      drawPill(
        this.indicatorLabels.down,
        rightEdge + 66,
        row1Y,
        60,
        downActive,
        this.colWarn,
        downActive ? 1 : 0,
      );

      // Right Row 2 (126 px): split two-tone badge for gameplay shift assist mode (`SHIFT | AUTO` / `SHIFT | MANUAL`).
      const isAutoMode = live.transmissionMode === 'auto';
      const modeColour = isAutoMode ? this.colBlue : this.colAccent;
      const modeText = isAutoMode ? 'AUTO' : 'MANUAL';
      const capW = 58;
      const valW = 68;
      const totalW = capW + valW;

      // Left cap (`SHIFT`)
      this.rpmBar.fillStyle(this.colUnlit, 1);
      this.rpmBar.fillRect(rightEdge, row2Y, capW, pillH);
      // Right value (`AUTO` / `MANUAL`)
      this.rpmBar.fillStyle(modeColour, 0.28);
      this.rpmBar.fillRect(rightEdge + capW, row2Y, valW, pillH);
      this.rpmBar.fillStyle(modeColour, 0.85);
      this.rpmBar.fillRect(rightEdge + capW, row2Y + 1, 2, pillH - 2);
      // Crisp shared frame + top highlight on active side
      this.rpmBar.fillStyle(this.colFlash, 0.2);
      this.rpmBar.fillRect(rightEdge + capW + 2, row2Y + 1, valW - 3, 1);
      this.rpmBar.lineStyle(1, modeColour, 0.9);
      this.rpmBar.strokeRect(rightEdge, row2Y, totalW, pillH);

      const capTextW = measureText(this.indicatorLabels.modeCap.text);
      this.indicatorLabels.modeCap
        .setPosition(Math.round(rightEdge + (capW - capTextW) / 2), row2Y + 3)
        .setTint(this.colPlain)
        .setAlpha(0.75)
        .setVisible(true);

      this.indicatorLabels.modeVal.setText(modeText);
      const valTextW = measureText(modeText);
      this.indicatorLabels.modeVal
        .setPosition(Math.round(rightEdge + capW + (valW - valTextW) / 2), row2Y + 3)
        .setTint(this.colFlash)
        .setAlpha(1)
        .setVisible(true);

      // Left Row 3 (156 px): fuel capacity gauge (`FUEL 100%`).
      const row3Y = hudTop + 72;
      const fuelFrac = live.hasFuelTank ? Math.max(0, Math.min(1, live.fuelFraction)) : 1;
      const fuelPct = Math.round(fuelFrac * 100);
      const fuelCritical = live.hasFuelTank && fuelFrac < 0.12;
      const fuelLow = live.hasFuelTank && !fuelCritical && fuelFrac < 0.25;
      const fuelColour = fuelCritical
        ? flashPhase
          ? this.colWarn
          : this.colBad
        : fuelLow
          ? this.colWarn
          : this.colGood;
      this.indicatorLabels.fuel.setText(live.hasFuelTank ? `FUEL ${fuelPct}%` : 'FUEL --');
      drawPill(
        this.indicatorLabels.fuel,
        leftStart,
        row3Y,
        leftColW,
        live.hasFuelTank,
        fuelColour,
        live.hasFuelTank ? Math.max(0.04, fuelFrac) : 0,
        !live.hasFuelTank,
      );

      // Right Row 3 (126 px): [V:OFF / V:LOW 60] [B:HI 60] automotive light indicators.
      const lightsOn = live.headlightMode !== 'off';
      const highBeamOn = live.headlightMode === 'high';
      this.indicatorLabels.lights.setText(lightsOn ? 'V:LOW' : 'V:OFF');
      drawPill(
        this.indicatorLabels.lights,
        rightEdge,
        row3Y,
        60,
        lightsOn,
        this.colGood,
        lightsOn ? 1 : 0,
        !lightsOn,
      );
      drawPill(
        this.indicatorLabels.highBeam,
        rightEdge + 66,
        row3Y,
        60,
        highBeamOn,
        this.colBlue,
        highBeamOn ? 1 : 0,
        !highBeamOn,
      );
    } else if (this.indicatorLabels !== null) {
      this.indicatorLabels.thr.setVisible(false);
      this.indicatorLabels.clu.setVisible(false);
      this.indicatorLabels.slip.setVisible(false);
      this.indicatorLabels.up.setVisible(false);
      this.indicatorLabels.down.setVisible(false);
      this.indicatorLabels.modeCap.setVisible(false);
      this.indicatorLabels.modeVal.setVisible(false);
      this.indicatorLabels.abs.setVisible(false);
      this.indicatorLabels.tcs.setVisible(false);
      this.indicatorLabels.fuel.setVisible(false);
      this.indicatorLabels.lights.setVisible(false);
      this.indicatorLabels.highBeam.setVisible(false);
    }
  }

  /**
   * Draw the centre graphical gear selector strip (`R`, `N`, `1..forwardGearCount`)
   * with a framed rail, beveled cells, active-gear glow, and a pixel pointer pip.
   */
  private drawGearStrip(
    live: DrivingHudSnapshot,
    hudTop: number,
    flashPhase: boolean,
    inShiftWindow: boolean,
  ): number {
    const gears: number[] = [-1, 0];
    for (let g = 1; g <= Math.max(1, live.forwardGearCount); g++) gears.push(g);

    const cellW = 24;
    const cellH = 18;
    const cellGap = 3;
    const railPadX = 4;
    const railPadY = 3;
    const cellsWidth = gears.length * cellW + (gears.length - 1) * cellGap;
    const railW = cellsWidth + railPadX * 2;
    const railH = cellH + railPadY * 2;
    const railX = Math.round((surfaceWidth() - railW) / 2);
    const railY = hudTop + 46;
    const cellY = railY + railPadY;

    // Outer rail housing.
    this.rpmBar.fillStyle(this.colUnlit, 0.9);
    this.rpmBar.fillRect(railX, railY, railW, railH);
    this.rpmBar.lineStyle(1, this.colWindowMark, 0.75);
    this.rpmBar.strokeRect(railX, railY, railW, railH);

    // Ensure enough pooled glyph labels for this gearbox.
    const dimHex = getPaletteColour('ui_03').hex;
    while (this.gearCellLabels.length < gears.length) {
      this.gearCellLabels.push(createPixelText(this, 0, 0, '', dimHex).setDepth(13).setVisible(false));
    }
    for (let i = gears.length; i < this.gearCellLabels.length; i++) {
      this.gearCellLabels[i]!.setVisible(false);
    }

    // Active forward-gear accent responds to driving state (Carstasy, shift window, redline, stall).
    const activeForwardColour = !live.engineRunning
      ? this.colBad
      : live.carstasyActive
        ? flashPhase
          ? this.colFlash
          : this.colGold
        : live.revLimiterLatched
          ? flashPhase
            ? this.colBad
            : this.colWarn
          : inShiftWindow
            ? this.colGood
            : live.transmissionMode === 'auto'
              ? this.colBlue
              : this.colAccent;

    gears.forEach((gearNum, index) => {
      const x = railX + railPadX + index * (cellW + cellGap);
      const isCurrent = live.gear === gearNum;
      const text = gearNum === -1 ? 'R' : gearNum === 0 ? 'N' : String(gearNum);

      if (isCurrent) {
        const activeColour =
          gearNum === -1
            ? this.colBad
            : gearNum === 0
              ? this.colBlue
              : activeForwardColour;

        // Glowing active tile fill + 1 px top bevel + crisp border.
        this.rpmBar.fillStyle(activeColour, 0.32);
        this.rpmBar.fillRect(x, cellY, cellW, cellH);
        this.rpmBar.fillStyle(activeColour, 0.95);
        this.rpmBar.fillRect(x + 1, cellY + 1, cellW - 2, 2);
        this.rpmBar.lineStyle(1, activeColour, 1);
        this.rpmBar.strokeRect(x, cellY, cellW, cellH);

        // 2 px pixel pointer pip directly beneath the active gear cell.
        const midX = Math.round(x + cellW / 2);
        this.rpmBar.fillStyle(activeColour, 1);
        this.rpmBar.fillRect(midX - 2, railY + railH + 1, 5, 1);
        this.rpmBar.fillRect(midX - 1, railY + railH + 2, 3, 1);
      } else {
        // Recessed inactive gear cell.
        this.rpmBar.fillStyle(this.colUnlit, 0.7);
        this.rpmBar.fillRect(x, cellY, cellW, cellH);
        this.rpmBar.lineStyle(1, this.colWindowMark, 0.35);
        this.rpmBar.strokeRect(x, cellY, cellW, cellH);
      }

      const label = this.gearCellLabels[index]!;
      label.setText(text);
      const textW = measureText(text);
      label
        .setPosition(Math.round(x + (cellW - textW) / 2), cellY + 3)
        .setTint(isCurrent ? this.colFlash : this.colWindowMark)
        .setAlpha(isCurrent ? 1 : 0.7)
        .setVisible(true);
    });

    // Optional STALL alert pill right beside the gear rail when the engine has stalled.
    if (this.indicatorLabels !== null) {
      if (!live.engineRunning) {
        const stallW = 58;
        const stallX = railX + railW + 8;
        const stallColour = flashPhase ? this.colBad : this.colWarn;
        this.rpmBar.fillStyle(stallColour, 0.25);
        this.rpmBar.fillRect(stallX, cellY, stallW, cellH);
        this.rpmBar.lineStyle(1, stallColour, 1);
        this.rpmBar.strokeRect(stallX, cellY, stallW, cellH);
        const textW = measureText('STALL');
        this.indicatorLabels.stalled
          .setPosition(Math.round(stallX + (stallW - textW) / 2), cellY + 3)
          .setTint(this.colFlash)
          .setVisible(true);
      } else {
        this.indicatorLabels.stalled.setVisible(false);
      }
    }

    // Reserve symmetric footprint for the optional STALL pill beside the rail so the
    // flanking badge columns always clear it cleanly.
    return live.engineRunning ? railW : railW + (58 + 8) * 2;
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
      const centerDriving = anchor === 'center' && live !== null;
      this.renderColumn(
        anchor,
        shown,
        colour,
        verticalStart,
        centerDriving ? bannerTint : null,
        centerDriving ? [hudTop + 12, hudTop + 29, hudTop + 80] : null,
      );
    }

    this.backdrop.setPosition(0, hudTop).setSize(surfaceWidth(), HUD_HEIGHT_PX).setVisible(anyVisible);
    this.laidOutTop = hudTop;
  }

  /** Lay out one column's lines against the shared row grid (or explicit y rows). */
  private renderColumn(
    anchor: DebugAnchor,
    shown: readonly string[],
    colour: string,
    verticalStart: number,
    lastLineTint: number | null,
    explicitRowsY: readonly number[] | null = null,
  ): void {
    const pool = this.columns.get(anchor);
    if (pool === undefined) return;

    while (pool.lines.length < shown.length) {
      pool.lines.push(createPixelText(this, 0, 0, '', colour).setDepth(10));
    }

    const align = COLUMN_ALIGN[anchor];
    const visible = anchor === 'center' || this.debugVisible;
    let maxCenterW = 0;

    pool.lines.forEach((line, index) => {
      const raw = shown[index];
      if (raw === undefined) {
        line.setVisible(false);
        return;
      }
      const drawn = drawable(raw);
      const lineWidth = measureText(drawn);
      if (anchor === 'center' && lineWidth > maxCenterW) {
        maxCenterW = lineWidth;
      }
      const x =
        align === 'start'
          ? MARGIN
          : align === 'end'
            ? surfaceWidth() - MARGIN - lineWidth
            : Math.round((surfaceWidth() - lineWidth) / 2);

      line.setText(drawn);
      const isHeader = anchor === 'center' && lastLineTint !== null && index === 0;
      const isBanner = lastLineTint !== null && index === shown.length - 1;
      line.setTint(isBanner ? lastLineTint : isHeader ? this.colFlash : this.colPlain);
      const y = explicitRowsY?.[index] ?? verticalStart + index * LINE_ADVANCE;
      line.setPosition(x, y);
      line.setVisible(visible);
    });

    if (anchor === 'center') {
      this.centerMaxTextWidth = maxCenterW;
    }
  }

  private setColumnVisible(anchor: DebugAnchor, visible: boolean): void {
    const pool = this.columns.get(anchor);
    if (pool === undefined) return;
    for (const line of pool.lines) line.setVisible(visible);
  }
}
