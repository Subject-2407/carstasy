import { describe, expect, it } from 'vitest';
import { ambientLuma, emissiveGlowAlphaFor, roadLightAlphaFor } from '../src/world/ambient-light.js';

describe('ambient-light curves', () => {
  it('computes luma and ramps roadLightAlphaFor smoothly from midday to night', () => {
    const noon = 0xffffff;
    const dusk = 0x997766;
    const midnight = 0x1e2640;

    expect(ambientLuma(noon)).toBeCloseTo(1, 5);
    expect(roadLightAlphaFor(noon)).toBeLessThan(0.1);
    expect(roadLightAlphaFor(dusk)).toBeGreaterThan(roadLightAlphaFor(noon));
    expect(roadLightAlphaFor(midnight)).toBeGreaterThan(0.95);
    expect(emissiveGlowAlphaFor(midnight)).toBe(1);
  });
});
