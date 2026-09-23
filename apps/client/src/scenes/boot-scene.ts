/**
 * The boot scene.
 *
 * Fetches the baked region and hands it to the world scene. It has to happen here
 * rather than in the world scene's `preload`, because Phaser's loader is not
 * asynchronous in the way a `fetch` is — and the region is what decides *which* assets
 * the world scene then queues, so it has to be in hand before that runs.
 *
 * The alignment targets are still drawn underneath. They exist to make a scaling
 * regression visible immediately: at a correct integer scale each mark is a crisp
 * square of exactly `zoom` device pixels, and under a fractional scale they smear.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import { surfaceHeight, surfaceWidth } from '../game/viewport.js';
import { loadBakedArea, loadBakedRegion } from '../world/region-source.js';
import { WORLD_SCENE_KEY } from './world-scene.js';
import { createPixelText } from '../ui/pixel-font.js';

export const BOOT_SCENE_KEY = 'boot';

/** The region the client opens in. Region selection arrives with the travel system. */
const DEFAULT_REGION_ID = 'losangeles';

export class BootScene extends Phaser.Scene {
  constructor() {
    super(BOOT_SCENE_KEY);
  }

  create(): void {
    this.cameras.main.setBackgroundColor(getPaletteColour('ui_00').hex);
    this.drawAlignmentTargets();

    const status = createPixelText(
      this,
      Math.round(surfaceWidth() / 2),
      Math.round(surfaceHeight() / 2) + 16,
      'LOADING LOS ANGELES',
      getPaletteColour('ui_04').hex,
    ).setOrigin(0.5, 0.5);

    /*
     * The Phase 1 test strip is still reachable with `?scene=driving`. It is where the
     * car is tuned — a flat strip with distance markers and surface switches is a far
     * better instrument for that than a street with buildings in the way.
     */
    const requested = new URLSearchParams(globalThis.location?.search ?? '').get('scene');
    if (requested === 'driving') {
      this.scene.start('driving');
      return;
    }

    /*
     * `?area=venice` boots straight into a specific area instead of the region's own
     * default — the same kind of shortcut as `?scene=driving` above, for reaching a
     * specific area's own bugs (a lane count, a link) without redriving the ring to
     * get there.
     */
    const requestedArea = new URLSearchParams(globalThis.location?.search ?? '').get('area');

    void loadBakedRegion(DEFAULT_REGION_ID)
      .then(async (region) => ({
        region,
        baked: await loadBakedArea(DEFAULT_REGION_ID, requestedArea ?? region.region.defaultAreaId),
      }))
      .then(({ region, baked }) => {
        status.destroy();
        /*
         * The whole region goes through, not just the area. It was fetched and discarded
         * here before; the world scene needs its timezone and latitude to know what time
         * it is *in Los Angeles* (the design specification — never the player's own clock or
         * location) and its `lightingProfile` to know how dark that is and whether the
         * streetlights are on.
         */
        this.scene.start(WORLD_SCENE_KEY, {
          regionId: DEFAULT_REGION_ID,
          baked,
          region: region.region,
        });
      })
      .catch((cause: unknown) => {
        // Failing visibly beats a black screen: the usual cause is that the region has
        // never been baked, and the message says so.
        status.setText(
          `CANNOT LOAD REGION\n${cause instanceof Error ? cause.message : String(cause)}`
            .toUpperCase()
            .slice(0, 200),
        );
        status.setTint(Number.parseInt(getPaletteColour('alert_00').hex.slice(1), 16));
      });
  }

  private drawAlignmentTargets(): void {
    const graphics = this.add.graphics();
    const mark = getPaletteColour('ui_04');
    const centre = getPaletteColour('ui_accent_01');

    graphics.fillStyle(Number.parseInt(mark.hex.slice(1), 16), 1);
    const inset = 2;
    const width = surfaceWidth();
    const height = surfaceHeight();
    for (const [x, y] of [
      [inset, inset],
      [width - inset - 1, inset],
      [inset, height - inset - 1],
      [width - inset - 1, height - inset - 1],
    ] as const) {
      graphics.fillRect(x, y, 1, 1);
    }

    graphics.fillStyle(Number.parseInt(centre.hex.slice(1), 16), 1);
    const midX = width / 2;
    const midY = height / 2;
    graphics.fillRect(midX - 4, midY, 9, 1);
    graphics.fillRect(midX, midY - 4, 1, 9);
  }
}
