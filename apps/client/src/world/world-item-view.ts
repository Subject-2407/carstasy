/**
 * Parts and items lying in the street.
 *
 * A dropped bumper is **live state**, not region data. The map is baked, deterministic
 * and identical for everyone; a thing one player put down two minutes ago is none of
 * those, which is why a `WorldItem` is not a `Prop` and could never be one — a generator
 * that could scatter props would then be able to scatter turbos.
 *
 * ## Two sprites for a hundred and sixty parts
 *
 * A crate for anything you bolt on, a canister for anything you use up, and the tier
 * carried as a runtime tint on the crate's band. Drawing each part as itself would mean
 * a hundred and sixty pieces of art nobody could tell apart at twelve pixels — and it
 * would mean new art every time a part was authored, which is precisely the coupling
 * the whole catalogue exists to avoid.
 *
 * ## Why they glow
 *
 * Because the alternative is losing one. The glow is additive and exempt from the
 * ambient darkening, so a part dropped at midnight is still findable — the same rule
 * every lamp in the world follows, applied to the one object whose whole purpose is to
 * be noticed.
 */

import Phaser from 'phaser';
import {
  getItem,
  getPaletteColour,
  getPart,
  getPartKit,
  hasPart,
  isPartKit,
  resolvePartDisplayName,
} from '@carstasy/game-data';
import type { ItemId, WorldItem } from '@carstasy/shared-types';

/** Texture ids the view needs. Queued by the scene's `preload` like everything else. */
export const PICKUP_TEXTURE_KEYS = Object.freeze([
  'prop_pickup_part_01',
  'prop_pickup_item_01',
  'prop_pickup_glow_01',
]);

/** Tier colours, matching the inventory icons so one reading works in both places. */
const TIER_TINT: Readonly<Record<number, string>> = Object.freeze({
  1: 'neutral_03',
  2: 'accent_blue_02',
  3: 'alert_02',
  4: 'light_amber_02',
  5: 'alert_00',
});

const tint = (paletteId: string): number =>
  Number.parseInt(getPaletteColour(paletteId).hex.slice(1), 16);

/** How far the pickup bobs, in native pixels. Small: it is furniture, not a power-up. */
const BOB_PIXELS = 2;
/** Seconds for a full bob cycle. */
const BOB_SECONDS = 1.6;

/** One drawn pickup: the marker and the glow behind it. */
interface Drawn {
  id: string;
  body: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
}

export class WorldItemView {
  private readonly drawn = new Map<string, Drawn>();
  /** Seconds since the view was created. Drives the bob; never a wall clock. */
  private elapsedSeconds = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly container: Phaser.GameObjects.Container,
  ) {}

  /**
   * Bring the drawn set in line with the item list.
   *
   * Reconciles rather than rebuilds: items are dropped and picked up one at a time, and
   * tearing down every display object each frame to add one would churn the display list
   * for no reason.
   */
  sync(items: readonly WorldItem[]): void {
    const seen = new Set<string>();

    for (const item of items) {
      seen.add(item.id);
      if (this.drawn.has(item.id)) continue;
      this.drawn.set(item.id, this.create(item));
    }

    for (const [id, entry] of this.drawn) {
      if (seen.has(id)) continue;
      entry.body.destroy();
      entry.glow.destroy();
      this.drawn.delete(id);
    }
  }

  private create(item: WorldItem): Drawn {
    const isCrate = hasPart(item.itemId) || isPartKit(item.itemId);
    const key = isCrate ? 'prop_pickup_part_01' : 'prop_pickup_item_01';

    const glow = this.scene.add
      .image(0, 0, 'prop_pickup_glow_01')
      .setOrigin(0.5, 0.5)
      .setBlendMode(Phaser.BlendModes.ADD);
    const body = this.scene.add.image(0, 0, key).setOrigin(0.5, 1);
    body.setTint(tint(this.tierColourFor(item.itemId)));

    this.container.add(glow);
    this.container.add(body);
    return { id: item.id, body, glow };
  }

  private tierColourFor(itemId: ItemId): string {
    if (hasPart(itemId)) return TIER_TINT[getPart(itemId).tier] ?? 'neutral_03';
    const kit = getPartKit(itemId);
    if (kit !== null) return TIER_TINT[kit.tier] ?? 'ui_accent_02';
    return 'ui_accent_02';
  }

  /** Advance the bob. Render-clock, because nothing about it affects the simulation. */
  advance(deltaSeconds: number): void {
    this.elapsedSeconds += deltaSeconds;
  }

  /**
   * Place one item's marker.
   *
   * Position arrives already snapped by the caller's own camera-relative rounding, and
   * the bob is applied *after* it as a whole number of pixels — a fractional bob would
   * reintroduce exactly the sub-pixel drift the snapping exists to remove.
   */
  place(id: string, x: number, y: number, depth: number, phase: number): void {
    const entry = this.drawn.get(id);
    if (entry === undefined) return;

    const bob = Math.round(
      Math.sin(((this.elapsedSeconds + phase) / BOB_SECONDS) * Math.PI * 2) * BOB_PIXELS,
    );
    entry.body.setPosition(x, y + bob).setDepth(depth);
    entry.glow.setPosition(x, y + bob - 4).setDepth(depth - 1);
  }

  setVisible(visible: boolean): void {
    for (const entry of this.drawn.values()) {
      entry.body.setVisible(visible);
      entry.glow.setVisible(visible);
    }
  }

  /** A label for the interaction prompt: what the player is standing over. */
  static describe(item: WorldItem): string {
    const name = hasPart(item.itemId)
      ? resolvePartDisplayName(getPart(item.itemId), item.sourceVehicleModelId)
      : (getItem(item.itemId)?.displayName ?? item.itemId);
    return item.quantity > 1 ? `${name} ×${item.quantity}` : name;
  }

  destroy(): void {
    for (const entry of this.drawn.values()) {
      entry.body.destroy();
      entry.glow.destroy();
    }
    this.drawn.clear();
  }
}
