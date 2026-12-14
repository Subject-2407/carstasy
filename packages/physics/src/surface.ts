/**
 * Surface and grip resolution (P1-T4).
 *
 * The sim reads an **already-resolved** environment: which surface is effectively
 * underneath, and what multiplier the weather has applied to it. It does not look at
 * the weather condition and decide for itself whether the road is wet.
 *
 * That is the architecture invariant, and the reason is concrete. If the grip model
 * derived wetness from rain intensity, and the tyre-audio selector derived it
 * independently, and the reflection pass derived it a third time, then a change to
 * one derivation silently desynchronises the three — the road would look wet, sound
 * dry and grip somewhere in between. One `RegionState`, computed once, avoids that by
 * construction.
 */

import type { SurfaceType, TyreSpec } from '@carstasy/shared-types';
import {
  REFERENCE_AIR_TEMPERATURE_C,
  compoundSurfaceGripMultiplier,
  getSurfaceProperties,
} from '@carstasy/game-data';
import { SINGLE_LANE_ENVIRONMENT } from './lane.js';
import type { LaneEnvironment } from './lane.js';

/**
 * The environment a vehicle is driving through, as the sim sees it.
 *
 * Every field is a resolved value taken from `RegionState`, never a raw weather
 * observation. Deliberately small: whatever the sim cannot see, it cannot disagree
 * about.
 */
export interface VehicleEnvironment {
  /** The effective surface, after weather has been applied by the region state. */
  surface: SurfaceType;
  /**
   * Additional grip multiplier from `RegionState.surface.gripMultiplier`.
   *
   * Separate from the surface type's own multiplier so that partial conditions are
   * expressible: a road that is only just damp is asphalt at `0.9`, rather than
   * having to snap to the wet-asphalt surface all at once.
   */
  gripMultiplier: number;
  /** Road gradient as rise over run. Positive climbs in `+x`. */
  slopeRatio: number;
  /**
   * The lane geometry around the vehicle, already resolved against the region.
   *
   * Same discipline as the surface above: the sim is handed the answer rather than
   * the network to work it out from. `laneUpY` and `laneDownY` are `null` for every
   * reason a change can be refused — no lane there, lanes not linked, category
   * barred, handling too low — and the sim neither knows nor needs to know which.
   *
   * Optional because a test strip has one lane and Phase 1 had no region at all.
   */
  lane?: LaneEnvironment;
  /**
   * Longitudinal extent of the drivable world, world metres — where a barrier or the
   * region's own edge stops the car. `undefined` when the road has no ends, which is
   * why the Phase 1 test strip and every existing fixture need not supply it.
   */
  roadBounds?: { minM: number; maxM: number };
  /**
   * Outside air temperature, °C, taken from the region's `WeatherState`.
   *
   * Resolved by the caller like everything else here. The sim never reads a weather
   * condition and decides how warm it is — that would give the thermal model, the grip
   * model and the audio layer three independent opinions about the same afternoon.
   *
   * Optional, and defaulting to the reference day the vehicle data is quoted at, so the
   * Phase 1 test strip and every existing fixture keep working unchanged.
   */
  ambientTemperatureC?: number;
  /**
   * Fraction of this vehicle's aerodynamic drag removed by sitting in another's wake,
   * `0..1`.
   *
   * Resolved by the caller because only the caller knows the other vehicles exist —
   * `slipstream.ts` has the functions for working it out. The sim reads a number and
   * never asks where it came from, which is what keeps one step replayable in isolation.
   */
  slipstreamFraction?: number;
}

/** A flat, dry test strip. The Phase 1 default. */
export const DRY_ASPHALT_ENVIRONMENT: Readonly<VehicleEnvironment> = Object.freeze({
  surface: 'asphalt',
  gripMultiplier: 1,
  slopeRatio: 0,
  lane: SINGLE_LANE_ENVIRONMENT,
  ambientTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
});

export interface ResolvedGrip {
  surface: SurfaceType;
  /** Tyre peak friction after the surface and the weather multiplier. */
  peakFrictionCoefficient: number;
  /** Fraction of peak retained in a full slide. A surface property. */
  slidingGripRatio: number;
  /**
   * Extra multiplier on drive torque reaching the road.
   *
   * Kept separate from grip because loose surfaces waste energy digging in rather
   * than simply sliding. Without it, dirt and ice would feel identical at the same
   * grip number, when in reality dirt bogs the car down and ice lets it spin freely.
   */
  accelerationMultiplier: number;
  rollingResistanceMultiplier: number;
  /** Tyre audio layer for this surface. */
  audioTag: string;
  /** Particle VFX emitted under wheelspin or sliding. */
  particleTag: string;
}

/**
 * Combine tyre construction with the surface underneath.
 *
 * The tyre supplies peak grip and how sharply it lets go; the surface scales that
 * peak and decides what a full slide retains.
 */
/**
 * Vehicle-side modifiers folded into grip at the moment it is resolved.
 *
 * They arrive here rather than being applied afterwards because
 * `peakFrictionCoefficient` is read by five separate things — the published state, the
 * tyre force, the traction limit, the turnaround authority and the lane-change rate —
 * and a multiplier applied at only some of them would mean the grip number the HUD
 * shows is not the grip the car has. One place, or they drift.
 */
export interface GripModifiers {
  /** Multiplier on peak grip. Tyre temperature (`thermal.ts`) is what supplies it. */
  gripScale?: number;
  /** Multiplier on how much grip survives a full slide. A locked differential helps. */
  slidingGripScale?: number;
}

/**
 * Extra grip penalty for bald/worn tread on wet, snowy, or loose surfaces (hydroplaning
 * and lost tread bite). Dry asphalt grip loss is already carried on `peakFrictionCoefficient`.
 */
export function treadWearSurfaceMultiplier(wear: number, surface: SurfaceType): number {
  const w = wear < 0 ? 0 : wear > 1 ? 1 : wear;
  if (w <= 0.12) return 1;
  const baldFrac = (w - 0.12) / 0.88;
  switch (surface) {
    case 'wet_asphalt':
    case 'mud':
      return 1 - baldFrac * 0.55;
    case 'grass':
      return 1 - baldFrac * 0.4;
    case 'dirt':
      return 1 - baldFrac * 0.28;
    case 'asphalt':
    case 'ice':
      return 1;
  }
}

export function resolveGrip(
  tyres: TyreSpec,
  environment: VehicleEnvironment,
  modifiers: GripModifiers = {},
): ResolvedGrip {
  const properties = getSurfaceProperties(environment.surface);
  const multiplier = environment.gripMultiplier < 0 ? 0 : environment.gripMultiplier;
  const gripScale = modifiers.gripScale ?? 1;
  const slidingScale = modifiers.slidingGripScale ?? 1;
  const compoundScale = compoundSurfaceGripMultiplier(tyres.compound, environment.surface);
  const treadScale = treadWearSurfaceMultiplier(tyres.wear ?? 0, environment.surface);

  return {
    surface: environment.surface,
    peakFrictionCoefficient:
      tyres.peakFrictionCoefficient *
      properties.gripMultiplier *
      compoundScale *
      treadScale *
      multiplier *
      gripScale,
    slidingGripRatio: Math.min(1, properties.slidingGripRatio * slidingScale),
    accelerationMultiplier: properties.accelerationMultiplier,
    rollingResistanceMultiplier: properties.rollingResistanceMultiplier,
    audioTag: properties.audioTag,
    particleTag: properties.particleTag,
  };
}

/**
 * Peak longitudinal force the driven axle can produce, newtons.
 *
 * The traction limit. Useful on its own for the debug HUD, which shows how close the
 * tyres are to letting go, and for the perfect-shift check, which refuses to reward a
 * shift made while the wheels are already past it.
 */
export function tractionLimitN(
  grip: ResolvedGrip,
  normalLoadN: number,
  /**
   * Fraction of that grip the driven axle can actually use, from the differential
   *.
   *
   * A parameter rather than folded into `ResolvedGrip`, because a differential does
   * nothing whatever for the *undriven* axle: rolling it into the resolved grip would
   * have quietly made an open diff worse at braking, which is not a thing that happens.
   */
  usableFraction = 1,
): number {
  return normalLoadN <= 0 ? 0 : grip.peakFrictionCoefficient * usableFraction * normalLoadN;
}

/**
 * Fraction of the available grip currently being used, `0..1+`.
 *
 * Above `1` the tyre is past its peak and sliding. Exposed because "how close am I to
 * the limit" is the single most useful number when tuning a car's feel, and it is not
 * obvious from either force or slip alone.
 */
export function gripUtilisation(tractionForceN: number, limitN: number): number {
  return limitN <= 0 ? 0 : Math.abs(tractionForceN) / limitN;
}
