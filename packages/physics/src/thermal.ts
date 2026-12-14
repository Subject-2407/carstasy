/**
 * Heat.
 *
 * Three independent subsystems — engine, brakes, tyres — each modelled as a lump of
 * known heat capacity with something pouring energy into it and airflow taking energy
 * out. That is the whole model, and it is enough to produce every behaviour the design
 * asks for: an engine that has to warm up, brakes that fade on the seventh stop and
 * recover on the straight, tyres that are slow on the first lap and quick on the third,
 * and a big-power build that cannot simply be held flat out forever.
 *
 * ## Why heat exists at all
 *
 * §7A requires that no build be universally best. Without heat, more power has no
 * downside: it costs money once and pays out forever. Heat is what turns "how much
 * power" into "how much power, for how long, in what weather" — which is a decision
 * rather than a purchase.
 *
 * ## Ambient is an input, never an observation
 *
 * The outside air temperature arrives on `VehicleEnvironment`, already resolved from
 * the region's `WeatherState`. The sim never looks at the weather and works out how
 * hot it is; if it did, the grip model, the audio layer and the VFX would each have
 * their own opinion and the three would drift apart.
 *
 * ## Arithmetic
 *
 * Newtonian cooling toward ambient, integrated explicitly, with the outflow bounded so
 * it can never carry a subsystem *past* ambient inside one tick. That bound is not
 * optional: an unbounded cooling term with a large coefficient oscillates across
 * ambient every tick at 60 Hz, exactly as an unbounded rolling-resistance term shoves
 * a parked car back and forth. Linear throughout — no exponentials, which are not
 * guaranteed bit-identical across JavaScript engines.
 */

import type { ThermalSpec } from '@carstasy/shared-types';
import {
  ENGINE_COOLANT_WASTE_FRACTION,
  THERMOSTAT_OPEN_BAND_C,
  TYRE_MIN_GRIP_FRACTION,
} from '@carstasy/game-data';
import { clamp01 } from '@carstasy/utilities';

/** Kilowatts per kelvin to watts per kelvin. */
const KW_TO_W = 1000;
/** Kilojoules per kelvin to joules per kelvin. */
const KJ_TO_J = 1000;

// ---------------------------------------------------------------------------
// Heat production
// ---------------------------------------------------------------------------

/**
 * Heat the engine has to get rid of, watts.
 *
 * Only the share of waste heat that goes into the coolant — the rest leaves down the
 * exhaust, where the radiator never sees it. Forced induction and nitrous add their own
 * load on top, because both work by cramming more energy through the same engine.
 */
export function engineHeatW(
  fuelPowerW: number,
  crankPowerW: number,
  inductionHeatW: number,
  nitrousHeatW: number,
): number {
  const wasteW = Math.max(0, fuelPowerW - crankPowerW);
  return wasteW * ENGINE_COOLANT_WASTE_FRACTION + inductionHeatW + nitrousHeatW;
}

/**
 * Heat going into the discs, watts.
 *
 * All the work the brakes do ends up here — that is what a brake *is*. Both axles
 * contribute: the driven one through the torque applied to its rotation, the other
 * through the force it puts into the chassis directly.
 */
export function brakeHeatW(
  brakeTorqueNm: number,
  wheelAngularVelocity: number,
  nonDrivenAxleForceN: number,
  velocityMs: number,
): number {
  const drivenW = Math.abs(brakeTorqueNm * wheelAngularVelocity);
  const nonDrivenW = Math.abs(nonDrivenAxleForceN * velocityMs);
  return drivenW + nonDrivenW;
}

/**
 * Heat going into the tyres, watts.
 *
 * Dominated by slip: a tyre sliding at 3 m/s under 6 kN is dumping 18 kW into itself,
 * which is why a burnout heats them in seconds and a motorway cruise takes minutes.
 * The rolling term is small but is what warms them up at all when nothing is sliding —
 * without it a car driven gently would run its tyres at air temperature forever and
 * never reach the window.
 */
export function tyreHeatW(
  tractionForceN: number,
  slipSpeedMs: number,
  rollingResistanceN: number,
  velocityMs: number,
): number {
  const slipW = Math.abs(tractionForceN * slipSpeedMs);
  const rollingW = Math.abs(rollingResistanceN * velocityMs) * TYRE_ROLLING_HEAT_FRACTION;
  return slipW + rollingW;
}

/**
 * Share of rolling-resistance work that becomes tyre carcass heat.
 *
 * The rest goes into the road, the bearings and the air. A fraction rather than the
 * whole, because rolling resistance is a chassis-level force that lumps several losses
 * together and only some of them happen inside the rubber.
 */
const TYRE_ROLLING_HEAT_FRACTION = 0.55;

// ---------------------------------------------------------------------------
// Cooling and integration
// ---------------------------------------------------------------------------

/**
 * How far open the thermostat is, `0..1`.
 *
 * Closed on a cold engine so it can actually warm up, ramping open across a band
 * around its operating temperature. A hard switch would chatter across the threshold
 * every tick at 60 Hz and show up as a temperature that buzzes rather than settles.
 */
export function thermostatOpening(temperatureC: number, operatingC: number): number {
  return clamp01((temperatureC - (operatingC - THERMOSTAT_OPEN_BAND_C)) / THERMOSTAT_OPEN_BAND_C);
}

/**
 * One step of a lump of metal warming and cooling.
 *
 * `coolingWPerK` is already the sum of the still-air and ram-air terms. The outflow is
 * capped at whatever would land exactly on ambient, so no coefficient and no timestep
 * can push a subsystem through the temperature it is cooling toward.
 */
export function integrateTemperature(
  temperatureC: number,
  heatW: number,
  coolingWPerK: number,
  ambientC: number,
  heatCapacityJPerK: number,
  deltaSeconds: number,
): number {
  if (heatCapacityJPerK <= 0 || deltaSeconds <= 0) return temperatureC;

  const excessK = temperatureC - ambientC;
  const demandedCoolingW = coolingWPerK * excessK;
  // The most that could be removed this tick without overshooting ambient.
  const maxCoolingW = (excessK * heatCapacityJPerK) / deltaSeconds;
  const coolingW =
    excessK >= 0
      ? Math.min(demandedCoolingW, maxCoolingW)
      : Math.max(demandedCoolingW, maxCoolingW);

  return temperatureC + ((heatW - coolingW) * deltaSeconds) / heatCapacityJPerK;
}

/** Everything the engine's temperature needs to advance one tick. */
export interface EngineThermalInput {
  temperatureC: number;
  heatW: number;
  ambientC: number;
  speedMs: number;
  deltaSeconds: number;
}

/** Share of still-air block cooling that persists even with the thermostat shut. */
const BLOCK_PASSIVE_COOLING_FRACTION = 0.15;

export function stepEngineTemperature(spec: ThermalSpec, input: EngineThermalInput): number {
  const opening = thermostatOpening(input.temperatureC, spec.engineOperatingC);
  const stillAirOpening =
    BLOCK_PASSIVE_COOLING_FRACTION + (1 - BLOCK_PASSIVE_COOLING_FRACTION) * opening;
  const coolingWPerK =
    (spec.engineCoolingKwPerK * stillAirOpening +
      spec.engineCoolingRamKwPerKPerMs * Math.abs(input.speedMs) * opening) *
    KW_TO_W;
  return integrateTemperature(
    input.temperatureC,
    input.heatW,
    coolingWPerK,
    input.ambientC,
    spec.engineHeatCapacityKjPerK * KJ_TO_J,
    input.deltaSeconds,
  );
}

export function stepBrakeTemperature(
  spec: ThermalSpec,
  temperatureC: number,
  heatW: number,
  ambientC: number,
  speedMs: number,
  deltaSeconds: number,
): number {
  const coolingWPerK =
    (spec.brakeCoolingKwPerK + spec.brakeCoolingRamKwPerKPerMs * Math.abs(speedMs)) * KW_TO_W;
  return integrateTemperature(
    temperatureC,
    heatW,
    coolingWPerK,
    ambientC,
    spec.brakeHeatCapacityKjPerK * KJ_TO_J,
    deltaSeconds,
  );
}

export function stepTyreTemperature(
  spec: ThermalSpec,
  temperatureC: number,
  heatW: number,
  ambientC: number,
  speedMs: number,
  deltaSeconds: number,
): number {
  const coolingWPerK =
    (spec.tyreCoolingKwPerK + spec.tyreCoolingRamKwPerKPerMs * Math.abs(speedMs)) * KW_TO_W;
  return integrateTemperature(
    temperatureC,
    heatW,
    coolingWPerK,
    ambientC,
    spec.tyreHeatCapacityKjPerK * KJ_TO_J,
    deltaSeconds,
  );
}

// ---------------------------------------------------------------------------
// What heat costs
// ---------------------------------------------------------------------------

/**
 * Engine torque multiplier from coolant temperature, `0..1`.
 *
 * Nothing at all until `engineDerateStartC`, then a linear pull to `engineMaxDerate`.
 * A stock car driven normally never reaches the threshold; a stock car held flat out on
 * a hot day just touches it; a 400 kW build sits in it. That gradient is the point —
 * heat should be a consequence of what the player built and how they are driving it,
 * not a tax on everyone.
 */
export function engineHeatDerate(temperatureC: number, spec: ThermalSpec): number {
  const span = spec.engineDerateFullC - spec.engineDerateStartC;
  if (span <= 0) return 1;
  const into = clamp01((temperatureC - spec.engineDerateStartC) / span);
  return 1 - spec.engineMaxDerate * into;
}

/**
 * Brake torque multiplier from disc temperature, `0..1`.
 *
 * The clearest "you can feel it" mechanic in the thermal model: the pedal goes long,
 * the car stops later, and backing off for a few seconds brings it back. Carbon-ceramic
 * discs move both thresholds far up the scale, which is what a track-day player is
 * actually buying with them.
 */
export function brakeFade(temperatureC: number, spec: ThermalSpec): number {
  const span = spec.brakeFadeFullC - spec.brakeFadeStartC;
  if (span <= 0) return 1;
  const into = clamp01((temperatureC - spec.brakeFadeStartC) / span);
  return 1 - spec.brakeMaxFade * into;
}

/**
 * Grip multiplier from tyre temperature.
 *
 * Symmetric about the compound's optimum and linear on both sides, falling to
 * `tyreEdgeGripFraction` at the edge of the window and continuing at the same slope
 * beyond it down to a floor.
 *
 * The floor is a design decision, not a numerical one. A slick far outside its window
 * should be genuinely alarming, but a tyre that fell to nothing would be a trap rather
 * than a choice — the player has to be able to drive far enough to put heat into them,
 * or nobody would ever find out that slicks are good.
 */
export function tyreTemperatureGrip(temperatureC: number, spec: ThermalSpec): number {
  if (spec.tyreWindowC <= 0) return 1;
  const offset = Math.abs(temperatureC - spec.tyreOptimalC) / spec.tyreWindowC;
  const grip = 1 - (1 - spec.tyreEdgeGripFraction) * offset;
  return grip < TYRE_MIN_GRIP_FRACTION ? TYRE_MIN_GRIP_FRACTION : grip > 1 ? 1 : grip;
}

/** Degrees above `engineDerateFullC` at which coolant boils over and can stall the engine. */
export const ENGINE_BOILOVER_MARGIN_C = 10;

/**
 * How cold the engine is relative to its operating temperature, `0..1`.
 *
 * `0` once warmed near `engineOperatingC`; ramps up to `1` below `engineOperatingC - 45 °C`.
 */
export function coldEngineFactor(temperatureC: number, thermal: ThermalSpec): number {
  const warmFloorC = thermal.engineOperatingC - 15;
  const coldCeilingC = thermal.engineOperatingC - 45;
  if (temperatureC >= warmFloorC) return 0;
  return clamp01((warmFloorC - temperatureC) / Math.max(1, warmFloorC - coldCeilingC));
}

/**
 * Extra mechanical wear stress (`0..1`) from revving a cold engine past 80% of redline
 * before oil has warmed and thinned. Zero once warm or driven gently during warm-up.
 */
export function coldHighRevWearStress(
  temperatureC: number,
  rpm: number,
  redlineRpm: number,
  thermal: ThermalSpec,
): number {
  const cold = coldEngineFactor(temperatureC, thermal);
  if (cold <= 0.1 || redlineRpm <= 0) return 0;
  const revFrac = rpm / redlineRpm;
  if (revFrac <= 0.8) return 0;
  return cold * clamp01((revFrac - 0.8) / 0.2);
}
