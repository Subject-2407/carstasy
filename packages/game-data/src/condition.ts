/**
 * Reading a vehicle's condition and temperature as words rather than numbers.
 *
 * `VehicleDamage` is six independent `0..1` penalties and the thermal state is three
 * temperatures in degrees. Neither is what a player wants to be told. This module is
 * the one place those become "Damaged" and "Heat Soak", so the HUD, the garage and the
 * audio director all reach the same verdict from the same numbers — rather than each
 * picking its own threshold and disagreeing about whether the car is in trouble
 * (CLAUDE.md invariant 6, applied to a vehicle instead of the world).
 *
 * Everything here is derived. Nothing is stored: a condition label kept beside the
 * damage values is a label that goes stale the first time one of them changes.
 */

import { ConditionState, ThermalBand } from '@carstasy/shared-types';
import type { ThermalSpec, VehicleDamage } from '@carstasy/shared-types';

/**
 * The worst-affected subsystem, `0..1`.
 *
 * The *maximum* rather than the average, because that is how a car actually behaves: a
 * seized engine is a broken car however good the brakes are, and averaging would let
 * five healthy systems hide one dead one right up until it stranded the player.
 */
export function worstDamage(damage: VehicleDamage): number {
  return Math.max(
    damage.engine,
    damage.transmission,
    damage.brakes,
    damage.suspension,
    damage.tyres,
  );
}

/**
 * Overall condition (Vehicle Feature Design §8.2).
 *
 * Cosmetic damage is deliberately excluded. A car covered in soot and missing a lamp
 * still drives; saying it is "Critical" because it looks rough would teach the player
 * to fear the wrong thing.
 */
export function conditionOf(damage: VehicleDamage): ConditionState {
  const worst = worstDamage(damage);
  if (worst >= 0.9) return ConditionState.Malfunction;
  if (worst >= 0.65) return ConditionState.Critical;
  if (worst >= 0.35) return ConditionState.Damaged;
  if (worst >= 0.12) return ConditionState.Worn;
  return ConditionState.Healthy;
}

/** A fresh vehicle. Used when a car is created and when one is fully repaired. */
export const UNDAMAGED: Readonly<VehicleDamage> = Object.freeze({
  cosmetic: 0,
  engine: 0,
  transmission: 0,
  brakes: 0,
  suspension: 0,
  tyres: 0,
  brokenLights: Object.freeze([]),
});

/**
 * Where the engine's temperature sits against its *own* thresholds.
 *
 * Against its own, not against a fixed table: a car with a race radiator and an
 * uprated thermostat is genuinely fine at a temperature that would have a stock one
 * pulling power, and a band that ignored the spec would report the opposite.
 */
export function engineThermalBand(temperatureC: number, thermal: ThermalSpec): ThermalBand {
  if (temperatureC >= thermal.engineDerateFullC) return ThermalBand.HeatSoak;
  if (temperatureC >= thermal.engineDerateStartC) return ThermalBand.Hot;
  if (temperatureC >= thermal.engineOperatingC - 4) return ThermalBand.Warm;
  // A cold engine is a real state: it is where the warm-up lives.
  if (temperatureC <= thermal.engineOperatingC - 30) return ThermalBand.Cold;
  return ThermalBand.Normal;
}

/** The same question for the brakes, measured against where they start to fade. */
export function brakeThermalBand(temperatureC: number, thermal: ThermalSpec): ThermalBand {
  if (temperatureC >= thermal.brakeFadeFullC) return ThermalBand.HeatSoak;
  if (temperatureC >= thermal.brakeFadeStartC) return ThermalBand.Hot;
  if (temperatureC >= thermal.brakeFadeStartC * 0.6) return ThermalBand.Warm;
  return ThermalBand.Normal;
}

/**
 * And for the tyres, against their grip window rather than against a failure point.
 *
 * Tyres are the one subsystem where `Cold` matters more than `Hot`: a cold slick is
 * the most dangerous thing in the game, and a hot one is simply at its best. `HeatSoak`
 * only appears when they are genuinely past their window and greasy.
 */
export function tyreThermalBand(temperatureC: number, thermal: ThermalSpec): ThermalBand {
  const offset = temperatureC - thermal.tyreOptimalC;
  if (offset < -thermal.tyreWindowC) return ThermalBand.Cold;
  if (offset > thermal.tyreWindowC) return ThermalBand.HeatSoak;
  if (offset > thermal.tyreWindowC * 0.5) return ThermalBand.Hot;
  if (offset < -thermal.tyreWindowC * 0.5) return ThermalBand.Warm;
  return ThermalBand.Normal;
}

/**
 * What a repair costs, in credits per unit of damage per credit of vehicle value.
 *
 * A fraction of the car's own worth rather than a flat rate, so fixing a hypercar is
 * a decision and fixing a starter sedan is an errand. Economy tuning (P8-T5) will own
 * the real numbers; this is the shape they take.
 */
export const REPAIR_COST_FRACTION_PER_DAMAGE = 0.18;

/** What it would cost to put a vehicle back to `UNDAMAGED`. */
export function repairCostCredits(damage: VehicleDamage, vehicleValueCredits: number): number {
  const mechanical =
    damage.engine + damage.transmission + damage.brakes + damage.suspension + damage.tyres;
  // Cosmetic work is real but cheap next to a gearbox.
  const total = mechanical + damage.cosmetic * 0.25 + damage.brokenLights.length * 0.05;
  return Math.round((total / 5) * vehicleValueCredits * REPAIR_COST_FRACTION_PER_DAMAGE);
}
