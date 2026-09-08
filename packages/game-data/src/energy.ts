/**
 * Fuel and charge, in the units a player understands.
 *
 * The simulation carries one number — megajoules on board — because that is the only
 * unit that covers a petrol tank, a diesel tank and a battery without the physics
 * needing three depletion models. Everything a *person* sees is converted here: a
 * diesel driver reads litres, an EV driver reads kilowatt-hours, and neither has to
 * know that the tank and the battery are the same field underneath.
 *
 * Air density lives here too, which is less obvious than it sounds. An engine's power
 * is set by how much oxygen it can get through itself, so a cold dense morning is
 * worth real horsepower and a hot afternoon costs it (Vehicle Feature Design §10a).
 * That is a statement about how much fuel can be burned per stroke, which is exactly
 * what this module is about.
 */

import { FuelType } from '@carstasy/shared-types';
import type { EnergySpec, PowertrainSpec } from '@carstasy/shared-types';
import { ABSOLUTE_ZERO_C, REFERENCE_AIR_TEMPERATURE_C } from './constants.js';

/** How a fuel type's energy is measured and named for a player. */
export interface FuelUnit {
  /** Megajoules in one of whatever unit this fuel is sold in. */
  readonly mjPerUnit: number;
  /** Short label for a HUD with very little room. */
  readonly shortLabel: string;
  /** What the place that sells it is called (Vehicle Feature Design §9.5). */
  readonly stationName: string;
  /** How many decimal places the figure is worth showing to. */
  readonly decimals: number;
}

/**
 * Energy content per unit, by fuel type.
 *
 * Petrol's 34.2 MJ/l and diesel's 38.6 MJ/l are their real lower heating values, which
 * is why a diesel goes further on the same size tank before efficiency is even
 * considered. A kilowatt-hour is 3.6 MJ by definition.
 */
export const FUEL_UNITS: Readonly<Record<FuelType, FuelUnit>> = Object.freeze({
  [FuelType.Petrol]: { mjPerUnit: 34.2, shortLabel: 'L', stationName: 'Gas Station', decimals: 1 },
  [FuelType.Diesel]: { mjPerUnit: 38.6, shortLabel: 'L', stationName: 'Gas Station', decimals: 1 },
  [FuelType.Electric]: {
    mjPerUnit: 3.6,
    shortLabel: 'KWH',
    stationName: 'Charging Station',
    decimals: 1,
  },
});

/** Megajoules expressed as litres or kilowatt-hours, whichever this powertrain uses. */
export function energyToUnits(energyMj: number, fuelType: FuelType): number {
  return energyMj / FUEL_UNITS[fuelType].mjPerUnit;
}

/** The inverse — what a pump delivering `units` puts on board. */
export function unitsToEnergy(units: number, fuelType: FuelType): number {
  return units * FUEL_UNITS[fuelType].mjPerUnit;
}

/**
 * How full the tank is (Vehicle Feature Design §9.4).
 *
 * Derived from the level and the vehicle's own thresholds rather than stored beside
 * them, so a car with a bigger tank warns at the same *fraction* and a car with a
 * strange reserve behaves the way its data says it should.
 */
export const EnergyStatus = {
  Normal: 'normal',
  /** Low-fuel light. Still full power; the player has plenty of time to act. */
  Reserve: 'reserve',
  /** Power is being pulled to get the car somewhere rather than to punish it. */
  Limp: 'limp',
  Empty: 'empty',
} as const;
export type EnergyStatus = (typeof EnergyStatus)[keyof typeof EnergyStatus];

export function energyStatusOf(energyMj: number, spec: EnergySpec): EnergyStatus {
  if (energyMj <= 0) return EnergyStatus.Empty;
  const fraction = spec.capacityMj > 0 ? energyMj / spec.capacityMj : 0;
  if (fraction <= spec.limpFraction) return EnergyStatus.Limp;
  if (fraction <= spec.reserveFraction) return EnergyStatus.Reserve;
  return EnergyStatus.Normal;
}

/** `0..1` of the tank or battery. Safe on a spec with no capacity at all. */
export function energyFraction(energyMj: number, spec: EnergySpec): number {
  if (spec.capacityMj <= 0) return 0;
  const fraction = energyMj / spec.capacityMj;
  return fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
}

/**
 * Power available as a fraction of normal, given how much is left.
 *
 * Full power right down to the limp threshold, then a hard but survivable derate. The
 * shape is deliberate: a gradual fade from half a tank would make the car feel broken
 * long before anything was wrong, whereas a cliff at 3% is a clear, legible "find a
 * pump" signal that still lets the player move.
 */
export function energyPowerFraction(energyMj: number, spec: EnergySpec): number {
  const status = energyStatusOf(energyMj, spec);
  if (status === EnergyStatus.Empty) return 0;
  if (status === EnergyStatus.Limp) return spec.limpPowerFraction;
  return 1;
}

/**
 * Air density relative to the reference day (Vehicle Feature Design §10a).
 *
 * The ideal gas law at constant pressure: density is inversely proportional to
 * absolute temperature. A 0 °C morning is 7% denser than the 20 °C the vehicle data
 * is quoted at, and a 40 °C afternoon is 6% thinner — which is a real and noticeable
 * amount of engine power either way, and exactly the sort of thing an enthusiast
 * notices and a casual player simply experiences as "the car feels good today".
 *
 * A division rather than an exponential, so it stays exact arithmetic and safe for the
 * deterministic sim to use.
 */
export function airDensityFactor(ambientTemperatureC: number): number {
  const referenceK = REFERENCE_AIR_TEMPERATURE_C - ABSOLUTE_ZERO_C;
  const ambientK = Math.max(1, ambientTemperatureC - ABSOLUTE_ZERO_C);
  return referenceK / ambientK;
}

/**
 * How much of the air-density change actually reaches the crank.
 *
 * A naturally aspirated engine takes the whole of it: it can only breathe what is
 * there. A forced-induction engine is targeting a boost *pressure* and will simply
 * work the compressor harder, so it recovers most of the loss — at the cost of heat,
 * which the thermal model then charges it for. That asymmetry is a genuine reason to
 * prefer a turbo in a hot climate, which is the kind of texture §10a is asking for.
 */
export function airDensityTorqueFactor(
  powertrain: PowertrainSpec,
  ambientTemperatureC: number,
): number {
  if (powertrain.fuelType === FuelType.Electric) return 1;
  const density = airDensityFactor(ambientTemperatureC);
  const compensation = powertrain.aspiration === 'naturally_aspirated' ? 1 : 0.25;
  return 1 + (density - 1) * compensation;
}
