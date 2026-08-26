/**
 * The boot scene.
 *
 * For P0 this is deliberately almost empty: a black 640x360 canvas plus a pixel
 * alignment target, which is the P0 exit criterion. The driving scene arrives in
 * Phase 1.
 */

import Phaser from 'phaser';
import { NATIVE_HEIGHT, NATIVE_WIDTH, getPaletteColour } from '@carstasy/game-data';

export const BOOT_SCENE_KEY = 'boot';

export class BootScene extends Phaser.Scene {
  constructor() {
    super(BOOT_SCENE_KEY);
  }

  create(): void {
    this.cameras.main.setBackgroundColor(getPaletteColour('ui_00').hex);
    this.drawAlignmentTargets();
    // Phase 1 is about the car, so boot straight onto the test strip.
    this.scene.start('driving');
  }

  /**
   * Single-pixel corner marks and a centre cross.
   *
   * These exist to make a scaling regression visible immediately: at a correct
   * integer scale each mark is a crisp square of exactly `zoom` device pixels. Under
   * a fractional scale they smear or disappear, which is far easier to spot than
   * subtly soft artwork.
   */
  private drawAlignmentTargets(): void {
    const graphics = this.add.graphics();
    const mark = getPaletteColour('ui_04');
    const centre = getPaletteColour('ui_accent_01');

    graphics.fillStyle(Number.parseInt(mark.hex.slice(1), 16), 1);
    const inset = 2;
    for (const [x, y] of [
      [inset, inset],
      [NATIVE_WIDTH - inset - 1, inset],
      [inset, NATIVE_HEIGHT - inset - 1],
      [NATIVE_WIDTH - inset - 1, NATIVE_HEIGHT - inset - 1],
    ] as const) {
      graphics.fillRect(x, y, 1, 1);
    }

    graphics.fillStyle(Number.parseInt(centre.hex.slice(1), 16), 1);
    const midX = NATIVE_WIDTH / 2;
    const midY = NATIVE_HEIGHT / 2;
    graphics.fillRect(midX - 4, midY, 9, 1);
    graphics.fillRect(midX, midY - 4, 1, 9);
  }
}
