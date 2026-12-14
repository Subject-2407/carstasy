/**
 * Wind streaks past the frame at speed — high-speed motion smear in any camera mode.
 *
 * Thin horizontal lines in the palette's highlight white, running against the direction
 * of travel, more and longer and faster the harder `wind` blows. Screen-space: kept in
 * screen pixels and mapped into the camera's zoom window when drawn, so they are the same
 * size and cover the whole screen at any zoom. No texture, so no asset slot.
 *
 * `Math.random` is fine here: this is decoration, not simulation.
 */

import Phaser from 'phaser';
import { PIXELS_PER_METER, getPaletteColour } from '@carstasy/game-data';
import { surfaceWidth } from '../game/viewport.js';

/** The camera's zoom window, as `CameraState` reports it. */
export interface StreakWindow {
  zoom: number;
  viewX: number;
  viewY: number;
}

interface Streak {
  x: number;
  y: number;
  length: number;
  /** Multiplier on the travel speed, so streaks do not move as one sheet. */
  pace: number;
  alpha: number;
}

const POOL = 48;
/** Streaks per second at full wind. */
const SPAWN_RATE = 70;
const DEPTH = 9_000;

export class SpeedStreaks {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly streaks: Streak[] = [];
  private readonly colour: number;
  private spawnDebt = 0;

  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.graphics().setScrollFactor(0).setDepth(DEPTH);
    this.colour = Number.parseInt(getPaletteColour('white_02').hex.slice(1), 16);
  }

  /**
   * @param wind `0..1`, from the camera.
   * @param velocityMs signed; streaks run the other way.
   * @param view the camera's zoom window, which screen positions are mapped through.
   * @param floorY the lowest screen row they may appear on — the HUD top.
   */
  update(wind: number, velocityMs: number, view: StreakWindow, floorY: number, deltaSeconds: number): void {
    const topY = 0;
    const width = surfaceWidth();
    const direction = velocityMs >= 0 ? -1 : 1;
    const speedPx = Math.abs(velocityMs) * PIXELS_PER_METER * 1.6;

    this.spawnDebt += wind * wind * SPAWN_RATE * deltaSeconds;
    while (this.spawnDebt >= 1 && this.streaks.length < POOL) {
      this.spawnDebt -= 1;
      const length = Math.round(40 + wind * (120 + Math.random() * 160));
      this.streaks.push({
        // Enter from the side the world is coming from.
        x: direction < 0 ? width + Math.random() * 80 : -length - Math.random() * 80,
        y: Math.round(topY + Math.random() * Math.max(1, floorY - topY)),
        length,
        pace: 0.7 + Math.random() * 0.6,
        alpha: 0.15 + Math.random() * 0.3,
      });
    }
    if (this.streaks.length >= POOL) this.spawnDebt = 0;

    this.graphics.clear();
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const streak = this.streaks[i]!;
      streak.x += direction * speedPx * streak.pace * deltaSeconds;
      const gone = direction < 0 ? streak.x + streak.length < 0 : streak.x > width;
      // Wind that dropped away takes its streaks with it rather than letting them finish.
      if (gone || wind <= 0.01) {
        this.streaks.splice(i, 1);
        continue;
      }
      this.graphics.fillStyle(this.colour, streak.alpha * wind);
      // Screen pixels into the zoom window; the camera's zoom maps them straight back.
      this.graphics.fillRect(
        view.viewX + Math.round(streak.x) / view.zoom,
        view.viewY + streak.y / view.zoom,
        streak.length / view.zoom,
        1 / view.zoom,
      );
    }
  }

  setVisible(visible: boolean): void {
    this.graphics.setVisible(visible);
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
