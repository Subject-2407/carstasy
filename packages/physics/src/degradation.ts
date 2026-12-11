/**
 * What a broken car drives like.
 *
 * Damage is expressed as a **derated model**, not as a set of branches inside the step.
 * `applyDamage(model, damage)` returns an ordinary `VehicleModel` with worse numbers,
 * and `stepVehicle` runs it without knowing anything has happened. Three things fall
 * out of that, all of them load-bearing:
 *
 * - **Determinism is untouched.** Same damage plus same model gives the same derated
 *   model gives the same trajectory. No function in the sim grows a `damage` parameter,
 *   and the replay gate keeps working unchanged.
 * - **Cost is paid once.** The caller derates when the damage changes and passes the
 *   result in. Rebuilding it inside the step would allocate once per vehicle per tick.
 * - **The failure modes are honest.** A damaged engine makes less power *and* runs
 *   hotter, because it is the same worn engine causing both. Expressing it as one
 *   transformation of the spec makes that automatic; expressing it as scattered
 *   penalties would have let the two drift apart.
 *
 * ## Authority
 *
 * Accumulating damage is the **server's** call, not the simulation's (the architecture contract
 * invariant 1) — exactly as `collision.ts` returns a severity rather than applying one.
 * The functions here are pure and the caller owns the state, so the same code produces
 * the client's prediction and the server's verdict, and the two agree by construction.
 */

import type {
  VehicleDamage,
  VehicleModel,
} from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';
import type { ImpactReport } from './collision.js';

/** Linear interpolation from `1` down to `worst` as damage runs `0..1`. */
const derate = (damage: number, worst: number): number => 1 - clamp01(damage) * (1 - worst);

/** And the reverse, for quantities a broken car has *more* of. */
const inflate = (damage: number, worst: number): number => 1 + clamp01(damage) * (worst - 1);

/**
 * The car as it currently is, rather than as it left the factory.
 *
 * Returns the model unchanged — the same object, not a copy — when nothing is wrong.
 * A pristine car is the overwhelmingly common case, and handing back the original lets
 * the caller's identity check short-circuit rather than allocating a fresh model for
 * every parked vehicle in the area on every rebuild.
 */
export function applyDamage(model: VehicleModel, damage: VehicleDamage): VehicleModel {
  const worst = Math.max(
    damage.engine,
    damage.transmission,
    damage.brakes,
    damage.suspension,
    damage.tyres,
  );
  if (worst <= 0) return model;

  return {
    ...model,
    engine: {
      ...model.engine,
      /*
       * A tired engine makes less and drags more. Both from one number, because both
       * come from the same worn rings and slack tolerances — and because a player who
       * notices the car is down on power should find that lifting off feels different
       * too, rather than only one symptom appearing.
       */
      torqueCurve: model.engine.torqueCurve.map((point) => ({
        rpm: point.rpm,
        torqueNm: point.torqueNm * derate(damage.engine, 0.45),
      })),
      engineBrakingNmPer1000Rpm:
        model.engine.engineBrakingNmPer1000Rpm * inflate(damage.engine, 1.5),
      // A worn engine hunts at idle, which is what makes it easy to stall.
      idleGovernorTorqueNm: model.engine.idleGovernorTorqueNm * derate(damage.engine, 0.5),
      throttleResponseSeconds:
        model.engine.throttleResponseSeconds * inflate(damage.engine, 1.8),
    },
    transmission: {
      ...model.transmission,
      /*
       * A slipping clutch is the signature transmission failure and the one the manual
       * mechanic notices first: capacity falls, so the same throttle that used to drive
       * the car now just spins the plate.
       */
      clutchTorqueCapacityNm:
        model.transmission.clutchTorqueCapacityNm * derate(damage.transmission, 0.4),
      drivetrainEfficiency:
        model.transmission.drivetrainEfficiency * derate(damage.transmission, 0.82),
      clutchEngagementSeconds:
        model.transmission.clutchEngagementSeconds * inflate(damage.transmission, 1.6),
    },
    tyres: {
      ...model.tyres,
      /*
       * Suspension damage shows up here rather than in a handling number of its own. A
       * damper that has stopped controlling the wheel lets it skip, and a wheel that is
       * skipping is not gripping — which is both physically right and, because the
       * ratings are derived from grip, automatically drops the car's handling figure
       * without a second penalty being applied anywhere.
       */
      peakFrictionCoefficient:
        model.tyres.peakFrictionCoefficient *
        derate(damage.tyres, 0.55) *
        derate(damage.suspension, 0.8),
      rollingResistanceCoefficient:
        model.tyres.rollingResistanceCoefficient * inflate(damage.tyres, 1.7),
      // Worn rubber lets go with far less warning than new rubber.
      postPeakFalloffSharpness:
        model.tyres.postPeakFalloffSharpness * inflate(damage.tyres, 1.8),
    },
    chassis: {
      ...model.chassis,
      maxBrakeTorqueNm: model.chassis.maxBrakeTorqueNm * derate(damage.brakes, 0.4),
      handbrakeTorqueNm: model.chassis.handbrakeTorqueNm * derate(damage.brakes, 0.5),
    },
    thermal: {
      ...model.thermal,
      // A blocked radiator and a tired engine are the same story from two ends.
      engineCoolingKwPerK: model.thermal.engineCoolingKwPerK * derate(damage.engine, 0.6),
      engineCoolingRamKwPerKPerMs:
        model.thermal.engineCoolingRamKwPerKPerMs * derate(damage.engine, 0.6),
      brakeCoolingKwPerK: model.thermal.brakeCoolingKwPerK * derate(damage.brakes, 0.7),
    },
    energy: {
      ...model.energy,
      // It burns more to make less, which is what "running rough" costs.
      peakEfficiency: model.energy.peakEfficiency * derate(damage.engine, 0.7),
      lightLoadEfficiency: model.energy.lightLoadEfficiency * derate(damage.engine, 0.7),
    },
    perfectShift: {
      ...model.perfectShift,
      // A worn synchro will not reward a shift it can no longer make cleanly.
      rpmToleranceFraction:
        model.perfectShift.rpmToleranceFraction * derate(damage.transmission, 0.55),
    },
  };
}

// ---------------------------------------------------------------------------
// Producing damage
// ---------------------------------------------------------------------------

/**
 * Per-subsystem stress measured over one tick.
 *
 * The sim reports these in telemetry — they are measurements, not decisions — and the
 * authority turns them into wear. Keeping the two apart is what lets the client predict
 * the same wear the server will later confirm, without either of them being the one
 * that decides.
 */
export interface WearStress {
  /** Fraction of the engine's derate band it is currently sitting in, `0..1`. */
  engineHeatStress: number;
  /** The same for the brakes and their fade band. */
  brakeHeatStress: number;
  /** Energy dumped into the clutch this tick, joules. */
  clutchSlipEnergyJ: number;
  /** Distance the tyres scrubbed rather than rolled this tick, metres. */
  tyreScrubM: number;
  /** How far past the redline the engine was held, rpm. `0` when behaved. */
  overRevRpm: number;
}

/** No stress at all. What a parked car produces. */
export const NO_WEAR_STRESS: Readonly<WearStress> = Object.freeze({
  engineHeatStress: 0,
  brakeHeatStress: 0,
  clutchSlipEnergyJ: 0,
  tyreScrubM: 0,
  overRevRpm: 0,
});

/**
 * How much damage a full second of maximum stress does to each subsystem.
 *
 * Small on purpose. Wear is meant to be something a player notices across an evening
 * and pays to fix, not a resource bar that empties during one race — the design asks
 * for maintenance, not attrition. Scaled by the vehicle's own toughness at the call
 * site, so a race-prepared car genuinely lasts longer.
 */
const WEAR_PER_SECOND = Object.freeze({
  engineHeat: 0.004,
  brakeHeat: 0.006,
  clutchSlip: 1.2e-7,
  tyreScrub: 4.5e-5,
  overRev: 2.4e-6,
});

/**
 * Advance long-term wear by one tick.
 *
 * Pure, and returns a whole new `VehicleDamage` rather than mutating: the client runs
 * it as a prediction that a server correction may later overwrite, and a function that
 * edited its input in place would corrupt the very history reconciliation replays from.
 */
export function accumulateWear(
  damage: VehicleDamage,
  stress: WearStress,
  structuralToughness: number,
  deltaSeconds: number,
): VehicleDamage {
  const resilience = structuralToughness > 0 ? 1 / structuralToughness : 1;
  const addRate = (current: number, perSecond: number): number =>
    clamp01(current + perSecond * resilience * deltaSeconds);
  // `clutchSlipEnergyJ` and `tyreScrubM` are already integrated across the tick in `step.ts`,
  // so multiplying them by `deltaSeconds` again would make wear scale with dt^2.
  const addIntegral = (current: number, amount: number): number =>
    clamp01(current + amount * resilience);

  return {
    ...damage,
    engine: addRate(
      damage.engine,
      stress.engineHeatStress * WEAR_PER_SECOND.engineHeat +
        stress.overRevRpm * WEAR_PER_SECOND.overRev,
    ),
    transmission: addIntegral(
      damage.transmission,
      stress.clutchSlipEnergyJ * WEAR_PER_SECOND.clutchSlip,
    ),
    brakes: addRate(damage.brakes, stress.brakeHeatStress * WEAR_PER_SECOND.brakeHeat),
    tyres: addIntegral(damage.tyres, stress.tyreScrubM * WEAR_PER_SECOND.tyreScrub),
  };
}

/**
 * Damage from one impact.
 *
 * A collision hurts the systems that were in the way of it, and hurts all of them a
 * little. Which systems get the worst of it is not modelled from the impact direction
 * — a side view gives one axis to work with and pretending to know that a hit was on
 * the offside front would be inventing detail the geometry cannot support. What *is*
 * modelled is that a hard hit is worse than a nudge and that a tough car shrugs off
 * both, which is the part a player can actually perceive.
 */
export function accumulateImpactDamage(
  damage: VehicleDamage,
  impact: ImpactReport,
  structuralToughness: number,
): VehicleDamage {
  const resilience = structuralToughness > 0 ? 1 / structuralToughness : 1;
  const severity = clamp01(impact.severity) * resilience;
  if (severity <= 0) return damage;

  const add = (current: number, share: number): number => clamp01(current + severity * share);

  return {
    cosmetic: clamp01(damage.cosmetic + severity * 0.8),
    engine: add(damage.engine, 0.35),
    transmission: add(damage.transmission, 0.12),
    brakes: add(damage.brakes, 0.1),
    suspension: add(damage.suspension, 0.4),
    tyres: add(damage.tyres, 0.15),
    /*
     * A hard enough hit takes a lamp out. The threshold is deliberately high: a car
     * that lost a headlight every time it brushed a kerb would spend the whole game
     * with none, and the broken-light state is meant to read as "that was a real
     * crash".
     */
    brokenLights:
      severity > 0.45 && !damage.brokenLights.includes('headlight')
        ? [...damage.brokenLights, 'headlight']
        : damage.brokenLights,
  };
}

/**
 * Undo damage, as a repair kit or a garage bill does.
 *
 * `strength` is how much of each mechanical subsystem is put right, `0..1`. Cosmetic
 * damage and broken lights are only cleared by a full repair, because a roadside kit
 * fixes what stops the car, not what it looks like.
 */
export function repairDamage(damage: VehicleDamage, strength: number): VehicleDamage {
  const amount = clamp01(strength);
  const heal = (current: number): number => Math.max(0, current - amount);
  const full = amount >= 1;

  return {
    cosmetic: full ? 0 : damage.cosmetic,
    engine: heal(damage.engine),
    transmission: heal(damage.transmission),
    brakes: heal(damage.brakes),
    suspension: heal(damage.suspension),
    tyres: heal(damage.tyres),
    brokenLights: full ? [] : damage.brokenLights,
  };
}
