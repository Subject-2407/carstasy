/**
 * Drawing an interior.
 *
 * An interior is rendered *over* the street rather than in a scene of its own. That is
 * deliberate: the Phase 2 exit criterion is one continuous session, and a second scene
 * would mean a second input manager, a second camera and a second copy of the avatar
 * state, with a handover between them at exactly the two moments a player is most
 * likely to notice a seam.
 *
 * The room has its own coordinate space — the interior's `startM..endM`, not the
 * region's — so walking in sets the avatar's position to the arrival door and walking
 * out sets it to the region spawn the door exits to. Both of those already happen in
 * the avatar's own state machine, which is why this file only has to draw.
 *
 * The art is the building kit's ground-floor piece used as a back wall. That is not a
 * placeholder standing in for something better later: an interior *is* the inside of
 * the building you walked into, and reusing its own frontage keeps the two agreeing
 * for free. Furniture arrives with P7-T7.
 */

import Phaser from 'phaser';
import { getPaletteColour, metresToPixels } from '@carstasy/game-data';
import type { InteriorDefinition } from '@carstasy/region-schema';
import { floorBand } from '@carstasy/region-schema';
import { DEPTH_BIAS, GROUND_SCREEN_Y, localY } from './world-geometry.js';

const colour = (id: string): number => Number.parseInt(getPaletteColour(id).hex.slice(1), 16);

/** Depth the whole room draws at, above every street layer. */
const INTERIOR_DEPTH = 500_000;

export class InteriorView {
  /**
   * The room's container, in world-space coordinates.
   *
   * Positioned by the scene at the ground row, exactly like the street's gameplay
   * layer, so everything inside is drawn in plain world pixels. The avatar goes in
   * here too while the player is indoors, which is what lets it depth-sort against the
   * furniture without a second coordinate convention.
   */
  readonly root: Phaser.GameObjects.Container;
  private readonly graphics: Phaser.GameObjects.Graphics;
  private current: InteriorDefinition | null = null;

  constructor(scene: Phaser.Scene) {
    this.root = scene.add.container(0, 0).setScrollFactor(0).setDepth(INTERIOR_DEPTH).setVisible(false);
    this.graphics = scene.add.graphics().setDepth(-1);
    this.root.add(this.graphics);
  }

  get interior(): InteriorDefinition | null {
    return this.current;
  }

  /** Put the room's ground plane on screen, and scroll it with the camera. */
  setView(scrollXPx: number, groundY: number): void {
    this.root.setPosition(Math.round(-scrollXPx), Math.round(groundY));
  }

  /** Build the room. Called once when the player walks in. */
  show(interior: InteriorDefinition): void {
    this.clear();
    this.current = interior;

    const band = floorBand(interior);
    const leftPx = metresToPixels(interior.startM);
    const widthPx = metresToPixels(interior.endM - interior.startM);
    const floorTop = localY({ lateralM: band.topY });
    const floorDepth = metresToPixels(band.bottomY - band.topY);
    const ceilingPx = metresToPixels(interior.heightM);

    this.graphics.clear();

    /*
     * Everything outside the room is filled, not left showing the street. A player who
     * can see the boulevard through the garage wall has been told the interior is a
     * sticker rather than a place.
     */
    this.graphics.fillStyle(colour('ink_01'), 1);
    this.graphics.fillRect(-4096, -4096, 8192, 8192);

    // Back wall.
    this.graphics.fillStyle(colour('concrete_02'), 1);
    this.graphics.fillRect(leftPx, floorTop - ceilingPx, widthPx, ceilingPx);
    this.graphics.fillStyle(colour('concrete_01'), 1);
    this.graphics.fillRect(leftPx, floorTop - ceilingPx, widthPx, 2);

    // Floor, a step lighter so the two planes separate.
    this.graphics.fillStyle(colour('concrete_03'), 1);
    this.graphics.fillRect(leftPx, floorTop, widthPx, floorDepth);
    this.graphics.fillStyle(colour('concrete_04'), 1);
    this.graphics.fillRect(leftPx, floorTop, widthPx, 1);

    // Side walls, so the room reads as bounded rather than as a strip.
    this.graphics.fillStyle(colour('concrete_00'), 1);
    this.graphics.fillRect(leftPx - 6, floorTop - ceilingPx, 6, ceilingPx + floorDepth);
    this.graphics.fillRect(leftPx + widthPx, floorTop - ceilingPx, 6, ceilingPx + floorDepth);

    // The way out, marked so a player can find it without hunting.
    for (const door of interior.doors) {
      const doorX = metresToPixels(door.xM);
      this.graphics.fillStyle(colour('ink_02'), 1);
      this.graphics.fillRect(doorX - 10, floorTop - 44, 20, 44);
      this.graphics.fillStyle(colour('wood_02'), 1);
      this.graphics.fillRect(doorX - 8, floorTop - 42, 16, 42);
      this.graphics.fillStyle(colour('glass_02'), 1);
      this.graphics.fillRect(doorX - 6, floorTop - 38, 12, 10);
    }

    // Fixtures: a counter or a workbench, drawn as a block on the floor.
    for (const fixture of interior.fixtures) {
      this.graphics.fillStyle(colour('wood_01'), 1);
      const x = metresToPixels(fixture.xM);
      this.graphics.fillRect(x - 14, floorTop - 18, 28, 18);
      this.graphics.fillStyle(colour('wood_03'), 1);
      this.graphics.fillRect(x - 14, floorTop - 18, 28, 2);
    }

    this.root.setVisible(true);
  }

  /**
   * Where the camera should sit while inside.
   *
   * The room is usually narrower than the viewport, so the camera is centred on the
   * room rather than following the player: a camera that tracks an avatar across a
   * twenty-metre garage swings back and forth for no reason and makes a small room
   * feel like a corridor.
   */
  cameraScrollX(viewportWidthPx: number): number {
    if (this.current === null) return 0;
    const leftPx = metresToPixels(this.current.startM);
    const widthPx = metresToPixels(this.current.endM - this.current.startM);
    return Math.round(leftPx + widthPx / 2 - viewportWidthPx / 2);
  }

  /** Depth an avatar standing in this room should draw at. */
  avatarDepth(): number {
    return INTERIOR_DEPTH + DEPTH_BIAS.entity;
  }

  hide(): void {
    this.root.setVisible(false);
    this.current = null;
  }

  private clear(): void {
    this.graphics.clear();
  }

  destroy(): void {
    this.clear();
    this.root.destroy(true);
  }
}

/** Re-exported so a scene importing this needs one import for the ground row. */
export { GROUND_SCREEN_Y };
