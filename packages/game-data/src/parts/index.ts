/**
 * The part catalogue (Vehicle Feature Design §54).
 *
 * Adding a part means adding an entry to one of the modules under `catalogue/` and
 * nothing else. Every consumer — the shop, the garage, the inventory, the renderer,
 * the physics resolver — reads this registry, so a part that exists here works
 * everywhere without a line of code being written for it. If a new part ever needs
 * engine code, the design is wrong and should be flagged (CLAUDE.md §7).
 *
 * The modules are grouped by *what the parts do to the car*, not by which menu they
 * appear in: breathing, induction, tuning, driveline, running gear, panels, aero,
 * trim, finish. Grouping by menu would have split the exhaust — a panel you can see
 * and a pipe that changes the power curve — across two files for a reason that only
 * matters to the UI.
 *
 * ## Id convention
 *
 * `part_<slot>_<variant>`, lowercase, underscore-separated. `part_<slot>_stock` is
 * always the factory item, which is what lets `stock-loadouts.ts` be a table rather
 * than a lookup, and what makes "restore stock" mechanical.
 */

import { PART_SLOTS } from '@carstasy/shared-types';
import type { PartDefinition, PartId, PartSlot, PartTier } from '@carstasy/shared-types';
import { AERO_PARTS } from './catalogue/aero.js';
import { BREATHING_PARTS } from './catalogue/breathing.js';
import { COLOUR_PARTS } from './catalogue/colour.js';
import { DRIVELINE_PARTS } from './catalogue/driveline.js';
import { ENGINE_PARTS } from './catalogue/engine.js';
import { FINISH_PARTS } from './catalogue/finish.js';
import { INDUCTION_PARTS } from './catalogue/induction.js';
import { PANEL_PARTS } from './catalogue/panels.js';
import { RUNNING_GEAR_PARTS } from './catalogue/running-gear.js';
import { TRIM_PARTS } from './catalogue/trim.js';
import { TUNING_PARTS } from './catalogue/tuning.js';

export const PART_CATALOGUE: readonly PartDefinition[] = Object.freeze([
  ...ENGINE_PARTS,
  ...BREATHING_PARTS,
  ...INDUCTION_PARTS,
  ...TUNING_PARTS,
  ...DRIVELINE_PARTS,
  ...RUNNING_GEAR_PARTS,
  ...PANEL_PARTS,
  ...AERO_PARTS,
  ...TRIM_PARTS,
  ...FINISH_PARTS,
  ...COLOUR_PARTS,
]);

const byId = new Map<PartId, PartDefinition>(PART_CATALOGUE.map((part) => [part.id, part]));

/**
 * Every part that fits a slot, cheapest first.
 *
 * Indexed once at module load rather than filtered per call: the shop and the garage
 * both ask this question every time a menu opens, and a linear scan of the whole
 * catalogue per slot per frame is the kind of cost that never shows up until the
 * catalogue is large.
 */
const bySlot = new Map<PartSlot, readonly PartDefinition[]>(
  PART_SLOTS.map((slot) => [
    slot,
    Object.freeze(
      PART_CATALOGUE.filter((part) => part.slot === slot).sort(
        (a, b) => a.priceCredits - b.priceCredits || a.id.localeCompare(b.id),
      ),
    ),
  ]),
);

/** Look up a part. Throws rather than returning undefined: a missing part is a bug. */
export function getPart(id: PartId): PartDefinition {
  const part = byId.get(id);
  if (part === undefined) {
    throw new Error(`Unknown part "${id}". The catalogue holds ${PART_CATALOGUE.length} parts.`);
  }
  return part;
}

export function hasPart(id: PartId): boolean {
  return byId.has(id);
}

/** Every part for a slot, cheapest first. Empty for a slot nothing is authored for. */
export function partsForSlot(slot: PartSlot): readonly PartDefinition[] {
  return bySlot.get(slot) ?? EMPTY_PARTS;
}

const EMPTY_PARTS: readonly PartDefinition[] = Object.freeze([]);

/** The factory item for a slot, by the `part_<slot>_stock` convention. */
export function stockPartFor(slot: PartSlot): PartDefinition | null {
  const id = `part_${slot}_stock`;
  return byId.get(id) ?? null;
}

/** Every part at or below a tier — what a shop with limited stock carries (§44). */
export function partsUpToTier(slot: PartSlot, maxTier: PartTier): readonly PartDefinition[] {
  return partsForSlot(slot).filter((part) => part.tier <= maxTier);
}

export { PART_SLOT_INFO, PART_TIER_NAMES, PartSlotGroup, getPartSlotInfo, partSlotsInGroup } from './slots.js';
export type { PartSlotInfo } from './slots.js';
export { BODY_SPRITE_LAYER, REQUIRED_PART_SLOTS, VEHICLE_SPRITE_STACK } from './slots.js';
export { SEDAN_001_STOCK_PARTS } from './stock-loadouts.js';
export { validatePartCatalogue } from './validate.js';
export type { CatalogueProblem } from './validate.js';
