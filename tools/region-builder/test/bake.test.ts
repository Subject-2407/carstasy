import { describe, expect, it } from 'vitest';
import { CHUNK_WIDTH_M, LANE_SPACING_M } from '@carstasy/game-data';
import {
  laneAtPosition,
  laneCentreY,
  nearestEntrance,
  pathAt,
  resolveLaneChange,
  validateAreaDefinition,
  vehicleTrespass,
} from '@carstasy/region-schema';
import type { AreaDefinition } from '@carstasy/region-schema';
import { bakeArea, bakeRegion, serializeBaked } from '../src/bake.js';
import {
  HOLLYWOOD_LAYOUT,
  hollywoodArea,
  hollywoodInteriors,
  losAngelesRegionSource,
} from '../src/regions/losangeles/index.js';

const definition = hollywoodArea();
const interiors = hollywoodInteriors();
const baked = bakeArea(definition, interiors);

/** The fixture with one field changed, for tests that break exactly one thing. */
function broken(mutate: (definition: AreaDefinition) => void): AreaDefinition {
  const copy = structuredClone(definition) as AreaDefinition;
  mutate(copy);
  return copy;
}

describe('the Hollywood corridor is valid data', () => {
  it('passes the area validator with no errors and no warnings', () => {
    const result = validateAreaDefinition(definition);
    expect(result.issues).toEqual([]);
  });

  it('bakes cleanly, interiors included', () => {
    expect(baked.issues).toEqual([]);
    expect(baked.ok).toBe(true);
    expect(baked.area).not.toBeNull();
  });

  it('lays four lanes out on the canonical spacing', () => {
    const road = definition.roads[0]!;
    expect(road.lanes.length).toBe(HOLLYWOOD_LAYOUT.laneCount);
    expect(laneCentreY(road, road.lanes[0]!)).toBe(0);
    expect(laneCentreY(road, road.lanes[3]!)).toBe(LANE_SPACING_M * 3);
  });

  it('runs the two carriageways in opposite directions', () => {
    const [far0, far1, near0, near1] = definition.roads[0]!.lanes;
    expect(far0!.direction).toBe(-1);
    expect(far1!.direction).toBe(-1);
    expect(near0!.direction).toBe(1);
    expect(near1!.direction).toBe(1);
  });

  it('makes a lane change within a carriageway free and crossing the centre earned', () => {
    /*
     * Threading the centre line into oncoming traffic is a real decision rather than a
     * drift, so it asks for a handling rating. Shuffling across your own carriageway
     * asks for nothing.
     */
    const road = definition.roads[0]!;
    const inLane = (index: number) => ({ road, lane: road.lanes[index]! });

    const sameSide = resolveLaneChange({
      from: inLane(3),
      towards: -1,
      handling: 0,
      category: 'sedan',
      travelDirection: 1,
    });
    expect(sameSide.ok).toBe(true);

    const overTheLine = resolveLaneChange({
      from: inLane(2),
      towards: -1,
      handling: 10,
      category: 'sedan',
      travelDirection: 1,
    });
    expect(overTheLine.ok).toBe(false);
    if (overTheLine.ok) return;
    expect(overTheLine.reason).toBe('insufficient_handling');
  });

  it('puts a pavement on both sides and crossings that reach both', () => {
    expect(pathAt(definition, 200, HOLLYWOOD_LAYOUT.farWalkY)?.id).toBe('path_hollywood_far');
    expect(pathAt(definition, 200, HOLLYWOOD_LAYOUT.nearWalkY)?.id).toBe('path_hollywood_near');
    for (const crossing of HOLLYWOOD_LAYOUT.crossings) {
      expect(pathAt(definition, crossing, HOLLYWOOD_LAYOUT.farWalkY)?.kind).toBe('crossing');
      expect(pathAt(definition, crossing, HOLLYWOOD_LAYOUT.nearWalkY)?.kind).toBe('crossing');
    }
  });

  it('lets a car use a crossing and not a pavement', () => {
    expect(vehicleTrespass(definition, HOLLYWOOD_LAYOUT.crossings[0] as number, 0)).toBeNull();
    expect(vehicleTrespass(definition, 300, HOLLYWOOD_LAYOUT.farWalkY)?.kind).toBe('sidewalk');
  });

  it('puts a door within reach of where a player spawns', () => {
    /*
     * The Phase 2 exit criterion starts with walking somewhere and going inside, so the
     * first thing in reach of the default spawn should be a door rather than a
     * kilometre of decorative frontage.
     */
    const spawn = definition.spawnPoints.find((point) => point.kind === 'player_default');
    expect(spawn).toBeDefined();
    const spawnX = (spawn as { xM: number }).xM;

    // A door within a short walk either way — the garage is behind and the store ahead.
    const reachable = definition.buildings
      .filter((building) => building.entrance?.interiorId !== undefined)
      .map((building) => Math.abs((building.entrance as { xM: number }).xM - spawnX));
    expect(Math.min(...reachable)).toBeLessThan(40);

    // And standing at one of them actually offers it.
    const garage = definition.buildings.find((building) => building.kind === 'special');
    const doorX = (garage?.entrance as { xM: number }).xM;
    expect(nearestEntrance(definition, doorX)?.building.id).toBe(garage?.id);
  });

  it('parks a car in a lane rather than at a bare coordinate', () => {
    const parking = definition.spawnPoints.filter((point) => point.kind === 'vehicle_parking');
    expect(parking.length).toBeGreaterThan(0);
    for (const spot of parking) {
      expect(spot.laneId, spot.id).toBeDefined();
      expect(laneAtPosition(definition, spot.xM, LANE_SPACING_M * 3)?.lane.id).toBe(spot.laneId);
    }
  });

  it('declares the six-layer parallax structure with one gameplay layer', () => {
    expect(definition.parallaxLayers.length).toBe(6);
    expect(definition.parallaxLayers.filter((layer) => layer.factor === 1).length).toBe(1);
    expect(definition.parallaxLayers.map((layer) => layer.id)).toEqual([
      'sky',
      'skyline_far',
      'buildings_mid',
      'buildings_main',
      'gameplay',
      'foreground',
    ]);
  });

  it('gives the sky no artwork, because it is painted from the region state', () => {
    expect(definition.parallaxLayers[0]!.assetId).toBeUndefined();
  });
});

describe('baking an area', () => {
  it('indexes every chunk the area spans', () => {
    const area = baked.area!;
    const expectedChunkCount = Math.ceil(HOLLYWOOD_LAYOUT.widthM / CHUNK_WIDTH_M);
    expect(area.manifest.chunkCount).toBe(expectedChunkCount);
    expect(area.chunks.length).toBe(expectedChunkCount);
    expect(area.chunks[0]!.startM).toBe(0);
    expect(area.chunks[expectedChunkCount - 1]!.endM).toBe(HOLLYWOOD_LAYOUT.widthM);
  });

  it('precomputes what is in a chunk, so the streamer does not rescan', () => {
    /*
     * The streamer asks this sixty times a second across every client, and the answer
     * is the same every time. Doing it once at build time is the difference between
     * an index lookup and a scan of every road and building in the area.
     */
    const chunk = baked.area!.chunks[0]!;
    expect(chunk.roadIds).toContain('road_hollywood_main');
    expect(chunk.buildingIds).toContain('building_hollywood_garage_001');
    expect(chunk.spawnPointIds).toContain('spawn_hollywood_default');
  });

  it('carries a long road in every chunk it crosses', () => {
    for (const chunk of baked.area!.chunks) {
      expect(chunk.roadIds, `chunk ${chunk.index}`).toContain('road_hollywood_main');
    }
  });

  it('lists every asset the area needs, sorted and deduplicated', () => {
    const { assetIds } = baked.area!.manifest;
    expect(assetIds).toEqual([...assetIds].sort());
    expect(new Set(assetIds).size).toBe(assetIds.length);
    expect(assetIds).toContain('env_hollywood_skyline_far_01');
    expect(assetIds).toContain('building_brick_ground_01');
    // Ids rather than paths: the atlas builder decides where an asset ends up, and a
    // manifest of paths would be stale the moment anything was repacked.
    expect(assetIds.some((id) => id.includes('/'))).toBe(false);
  });

  it('lists the interiors separately, because they load separately', () => {
    expect(baked.area!.manifest.interiorIds).toEqual([
      'interior_hollywood_chinese_theatre_001',
      'interior_hollywood_garage_001',
      'interior_hollywood_store_001',
    ]);
  });
});

describe('a bad area does not bake', () => {
  it('refuses on an error and writes nothing', () => {
    // A half-written area package is worse than an out-of-date one: the second is
    // obvious and the first is not.
    const result = bakeArea(
      broken((area) => {
        (area.roads[0]!.lanes[0]! as { links: unknown }).links = [
          { to: 'road_nowhere_0', kind: 'adjacent' },
        ];
      }),
      interiors,
    );
    expect(result.ok).toBe(false);
    expect(result.area).toBeNull();
    expect(result.issues.map((issue) => issue.code)).toContain('lane.unknown_link_target');
  });

  it('refuses when a door opens onto an interior nobody supplied', () => {
    const result = bakeArea(definition, []);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('interior.missing');
  });

  it('bakes despite a warning, because a warning is worth knowing and not worth blocking', () => {
    const result = bakeArea(
      broken((area) => {
        (area.roads[0]! as { endM: number }).endM = area.area.widthM + 40;
      }),
      interiors,
    );
    expect(result.ok).toBe(true);
    expect(result.issues.map((issue) => issue.code)).toContain('road.outside_area');
  });
});

describe('generation is wired into the bake (P2A-T9/T10)', () => {
  it('fills Hollywood with generated buildings and props beyond its authored skeleton', () => {
    const filled = baked.area!.definition;
    expect(filled.buildings.length).toBeGreaterThan(definition.buildings.length);
    expect(filled.props.length).toBeGreaterThan(0);
    // Every authored building is still there, untouched, by id.
    for (const authored of definition.buildings) {
      expect(filled.buildings.find((building) => building.id === authored.id)).toEqual(authored);
    }
  });

  it('never generates a building with gameplay semantics', () => {
    const generated = baked.area!.definition.buildings.filter(
      (building) => !definition.buildings.some((authored) => authored.id === building.id),
    );
    expect(generated.length).toBeGreaterThan(0);
    for (const building of generated) expect(building.kind).toBe('decorative');
  });

  it('bakes byte-identical output for the same seed, twice', () => {
    // The determinism contract, exercised through the whole bake pipeline rather than
    // through `generateFill` alone — this is what a change to the bake wiring, not just
    // the generator, would break.
    const first = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    const second = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    expect(first).toBe(second);
  });

  it('changing the seed changes only the generated fill, never the authored skeleton', () => {
    const reseeded = broken((area) => {
      (area.area as { generation: { seed: number } }).generation = {
        ...area.area.generation,
        seed: area.area.generation.seed + 1,
      };
    });
    const rebaked = bakeArea(reseeded, interiors);
    expect(rebaked.ok).toBe(true);

    const originalGenerated = baked.area!.definition.buildings.filter(
      (building) => !definition.buildings.some((authored) => authored.id === building.id),
    );
    const reseededGenerated = rebaked.area!.definition.buildings.filter(
      (building) => !definition.buildings.some((authored) => authored.id === building.id),
    );
    expect(reseededGenerated).not.toEqual(originalGenerated);

    // The skeleton — roads, authored buildings, spawns, zones — is exactly the same.
    expect(rebaked.area!.definition.roads).toEqual(baked.area!.definition.roads);
    for (const authored of definition.buildings) {
      expect(rebaked.area!.definition.buildings.find((b) => b.id === authored.id)).toEqual(authored);
    }
  });
});

describe('baking a region', () => {
  const regionBake = bakeRegion(losAngelesRegionSource());

  it('bakes the region and every area inside it', () => {
    expect(regionBake.ok).toBe(true);
    expect(regionBake.region).not.toBeNull();
    expect(regionBake.areas.get('hollywood')?.ok).toBe(true);
  });

  it('lists every area that belongs to the region, and the region-level assets', () => {
    expect(regionBake.region!.manifest.areaIds).toEqual([
      'dtla',
      'hollywood',
      'sunset_strip',
      'beverly_hills',
      'santa_monica',
      'venice',
      'i10',
    ]);
    expect(regionBake.region!.manifest.assetIds).toContain('sfx_env_losangeles_ambience_noon');
  });

  it('does not embed area geometry in the region package', () => {
    expect(regionBake.region).not.toHaveProperty('chunks');
    expect(regionBake.region).not.toHaveProperty('definition');
  });

  it('refuses the whole region when one area fails to validate', () => {
    const broken = losAngelesRegionSource();
    const brokenHollywood = structuredClone(broken.areas[0]!.definition) as AreaDefinition;
    brokenHollywood.spawnPoints = [];
    const result = bakeRegion({
      ...broken,
      areas: [{ definition: brokenHollywood, interiors: broken.areas[0]!.interiors }],
    });
    expect(result.ok).toBe(false);
    expect(result.region).toBeNull();
    expect(result.issues.map((issue) => issue.code)).toContain('spawn.no_player_default');
  });
});

describe('serialization is deterministic', () => {
  it('produces identical bytes for two bakes of the same source', () => {
    /*
     * Not a nicety. A baked package that changes on every build shows up in every
     * commit, and with regions in Git LFS that grows the store for nothing.
     */
    const first = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    const second = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    expect(first).toBe(second);
  });

  it('sorts keys, so reordering two fields in the source is not a rewrite', () => {
    // `JSON.stringify` follows insertion order, which is a property of the code that
    // built the object rather than of the data.
    const text = serializeBaked({ zebra: 1, alpha: { delta: 2, beta: 3 } });
    expect(text).toBe('{\n  "alpha": {\n    "beta": 3,\n    "delta": 2\n  },\n  "zebra": 1\n}\n');
  });

  it('carries no timestamp or build id', () => {
    const text = serializeBaked(baked.area);
    expect(text).not.toMatch(/builtAt|timestamp|buildId/i);
  });
});
