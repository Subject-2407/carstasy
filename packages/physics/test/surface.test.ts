import { describe, expect, it } from 'vitest';
import { REFERENCE_AIR_TEMPERATURE_C } from '@carstasy/game-data';
import { SURFACE_TYPES, SurfaceType } from '@carstasy/shared-types';
import { VEHICLE_SEDAN_001, getSurfaceProperties } from '@carstasy/game-data';
import {
  DRY_ASPHALT_ENVIRONMENT,
  gripUtilisation,
  resolveGrip,
  tractionLimitN,
} from '../src/surface.js';
import { SINGLE_LANE_ENVIRONMENT } from '../src/lane.js';

const tyres = VEHICLE_SEDAN_001.tyres;
const on = (surface: SurfaceType, gripMultiplier = 1) =>
  resolveGrip(tyres, { surface, gripMultiplier, slopeRatio: 0 });

describe('resolveGrip', () => {
  it('multiplies tyre peak grip by the surface', () => {
    const dry = on(SurfaceType.Asphalt);
    expect(dry.peakFrictionCoefficient).toBeCloseTo(tyres.peakFrictionCoefficient, 9);

    const wet = on(SurfaceType.WetAsphalt);
    expect(wet.peakFrictionCoefficient).toBeCloseTo(
      tyres.peakFrictionCoefficient * getSurfaceProperties(SurfaceType.WetAsphalt).gripMultiplier,
      9,
    );
  });

  it('applies the region-state multiplier on top of the surface', () => {
    /*
     * The two are separate so partial conditions are expressible: a road that is only
     * just damp is asphalt at 0.9 rather than having to snap to wet asphalt whole.
     */
    const damp = on(SurfaceType.Asphalt, 0.9);
    expect(damp.peakFrictionCoefficient).toBeCloseTo(tyres.peakFrictionCoefficient * 0.9, 9);
  });

  it('never reports negative grip from a bad multiplier', () => {
    expect(on(SurfaceType.Asphalt, -5).peakFrictionCoefficient).toBe(0);
  });

  it('orders every surface by grip, matching the specification tiers', () => {
    const grips = SURFACE_TYPES.map((surface) => on(surface).peakFrictionCoefficient);
    const sorted = [...grips].sort((a, b) => b - a);
    expect(grips).toEqual(sorted);
  });

  it('carries acceleration and rolling resistance separately from grip', () => {
    // Loose surfaces waste energy digging in rather than simply sliding; without a
    // separate multiplier dirt and ice would feel identical at the same grip number.
    const dirt = on(SurfaceType.Dirt);
    const ice = on(SurfaceType.Ice);
    expect(dirt.rollingResistanceMultiplier).toBeGreaterThan(ice.rollingResistanceMultiplier);
    expect(dirt.accelerationMultiplier).toBeGreaterThan(ice.accelerationMultiplier);
  });

  it('passes the audio and particle tags through for the systems that need them', () => {
    expect(on(SurfaceType.WetAsphalt).audioTag).toBe('tyre_wet');
    expect(on(SurfaceType.Ice).particleTag).toBe('ice');
  });

  it('reports the surface it was given, never one it inferred', () => {
    // Physics reads a resolved surface; it must not re-derive wetness from weather.
    for (const surface of SURFACE_TYPES) {
      expect(on(surface).surface).toBe(surface);
    }
  });
});

describe('DRY_ASPHALT_ENVIRONMENT', () => {
  it('is a flat, dry, single-lane test strip', () => {
    expect(DRY_ASPHALT_ENVIRONMENT).toEqual({
      surface: 'asphalt',
      gripMultiplier: 1,
      slopeRatio: 0,
      lane: SINGLE_LANE_ENVIRONMENT,
      // The reference day the vehicle data is quoted at, so the thermal model has an
      // ambient to work against without every fixture having to supply one.
      ambientTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
    });
  });

  it('is frozen, so a caller cannot mutate the shared default', () => {
    expect(Object.isFrozen(DRY_ASPHALT_ENVIRONMENT)).toBe(true);
  });
});

describe('tractionLimitN', () => {
  it('is grip times load', () => {
    const grip = on(SurfaceType.Asphalt);
    expect(tractionLimitN(grip, 9000)).toBeCloseTo(grip.peakFrictionCoefficient * 9000, 9);
  });

  it('is zero for an unloaded axle', () => {
    expect(tractionLimitN(on(SurfaceType.Asphalt), 0)).toBe(0);
    expect(tractionLimitN(on(SurfaceType.Asphalt), -100)).toBe(0);
  });

  it('collapses on ice', () => {
    expect(tractionLimitN(on(SurfaceType.Ice), 9000)).toBeLessThan(
      tractionLimitN(on(SurfaceType.Asphalt), 9000) * 0.2,
    );
  });
});

describe('gripUtilisation', () => {
  it('reports the fraction of available grip in use', () => {
    expect(gripUtilisation(5000, 10000)).toBeCloseTo(0.5, 9);
    expect(gripUtilisation(-5000, 10000)).toBeCloseTo(0.5, 9);
  });

  it('exceeds 1 when the tyre is past its peak and sliding', () => {
    expect(gripUtilisation(12000, 10000)).toBeGreaterThan(1);
  });

  it('is zero rather than infinite with no grip available', () => {
    expect(gripUtilisation(5000, 0)).toBe(0);
  });
});
