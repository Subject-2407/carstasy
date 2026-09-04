import { describe, expect, it } from 'vitest';
import { CHUNK_WIDTH_M, LANE_SPACING_M, LANE_SPACING_PX, PIXELS_PER_METER } from '@carstasy/game-data';
import {
  GAMEPLAY_PARALLAX_FACTOR,
  chunkBounds,
  chunkCount,
  chunkIndexAt,
  findLane,
  gameplayLayer,
  isForeground,
  laneAdmits,
  laneBand,
  laneCentreY,
  laneSpeedLimitKph,
  laneSurface,
  nearestLane,
  nearestSurfaceY,
  parallaxOffsetPx,
  roadLength,
  zoneContains,
} from '../src/index.js';
import type { Lane, PedestrianPath, Road } from '../src/index.js';
import { validArea } from './fixture.js';

const definition = validArea();
const mainRoad = definition.roads[0] as Road;

describe('lane geometry', () => {
  it('derives the centreline from the road baseline and the lane index', () => {
    /*
     * The reason lanes carry an index and not a y: the position is computed from one
     * anchor, so two lanes on one road cannot drift apart by a pixel nobody can
     * account for.
     */
    const [inner, outer] = mainRoad.lanes as readonly [Lane, Lane];
    expect(laneCentreY(mainRoad, inner)).toBe(mainRoad.baselineY);
    expect(laneCentreY(mainRoad, outer)).toBe(mainRoad.baselineY + LANE_SPACING_M);
  });

  it('spaces lanes 20 native pixels apart', () => {
    // The answer the spacing was chosen for: the sedan sprite is 24 px tall, so one
    // lane nearer hides four pixels of the car behind it and no more.
    expect(LANE_SPACING_PX).toBe(20);
    expect(LANE_SPACING_M * PIXELS_PER_METER).toBe(LANE_SPACING_PX);
  });

  it('gives adjacent lanes touching, non-overlapping occupancy bands', () => {
    // A vehicle is in exactly one lane. Overlapping bands would make that a judgement
    // call, and lane occupancy is not a thing to have opinions about.
    const [inner, outer] = mainRoad.lanes as readonly [Lane, Lane];
    const innerBand = laneBand(mainRoad, inner);
    const outerBand = laneBand(mainRoad, outer);
    expect(outerBand.topY).toBeCloseTo(innerBand.bottomY, 10);
    expect(innerBand.bottomY - innerBand.topY).toBeCloseTo(LANE_SPACING_M, 10);
  });

  it('falls back to the road for speed limit and surface', () => {
    const lane = mainRoad.lanes[0] as Lane;
    expect(laneSpeedLimitKph(mainRoad, lane)).toBe(mainRoad.speedLimitKph);
    expect(laneSurface(mainRoad, lane)).toBe(mainRoad.surface);

    const bus: Lane = { ...lane, speedLimitKph: 30, surface: 'dirt' };
    expect(laneSpeedLimitKph(mainRoad, bus)).toBe(30);
    expect(laneSurface(mainRoad, bus)).toBe('dirt');
  });

  it('admits every category unless the lane restricts them', () => {
    const open = mainRoad.lanes[0] as Lane;
    expect(laneAdmits(open, 'truck')).toBe(true);
    const restricted: Lane = { ...open, allowedVehicleCategories: ['sedan', 'coupe'] };
    expect(laneAdmits(restricted, 'sedan')).toBe(true);
    expect(laneAdmits(restricted, 'truck')).toBe(false);
  });

  it('reports how deep the area is, from its own nearest surface edge', () => {
    /*
     * What a renderer fits the area on screen with. The service road's single lane sits
     * furthest from the facade (baseline 6 m), so its band's near edge — not the main
     * street's, and not a pavement's — is the area's depth.
     */
    const side = definition.roads[1] as Road;
    const outermost = laneBand(side, side.lanes[0] as Lane);
    expect(nearestSurfaceY(definition)).toBeCloseTo(outermost.bottomY, 10);

    // A pedestrian surface counts too: an avatar can stand at its near edge, so a
    // pavement past the last kerb makes the area deeper than its roads alone.
    const deepPavement = {
      ...(definition.pedestrianPaths[0] as PedestrianPath),
      id: 'path_main_south',
      centreY: 9,
      widthM: 2,
    };
    expect(
      nearestSurfaceY({
        ...definition,
        pedestrianPaths: [...definition.pedestrianPaths, deepPavement],
      }),
    ).toBeCloseTo(10, 10);
  });

  it('never reports a depth above the ground plane itself', () => {
    // An area whose every surface sits beyond the facade line still stands on y = 0,
    // so a renderer fitting it never has to reason about a negative depth.
    expect(nearestSurfaceY({ ...definition, roads: [], pedestrianPaths: [] })).toBe(0);
  });

  it('measures road length and finds a lane by id across roads', () => {
    expect(roadLength(mainRoad)).toBe(400);
    const found = findLane(definition, 'road_side_0');
    expect(found?.road.id).toBe('road_side');
    expect(findLane(definition, 'road_nowhere_0')).toBeNull();
  });

  it('finds the nearest lane to a point that is not exactly on one', () => {
    // Dead centre of the two lanes (0 and 1.25): ties go to whichever sorts first,
    // which is fine -- the point is a best-effort placement, not an exact match.
    const [inner, outer] = mainRoad.lanes as readonly [Lane, Lane];
    expect(nearestLane(mainRoad, -50)).toBe(inner);
    expect(nearestLane(mainRoad, laneCentreY(mainRoad, inner) + 0.1)).toBe(inner);
    expect(nearestLane(mainRoad, laneCentreY(mainRoad, outer) - 0.1)).toBe(outer);
    expect(nearestLane(mainRoad, 500)).toBe(outer);
  });
});

describe('parallax', () => {
  it('identifies the gameplay layer by its factor', () => {
    expect(gameplayLayer(definition.parallaxLayers)?.id).toBe('gameplay');
    expect(GAMEPLAY_PARALLAX_FACTOR).toBe(1);
  });

  it('treats layers faster than gameplay as foreground', () => {
    const [sky, , , , , foreground] = definition.parallaxLayers;
    expect(isForeground(sky!)).toBe(false);
    expect(isForeground(foreground!)).toBe(true);
    // And an explicit declaration wins, for an arch that occludes despite moving slowly.
    expect(isForeground({ ...sky!, occludesGameplay: true })).toBe(true);
  });

  it('moves the gameplay layer exactly with the camera and the sky not at all', () => {
    /*
     * The numeric statement of invariant 9. The gameplay layer's offset is the exact
     * negation of the camera, which is what "world coordinates, unmodified" means; the
     * sky does not move. Neither call can see an entity position, because parallax has
     * no business knowing one.
     */
    const sky = definition.parallaxLayers[0]!;
    const play = definition.parallaxLayers[4]!;
    expect(parallaxOffsetPx(sky, 500, 20)).toEqual({ x: -0, y: -0 });
    expect(parallaxOffsetPx(play, 500, 20)).toEqual({ x: -500, y: -0 });
  });

  it('applies vertical parallax only when a layer opts into it', () => {
    const skyline = definition.parallaxLayers[1]!;
    expect(parallaxOffsetPx(skyline, 0, 100).y).toBe(-0);
    expect(parallaxOffsetPx({ ...skyline, verticalFactor: 0.25 }, 0, 100).y).toBe(-25);
  });
});

describe('chunking', () => {
  it('splits the region into whole chunks of the canonical width', () => {
    expect(chunkCount(definition)).toBe(Math.ceil(512 / CHUNK_WIDTH_M));
    expect(chunkIndexAt(0)).toBe(0);
    expect(chunkIndexAt(CHUNK_WIDTH_M - 0.001)).toBe(0);
    expect(chunkIndexAt(CHUNK_WIDTH_M)).toBe(1);
    expect(chunkBounds(2)).toEqual({ startM: 2 * CHUNK_WIDTH_M, endM: 3 * CHUNK_WIDTH_M });
  });
});

describe('zones', () => {
  it('spans the full height unless it declares vertical bounds', () => {
    const zone = definition.zones[0]!;
    expect(zoneContains(zone, 280, -100)).toBe(true);
    expect(zoneContains(zone, 280, 100)).toBe(true);
    expect(zoneContains(zone, 10, 0)).toBe(false);

    const bounded = { ...zone, topY: -2, bottomY: 2 };
    expect(zoneContains(bounded, 280, 0)).toBe(true);
    expect(zoneContains(bounded, 280, 5)).toBe(false);
  });
});
