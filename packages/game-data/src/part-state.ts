/**
 * Pure per-part condition and thermal state arithmetic.
 *
 * A car's damage and temperatures belong to the **physical parts bolted to it**, not to
 * the chassis record in the abstract. Every function here is pure, deterministic, and
 * driven strictly by `PART_SLOT_INFO` metadata (`damageSubsystem`, `thermalSubsystem`,
 * `passiveCoolingPerSecond`), so adding a new slot or part never requires editing logic.
 */

import {
  ConditionState,
  PART_SLOTS,
  PartSlot,
} from '@carstasy/shared-types';
import type {
  FittedParts,
  FittedPartStates,
  PartDamageSubsystem,
  PartSideDamage,
  PartState,
  PartThermalSubsystem,
  Tick,
  VehicleDamage,
} from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';
import { UNDAMAGED } from './condition.js';
import { FIXED_TIMESTEP_SECONDS } from './constants.js';
import { getPartSlotInfo } from './parts/slots.js';

/** Damage level at which a lamp part stops illuminating (`headlight` / `taillight`). */
export const BROKEN_LIGHT_DAMAGE_THRESHOLD = 0.5;

/** Temperature delta (°C) above ambient below which a stored part is considered cooled to ambient. */
const AMBIENT_EQUILIBRIUM_EPSILON_C = 0.25;

/** Create a brand-new, undamaged `PartState`, optionally seeded at an ambient temperature. */
export function createFreshPartState(
  slot?: PartSlot,
  ambientTemperatureC?: number,
  currentTick?: Tick,
): PartState {
  if (
    slot !== undefined &&
    ambientTemperatureC !== undefined &&
    getPartSlotInfo(slot).thermalSubsystem !== undefined
  ) {
    return {
      damage: 0,
      temperatureC: ambientTemperatureC,
      ...(currentTick !== undefined ? { lastThermalTick: currentTick } : {}),
    };
  }
  return { damage: 0 };
}

/**
 * Seed per-slot `PartState` records for every currently fitted slot.
 *
 * When `initialDamage` is supplied (e.g. loading a pre-damaged car), mechanical and
 * cosmetic damage is distributed onto the slots that own each subsystem so
 * `deriveVehicleDamageFromParts(fitted, states)` reproduces `initialDamage`.
 */
export function createInitialPartStates(
  fitted: FittedParts,
  initialDamage?: VehicleDamage,
): FittedPartStates {
  const states: Partial<Record<PartSlot, PartState>> = {};
  const dmg = initialDamage ?? UNDAMAGED;

  for (const slot of PART_SLOTS) {
    if (fitted[slot] === undefined) continue;
    const info = getPartSlotInfo(slot);
    let slotDamage = 0;

    switch (info.damageSubsystem) {
      case 'engine':
        slotDamage = slot === PartSlot.Engine ? clamp01(dmg.engine) : 0;
        break;
      case 'transmission':
        slotDamage = slot === PartSlot.Gearbox ? clamp01(dmg.transmission) : 0;
        break;
      case 'brakes':
        slotDamage = clamp01(dmg.brakes);
        break;
      case 'suspension':
        slotDamage = clamp01(dmg.suspension);
        break;
      case 'tyres':
        slotDamage = clamp01(dmg.tyres);
        break;
      case 'cosmetic':
        slotDamage = clamp01(dmg.cosmetic);
        break;
      case 'headlight':
        slotDamage = dmg.brokenLights.includes('headlight') ? 0.8 : 0;
        break;
      case 'taillight':
        slotDamage = dmg.brokenLights.includes('taillight') ? 0.8 : 0;
        break;
      default:
        slotDamage = 0;
    }

    states[slot] = { damage: slotDamage };
  }

  return Object.freeze(states);
}

/**
 * Derive aggregate `VehicleDamage` strictly from the currently fitted parts' states.
 *
 * - Mechanical subsystems (`engine`, `transmission`, `brakes`, `suspension`, `tyres`) take
 *   the worst (`max`) damage across fitted slots in that subsystem — matching real cars
 *   where a slipping clutch or damaged gearbox both degrade the transmission, and swapping
 *   the damaged part immediately fixes it.
 * - `cosmetic` averages across fitted exterior panels so replacing a dented bumper or
 *   fender immediately lowers visible cosmetic damage.
 * - `brokenLights` flags any fitted lamp whose damage reaches `BROKEN_LIGHT_DAMAGE_THRESHOLD`.
 */
export function deriveVehicleDamageFromParts(
  fitted: FittedParts,
  partStates: FittedPartStates,
): VehicleDamage {
  let engine = 0;
  let transmission = 0;
  let brakes = 0;
  let suspension = 0;
  let tyres = 0;
  let cosmeticSum = 0;
  let cosmeticCount = 0;
  const brokenLights: string[] = [];

  for (const slot of PART_SLOTS) {
    if (fitted[slot] === undefined) continue;
    const info = getPartSlotInfo(slot);
    if (info.damageSubsystem === undefined) continue;
    const d = clamp01(partStates[slot]?.damage ?? 0);

    switch (info.damageSubsystem) {
      case 'engine':
        if (d > engine) engine = d;
        break;
      case 'transmission':
        if (d > transmission) transmission = d;
        break;
      case 'brakes':
        if (d > brakes) brakes = d;
        break;
      case 'suspension':
        if (d > suspension) suspension = d;
        break;
      case 'tyres':
        if (d > tyres) tyres = d;
        break;
      case 'cosmetic':
        cosmeticSum += d;
        cosmeticCount++;
        break;
      case 'headlight':
        if (d >= BROKEN_LIGHT_DAMAGE_THRESHOLD && !brokenLights.includes('headlight')) {
          brokenLights.push('headlight');
        }
        break;
      case 'taillight':
        if (d >= BROKEN_LIGHT_DAMAGE_THRESHOLD && !brokenLights.includes('taillight')) {
          brokenLights.push('taillight');
        }
        break;
    }
  }

  return {
    cosmetic: cosmeticCount > 0 ? clamp01(cosmeticSum / cosmeticCount) : 0,
    engine,
    transmission,
    brakes,
    suspension,
    tyres,
    brokenLights,
  };
}

/**
 * Repair every fitted part by `strength` (`0..1`).
 *
 * Matches `repairDamage` semantics: roadside kits (`strength < 1`) heal mechanical parts
 * (`engine`, `transmission`, `brakes`, `suspension`, `tyres`), while a full garage repair
 * (`strength >= 1`) restores cosmetic panels and broken lamps as well.
 */
export function repairPartStates(
  fitted: FittedParts,
  partStates: FittedPartStates,
  strength: number,
): FittedPartStates {
  const amount = clamp01(strength);
  const full = amount >= 1;
  const next: Partial<Record<PartSlot, PartState>> = {};

  for (const slot of PART_SLOTS) {
    if (fitted[slot] === undefined) continue;
    const existing = partStates[slot] ?? { damage: 0 };
    const info = getPartSlotInfo(slot);
    const sub = info.damageSubsystem;

    let nextDamage = existing.damage;
    let nextSideDamage = existing.sideDamage;
    if (sub === 'cosmetic' || sub === 'headlight' || sub === 'taillight') {
      if (full) {
        nextDamage = 0;
        nextSideDamage = undefined;
      }
    } else if (sub !== undefined) {
      nextDamage = Math.max(0, existing.damage - amount);
    }

    const updated: PartState = { ...existing, damage: nextDamage };
    if (nextSideDamage === undefined) {
      delete updated.sideDamage;
    } else {
      updated.sideDamage = nextSideDamage;
    }
    next[slot] = updated;
  }

  return Object.freeze(next);
}

/**
 * Passively cool an off-vehicle thermal part toward `ambientTemperatureC` over elapsed ticks.
 *
 * Pure, deterministic Newtonian cooling (zero wall-clock reads, bounded so it never
 * overshoots ambient). Returns the original object reference when no change occurred.
 */
export function coolPartState(
  state: PartState | undefined,
  slot: PartSlot,
  ambientTemperatureC: number,
  currentTick: Tick,
  tickDurationSeconds = FIXED_TIMESTEP_SECONDS,
): PartState | undefined {
  if (state === undefined || state.temperatureC === undefined) return state;
  const info = getPartSlotInfo(slot);
  const rate = info.passiveCoolingPerSecond;
  if (rate === undefined || rate <= 0) return state;

  const lastTick = state.lastThermalTick ?? currentTick;
  const elapsedTicks = Math.max(0, currentTick - lastTick);
  if (elapsedTicks === 0) {
    return state.lastThermalTick === currentTick
      ? state
      : { ...state, lastThermalTick: currentTick };
  }

  const dt = elapsedTicks * tickDurationSeconds;
  const excess = state.temperatureC - ambientTemperatureC;
  if (Math.abs(excess) <= AMBIENT_EQUILIBRIUM_EPSILON_C) {
    // Reached ambient equilibrium — clear thermal tracking so pristine parts stay clean.
    const cooled: PartState = {
      damage: state.damage,
      ...(state.sideDamage !== undefined ? { sideDamage: state.sideDamage } : {}),
    };
    return cooled;
  }

  // Exact stable linear cooling step bounded to [0, 1] decay per second chunks so long
  // gaps (e.g. teleporting or returning hours later) still cool smoothly without overshoot.
  const steps = Math.min(200, Math.max(1, Math.ceil(dt / 2)));
  const stepDt = dt / steps;
  const factor = Math.max(0, 1 - rate * stepDt);
  let temp = state.temperatureC;
  for (let i = 0; i < steps; i++) {
    temp = ambientTemperatureC + (temp - ambientTemperatureC) * factor;
  }

  if (Math.abs(temp - ambientTemperatureC) <= AMBIENT_EQUILIBRIUM_EPSILON_C) {
    return {
      damage: state.damage,
      ...(state.sideDamage !== undefined ? { sideDamage: state.sideDamage } : {}),
    };
  }

  return {
    damage: state.damage,
    ...(state.sideDamage !== undefined ? { sideDamage: state.sideDamage } : {}),
    temperatureC: Math.round(temp * 10) / 10,
    lastThermalTick: currentTick,
  };
}

/** Condition bucket for a single part's `damage` (`0..1`), sharing thresholds with `conditionOf`. */
export function partConditionOf(damage: number): ConditionState {
  const d = clamp01(damage);
  if (d >= 0.9) return ConditionState.Malfunction;
  if (d >= 0.65) return ConditionState.Critical;
  if (d >= 0.35) return ConditionState.Damaged;
  if (d >= 0.12) return ConditionState.Worn;
  return ConditionState.Healthy;
}

const SUBSYSTEM_CONDITION_LABELS: Readonly<
  Record<PartDamageSubsystem, Readonly<Record<ConditionState, string>>>
> = Object.freeze({
  engine: Object.freeze({
    [ConditionState.Healthy]: 'healthy',
    [ConditionState.Worn]: 'worn',
    [ConditionState.Damaged]: 'damaged',
    [ConditionState.Critical]: 'critical',
    [ConditionState.Malfunction]: 'malfunctioned',
  }),
  transmission: Object.freeze({
    [ConditionState.Healthy]: 'healthy',
    [ConditionState.Worn]: 'worn',
    [ConditionState.Damaged]: 'slipping',
    [ConditionState.Critical]: 'critical',
    [ConditionState.Malfunction]: 'malfunctioned',
  }),
  brakes: Object.freeze({
    [ConditionState.Healthy]: 'healthy',
    [ConditionState.Worn]: 'worn',
    [ConditionState.Damaged]: 'faded',
    [ConditionState.Critical]: 'critical',
    [ConditionState.Malfunction]: 'failed',
  }),
  suspension: Object.freeze({
    [ConditionState.Healthy]: 'healthy',
    [ConditionState.Worn]: 'worn',
    [ConditionState.Damaged]: 'bent',
    [ConditionState.Critical]: 'critical',
    [ConditionState.Malfunction]: 'collapsed',
  }),
  tyres: Object.freeze({
    [ConditionState.Healthy]: 'fresh',
    [ConditionState.Worn]: 'worn',
    [ConditionState.Damaged]: 'balding',
    [ConditionState.Critical]: 'corded',
    [ConditionState.Malfunction]: 'blown',
  }),
  cosmetic: Object.freeze({
    [ConditionState.Healthy]: 'pristine',
    [ConditionState.Worn]: 'scuffed',
    [ConditionState.Damaged]: 'dented',
    [ConditionState.Critical]: 'battered',
    [ConditionState.Malfunction]: 'wrecked',
  }),
  headlight: Object.freeze({
    [ConditionState.Healthy]: 'intact',
    [ConditionState.Worn]: 'scuffed',
    [ConditionState.Damaged]: 'cracked',
    [ConditionState.Critical]: 'shattered',
    [ConditionState.Malfunction]: 'smashed',
  }),
  taillight: Object.freeze({
    [ConditionState.Healthy]: 'intact',
    [ConditionState.Worn]: 'scuffed',
    [ConditionState.Damaged]: 'cracked',
    [ConditionState.Critical]: 'shattered',
    [ConditionState.Malfunction]: 'smashed',
  }),
});

const GLASS_CONDITION_LABELS: Readonly<Record<ConditionState, string>> = Object.freeze({
  [ConditionState.Healthy]: 'intact',
  [ConditionState.Worn]: 'scratched',
  [ConditionState.Damaged]: 'cracked',
  [ConditionState.Critical]: 'shattered',
  [ConditionState.Malfunction]: 'smashed',
});

/**
 * Human-readable condition label tailored to the part's physical subsystem
 * (e.g. `wrecked` for body panels, `smashed` for lamps/glass, `blown` for tyres,
 * `malfunctioned` for engines/transmissions).
 */
export function partConditionLabel(slot: PartSlot, damage: number): string {
  const condition = partConditionOf(damage);
  if (slot === PartSlot.Window) return GLASS_CONDITION_LABELS[condition];
  const subsystem = getPartSlotInfo(slot).damageSubsystem;
  if (subsystem === undefined) return condition;
  return SUBSYSTEM_CONDITION_LABELS[subsystem][condition];
}

/**
 * Resolve left/right flank damage (`0..1`) for a bilateral part state.
 * Falls back to symmetric `state.damage` when no per-side breakdown is stored.
 */
export function resolvePartSideDamage(state: PartState | undefined): PartSideDamage {
  if (state === undefined) return { left: 0, right: 0 };
  if (state.sideDamage !== undefined) {
    return {
      left: clamp01(state.sideDamage.left),
      right: clamp01(state.sideDamage.right),
    };
  }
  const d = clamp01(state.damage);
  return { left: d, right: d };
}

/**
 * Optical light output multiplier (`0..1`) for a headlight or taillight at `damage` (`0..1`).
 *
 * Mirrors the lamp condition bands (`intact` -> `scuffed` -> `cracked` -> `shattered` -> `smashed`):
 * - `< 0.12` (intact): `1.0` -> `0.85`
 * - `0.12..0.35` (scuffed): `0.85` -> `0.52`
 * - `0.35..0.65` (cracked): `0.52` -> `0.18`
 * - `0.65..0.90` (shattered): `0.18` -> `0.0` (only a faint glimmer)
 * - `>= 0.90` (smashed): `0.0` (completely dark)
 */
export function lampIntensityForDamage(damage: number): number {
  const d = clamp01(damage);
  if (d >= 0.9) return 0;
  if (d >= 0.65) return 0.18 * (1 - (d - 0.65) / 0.25);
  if (d >= 0.35) return 0.52 - ((d - 0.35) / 0.3) * 0.34;
  if (d >= 0.12) return 0.85 - ((d - 0.12) / 0.23) * 0.33;
  return 1 - (d / 0.12) * 0.15;
}

/** Read which thermal subsystem a slot physically owns, if any (`engine`, `brakes`, `tyres`). */
export function thermalSubsystemOfSlot(slot: PartSlot): PartThermalSubsystem | undefined {
  return getPartSlotInfo(slot).thermalSubsystem;
}

/** True when a `PartState` carries meaningful damage or above-ambient temperature worth preserving. */
export function hasNotablePartState(
  state: PartState | undefined,
  ambientTemperatureC?: number,
): boolean {
  if (state === undefined) return false;
  if (state.damage > 0.001) return true;
  if (
    state.sideDamage !== undefined &&
    (state.sideDamage.left > 0.001 || state.sideDamage.right > 0.001)
  ) {
    return true;
  }
  if (state.temperatureC !== undefined) {
    if (ambientTemperatureC === undefined) return true;
    return Math.abs(state.temperatureC - ambientTemperatureC) > AMBIENT_EQUILIBRIUM_EPSILON_C;
  }
  return false;
}
