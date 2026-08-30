import { describe, expect, it } from 'vitest';
import { spritePathFor } from '../src/world/region-source.js';

describe('spritePathFor', () => {
  it('resolves a non-vehicle asset id without a brand', () => {
    expect(spritePathFor('road_asphalt_lane_01')).toBe('/roads/asphalt/lane_01.png');
    expect(spritePathFor('avatar_body_base_idle_01')).toBe('/avatars/body/base_idle_01.png');
  });

  it('nests a vehicle sprite under its brand folder', () => {
    expect(spritePathFor('vehicle_sedan_001_body_right', 'meridian')).toBe(
      '/vehicles/meridian/vehicle_sedan_001/sprites/base/body_right.png',
    );
  });

  it('throws for a vehicle asset id with no brand supplied', () => {
    // A vehicle id does not carry its brand (the model id is already globally
    // unique), so the path cannot be resolved from the string alone.
    expect(() => spritePathFor('vehicle_sedan_001_body_right')).toThrow(/requires a brand id/);
  });
});
