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
import { createPixelText } from '../ui/pixel-font.js';
import { CARSTASY_VERSION } from '../version.js';

export const VERSION_OVERLAY_SCENE_KEY = 'version-overlay';

const MARGIN_PX = 2;
const ALPHA = 0.35;

export class VersionOverlayScene extends Phaser.Scene {
  constructor() {
    super({ key: VERSION_OVERLAY_SCENE_KEY, active: true });
  }

  create(): void {
    createPixelText(this, MARGIN_PX, MARGIN_PX, `V${CARSTASY_VERSION}`, getPaletteColour('ui_05').hex)
      .setAlpha(ALPHA);
  }
}
