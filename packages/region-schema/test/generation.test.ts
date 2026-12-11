import { describe, expect, it, beforeEach } from 'vitest';
import type { GenerationProfile, PropScatter } from '@carstasy/game-data';
import { CHUNK_WIDTH_M, propFootprintM } from '@carstasy/game-data';
import type { Building, Prop } from '../src/index.js';
import {
  chunkCountOf,
  clearGenerationCache,
  generateChunkFill,
  inClearance,
  intersectionClearance,
  propLines,
} from '../src/index.js';
import { areaWith, validArea } from './fixture.js';

/** One district covering everything: the shape a reusable profile has. */
const PROFILE: GenerationProfile = {
  id: 'test_profile',
  districts: [
    {
      id: 'only',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.5, brick: 0.2, office: 0.3 },
        heightM: { min: 6, max: 28 },
        frontageM: { min: 12, max: 34 },
        gapM: { min: 0, max: 6 },
      },
      props: [
        { kind: 'streetlight', assetIds: ['road_light_street_01'], line: 'far_kerb', spacingM: 32 },
        {
          kind: 'vegetation',
          assetIds: ['env_testville_palm_01', 'env_testville_palm_02'],
          line: 'near_kerb',
          spacingM: 32,
        },
      ],
    },
  ],
};

/** Two districts, so the boundary behaviour has something to be checked against. */
const DISTRICTED: GenerationProfile = {
  id: 'test_districted',
  districts: [
    {
      id: 'first',
      untilM: 200,
      building: {
        styleWeights: { stucco: 1 },
        heightM: { min: 5, max: 6 },
        frontageM: { min: 10, max: 12 },
        gapM: { min: 1, max: 2 },
      },
      surfaces: { laneAssetIds: ['road_asphalt_lane_01'], pavingAssetId: 'road_sidewalk_terrazzo_01' },
      props: [{ kind: 'decal', assetIds: ['env_testville_star_01'], line: 'far_walk', spacingM: 20 }],
    },
    {
      id: 'second',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { office: 1 },
        heightM: { min: 40, max: 44 },
        frontageM: { min: 8, max: 9 },
        gapM: { min: 0, max: 1 },
      },
      surfaces: { laneAssetIds: ['road_chipseal_lane_01'], pavingAssetId: 'road_sidewalk_dirt_01' },
      props: [{ kind: 'bench', assetIds: ['env_testville_bench_01'], line: 'near_walk', spacingM: 25 }],
    },
  ],
};

/**
 * Scatters that deliberately land on top of each other, so overlap resolution has
 * something to do.
 *
 * The lights sit at 10 m, 30 m, 50 m …; the bins at 2 m, 6 m, 10 m …, so every fifth
 * bin shares a position with a light exactly. The decals share those positions too and
 * must survive regardless, because a zero footprint means "may overlap".
 */
const CROWDED: GenerationProfile = {
  id: 'test_crowded',
  districts: [
    {
      id: 'crowded',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 1 },
        heightM: { min: 5, max: 6 },
        frontageM: { min: 10, max: 12 },
        gapM: { min: 1, max: 2 },
      },
      props: [
        {
          kind: 'streetlight',
          assetIds: ['road_light_street_01'],
          line: 'far_kerb',
          spacingM: 20,
          footprintM: 3,
          mirror: { line: 'near_kerb', chance: 0.7 },
        },
        {
          kind: 'bin',
          assetIds: ['env_testville_bin_01'],
          line: 'near_kerb',
          spacingM: 4,
          footprintM: 2,
        },
        {
          kind: 'decal',
          assetIds: ['env_testville_star_01'],
          line: 'near_kerb',
          spacingM: 4,
        },
      ],
    },
  ],
};

/** Every scatter of a profile, paired with the footprint its props take up. */
function scattersOf(profile: GenerationProfile): readonly PropScatter[] {
  return profile.districts.flatMap((district) => district.props);
}

/**
 * Every pair of props on one line that stand inside each other's footprint.
 *
 * Recomputed here from the profile rather than asked of the generator, so the test is
 * checking the outcome and not the implementation's own opinion of it.
 */
function overlappingPairs(profile: GenerationProfile, props: readonly Prop[]): string[] {
  const footprint = new Map<string, number>();
  for (const scatter of scattersOf(profile)) {
    for (const assetId of scatter.assetIds) {
      footprint.set(assetId, Math.max(footprint.get(assetId) ?? 0, propFootprintM(scatter)));
    }
  }

  const byLine = new Map<number, Prop[]>();
  for (const prop of props) {
    if ((footprint.get(prop.assetId) ?? 0) <= 0) continue;
    const line = byLine.get(prop.yM) ?? [];
    line.push(prop);
    byLine.set(prop.yM, line);
  }

  const clashes: string[] = [];
  for (const line of byLine.values()) {
    line.sort((a, b) => a.xM - b.xM);
    for (let i = 1; i < line.length; i++) {
      const left = line[i - 1] as Prop;
      const right = line[i] as Prop;
      const room =
        ((footprint.get(left.assetId) as number) + (footprint.get(right.assetId) as number)) / 2;
      if (right.xM - left.xM < room - 1e-9) {
        clashes.push(`${left.id}@${left.xM} / ${right.id}@${right.xM}`);
      }
    }
  }
  return clashes;
}

/** Every chunk of an area, flattened. The tests' stand-in for the old whole-area call. */
function sweep(
  area: ReturnType<typeof validArea>,
  profile: GenerationProfile,
): { buildings: Building[]; props: Prop[] } {
  const buildings: Building[] = [];
  const props: Prop[] = [];
  for (let index = 0; index < chunkCountOf(area); index++) {
    const fill = generateChunkFill(area, profile, index);
    props.push(...fill.props);
    // A building overlapping a seam is produced by both chunks, deliberately; the
    // streamer de-duplicates. A sweep has to as well or every count is inflated.
    for (const building of fill.buildings) {
      if (!buildings.some((seen) => seen.id === building.id)) buildings.push(building);
    }
  }
  return { buildings, props };
}

function seededArea(seed: number): ReturnType<typeof validArea> {
  const area = validArea();
  return { ...area, area: { ...area.area, generation: { ...area.area.generation, seed } } };
}

// The march memo is keyed by area, seed and profile, so it cannot leak between these
// cases — but clearing it keeps a failure honest about being reproducible from cold.
beforeEach(() => {
  clearGenerationCache();
});

describe('generateChunkFill', () => {
  it('is deterministic: the same area, profile and chunk produce identical output', () => {
    const area = seededArea(42);
    const first = generateChunkFill(area, PROFILE, 1);
    clearGenerationCache();
    const second = generateChunkFill(area, PROFILE, 1);
    expect(first).toEqual(second);
  });

  it('generates a chunk identically whether or not its neighbours were generated first', () => {
    /*
     * The property the whole per-chunk formulation rests on. A player who drives to
     * chunk 3 and a player who spawns there must see the same street, so a chunk's
     * content cannot depend on a running stream its neighbours advanced.
     */
    const area = seededArea(7);
    const cold = generateChunkFill(area, PROFILE, 3);

    clearGenerationCache();
    for (let index = 0; index < 3; index++) generateChunkFill(area, PROFILE, index);
    const warm = generateChunkFill(area, PROFILE, 3);

    expect(warm).toEqual(cold);
  });

  it('a different seed changes the generated buildings but never the authored ones', () => {
    const a = sweep(seededArea(1), PROFILE);
    const b = sweep(seededArea(2), PROFILE);
    expect(a.buildings).not.toEqual(b.buildings);
    // Authored content is untouched by construction — the generator never sees it as
    // anything but a span to avoid, so the area's own `buildings` array is unaffected.
    expect(validArea().buildings.map((building) => building.id)).toEqual([
      'building_garage',
      'building_shop',
      'building_block',
    ]);
  });

  it('never produces a building with gameplay semantics', () => {
    const { buildings } = sweep(seededArea(7), PROFILE);
    expect(buildings.length).toBeGreaterThan(0);
    for (const building of buildings) {
      expect(building.kind).toBe('decorative');
      expect(building.entrance).toBeUndefined();
      expect(building.service).toBeUndefined();
    }
  });

  it('never overlaps an authored building', () => {
    const area = seededArea(7);
    const { buildings } = sweep(area, PROFILE);
    for (const generated of buildings) {
      const genEnd = generated.xM + generated.widthM;
      for (const authored of area.buildings) {
        const authEnd = authored.xM + authored.widthM;
        const overlaps = generated.xM < authEnd && authored.xM < genEnd;
        expect(overlaps, `${generated.id} overlaps ${authored.id}`).toBe(false);
      }
    }
  });

  it('places generated facades within the area extent', () => {
    const area = seededArea(3);
    const { buildings } = sweep(area, PROFILE);
    for (const building of buildings) {
      expect(building.xM).toBeGreaterThanOrEqual(0);
      expect(building.xM + building.widthM).toBeLessThanOrEqual(area.area.widthM);
    }
  });

  it('draws building heights and frontages from the district ranges', () => {
    const district = PROFILE.districts[0]!;
    const { buildings } = sweep(seededArea(11), PROFILE);
    for (const building of buildings) {
      expect(building.heightM).toBeGreaterThanOrEqual(district.building.heightM.min);
      expect(building.heightM).toBeLessThanOrEqual(district.building.heightM.max);
      expect(building.widthM).toBeGreaterThanOrEqual(district.building.frontageM.min);
      expect(building.widthM).toBeLessThanOrEqual(district.building.frontageM.max);
      expect(Object.keys(district.building.styleWeights)).toContain(building.assetId.split('_')[1]);
    }
  });

  it('builds nothing in an open-frontage district, and still scatters its props', () => {
    const open: GenerationProfile = {
      id: 'test_open',
      districts: [
        { ...(DISTRICTED.districts[0] as GenerationProfile['districts'][number]), untilM: 200 },
        {
          ...(DISTRICTED.districts[1] as GenerationProfile['districts'][number]),
          building: { ...DISTRICTED.districts[1]!.building, styleWeights: {} },
        },
      ],
    };
    const { buildings, props } = sweep(seededArea(5), open);
    expect(buildings.length).toBeGreaterThan(0);
    for (const building of buildings) expect(building.xM + building.widthM).toBeLessThanOrEqual(200);
    expect(props.some((prop) => prop.xM >= 200)).toBe(true);
  });

  it('produces a seam-straddling building identically from both of its chunks', () => {
    const area = seededArea(23);
    const straddlers = new Map<string, Building[]>();
    for (let index = 0; index < chunkCountOf(area); index++) {
      for (const building of generateChunkFill(area, PROFILE, index).buildings) {
        const seen = straddlers.get(building.id) ?? [];
        seen.push(building);
        straddlers.set(building.id, seen);
      }
    }
    const shared = [...straddlers.values()].filter((copies) => copies.length > 1);
    expect(shared.length, 'the fixture should produce at least one seam-straddling facade').toBeGreaterThan(0);
    for (const copies of shared) {
      for (const copy of copies) expect(copy).toEqual(copies[0]);
    }
  });

  it('places no street furniture when the area has no roads, and never crashes', () => {
    const area = areaWith({ roads: [] });
    expect(propLines(area)).toBeNull();
    const { props } = sweep(area, PROFILE);
    // No road means no kerb line to place street furniture along.
    expect(props).toEqual([]);
  });

  it('scatters props on the lattice the district declares, at exactly its spacing', () => {
    const { props } = sweep(seededArea(1), PROFILE);
    const lights = props.filter((prop) => prop.kind === 'streetlight');
    const vegetation = props.filter((prop) => prop.kind === 'vegetation');
    expect(lights.length).toBeGreaterThan(0);
    expect(vegetation.length).toBeGreaterThan(0);
    for (const light of lights) expect(light.parallaxLayerId).toBe('gameplay');

    const sorted = lights.map((light) => light.xM).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]! - sorted[i - 1]!).toBeCloseTo(32, 6);
    }
    // Half a spacing in, so nothing stands on the area's own origin, which is where an
    // `AreaLink` is.
    expect(sorted[0]).toBeCloseTo(16, 6);
  });

  it('cycles a scatter through its asset list rather than repeating one id', () => {
    const { props } = sweep(seededArea(1), PROFILE);
    const ids = new Set(props.filter((prop) => prop.kind === 'vegetation').map((prop) => prop.assetId));
    expect([...ids].sort()).toEqual(['env_testville_palm_01', 'env_testville_palm_02']);
  });

  it('gives every generated prop a unique id', () => {
    const { props } = sweep(seededArea(5), DISTRICTED);
    expect(new Set(props.map((prop) => prop.id)).size).toBe(props.length);
  });

  it('stands each scatter on the line it names', () => {
    const area = seededArea(1);
    const lines = propLines(area);
    expect(lines).not.toBeNull();
    const { props } = sweep(area, PROFILE);
    for (const light of props.filter((prop) => prop.kind === 'streetlight')) {
      expect(light.yM).toBe(lines?.far_kerb);
    }
    for (const palm of props.filter((prop) => prop.kind === 'vegetation')) {
      expect(palm.yM).toBe(lines?.near_kerb);
    }
  });

  it('switches character at a district boundary, not at a chunk boundary', () => {
    const area = seededArea(9);
    const { buildings } = sweep(area, DISTRICTED);
    for (const building of buildings) {
      const expected = building.xM < 200 ? 'stucco' : 'office';
      expect(building.assetId, `${building.id} at ${building.xM}m`).toBe(
        `building_${expected}_ground_01`,
      );
    }
  });

  it('scatters only the props of the district a chunk falls in', () => {
    const area = seededArea(9);
    // Chunk 0 is 0-128 m, entirely inside the first district; chunk 3 is 384-512 m,
    // entirely inside the second.
    const first = generateChunkFill(area, DISTRICTED, 0);
    const second = generateChunkFill(area, DISTRICTED, 3);
    expect(new Set(first.props.map((prop) => prop.kind))).toEqual(new Set(['decal']));
    expect(new Set(second.props.map((prop) => prop.kind))).toEqual(new Set(['bench']));
  });

  it('carries the district surfaces on the chunk that dominates it', () => {
    const area = seededArea(9);
    expect(generateChunkFill(area, DISTRICTED, 0).surfaces).toEqual({
      laneAssetIds: ['road_asphalt_lane_01'],
      pavingAssetId: 'road_sidewalk_terrazzo_01',
    });
    expect(generateChunkFill(area, DISTRICTED, 3).surfaces).toEqual({
      laneAssetIds: ['road_chipseal_lane_01'],
      pavingAssetId: 'road_sidewalk_dirt_01',
    });
    // Chunk 1 spans 128-256 m and straddles the 200 m boundary; 72 m of it belongs to
    // the first district and 56 m to the second, so the first wins.
    expect(generateChunkFill(area, DISTRICTED, 1).surfaces.pavingAssetId).toBe(
      'road_sidewalk_terrazzo_01',
    );
  });

  it('reports null surfaces for a district that names none', () => {
    expect(generateChunkFill(seededArea(1), PROFILE, 0).surfaces).toEqual({
      laneAssetIds: null,
      pavingAssetId: null,
    });
  });

  it('stands a mirrored scatter on both lines at the same position', () => {
    const area = seededArea(4);
    const lines = propLines(area);
    const { props } = sweep(area, CROWDED);
    const lights = props.filter((prop) => prop.kind === 'streetlight');
    const far = lights.filter((prop) => prop.yM === lines?.far_kerb);
    const near = lights.filter((prop) => prop.yM === lines?.near_kerb);

    expect(far.length).toBeGreaterThan(0);
    expect(near.length).toBeGreaterThan(0);
    // Every twin stands opposite a slot, never between two.
    for (const light of near) {
      expect(light.xM % 20, `${light.id} is off the lattice`).toBeCloseTo(10, 6);
    }
  });

  it('fills both sides of a mirrored slot far more often than one, and never neither', () => {
    const area = seededArea(4);
    const lines = propLines(area);
    const { props } = sweep(area, CROWDED);
    const lights = props.filter((prop) => prop.kind === 'streetlight');

    const sides = new Map<number, number>();
    for (const light of lights) sides.set(light.xM, (sides.get(light.xM) ?? 0) + 1);
    // Slot k sits at (k + 0.5) * 20 m, so a 512 m area has 26 of them, and every one
    // is filled on at least one side: the scatter declares no `chance` of its own, so
    // the mirror roll only ever decides whether the *second* side stands.
    expect(sides.size).toBe(Math.ceil(area.area.widthM / 20));
    for (const [xM, count] of sides) expect(count, `${xM} m`).toBeGreaterThan(0);

    const both = [...sides.values()].filter((count) => count === 2).length;
    expect(both).toBeGreaterThan(sides.size / 2);
    // …and not *all* of them: a chance of 0.7 that goes unread reads as 1.
    expect(both).toBeLessThan(sides.size);
  });

  it('never leaves two standing props inside each other\u2019s footprint', () => {
    /*
     * Swept across the whole area rather than checked chunk by chunk, which is the
     * point: resolution runs over a guard band wider than the widest footprint, so a
     * prop at a seam is judged against the same neighbours whichever chunk asked for
     * it. A guard band too narrow shows up here and nowhere else.
     */
    for (const seed of [4, 17, 91]) {
      const { props } = sweep(seededArea(seed), CROWDED);
      expect(overlappingPairs(CROWDED, props), `seed ${seed}`).toEqual([]);
    }
  });

  it('gives way in scatter order: the light stands and the bin beside it goes', () => {
    const area = seededArea(4);
    const lines = propLines(area);
    const { props } = sweep(area, CROWDED);
    const lit = new Set(
      props
        .filter((prop) => prop.kind === 'streetlight' && prop.yM === lines?.near_kerb)
        .map((prop) => prop.xM),
    );
    expect(lit.size).toBeGreaterThan(0);
    // A bin's lattice puts one at 10 m, 30 m, 50 m … exactly where a mirrored light
    // stands. The light is the earlier scatter, so it is the bin that gives way.
    for (const prop of props.filter((entry) => entry.kind === 'bin')) {
      expect(lit.has(prop.xM), `${prop.id} stands inside a streetlight`).toBe(false);
    }
    expect([...lit].some((xM) => xM % 4 === 2)).toBe(true);
  });

  it('lets zero-footprint props overlap anything, because that is what they are for', () => {
    const area = seededArea(4);
    const { props } = sweep(area, CROWDED);
    const decals = props.filter((prop) => prop.kind === 'decal');
    // One per slot, all 128 of them, none culled by the lights they lie under.
    expect(decals.length).toBe(Math.ceil(area.area.widthM / 4));
  });

  it('builds nothing across a junction and leaves nothing standing in one', () => {
    /*
     * A junction is authored (invariant 15) and the generator only reads it. Two things
     * have to hold, and they are different failures: a facade built across a mouth is a
     * building in the middle of a cross street, and a bin scattered onto a kerb return
     * is a bin in the road.
     */
    const base = seededArea(31);
    const area = {
      ...base,
      nodes: [{ id: 'node_j', xM: 250, yM: 3, laneIds: ['road_main_0'] }],
      intersections: [
        {
          id: 'junction_test',
          roadId: 'road_main',
          xM: 250,
          widthM: 7,
          arms: ['far', 'near'] as const,
          nodeId: 'node_j',
          crossingPathIds: [],
        },
      ],
    };
    const clearance = intersectionClearance(area.intersections[0]!);
    const { buildings, props } = sweep(area, CROWDED);

    for (const building of buildings) {
      const overlaps =
        building.xM < clearance.endM && clearance.startM < building.xM + building.widthM;
      expect(overlaps, `${building.id} is built across the junction`).toBe(false);
    }
    for (const prop of props) {
      // The carriageway is exempt: those are decals lying flat on the tarmac, and a
      // manhole cover in the middle of a junction is where manhole covers are.
      if (prop.yM === propLines(area)?.carriageway) continue;
      expect(inClearance(area.intersections[0]!, prop.xM), `${prop.id}`).toBe(false);
    }
    // …and the check is worth something: props do exist either side of it.
    expect(props.some((prop) => prop.xM < clearance.startM)).toBe(true);
    expect(props.some((prop) => prop.xM > clearance.endM)).toBe(true);

    /*
     * The gap is a real gap. The far arm is drawn *into* the frontage line, so a facade
     * that merely stopped short of the mouth but resumed inside the kerb returns would
     * still be standing in the cross street — which is why the generator avoids the
     * clearance rather than the mouth.
     */
    const inside = buildings.filter(
      (building) => building.xM >= clearance.startM && building.xM <= clearance.endM,
    );
    expect(inside).toEqual([]);
  });

  it('generates nothing past the area extent', () => {
    const area = seededArea(1);
    const past = Math.ceil(area.area.widthM / CHUNK_WIDTH_M) + 2;
    const fill = generateChunkFill(area, PROFILE, past);
    expect(fill.buildings).toEqual([]);
    expect(fill.props).toEqual([]);
  });
});
