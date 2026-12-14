/**
 * The version watermark: small, semi-transparent, top-left, always on.
 *
 * A separate always-active scene rather than a line inside `DebugOverlayScene`
 * (`debug-overlay-scene.ts`) — that overlay's `left`/`right` columns hide behind F3
 * and exist for development telemetry, whereas this should be visible in every
 * build, debug on or off, the same way a shipped game's own version tag would be.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import { isHudHiddenByPlayer } from '../ui/hud-layout.js';
import { createPixelText } from '../ui/pixel-font.js';
import { CARSTASY_VERSION } from '../version.js';

export const VERSION_OVERLAY_SCENE_KEY = 'version-overlay';

const MARGIN_PX = 2;
const ALPHA = 0.35;

export class VersionOverlayScene extends Phaser.Scene {
  private label: Phaser.GameObjects.BitmapText | null = null;

  constructor() {
    super({ key: VERSION_OVERLAY_SCENE_KEY, active: true });
  }

  create(): void {
    this.label = createPixelText(this, MARGIN_PX, MARGIN_PX, `V${CARSTASY_VERSION}`, getPaletteColour('ui_05').hex)
      .setDepth(10)
      .setAlpha(ALPHA)
      .setVisible(!isHudHiddenByPlayer());
  }

  override update(): void {
    const visible = !isHudHiddenByPlayer();
    if (this.label !== null && this.label.visible !== visible) {
      this.label.setVisible(visible);
    }
  }
}
