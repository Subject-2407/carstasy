/**
 * Surface properties.
 *
 * One table, read by the grip model, the tyre audio selector and the VFX system, so
 * all three agree about what the car is driving on. Weather never edits these values
 * directly — it changes which surface is *effective* and supplies an additional
 * multiplier through `RegionState.surface`.
 */

import { SurfaceType } from '@carstasy/shared-types';
import type { TyreCompound } from '@carstasy/shared-types';

export interface SurfaceProperties {
  type: SurfaceType;
  displayName: string;
  /**
   * Multiplier on the tyre's peak friction coefficient. Asphalt is the `1.0`
   * reference; everything else is a fraction of it.
   */
  gripMultiplier: number;
  /**
   * Extra multiplier on drive torque reaching the road, on top of the grip limit.
   * Loose surfaces waste energy digging in rather than simply sliding, which is why
   * this is separate from grip.
   */
  accelerationMultiplier: number;
  /** Multiplier on rolling resistance. Loose and soft surfaces drag the car down. */
  rollingResistanceMultiplier: number;
  /**
   * Fraction of peak grip retained once the tyre is fully sliding. Low values make a
   * surface unforgiving: once ice lets go, there is very little left to recover with.
   */
  slidingGripRatio: number;
  /** Tyre audio layer id suffix. */
  audioTag: string;
  /** Particle VFX emitted under wheelspin or sliding. */
  particleTag: string;
}

/**
 * Grip values follow the specification tier language: asphalt High, wet asphalt Medium, dirt
 * Medium-low, grass Low, mud and ice Very low.
 */
export const SURFACE_PROPERTIES: Readonly<Record<SurfaceType, SurfaceProperties>> = Object.freeze({
  asphalt: {
    type: SurfaceType.Asphalt,
    displayName: 'Asphalt',
    gripMultiplier: 1.0,
    accelerationMultiplier: 1.0,
    rollingResistanceMultiplier: 1.0,
    slidingGripRatio: 0.75,
    audioTag: 'tyre_asphalt',
    particleTag: 'smoke',
  },
  wet_asphalt: {
    type: SurfaceType.WetAsphalt,
    displayName: 'Wet asphalt',
    gripMultiplier: 0.68,
    accelerationMultiplier: 0.85,
    rollingResistanceMultiplier: 1.05,
    slidingGripRatio: 0.6,
    audioTag: 'tyre_wet',
    particleTag: 'spray',
  },
  dirt: {
    type: SurfaceType.Dirt,
    displayName: 'Dirt',
    gripMultiplier: 0.55,
    accelerationMultiplier: 0.7,
    rollingResistanceMultiplier: 1.6,
    slidingGripRatio: 0.7,
    audioTag: 'tyre_dirt',
    particleTag: 'dust',
  },
  grass: {
    type: SurfaceType.Grass,
    displayName: 'Grass',
    gripMultiplier: 0.42,
    accelerationMultiplier: 0.55,
    rollingResistanceMultiplier: 2.2,
    slidingGripRatio: 0.65,
    audioTag: 'tyre_grass',
    particleTag: 'grass',
  },
  mud: {
    type: SurfaceType.Mud,
    displayName: 'Mud',
    gripMultiplier: 0.32,
    accelerationMultiplier: 0.4,
    rollingResistanceMultiplier: 3.2,
    slidingGripRatio: 0.55,
    audioTag: 'tyre_mud',
    particleTag: 'mud',
  },
  ice: {
    type: SurfaceType.Ice,
    displayName: 'Ice',
    gripMultiplier: 0.12,
    accelerationMultiplier: 0.25,
    rollingResistanceMultiplier: 0.85,
    slidingGripRatio: 0.4,
    audioTag: 'tyre_ice',
    particleTag: 'ice',
  },
});

export function getSurfaceProperties(surface: SurfaceType): SurfaceProperties {
  return SURFACE_PROPERTIES[surface];
}

/**
 * The surface a base surface becomes under the current conditions.
 *
 * Only asphalt is conditioned for now: rain makes it wet, freezing precipitation
 * makes it ice. Natural surfaces already carry their own low grip and would be
 * double-penalised. Called by the region state builder, never by the physics sim —
 * physics reads the already-resolved `effectiveSurface`.
 */
export function resolveEffectiveSurface(
  baseSurface: SurfaceType,
  wetness: number,
  iceCoverage: number,
): SurfaceType {
  if (baseSurface !== SurfaceType.Asphalt) return baseSurface;
  if (iceCoverage > 0.4) return SurfaceType.Ice;
  if (wetness > 0.15) return SurfaceType.WetAsphalt;
  return SurfaceType.Asphalt;
}

/**
 * Compound-by-surface grip affinity relative to a baseline road tyre (`1.0`).
 *
 * Dry asphalt is always `1.0` because each tyre's `peakFrictionCoefficient` already
 * expresses its dry grip. Non-dry surfaces diverge strongly by tread pattern: slicks
 * hydroplane on standing water and skate over loose ground, wet tyres evacuate water,
 * and blocky off-road tyres bite into dirt, grass and mud.
 */
const COMPOUND_SURFACE_GRIP: Readonly<Record<TyreCompound, Readonly<Record<SurfaceType, number>>>> =
  Object.freeze({
    economy: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 1.0,
      dirt: 1.0,
      grass: 1.0,
      mud: 1.0,
      ice: 1.0,
    }),
    street: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 1.0,
      dirt: 0.95,
      grass: 0.92,
      mud: 0.9,
      ice: 0.95,
    }),
    sport: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 0.9,
      dirt: 0.8,
      grass: 0.78,
      mud: 0.7,
      ice: 0.82,
    }),
    semi_slick: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 0.68,
      dirt: 0.68,
      grass: 0.65,
      mud: 0.55,
      ice: 0.7,
    }),
    racing_slick: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 0.42,
      dirt: 0.52,
      grass: 0.48,
      mud: 0.38,
      ice: 0.55,
    }),
    wet: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 1.24,
      dirt: 0.95,
      grass: 0.9,
      mud: 0.88,
      ice: 1.05,
    }),
    drift: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 0.92,
      dirt: 0.88,
      grass: 0.85,
      mud: 0.8,
      ice: 0.9,
    }),
    off_road: Object.freeze({
      asphalt: 1.0,
      wet_asphalt: 1.02,
      dirt: 1.48,
      grass: 1.45,
      mud: 1.68,
      ice: 1.18,
    }),
  });

/** Surface grip multiplier for a tyre compound (`1.0` when unspecified). */
export function compoundSurfaceGripMultiplier(
  compound: TyreCompound | undefined,
  surface: SurfaceType,
): number {
  if (compound === undefined) return 1;
  return COMPOUND_SURFACE_GRIP[compound]?.[surface] ?? 1;
}
