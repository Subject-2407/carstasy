import { describe, expect, it } from 'vitest';
import { generateFill } from '../src/index.js';
import { areaWith, validArea } from './fixture.js';

const PROFILE = {
  id: 'test_profile',
  building: {
    styleWeights: { stucco: 0.5, brick: 0.2, office: 0.3 },
    heightM: { min: 6, max: 28 },
    frontageM: { min: 12, max: 34 },
    gapM: { min: 0, max: 6 },
  },
  props: {
    streetlightSpacingM: 32,
    vegetation: 'palm',
  },
};

describe('generateFill', () => {
  it('is deterministic: the same area, profile and seed produce identical output', () => {
    const area = validArea();
    const first = generateFill(area, PROFILE, 42);
    const second = generateFill(area, PROFILE, 42);
    expect(first).toEqual(second);
  });

  it('a different seed changes the generated buildings but never the authored ones', () => {
    const area = validArea();
    const a = generateFill(area, PROFILE, 1);
    const b = generateFill(area, PROFILE, 2);
    expect(a.buildings).not.toEqual(b.buildings);
    // Authored content is untouched by construction — the generator never sees it as
    // anything but a span to avoid, so the area's own `buildings` array is unaffected.
    expect(area.buildings.map((building) => building.id)).toEqual([
      'building_garage',
      'building_shop',
      'building_block',
    ]);
  });

  it('never produces a building with gameplay semantics', () => {
    const { buildings } = generateFill(validArea(), PROFILE, 7);
    expect(buildings.length).toBeGreaterThan(0);
    for (const building of buildings) {
      expect(building.kind).toBe('decorative');
      expect(building.entrance).toBeUndefined();
      expect(building.service).toBeUndefined();
    }
  });

  it('never overlaps an authored building', () => {
    const area = validArea();
    const { buildings } = generateFill(area, PROFILE, 7);
    for (const generated of buildings) {
      const genStart = generated.xM;
      const genEnd = generated.xM + generated.widthM;
      for (const authored of area.buildings) {
        const authStart = authored.xM;
        const authEnd = authored.xM + authored.widthM;
        const overlaps = genStart < authEnd && authStart < genEnd;
        expect(overlaps, `${generated.id} overlaps ${authored.id}`).toBe(false);
      }
    }
  });

  it('places generated facades within the area extent', () => {
    const area = validArea();
    const { buildings } = generateFill(area, PROFILE, 3);
    for (const building of buildings) {
      expect(building.xM).toBeGreaterThanOrEqual(0);
      expect(building.xM + building.widthM).toBeLessThanOrEqual(area.area.widthM);
    }
  });

  it('draws building heights and frontages from the profile ranges', () => {
    const { buildings } = generateFill(validArea(), PROFILE, 11);
    for (const building of buildings) {
      expect(building.heightM).toBeGreaterThanOrEqual(PROFILE.building.heightM.min);
      expect(building.heightM).toBeLessThanOrEqual(PROFILE.building.heightM.max);
      expect(building.widthM).toBeGreaterThanOrEqual(PROFILE.building.frontageM.min);
      expect(building.widthM).toBeLessThanOrEqual(PROFILE.building.frontageM.max);
      expect(Object.keys(PROFILE.building.styleWeights)).toContain(
        building.assetId.split('_')[1],
      );
    }
  });

  it('leaves no gap to fill when the area has no roads and never crashes', () => {
    const area = areaWith({ roads: [] });
    const { props } = generateFill(area, PROFILE, 1);
    // No road means no kerb line to place street furniture along.
    expect(props).toEqual([]);
  });

  it('scatters streetlights and vegetation along the kerb lines at the profile spacing', () => {
    const { props } = generateFill(validArea(), PROFILE, 1);
    const lights = props.filter((prop) => prop.kind === 'streetlight');
    const vegetation = props.filter((prop) => prop.kind === 'vegetation');
    expect(lights.length).toBeGreaterThan(0);
    expect(vegetation.length).toBeGreaterThan(0);
    for (const light of lights) expect(light.parallaxLayerId).toBe('gameplay');
    // Regularly spaced, one profile-spacing apart.
    const sorted = lights.map((light) => light.xM).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect((sorted[i] as number) - (sorted[i - 1] as number)).toBeCloseTo(
        PROFILE.props.streetlightSpacingM,
        6,
      );
    }
  });

  it('names generated prop assets after the area\'s own region and the profile vegetation style', () => {
    const { props } = generateFill(validArea(), PROFILE, 1);
    const vegetation = props.find((prop) => prop.kind === 'vegetation');
    expect(vegetation?.assetId).toMatch(/^env_testville_palm_0[12]$/);
  });

  it('scatters no decal when the profile declares none', () => {
    const { props } = generateFill(validArea(), PROFILE, 1);
    expect(props.some((prop) => prop.kind === 'decal')).toBe(false);
  });

  it('scatters a decal along the pavement when the profile declares one', () => {
    const withDecal = {
      ...PROFILE,
      props: { ...PROFILE.props, decal: { assetId: 'env_testville_star_01', spacingM: 20 } },
    };
    const { props } = generateFill(validArea(), withDecal, 1);
    const decals = props.filter((prop) => prop.kind === 'decal');
    expect(decals.length).toBeGreaterThan(0);
    for (const decal of decals) {
      expect(decal.assetId).toBe('env_testville_star_01');
      // Flat on the ground, not standing at a kerb line like a streetlight or a palm.
      expect(decal.yM).toBe(-3);
    }
    // Spaced by the profile, not coinciding with the streetlight rhythm.
    const sorted = decals.map((decal) => decal.xM).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect((sorted[i] as number) - (sorted[i - 1] as number)).toBeCloseTo(20, 6);
    }
  });
});
