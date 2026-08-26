/**
 * Surface properties (SRS §15.1).
 *
 * One table, read by the grip model, the tyre audio selector and the VFX system, so
 * all three agree about what the car is driving on. Weather never edits these values
 * directly — it changes which surface is *effective* and supplies an additional
 * multiplier through `RegionState.surface` (CLAUDE.md invariant 6).
 */

import { SurfaceType } from '@carstasy/shared-types';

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
  /** Tyre audio layer id suffix (SRS §15.1 audio column). */
  audioTag: string;
  /** Particle VFX emitted under wheelspin or sliding. */
  particleTag: string;
}

/**
 * Grip values follow the SRS tier language: asphalt High, wet asphalt Medium, dirt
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
