/**
 * Surface and grip resolution (P1-T4).
 *
 * The sim reads an **already-resolved** environment: which surface is effectively
 * underneath, and what multiplier the weather has applied to it. It does not look at
 * the weather condition and decide for itself whether the road is wet.
 *
 * That is CLAUDE.md invariant 6, and the reason is concrete. If the grip model
 * derived wetness from rain intensity, and the tyre-audio selector derived it
 * independently, and the reflection pass derived it a third time, then a change to
 * one derivation silently desynchronises the three — the road would look wet, sound
 * dry and grip somewhere in between. One `RegionState`, computed once, avoids that by
 * construction.
 */

import type { SurfaceType, TyreSpec } from '@carstasy/shared-types';
import { getSurfaceProperties } from '@carstasy/game-data';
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
}

/** A flat, dry test strip. The Phase 1 default. */
export const DRY_ASPHALT_ENVIRONMENT: Readonly<VehicleEnvironment> = Object.freeze({
  surface: 'asphalt',
  gripMultiplier: 1,
  slopeRatio: 0,
  lane: SINGLE_LANE_ENVIRONMENT,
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
  /** Tyre audio layer for this surface (SRS §15.1). */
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
export function resolveGrip(tyres: TyreSpec, environment: VehicleEnvironment): ResolvedGrip {
  const properties = getSurfaceProperties(environment.surface);
  const multiplier = environment.gripMultiplier < 0 ? 0 : environment.gripMultiplier;

  return {
    surface: environment.surface,
    peakFrictionCoefficient:
      tyres.peakFrictionCoefficient * properties.gripMultiplier * multiplier,
    slidingGripRatio: properties.slidingGripRatio,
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
export function tractionLimitN(grip: ResolvedGrip, normalLoadN: number): number {
  return normalLoadN <= 0 ? 0 : grip.peakFrictionCoefficient * normalLoadN;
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
