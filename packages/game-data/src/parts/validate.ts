/**
 * Catalogue integrity.
 *
 * The part catalogue is data, and data with a hundred and fifty entries drifts. These
 * are the invariants that make the *rest* of the system able to assume things: that a
 * part labelled **S** really has artwork, that a T1 part really is inert, that a slot
 * nothing can be fitted to does not exist, that the stock loadout every vehicle
 * depends on actually resolves.
 *
 * Run as a test rather than at module load. A throwing import would take the whole
 * game down for a typo in one bumper, and the point is to catch it before it ships,
 * not to punish everyone at runtime.
 */

import { PART_SLOTS, PartLabel, PartSlot } from '@carstasy/shared-types';
import type { FittedParts, PartDefinition } from '@carstasy/shared-types';
import { getPaletteColour } from '../palette.js';
import { PART_CATALOGUE, hasPart } from './index.js';
import { REQUIRED_PART_SLOTS, getPartSlotInfo } from './slots.js';
import { SEDAN_001_STOCK_PARTS } from './stock-loadouts.js';

/** One thing wrong with the catalogue, phrased for whoever has to fix it. */
export interface CatalogueProblem {
  partId: string;
  message: string;
}

/**
 * Which spec blocks a slot is allowed to hand over wholesale.
 *
 * A part may only replace the component it *is*. Without this, two slots could both
 * supply a `TransmissionSpec` and the winner would be whichever came later in
 * `PART_SLOTS` — a silent, order-dependent result, which is exactly the failure the
 * resolver's fixed ordering exists to prevent rather than to hide.
 */
const REPLACEABLE_BY_SLOT: Readonly<Partial<Record<PartSlot, readonly string[]>>> = Object.freeze({
  [PartSlot.Engine]: ['engine', 'powertrain'],
  [PartSlot.Gearbox]: ['transmission'],
  [PartSlot.Tyre]: ['tyres'],
  [PartSlot.ForcedInduction]: ['induction', 'powertrain'],
  [PartSlot.Differential]: ['differential'],
  [PartSlot.Nitrous]: ['nitrous'],
  [PartSlot.Drivetrain]: ['driveType'],
});

const ID_PATTERN = /^part_[a-z0-9]+(?:_[a-z0-9]+)*$/;

/**
 * Check the whole catalogue. An empty array means it is sound.
 *
 * Returns every problem rather than throwing on the first, because fixing a catalogue
 * one error per test run is miserable and the errors are almost always independent.
 */
export function validatePartCatalogue(): readonly CatalogueProblem[] {
  const problems: CatalogueProblem[] = [];
  const fail = (partId: string, message: string): void => {
    problems.push({ partId, message });
  };

  const seen = new Set<string>();
  const slotsWithParts = new Set<PartSlot>();

  for (const part of PART_CATALOGUE) {
    if (seen.has(part.id)) fail(part.id, 'duplicate part id');
    seen.add(part.id);
    slotsWithParts.add(part.slot);

    if (!ID_PATTERN.test(part.id)) {
      fail(part.id, 'id must be lowercase `part_<slot>_<variant>`');
    } else if (!part.id.startsWith(`part_${part.slot}_`)) {
      fail(part.id, `id does not start with its own slot ("part_${part.slot}_...")`);
    }

    if (part.tier < 1 || part.tier > 5 || !Number.isInteger(part.tier)) {
      fail(part.id, `tier ${part.tier} is not one of T1..T5`);
    }
    if (part.massKg <= 0) fail(part.id, 'massKg must be positive');
    if (part.priceCredits < 0) fail(part.id, 'priceCredits must not be negative');
    if (part.displayName.trim() === '') fail(part.id, 'displayName is empty');
    if (part.description.trim() === '') fail(part.id, 'description is empty');

    validateLabels(part, fail);

    validateTint(part, fail);
    validateEffects(part, fail);
  }

  for (const slot of REQUIRED_PART_SLOTS) {
    if (!slotsWithParts.has(slot)) {
      fail(`slot:${slot}`, `required slot has no parts at all`);
    }
  }

  for (const slot of PART_SLOTS) {
    const info = getPartSlotInfo(slot);
    if (info.spriteLayer === null) continue;
    // A slot that draws but whose parts never do is a layer nothing can ever occupy.
    const drawable = PART_CATALOGUE.some((part) => part.slot === slot && part.sprite !== null);
    if (slotsWithParts.has(slot) && !drawable) {
      fail(`slot:${slot}`, 'slot declares a sprite layer but no part in it has artwork');
    }
  }

  validateLoadout('vehicle_sedan_001', SEDAN_001_STOCK_PARTS, fail);

  return problems;
}

function validateLabels(
  part: PartDefinition,
  fail: (partId: string, message: string) => void,
): void {
  const hasSprite = part.labels.includes(PartLabel.Sprite);
  const hasAudio = part.labels.includes(PartLabel.Audio);
  const hasItem = part.labels.includes(PartLabel.Inventory);

  if (hasSprite !== (part.sprite !== null)) {
    fail(part.id, hasSprite ? 'labelled S but has no sprite' : 'has a sprite but is not labelled S');
  }
  if (hasAudio !== (part.audio !== null)) {
    fail(part.id, hasAudio ? 'labelled A but has no audio' : 'has audio but is not labelled A');
  }
  if (hasItem && part.iconAssetId === null) {
    fail(part.id, 'labelled I but has no inventory icon');
  }
  if (part.sprite !== null && part.sprite.anchor !== part.slot) {
    fail(part.id, `sprite anchors to "${part.sprite.anchor}" but sits in slot "${part.slot}"`);
  }
  if (part.labels.length === 0) fail(part.id, 'has no labels at all');
}

/**
 * A part that recolours something must recolour something that exists.
 *
 * Three things can go wrong with a tint and all three are silent at runtime: a colour
 * nobody put on the palette throws deep inside the renderer, a tint on a part that also
 * draws would have the resolver applying a colour to a layer the same part contributed,
 * and a tint on a slot that *does* draw would be a part quietly doing nothing. None of
 * them is visible in a diff, which is exactly what this file is for.
 */
function validateTint(
  part: PartDefinition,
  fail: (partId: string, message: string) => void,
): void {
  const { tint } = part;
  if (tint === undefined) return;

  if (part.sprite !== null) fail(part.id, 'has both a tint and a sprite; a tint draws nothing');
  if (getPartSlotInfo(part.slot).spriteLayer !== null) {
    fail(part.id, `tints from slot "${part.slot}", which draws a layer of its own`);
  }
  try {
    getPaletteColour(tint.paletteId);
  } catch {
    fail(part.id, `tints with unknown palette colour "${tint.paletteId}"`);
  }
  if (tint.opacity !== undefined && (tint.opacity <= 0 || tint.opacity > 1)) {
    fail(part.id, `tint opacity ${tint.opacity} is outside (0, 1]`);
  }
  if (tint.channel === 'body' && tint.opacity !== undefined) {
    // Bodywork is opaque. A paint that changed that would be a hole in the car.
    fail(part.id, 'body tint sets an opacity');
  }
}

function validateEffects(
  part: PartDefinition,
  fail: (partId: string, message: string) => void,
): void {
  const { replace, scale, delta } = part.effects;

  if (part.tier === 1 && (replace !== undefined || scale !== undefined || delta !== undefined)) {
    /*
     * The model's spec blocks *are* the stock car. A factory part that also modified
     * them would apply the same component twice, and every derived figure — power,
     * mass, ratings, class — would be wrong from the moment the car was created.
     */
    fail(part.id, 'T1 parts describe the factory car and must have no replace/scale/delta');
  }

  if (replace !== undefined) {
    const allowed = REPLACEABLE_BY_SLOT[part.slot] ?? [];
    for (const block of Object.keys(replace)) {
      if (!allowed.includes(block)) {
        fail(part.id, `slot "${part.slot}" may not replace "${block}"`);
      }
    }
  }

  for (const [key, value] of Object.entries(scale ?? {})) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      fail(part.id, `scale.${key} must be a positive finite number`);
    }
  }
  for (const [key, value] of Object.entries(delta ?? {})) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail(part.id, `delta.${key} must be a finite number`);
    }
  }

  for (const requirement of part.compatibility.requires ?? []) {
    if (requirement.slot === part.slot) {
      fail(part.id, 'a part cannot require something in its own slot');
    }
  }
  for (const conflict of part.compatibility.conflictsWith ?? []) {
    if (!hasPart(conflict)) fail(part.id, `conflicts with unknown part "${conflict}"`);
  }
}

function validateLoadout(
  modelId: string,
  loadout: FittedParts,
  fail: (partId: string, message: string) => void,
): void {
  for (const slot of REQUIRED_PART_SLOTS) {
    const id = loadout[slot];
    if (id === undefined) {
      fail(`${modelId}:${slot}`, 'stock loadout leaves a required slot empty');
      continue;
    }
    if (!hasPart(id)) {
      fail(`${modelId}:${slot}`, `stock loadout names unknown part "${id}"`);
      continue;
    }
    const part = PART_CATALOGUE.find((candidate) => candidate.id === id);
    if (part !== undefined && part.slot !== slot) {
      fail(`${modelId}:${slot}`, `stock loadout puts a "${part.slot}" part in "${slot}"`);
    }
    if (part !== undefined && part.tier !== 1) {
      fail(`${modelId}:${slot}`, 'stock loadout must be entirely T1 (§6)');
    }
  }
}
