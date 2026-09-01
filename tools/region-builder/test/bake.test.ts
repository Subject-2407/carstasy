import { describe, expect, it } from 'vitest';
import { CHUNK_WIDTH_M, LANE_SPACING_M } from '@carstasy/game-data';
import {
  laneAtPosition,
  laneCentreY,
  nearestEntrance,
  pathAt,
  resolveLaneChange,
  validateRegionDefinition,
  vehicleTrespass,
} from '@carstasy/region-schema';
import type { RegionDefinition } from '@carstasy/region-schema';
import { bakeRegion, serializeBaked } from '../src/bake.js';
import {
  LOSANGELES_LAYOUT,
  losAngelesInteriors,
  losAngelesRegion,
} from '../src/regions/losangeles.js';

const definition = losAngelesRegion();
const interiors = losAngelesInteriors();
const baked = bakeRegion(definition, interiors);

describe('the Los Angeles corridor is valid data', () => {
  it('passes the region validator with no errors and no warnings', () => {
    const result = validateRegionDefinition(definition);
    expect(result.issues).toEqual([]);
  });

  it('bakes cleanly, interiors included', () => {
    expect(baked.issues).toEqual([]);
    expect(baked.ok).toBe(true);
    expect(baked.region).not.toBeNull();
  });

  it('lays four lanes out on the canonical spacing', () => {
    const road = definition.roads[0]!;
    expect(road.lanes.length).toBe(LOSANGELES_LAYOUT.laneCount);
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
    expect(pathAt(definition, 200, LOSANGELES_LAYOUT.farWalkY)?.id).toBe('path_losangeles_far');
    expect(pathAt(definition, 200, LOSANGELES_LAYOUT.nearWalkY)?.id).toBe('path_losangeles_near');
    for (const crossing of LOSANGELES_LAYOUT.crossings) {
      expect(pathAt(definition, crossing, LOSANGELES_LAYOUT.farWalkY)?.kind).toBe('crossing');
      expect(pathAt(definition, crossing, LOSANGELES_LAYOUT.nearWalkY)?.kind).toBe('crossing');
    }
  });

  it('lets a car use a crossing and not a pavement', () => {
    expect(vehicleTrespass(definition, LOSANGELES_LAYOUT.crossings[0] as number, 0)).toBeNull();
    expect(vehicleTrespass(definition, 300, LOSANGELES_LAYOUT.farWalkY)?.kind).toBe('sidewalk');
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

describe('baking', () => {
  it('indexes every chunk the region spans', () => {
    const region = baked.region!;
    const expectedChunkCount = Math.ceil(LOSANGELES_LAYOUT.widthM / CHUNK_WIDTH_M);
    expect(region.manifest.chunkCount).toBe(expectedChunkCount);
    expect(region.chunks.length).toBe(expectedChunkCount);
    expect(region.chunks[0]!.startM).toBe(0);
    expect(region.chunks[expectedChunkCount - 1]!.endM).toBe(LOSANGELES_LAYOUT.widthM);
  });

  it('precomputes what is in a chunk, so the streamer does not rescan', () => {
    /*
     * The streamer asks this sixty times a second across every client, and the answer
     * is the same every time. Doing it once at build time is the difference between
     * an index lookup and a scan of every road and building in the region.
     */
    const chunk = baked.region!.chunks[0]!;
    expect(chunk.roadIds).toContain('road_losangeles_main');
    expect(chunk.buildingIds).toContain('building_losangeles_garage_001');
    expect(chunk.spawnPointIds).toContain('spawn_losangeles_default');
  });

  it('carries a long road in every chunk it crosses', () => {
    for (const chunk of baked.region!.chunks) {
      expect(chunk.roadIds, `chunk ${chunk.index}`).toContain('road_losangeles_main');
    }
  });

  it('lists every asset the region needs, sorted and deduplicated', () => {
    const { assetIds } = baked.region!.manifest;
    expect(assetIds).toEqual([...assetIds].sort());
    expect(new Set(assetIds).size).toBe(assetIds.length);
    expect(assetIds).toContain('env_losangeles_skyline_far_01');
    expect(assetIds).toContain('building_brick_ground_01');
    // Ids rather than paths: the atlas builder decides where an asset ends up, and a
    // manifest of paths would be stale the moment anything was repacked.
    expect(assetIds.some((id) => id.includes('/'))).toBe(false);
  });

  it('lists the interiors separately, because they load separately', () => {
    expect(baked.region!.manifest.interiorIds).toEqual([
      'interior_losangeles_garage_001',
      'interior_losangeles_store_001',
    ]);
  });
});

describe('a bad region does not bake', () => {
  function broken(mutate: (definition: RegionDefinition) => void): RegionDefinition {
    const copy = structuredClone(definition) as RegionDefinition;
    mutate(copy);
    return copy;
  }

  it('refuses on an error and writes nothing', () => {
    // A half-written region package is worse than an out-of-date one: the second is
    // obvious and the first is not.
    const result = bakeRegion(
      broken((region) => {
        (region.roads[0]!.lanes[0]! as { links: unknown }).links = [
          { to: 'road_nowhere_0', kind: 'adjacent' },
        ];
      }),
      interiors,
    );
    expect(result.ok).toBe(false);
    expect(result.region).toBeNull();
    expect(result.issues.map((issue) => issue.code)).toContain('lane.unknown_link_target');
  });

  it('refuses when a door opens onto an interior nobody supplied', () => {
    const result = bakeRegion(definition, []);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('interior.missing');
  });

  it('bakes despite a warning, because a warning is worth knowing and not worth blocking', () => {
    const result = bakeRegion(
      broken((region) => {
        (region.roads[0]! as { endM: number }).endM = region.region.widthM + 40;
      }),
      interiors,
    );
    expect(result.ok).toBe(true);
    expect(result.issues.map((issue) => issue.code)).toContain('road.outside_region');
  });
});

describe('serialization is deterministic', () => {
  it('produces identical bytes for two bakes of the same source', () => {
    /*
     * Not a nicety. A baked region that changes on every build shows up in every
     * commit, and with regions in Git LFS that grows the store for nothing.
     */
    const first = serializeBaked(bakeRegion(losAngelesRegion(), losAngelesInteriors()).region);
    const second = serializeBaked(bakeRegion(losAngelesRegion(), losAngelesInteriors()).region);
    expect(first).toBe(second);
  });

  it('sorts keys, so reordering two fields in the source is not a rewrite', () => {
    // `JSON.stringify` follows insertion order, which is a property of the code that
    // built the object rather than of the data.
    const text = serializeBaked({ zebra: 1, alpha: { delta: 2, beta: 3 } });
    expect(text).toBe('{\n  "alpha": {\n    "beta": 3,\n    "delta": 2\n  },\n  "zebra": 1\n}\n');
  });

  it('carries no timestamp or build id', () => {
    const text = serializeBaked(baked.region);
    expect(text).not.toMatch(/builtAt|timestamp|buildId/i);
  });
});
