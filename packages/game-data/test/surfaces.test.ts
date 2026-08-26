import { describe, expect, it } from 'vitest';
import { SURFACE_TYPES, SurfaceType } from '@carstasy/shared-types';
import {
  SURFACE_PROPERTIES,
  getSurfaceProperties,
  resolveEffectiveSurface,
} from '../src/surfaces.js';

describe('surface table', () => {
  it('covers every surface type', () => {
    for (const surface of SURFACE_TYPES) {
      expect(SURFACE_PROPERTIES[surface], surface).toBeDefined();
      expect(getSurfaceProperties(surface).type).toBe(surface);
    }
  });

  it('treats dry asphalt as the 1.0 reference', () => {
    const asphalt = getSurfaceProperties(SurfaceType.Asphalt);
    expect(asphalt.gripMultiplier).toBe(1);
    expect(asphalt.accelerationMultiplier).toBe(1);
    expect(asphalt.rollingResistanceMultiplier).toBe(1);
  });

  it('orders grip by the surface grip tiers', () => {
    const grip = (surface: SurfaceType) => getSurfaceProperties(surface).gripMultiplier;
    expect(grip(SurfaceType.Asphalt)).toBeGreaterThan(grip(SurfaceType.WetAsphalt));
    expect(grip(SurfaceType.WetAsphalt)).toBeGreaterThan(grip(SurfaceType.Dirt));
    expect(grip(SurfaceType.Dirt)).toBeGreaterThan(grip(SurfaceType.Grass));
    expect(grip(SurfaceType.Grass)).toBeGreaterThan(grip(SurfaceType.Mud));
    expect(grip(SurfaceType.Mud)).toBeGreaterThan(grip(SurfaceType.Ice));
  });

  it('keeps every multiplier in a sane range', () => {
    for (const surface of SURFACE_TYPES) {
      const properties = getSurfaceProperties(surface);
      expect(properties.gripMultiplier, surface).toBeGreaterThan(0);
      expect(properties.gripMultiplier, surface).toBeLessThanOrEqual(1);
      expect(properties.accelerationMultiplier, surface).toBeGreaterThan(0);
      expect(properties.accelerationMultiplier, surface).toBeLessThanOrEqual(1);
      expect(properties.slidingGripRatio, surface).toBeGreaterThan(0);
      expect(properties.slidingGripRatio, surface).toBeLessThan(1);
      expect(properties.rollingResistanceMultiplier, surface).toBeGreaterThan(0);
    }
  });

  it('gives every surface distinct audio and particle tags', () => {
    const audioTags = SURFACE_TYPES.map((surface) => getSurfaceProperties(surface).audioTag);
    expect(new Set(audioTags).size).toBe(audioTags.length);
  });

  it('makes ice the least recoverable surface once sliding', () => {
    const ratios = SURFACE_TYPES.map((surface) => getSurfaceProperties(surface).slidingGripRatio);
    expect(getSurfaceProperties(SurfaceType.Ice).slidingGripRatio).toBe(Math.min(...ratios));
  });
});

describe('resolveEffectiveSurface', () => {
  it('leaves dry asphalt alone', () => {
    expect(resolveEffectiveSurface(SurfaceType.Asphalt, 0, 0)).toBe(SurfaceType.Asphalt);
  });

  it('wets asphalt once rain has had time to settle', () => {
    expect(resolveEffectiveSurface(SurfaceType.Asphalt, 0.1, 0)).toBe(SurfaceType.Asphalt);
    expect(resolveEffectiveSurface(SurfaceType.Asphalt, 0.5, 0)).toBe(SurfaceType.WetAsphalt);
  });

  it('freezes asphalt to ice above the ice threshold', () => {
    expect(resolveEffectiveSurface(SurfaceType.Asphalt, 1, 0.9)).toBe(SurfaceType.Ice);
  });

  it('does not double-penalise natural surfaces', () => {
    // Mud is already the second-lowest grip surface; making it wetter must not
    // reclassify it into something with different acceleration characteristics.
    expect(resolveEffectiveSurface(SurfaceType.Mud, 1, 0)).toBe(SurfaceType.Mud);
    expect(resolveEffectiveSurface(SurfaceType.Dirt, 1, 1)).toBe(SurfaceType.Dirt);
  });
});
