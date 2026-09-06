/**
 * Phaser game configuration.
 *
 * Everything here follows from the canonical constants and the pixel-art contract;
 * none of it is preference. Read the architecture contract before changing a value.
 */

import Phaser from 'phaser';
import { NATIVE_HEIGHT, NATIVE_WIDTH, getPaletteColour } from '@carstasy/game-data';
import { BootScene } from '../scenes/boot-scene.js';
import { DrivingScene } from '../scenes/driving-scene.js';
import { WorldScene } from '../scenes/world-scene.js';
import { DebugOverlayScene } from '../scenes/debug-overlay-scene.js';
import { VersionOverlayScene } from '../scenes/version-overlay-scene.js';

export function createGameConfig(parent: HTMLElement): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    parent,
    width: NATIVE_WIDTH,
    height: NATIVE_HEIGHT,

    // Sets nearest-neighbour sampling and disables antialiasing across the renderer.
    pixelArt: true,
    roundPixels: true,

    backgroundColor: getPaletteColour('ui_00').hex,

    scale: {
      // Zoom is driven by `attachIntegerScaling`; Phaser's own FIT mode would
      // introduce a fractional scale and blur the pixel grid.
      mode: Phaser.Scale.NONE,
      autoCenter: Phaser.Scale.NO_CENTER,
      zoom: 1,
    },

    render: {
      antialias: false,
      antialiasGL: false,
      pixelArt: true,
      roundPixels: true,
    },

    // No `physics` key: the vehicle sim is `@carstasy/physics` on a fixed timestep.
    // Arcade and Matter run at frame rate and would not be deterministic, so the
    // client and the server could not agree.

    fps: {
      // Phaser drives rendering; the simulation clock is the fixed-step accumulator.
      target: 60,
      forceSetTimeOut: false,
    },

    banner: false,
    /*
     * `BootScene` fetches the region and starts `WorldScene`. `DrivingScene` is the
     * Phase 1 test strip, still registered because it is the right instrument for
     * tuning the car — reachable with `?scene=driving`.
     */
    scene: [BootScene, WorldScene, DrivingScene, DebugOverlayScene, VersionOverlayScene],
  };
}
