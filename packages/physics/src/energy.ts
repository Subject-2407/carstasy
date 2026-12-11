/**
 * Burning fuel, or spending charge.
 *
 * One model covers petrol, diesel and electric, because the sim carries one quantity:
 * megajoules on board. What differs between the three is not the arithmetic but the
 * numbers in `EnergySpec` — a motor's two efficiency figures sit close together and a
 * throttled petrol engine's sit far apart, and that single difference is why an EV
 * sips in traffic and a petrol car does not.
 *
 * ## Why efficiency depends on load
 *
 * A flat efficiency would make consumption directly proportional to power, and a car
 * cruising at a tenth of its output would use a tenth of its fuel. Real engines are
 * nothing like that: at light load a petrol engine is fighting its own intake vacuum
 * and throwing away half of what it could manage. Interpolating between the two
 * figures by load is the cheapest model that gets the *shape* right, and the shape is
 * what a player actually experiences — that driving gently is worth far more range
 * than the power difference suggests.
 *
 * Everything here is linear, bounded arithmetic. No exponentials, no wall clock, no
 * randomness: the sim must produce identical numbers on client and server
 *.
 */

import type { EnergySpec } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';

/** Watts to megajoules per second. */
const W_TO_MJ_PER_S = 1e-6;

export interface EnergyDrawInput {
  /** Combustion torque actually being made this tick, N*m. Never negative. */
  driveTorqueNm: number;
  /** Wide-open-throttle torque at this speed, N*m — the denominator of engine load. */
  wideOpenTorqueNm: number;
  engineRpm: number;
  engineRunning: boolean;
  /**
   * Braking power at the wheels, watts, as a positive magnitude.
   *
   * Only an EV does anything with it. Passed unconditionally so the caller does not
   * have to know which powertrain it is holding.
   */
  brakingPowerW: number;
  /** Extra draw from an active nitrous system, MJ/s. `0` the rest of the time. */
  extraDrawMjPerSecond: number;
}

export interface EnergyDrawTerms {
  /** Net energy leaving the tank this second, MJ. Negative under regeneration. */
  drawMjPerSecond: number;
  /** Chemical or electrical power going in, watts. What the heat model charges for. */
  fuelPowerW: number;
  /** Mechanical power coming out, watts. */
  crankPowerW: number;
  /** Efficiency in force right now, `0..1`. Shown in the debug panel. */
  efficiency: number;
  /** Energy returned by regenerative braking this second, MJ. `0` for anything else. */
  recoveredMjPerSecond: number;
}

/**
 * Efficiency at a given engine load.
 *
 * `load` is how much of the available torque is being asked for, which is the honest
 * denominator: an engine at 3000 rpm making everything it can is working hard whatever
 * the road speed, and one trickling along at 6000 rpm is not.
 */
export function efficiencyAtLoad(spec: EnergySpec, load: number): number {
  const fraction = clamp01(load);
  return spec.lightLoadEfficiency + (spec.peakEfficiency - spec.lightLoadEfficiency) * fraction;
}

/** What the powertrain is drawing right now. */
export function computeEnergyDraw(spec: EnergySpec, input: EnergyDrawInput): EnergyDrawTerms {
  if (!input.engineRunning) {
    return {
      drawMjPerSecond: 0,
      fuelPowerW: 0,
      crankPowerW: 0,
      efficiency: 0,
      recoveredMjPerSecond: 0,
    };
  }

  const driveTorqueNm = Math.max(0, input.driveTorqueNm);
  const crankPowerW = (driveTorqueNm * input.engineRpm * Math.PI) / 30;
  const load =
    input.wideOpenTorqueNm > 0 ? driveTorqueNm / input.wideOpenTorqueNm : 0;
  const efficiency = efficiencyAtLoad(spec, load);

  // Idle fuel flow is real chemical energy entering the engine even at closed throttle,
  // so it belongs in `fuelPowerW` (allowing an idling engine to warm up).
  const idleFuelPowerW = spec.idleDrawMjPerSecond / W_TO_MJ_PER_S;
  const loadFuelPowerW = efficiency > 0 ? crankPowerW / efficiency : 0;
  const fuelPowerW = idleFuelPowerW + loadFuelPowerW;
  const recoveredMjPerSecond =
    input.brakingPowerW > 0
      ? input.brakingPowerW * spec.regenerativeBrakingFraction * W_TO_MJ_PER_S
      : 0;

  const drawMjPerSecond =
    fuelPowerW * W_TO_MJ_PER_S +
    input.extraDrawMjPerSecond -
    recoveredMjPerSecond;

  return { drawMjPerSecond, fuelPowerW, crankPowerW, efficiency, recoveredMjPerSecond };
}

/**
 * Move the level on by one tick.
 *
 * Bounded at both ends: it cannot go below empty, and regeneration cannot overfill the
 * store. Both are the same discipline `computeRollingResistanceN` keeps — a term that
 * can overshoot its own limit inside one tick will eventually be given a large enough
 * `dt` to do it.
 */
export function integrateEnergy(
  energyMj: number,
  spec: EnergySpec,
  drawMjPerSecond: number,
  deltaSeconds: number,
): number {
  const next = energyMj - drawMjPerSecond * deltaSeconds;
  if (next < 0) return 0;
  return next > spec.capacityMj ? spec.capacityMj : next;
}

/**
 * Whether there is enough left to keep running.
 *
 * A hard cut at zero, routed through the sim's existing stall path rather than being a
 * fourth engine mode of its own: `engineRunning` goes false, `computeEngineTorque`'s
 * dead-engine branch still returns engine braking, `resolveMotionState` reports
 * `Stalled`, and the audio and HUD agree with all of it without knowing why.
 */
export function hasUsableEnergy(energyMj: number): boolean {
  return energyMj > 0;
}

/**
 * Power ceiling from what is left in the tank.
 *
 * Full power until the limp threshold and then a hard, survivable derate. Deliberately
 * a cliff rather than a fade: a car that got gradually weaker from half a tank would
 * feel broken long before anything was wrong, whereas a sudden and clearly-signalled
 * crawl at 3% reads as exactly what it is — go and find a pump.
 */
export function energyPowerScale(energyMj: number, spec: EnergySpec): number {
  if (energyMj <= 0) return 0;
  const fraction = spec.capacityMj > 0 ? energyMj / spec.capacityMj : 0;
  return fraction <= spec.limpFraction ? spec.limpPowerFraction : 1;
}
