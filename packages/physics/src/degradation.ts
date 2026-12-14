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

import { Facing, PART_SLOTS, PartSlot } from '@carstasy/shared-types';
import type {
  EnginePlacement,
  FittedParts,
  FittedPartStates,
  PartImpactZone,
  PartState,
  VehicleDamage,
  VehicleModel,
} from '@carstasy/shared-types';
import { getPartSlotInfo, resolvePartSideDamage } from '@carstasy/game-data';
import { clamp01 } from '@carstasy/utilities';
import { ImpactSide } from './collision.js';
import type { ImpactReport } from './collision.js';
import { ENGINE_DEAD_CONDITION_THRESHOLD, deterministicSimRoll } from './engine.js';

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
    damage.cosmetic,
    damage.engine,
    damage.transmission,
    damage.brakes,
    damage.suspension,
    damage.tyres,
  );
  if (worst <= 0) return model;

  const suspSevere = clamp01((damage.suspension - 0.45) / 0.55);
  const tyreSevere = clamp01((damage.tyres - 0.45) / 0.55);
  const handlingInstability = clamp01(
    Math.max(suspSevere, tyreSevere) * 0.75 + Math.min(suspSevere, tyreSevere) * 0.25,
  );
  // Brake torque drops progressively to 40% at 65% damage, then collapses to 12% when failed.
  const brakeTorqueScale =
    derate(damage.brakes, 0.4) - clamp01((damage.brakes - 0.65) / 0.35) * 0.28;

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
      condition: clamp01(1 - damage.engine),
    },
    transmission: {
      ...model.transmission,
      /*
       * A slipping clutch is the signature transmission failure and the one the manual
       * mechanic notices first: capacity falls progressively to 40% at 65% damage and
       * collapses to 14% when malfunctioned, so throttle flares RPM with almost no drive.
       */
      clutchTorqueCapacityNm:
        model.transmission.clutchTorqueCapacityNm *
        (derate(damage.transmission, 0.4) - clamp01((damage.transmission - 0.65) / 0.35) * 0.26),
      drivetrainEfficiency:
        model.transmission.drivetrainEfficiency * derate(damage.transmission, 0.65),
      clutchEngagementSeconds:
        model.transmission.clutchEngagementSeconds * inflate(damage.transmission, 2.0),
      condition: clamp01(1 - damage.transmission),
    },
    induction:
      model.induction.peakBoostBar > 0 && damage.engine > 0
        ? {
            ...model.induction,
            // Boost leaks and worn bearings cut peak boost and slow spool-up.
            peakBoostBar: model.induction.peakBoostBar * derate(damage.engine, 0.35),
            peakTorqueScale:
              1 + (model.induction.peakTorqueScale - 1) * derate(damage.engine, 0.35),
            spoolSeconds: model.induction.spoolSeconds * inflate(damage.engine, 1.8),
          }
        : model.induction,
    tyres: {
      ...model.tyres,
      /*
       * Suspension damage shows up here rather than in a handling number of its own. A
       * damper that has stopped controlling the wheel lets it skip, and a wheel that is
       * skipping is not gripping — which is both physically right and, because the
       * ratings are derived from grip, automatically drops the car's handling figure
       * without a second penalty being applied anywhere.
       *
       * Tyre wear drops progressively down to 55% at balding/corded, then falls sharply
       * to 32% when blown so a completely ruined tyre slips even under light throttle.
       */
      peakFrictionCoefficient:
        model.tyres.peakFrictionCoefficient *
        (derate(damage.tyres, 0.55) - clamp01((damage.tyres - 0.65) / 0.35) * 0.23) *
        derate(damage.suspension, 0.8),
      peakSlipRatio: model.tyres.peakSlipRatio * derate(damage.tyres, 0.72),
      rollingResistanceCoefficient:
        model.tyres.rollingResistanceCoefficient * inflate(damage.tyres, 1.7),
      // Worn rubber lets go with far less warning than new rubber.
      postPeakFalloffSharpness:
        model.tyres.postPeakFalloffSharpness * inflate(damage.tyres, 1.8),
      wear: clamp01(damage.tyres),
    },
    chassis: {
      ...model.chassis,
      maxBrakeTorqueNm: model.chassis.maxBrakeTorqueNm * brakeTorqueScale,
      handbrakeTorqueNm:
        model.chassis.handbrakeTorqueNm *
        (derate(damage.brakes, 0.5) - clamp01((damage.brakes - 0.65) / 0.35) * 0.3),
      // Smashed bodywork disrupts airflow: higher drag and lost wing/splitter downforce.
      dragAreaM2: model.chassis.dragAreaM2 * inflate(damage.cosmetic, 1.35),
      liftCoefficient: model.chassis.liftCoefficient * derate(damage.cosmetic, 0.35),
      handlingInstability,
    },
    ratings: {
      ...model.ratings,
      // Damaged suspension, tyres, and brakes genuinely degrade handling and braking ratings.
      handling: Math.round(
        model.ratings.handling * derate(damage.tyres, 0.55) * derate(damage.suspension, 0.6),
      ),
      braking: Math.round(
        model.ratings.braking * brakeTorqueScale * derate(damage.tyres, 0.55),
      ),
    },
    thermal: {
      ...model.thermal,
      // A blocked radiator and a tired engine are the same story from two ends.
      engineCoolingKwPerK: model.thermal.engineCoolingKwPerK * derate(damage.engine, 0.6),
      engineCoolingRamKwPerKPerMs:
        model.thermal.engineCoolingRamKwPerKPerMs * derate(damage.engine, 0.6),
      brakeCoolingKwPerK: model.thermal.brakeCoolingKwPerK * derate(damage.brakes, 0.65),
      // Worn/glazed pads overheat and fade at much lower rotor temperatures.
      brakeFadeStartC: model.thermal.brakeFadeStartC * derate(damage.brakes, 0.65),
      brakeFadeFullC: model.thermal.brakeFadeFullC * derate(damage.brakes, 0.65),
    },
    energy: {
      ...model.energy,
      // It burns more to make less, which is what "running rough" costs.
      peakEfficiency: model.energy.peakEfficiency * derate(damage.engine, 0.7),
      lightLoadEfficiency: model.energy.lightLoadEfficiency * derate(damage.engine, 0.7),
    },
    carstasy: {
      ...model.carstasy,
      // A worn synchro will not reward a shift it can no longer make cleanly.
      rpmToleranceFraction:
        model.carstasy.rpmToleranceFraction * derate(damage.transmission, 0.55),
    },
    ...(model.electronics !== undefined
      ? {
          electronics: {
            // Destroyed brakes or collapsed suspension knock out ABS wheel-speed modulation.
            abs: model.electronics.abs && damage.brakes < 0.7 && damage.suspension < 0.85,
            // Blown tyres, collapsed suspension, or critical engine damage disable TCS.
            tractionControl:
              model.electronics.tractionControl &&
              damage.tyres < 0.8 &&
              damage.suspension < 0.85 &&
              damage.engine < 0.85,
          },
        }
      : {}),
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
  /**
   * How far past the hard mechanical ceiling (`engine.maxRpm`) the driveline forced the
   * crank during a money-shift, rpm. Zero during normal rev-limiter bounces.
   */
  severeOverRevRpm?: number;
  /** True on a tick where a gear change crunched without disengaging the clutch. */
  gearCrunched?: boolean;
}

/** No stress at all. What a parked car produces. */
export const NO_WEAR_STRESS: Readonly<WearStress> = Object.freeze({
  engineHeatStress: 0,
  brakeHeatStress: 0,
  clutchSlipEnergyJ: 0,
  tyreScrubM: 0,
  overRevRpm: 0,
  gearCrunched: false,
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
  /** Steep mechanical over-rev rate (past `maxRpm` on a money-shift): ~45% dmg per 1000 rpm·s. */
  severeOverRev: 4.5e-4,
  /** Direct discrete dog-ring/synchro wear from one clutchless gear crunch. */
  gearCrunch: 0.015,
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
        stress.overRevRpm * WEAR_PER_SECOND.overRev +
        (stress.severeOverRevRpm ?? 0) * WEAR_PER_SECOND.severeOverRev,
    ),
    transmission: addIntegral(
      damage.transmission,
      stress.clutchSlipEnergyJ * WEAR_PER_SECOND.clutchSlip +
        (stress.gearCrunched === true ? WEAR_PER_SECOND.gearCrunch : 0),
    ),
    brakes: addRate(damage.brakes, stress.brakeHeatStress * WEAR_PER_SECOND.brakeHeat),
    tyres: addIntegral(damage.tyres, stress.tyreScrubM * WEAR_PER_SECOND.tyreScrub),
  };
}

/**
 * Route one tick of measured stress directly onto the specific fitted parts that absorbed it.
 *
 * - Overheating & over-revving wear the `engine` block (and heavy over-revving also adds
 *   secondary wear to `engine_internals`).
 * - Clutch slip wears the `clutch` plate; clutchless gear crunches wear the `gearbox`.
 * - Brake fade heat wears `brakes`; tyre scrub wears `tyre`.
 *
 * Pure & fast-path zero-allocation when no wear occurred this tick.
 */
export function accumulatePartWear(
  fitted: FittedParts,
  partStates: FittedPartStates,
  stress: WearStress,
  structuralToughness: number,
  deltaSeconds: number,
): FittedPartStates {
  const resilience = structuralToughness > 0 ? 1 / structuralToughness : 1;
  const severeOverRev = stress.severeOverRevRpm ?? 0;
  const engineDelta =
    (stress.engineHeatStress * WEAR_PER_SECOND.engineHeat +
      stress.overRevRpm * WEAR_PER_SECOND.overRev +
      severeOverRev * WEAR_PER_SECOND.severeOverRev) *
    resilience *
    deltaSeconds;
  const internalsDelta =
    (stress.overRevRpm * WEAR_PER_SECOND.overRev * 0.45 +
      severeOverRev * WEAR_PER_SECOND.severeOverRev * 1.4) *
    resilience *
    deltaSeconds;
  const clutchDelta = stress.clutchSlipEnergyJ * WEAR_PER_SECOND.clutchSlip * resilience;
  const gearboxDelta =
    stress.gearCrunched === true ? WEAR_PER_SECOND.gearCrunch * resilience : 0;
  const brakesDelta = stress.brakeHeatStress * WEAR_PER_SECOND.brakeHeat * resilience * deltaSeconds;
  const tyresDelta = stress.tyreScrubM * WEAR_PER_SECOND.tyreScrub * resilience;

  if (
    engineDelta <= 0 &&
    internalsDelta <= 0 &&
    clutchDelta <= 0 &&
    gearboxDelta <= 0 &&
    brakesDelta <= 0 &&
    tyresDelta <= 0
  ) {
    return partStates;
  }

  let next: Partial<Record<PartSlot, PartState>> | null = null;
  const apply = (slot: PartSlot, delta: number): void => {
    if (delta <= 0 || fitted[slot] === undefined) return;
    const prev = partStates[slot] ?? { damage: 0 };
    const updated = clamp01(prev.damage + delta);
    if (updated === prev.damage) return;
    if (next === null) next = { ...partStates };
    next[slot] = { ...prev, damage: updated };
  };

  apply(PartSlot.Engine, engineDelta);
  apply(PartSlot.EngineInternals, internalsDelta);
  apply(PartSlot.Clutch, clutchDelta);
  apply(PartSlot.Gearbox, gearboxDelta);
  apply(PartSlot.Brakes, brakesDelta);
  apply(PartSlot.Tyre, tyresDelta);

  return next === null ? partStates : Object.freeze(next);
}

/**
 * How strongly an impact on `side` (`front` | `rear` | `left` | `right`) reaches a part
 * in `zone`, `0..1`.
 *
 * - **Front/rear hits**: struck end absorbs `1.0`, opposite end `0`, middle absorbs
 *   progressive structural ripple above `0.25` severity, `'all'` absorbs `0.75`.
 * - **Side hits (`left` | `right`)**: middle flank parts (doors, windows, mirrors, side
 *   skirts, pillars, widebody, mid-engine) absorb `1.0`, front/rear corner panels absorb
 *   `0.35`, both-axle running gear (`'all'`) absorbs `0.65`, and front/rear engines
 *   absorb a reduced `0.22` unless the crash is severe.
 */
export function impactZoneExposure(
  zone: PartImpactZone,
  side: ImpactSide,
  severity: number,
  enginePlacement: EnginePlacement = 'front',
): number {
  const isSideHit = side === ImpactSide.Left || side === ImpactSide.Right;

  if (zone === 'all') return isSideHit ? 0.65 : 0.75;

  const resolved: 'front' | 'middle' | 'rear' =
    zone === 'engine'
      ? enginePlacement === 'rear'
        ? 'rear'
        : enginePlacement === 'mid'
          ? 'middle'
          : 'front'
      : zone;

  if (isSideHit) {
    if (resolved === 'middle') return 1;
    if (zone === 'engine') return 0.22;
    return 0.35;
  }

  if (resolved === side) return 1;
  if (resolved === 'middle') {
    const s = clamp01(severity);
    return s <= 0.25 ? 0 : clamp01((s - 0.25) / 0.75) * 0.45;
  }
  return 0;
}

/**
 * Route collision impact damage directly onto the currently fitted parts, weighted by
 * each slot's physical `impactZone` and the vehicle's `enginePlacement`.
 *
 * Driven strictly by `PART_SLOT_INFO` metadata (`damageSubsystem`, `impactZone`):
 * a front crash damages front bodywork, headlights, and a front-mounted engine while
 * sparing rear panels and taillights (and vice versa for a rear crash or rear-engine car).
 */
export function accumulatePartImpactDamage(
  fitted: FittedParts,
  partStates: FittedPartStates,
  impact: ImpactReport,
  structuralToughness: number,
  enginePlacement: EnginePlacement = 'front',
): FittedPartStates {
  const resilience = structuralToughness > 0 ? 1 / structuralToughness : 1;
  const severity = clamp01(impact.severity) * resilience;
  if (severity <= 0) return partStates;

  const next: Partial<Record<PartSlot, PartState>> = { ...partStates };

  for (const slot of PART_SLOTS) {
    if (fitted[slot] === undefined) continue;
    const info = getPartSlotInfo(slot);
    if (info.damageSubsystem === undefined) continue;
    const exposure =
      info.impactZone !== undefined
        ? impactZoneExposure(info.impactZone, impact.side, severity, enginePlacement)
        : 1;
    if (exposure <= 0) continue;

    const localSeverity = severity * exposure;
    const prev = partStates[slot] ?? { damage: 0 };
    let delta = 0;

    switch (info.damageSubsystem) {
      case 'engine':
        delta = slot === PartSlot.Engine ? localSeverity * 0.45 : 0;
        break;
      case 'transmission':
        delta = slot === PartSlot.Gearbox ? localSeverity * 0.18 : 0;
        break;
      case 'brakes':
        delta = localSeverity * 0.12;
        break;
      case 'suspension':
        delta = localSeverity * 0.42;
        break;
      case 'tyres':
        delta = localSeverity * 0.16;
        break;
      case 'cosmetic':
        delta = localSeverity * 0.9;
        break;
      case 'headlight':
      case 'taillight':
        delta = localSeverity > 0.1 ? localSeverity * 1.15 : 0;
        break;
    }

    if (delta > 0) {
      if (info.bilateral === true) {
        const sides = resolvePartSideDamage(prev);
        let left = sides.left;
        let right = sides.right;
        if (impact.side === ImpactSide.Left) {
          left = clamp01(left + delta);
        } else if (impact.side === ImpactSide.Right) {
          right = clamp01(right + delta);
        } else {
          left = clamp01(left + delta);
          right = clamp01(right + delta);
        }
        next[slot] = {
          ...prev,
          damage: clamp01((left + right) / 2),
          sideDamage: { left, right },
        };
      } else {
        next[slot] = { ...prev, damage: clamp01(prev.damage + delta) };
      }
    }
  }

  return Object.freeze(next);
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

const OVERALL_HEALTH_WEIGHTS = Object.freeze({
  engine: 0.3,
  transmission: 0.18,
  brakes: 0.16,
  suspension: 0.14,
  tyres: 0.12,
  cosmetic: 0.1,
});

/**
 * Overall vehicle health, `0..1` (`1` = pristine, `0` = completely wrecked).
 *
 * Weighted across mechanical subsystems (engine highest) plus body/cosmetic condition
 * so every form of wear or crash damage reflects on a single glanceable gauge.
 */
export function overallVehicleHealth(damage: VehicleDamage): number {
  const weightedDamage =
    clamp01(damage.engine) * OVERALL_HEALTH_WEIGHTS.engine +
    clamp01(damage.transmission) * OVERALL_HEALTH_WEIGHTS.transmission +
    clamp01(damage.brakes) * OVERALL_HEALTH_WEIGHTS.brakes +
    clamp01(damage.suspension) * OVERALL_HEALTH_WEIGHTS.suspension +
    clamp01(damage.tyres) * OVERALL_HEALTH_WEIGHTS.tyres +
    clamp01(damage.cosmetic) * OVERALL_HEALTH_WEIGHTS.cosmetic;
  return clamp01(1 - weightedDamage);
}

/**
 * Whether a collision impact stalls/kills a running engine.
 *
 * Pure and deterministic so client prediction and server authority agree. Front hits
 * shock the engine bay harder than rear hits; pushing engine damage to total malfunction
 * (`>= 1 - ENGINE_DEAD_CONDITION_THRESHOLD`) always kills the engine immediately.
 */
export function shouldImpactStallEngine(
  impact: ImpactReport,
  engineDamage: number,
  engineRunning: boolean,
  tick: number,
  enginePlacement: EnginePlacement = 'front',
): boolean {
  if (!engineRunning) return false;
  const dmg = clamp01(engineDamage);
  if (dmg >= 1 - ENGINE_DEAD_CONDITION_THRESHOLD) return true;

  const isSideHit = impact.side === ImpactSide.Left || impact.side === ImpactSide.Right;
  const sideWeight = isSideHit
    ? enginePlacement === 'mid'
      ? 0.95
      : 0.55
    : enginePlacement === 'mid'
      ? 0.9
      : enginePlacement === impact.side
        ? 1.25
        : 0.65;
  const shock = clamp01(impact.severity) * sideWeight;

  // Severe crash, or a noticeable impact on an already heavily damaged engine.
  if (shock >= 0.65) return true;
  if (dmg >= 0.65 && shock >= 0.25) return true;
  if (dmg >= 0.85 && shock >= 0.1) return true;

  if (dmg < 0.35 || shock < 0.08) return false;
  const chance = clamp01((dmg - 0.3) * 0.85 + shock * 0.75);
  const mix = Math.round(impact.severity * 1000) ^ Math.round(dmg * 1000);
  return deterministicSimRoll(tick, 0x494d5054, mix) < chance;
}

/** Minimum longitudinal speed (m/s) before scraping along a curb causes friction wear. */
export const CURB_GRIND_MIN_SPEED_MS = 2.0;

/**
 * Pure, deterministic per-tick curb-friction grind calculation when a moving vehicle is
 * pressed against the top (`-1`) or bottom (`+1`) road curb.
 *
 * Returns a gentle per-tick `ImpactReport` targeted strictly at the curb-facing flank
 * (`ImpactSide.Left` or `ImpactSide.Right`) plus concrete-scrape deceleration `dragDecelMs2`,
 * or `null` when the car is too slow or not being pressed into the curb.
 */
export function computeCurbGrindImpact(params: {
  velocityMs: number;
  facing: Facing;
  /** `-1` for far/top curb (`-lateralM`), `+1` for near/bottom curb (`+lateralM`). */
  curbDirection: -1 | 1;
  /** Relative pushing pressure into the curb (`~0.5` self-steer rub, `1..2.5` pinned by another car). */
  pushForceFactor: number;
  deltaSeconds: number;
}): { impact: ImpactReport; dragDecelMs2: number } | null {
  const absSpeed = Math.abs(params.velocityMs);
  if (absSpeed < CURB_GRIND_MIN_SPEED_MS || params.pushForceFactor <= 0 || params.deltaSeconds <= 0) {
    return null;
  }
  const speedNorm = clamp01((absSpeed - CURB_GRIND_MIN_SPEED_MS) / 36);
  const pressure = Math.min(2.5, Math.max(0.35, params.pushForceFactor));
  // Gradual wear: ~10-15%/s at moderate speed, up to ~40%/s when pinned hard at highway speed.
  const severity = clamp01(speedNorm * pressure * 0.24 * params.deltaSeconds);
  if (severity <= 0) return null;

  const side: ImpactSide =
    params.curbDirection * params.facing > 0 ? ImpactSide.Right : ImpactSide.Left;

  return {
    impact: {
      closingSpeedMs: absSpeed,
      severity,
      side,
      spinTurns: 0,
    },
    dragDecelMs2: 1.2 + speedNorm * pressure * 3.0,
  };
}
