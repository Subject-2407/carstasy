import { describe, expect, it } from 'vitest';
import {
  CHUNK_WIDTH_M,
  LANE_SPACING_M,
  NATIVE_WIDTH,
  PIXELS_PER_METER,
  getGenerationProfile,
} from '@carstasy/game-data';
import {
  chunkCountOf,
  clearGenerationCache,
  generateChunkFill,
  intersectionClearance,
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

  it('declares the eight-layer parallax structure with one gameplay layer', () => {
    // Six before the environment pass. `clouds` and `skyline_canyon` were added: the
    // first is the only thing in the renderer that moves without the camera, the second
    // is a third hillside distance between the sign's ridge and the boulevard's roofs.
    // `skyline_far_beacon` and `skyline_far_halo` are the transmitter's obstruction
    // light and the halo around the sign's own core, each split onto its own layer so
    // it can animate on a clock the sign's steady core does not share.
    expect(definition.parallaxLayers.length).toBe(10);
    expect(definition.parallaxLayers.filter((layer) => layer.factor === 1).length).toBe(1);
    expect(definition.parallaxLayers.map((layer) => layer.id)).toEqual([
      'sky',
      'clouds',
      'skyline_far',
      'skyline_far_beacon',
      'skyline_far_halo',
      'skyline_canyon',
      'buildings_mid',
      'buildings_main',
      'gameplay',
      'foreground',
    ]);
  });

  it('gives the sky a horizon to brighten to, well above the ground row', () => {
    /*
     * The sky gradient's brightest step lands on the crest of the hills, not on the
     * facade line. Running the ramp all the way down to the street buries five of its
     * six stops behind the hillside and leaves the visible sky as one flat band — which
     * is the bug the gradient replaced, reintroduced.
     */
    const sky = definition.parallaxLayers.find((layer) => layer.id === 'sky');
    expect(sky?.gradientHorizonPx).toBeDefined();
    expect(sky!.gradientHorizonPx!).toBeGreaterThan(0);
    expect(sky!.gradientHorizonPx!).toBeLessThan(HOLLYWOOD_LAYOUT.facadeScreenY);
  });

  it('drifts the cloud layer by whole pixels, and drifts nothing else', () => {
    for (const layer of definition.parallaxLayers) {
      if (layer.id === 'clouds') {
        expect(layer.driftPxPerSecond).toBeDefined();
        expect(Number.isInteger(layer.driftPxPerSecond)).toBe(true);
        expect(layer.tile).toBe(true);
      } else {
        // Drift on a layer of placed objects would walk a building down the street.
        expect(layer.driftPxPerSecond, layer.id).toBeUndefined();
      }
    }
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

describe('generation is per chunk, not baked into the package (P2A-T9/T10)', () => {
  const profile = getGenerationProfile(definition.area.generation.profile);
  /** A spread of chunks across the whole 64 km, so every district is represented. */
  const sampleChunks = (): number[] => {
    const count = chunkCountOf(definition);
    const step = Math.max(1, Math.floor(count / 40));
    const indices: number[] = [];
    for (let index = 0; index < count; index += step) indices.push(index);
    return indices;
  };

  it('ships the authored skeleton only, so the package stays small at any width', () => {
    /*
     * The change that made 64 km affordable. Fill used to be merged in here, and at this
     * width that would be roughly 1,200 generated buildings and 20,000 props — about a
     * megabyte and a half of committed JSON, rewritten whole on every seed change and
     * downloaded in full before the player could move.
     */
    const packaged = baked.area!.definition;
    expect(packaged.buildings).toEqual(definition.buildings);
    expect(packaged.props).toEqual(definition.props);
    expect(packaged.props).toEqual([]);
  });

  it('generates the fill the package no longer carries', () => {
    let buildings = 0;
    let props = 0;
    for (const index of sampleChunks()) {
      const fill = generateChunkFill(definition, profile, index);
      buildings += fill.buildings.length;
      props += fill.props.length;
    }
    expect(buildings).toBeGreaterThan(0);
    expect(props).toBeGreaterThan(0);
  });

  it('never generates a building with gameplay semantics', () => {
    let seen = 0;
    for (const index of sampleChunks()) {
      for (const building of generateChunkFill(definition, profile, index).buildings) {
        seen++;
        expect(building.kind).toBe('decorative');
        expect(building.entrance).toBeUndefined();
        expect(building.service).toBeUndefined();
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('manifests every asset the profile can emit, not just the ones the skeleton names', () => {
    /*
     * The manifest is what the client preloads from. With fill generated per chunk the
     * skeleton names a dozen frontages and no furniture at all, so a manifest built by
     * walking it would preload almost nothing and the street would assemble itself out
     * of missing textures four hundred chunks in.
     */
    const assetIds = new Set(baked.area!.manifest.assetIds);
    expect(assetIds.has('env_hollywood_streetlight_01')).toBe(true);
    expect(assetIds.has('env_hollywood_palm_01')).toBe(true);
    expect(assetIds.has('env_hollywood_terrazzo_star_01')).toBe(true);
    expect(assetIds.has('road_sidewalk_terrazzo_01')).toBe(true);
    expect(assetIds.has('road_chipseal_lane_01')).toBe(true);
    // And the full five-piece kit for a style only the generator can pick.
    for (const piece of ['ground_01', 'door_01', 'floor_01', 'floor_02', 'roof_01']) {
      expect(assetIds.has(`building_moderne_${piece}`), piece).toBe(true);
    }
  });

  it('crosses the whole area with the hill layers rather than repeating them', () => {
    /*
     * Hills that repeat are the one thing a player reads as fake immediately — the
     * Hollywood sign coming round again is not a mountain, it is wallpaper. There is no
     * "do not tile" mode; a tile sprite simply never reaches its wrap if the panel is
     * wider than the whole drive at that layer's factor, which is a relationship between
     * three numbers and exactly the kind that rots silently when one of them is retuned.
     *
     * A layer at factor `f` shows panel columns `[scrollX * f, scrollX * f + 640)`, so
     * covering the area needs `areaPx * f + NATIVE_WIDTH` of panel. The streamer runs a
     * chunk past each end, so the camera travels a little further than the area itself.
     */
    const areaPx = HOLLYWOOD_LAYOUT.widthM * PIXELS_PER_METER;
    const travelPx = areaPx + CHUNK_WIDTH_M * PIXELS_PER_METER;
    for (const [id, panelPx] of Object.entries(HOLLYWOOD_LAYOUT.nonRepeatingPanelPx)) {
      const layer = definition.parallaxLayers.find((candidate) => candidate.id === id);
      expect(layer, id).toBeDefined();
      const needed = travelPx * (layer?.factor ?? 0) + NATIVE_WIDTH;
      expect(panelPx, `${id} repeats: ${panelPx}px panel, ${Math.ceil(needed)}px needed`).toBeGreaterThanOrEqual(
        needed,
      );
    }
  });

  it('keeps the Hollywood Sign on screen from every district, which is what it is for', () => {
    /*
     * The sign is the area's one landmark, and the real one is visible from most of Los
     * Angeles because it is four kilometres up a hill — not from one block of Vine.
     *
     * A background layer knows nothing about districts, but the parallax arithmetic still
     * decides this completely. The camera's 640 px window sits over panel columns
     * `[camera * factor, camera * factor + 640)`, so as the camera crosses the area those
     * windows sweep `travel * factor` columns, and anything that must stay in frame the
     * whole way has to fit in the band every window shares. That band shrinks as the
     * factor rises, which is the trap: pushing the hills *closer* is what makes the sign
     * come and go, and an earlier pass did exactly that and lost it from five districts.
     *
     * Checked at both ends plus every district boundary between, with a chunk of streamer
     * overscan either side, because the failure this guards is one that only shows up at
     * the extremes of the drive.
     */
    const layer = definition.parallaxLayers.find((candidate) => candidate.id === 'skyline_far');
    expect(layer, 'skyline_far').toBeDefined();
    const factor = layer?.factor ?? 0;
    const { fromPx, toPx } = HOLLYWOOD_LAYOUT.landmarkColumnsPx;

    /*
     * Checked against `landmarkFramePx`, not `NATIVE_WIDTH`.
     *
     * The render surface keeps the reference frame's shape and fits it to the window, so
     * the number of columns on screen is a property of the player's window: 1,920 at
     * 1080 rows, 1,688 at 950. Asserting against the widest possible frame is asserting
     * the thing that does not need to hold — the narrow frame is the one the sign falls
     * out of, and it fell out of it silently.
     */
    const frame = HOLLYWOOD_LAYOUT.landmarkFramePx;
    const overscanPx = CHUNK_WIDTH_M * PIXELS_PER_METER;
    const areaPx = HOLLYWOOD_LAYOUT.widthM * PIXELS_PER_METER;
    for (let px = -overscanPx; px <= areaPx + overscanPx; px += HOLLYWOOD_LAYOUT.districtLengthM * PIXELS_PER_METER) {
      // The camera's left edge, which is what the parallax offset is taken from.
      const windowLeft = (px - frame / 2) * factor;
      const screenFrom = fromPx - windowLeft;
      const screenTo = toPx - windowLeft;
      const atM = (px / PIXELS_PER_METER).toFixed(0);
      expect(screenFrom, `sign runs off the left at ${atM} m`).toBeGreaterThanOrEqual(0);
      expect(screenTo, `sign runs off the right at ${atM} m`).toBeLessThanOrEqual(frame);
    }
  });

  it('keeps the further hill layer the slower one', () => {
    /*
     * The relationship to preserve if these are ever retuned: a nearer layer moves faster
     * and therefore needs a *wider* panel to cross the drive without repeating, and the
     * ridge is the far one.
     *
     * Only the ridge is in `nonRepeatingPanelPx` now. The canyon's requirement passed
     * what a texture can hold when the render scale doubled — 17,000 pixels — so it
     * repeats, and the comparison that used to be made between two entries is made
     * against the requirement itself instead.
     */
    const far = definition.parallaxLayers.find((l) => l.id === 'skyline_far');
    const canyon = definition.parallaxLayers.find((l) => l.id === 'skyline_canyon');
    expect(far?.factor).toBeLessThan(canyon?.factor ?? 0);
    expect(Object.keys(HOLLYWOOD_LAYOUT.nonRepeatingPanelPx)).toEqual(['skyline_far']);
  });

  it('spaces the traffic lights the way an arterial does, not the way a lattice does', () => {
    /*
     * Junctions are dense; lights are not. Most cross streets on a boulevard give way,
     * and a signal on every one of them is what reads as generated rather than built.
     * The lights are hung on a subset at 300 m to 1 km, rolled per gap so they do not
     * fall into a rhythm of their own.
     */
    const signalled = definition.intersections
      .filter((junction) => junction.signal !== undefined)
      .map((junction) => junction.xM)
      .sort((a, b) => a - b);
    expect(signalled.length).toBeGreaterThan(1);
    expect(signalled.length).toBeLessThan(definition.intersections.length);

    const gaps = signalled.slice(1).map((xM, index) => xM - (signalled[index] as number));
    for (const gap of gaps) {
      expect(gap, `${gap} m between lights`).toBeGreaterThanOrEqual(HOLLYWOOD_LAYOUT.signalGapM.min);
      expect(gap, `${gap} m between lights`).toBeLessThanOrEqual(HOLLYWOOD_LAYOUT.signalGapM.max);
    }
    // And they are not all the same gap, which a fixed threshold would produce.
    expect(new Set(gaps.map((gap) => Math.round(gap))).size).toBeGreaterThan(1);
  });

  it('stands no authored building over a junction, whichever laid claim to the ground first', () => {
    /*
     * The junction grid and the frontages are laid out independently — one arithmetic,
     * one hand-placed — and `authoredGaps` only ever protects a junction from a
     * *generated* building, because it treats every authored building as ground already
     * spoken for. It was silent about the other direction: nothing stopped the theatre
     * district's 160 m grid landing squarely on the shop at 140-158 m, which is what the
     * far arm at the Chinese Theatre end of the boulevard used to do. Junctions are
     * nudged clear of every frontage for exactly this reason (`clearOfFrontages` in
     * `hollywood.ts`); this is what keeps that nudge from silently regressing.
     */
    for (const junction of definition.intersections) {
      const clearance = intersectionClearance(junction);
      for (const building of definition.buildings) {
        const overlaps =
          building.xM + building.widthM > clearance.startM && building.xM < clearance.endM;
        expect(overlaps, `${building.id} sits under ${junction.id}`).toBe(false);
      }
    }
  });

  it('divides the boulevard into eight even districts', () => {
    // Region > area > district. Eight equal stretches across 5,120 m, so every district
    // earns its place in the journey rather than in the atlas.
    expect(HOLLYWOOD_LAYOUT.widthM).toBe(5120);
    expect(HOLLYWOOD_LAYOUT.districtLengthM).toBe(640);
    expect(profile.districts.length).toBe(8);
    profile.districts.forEach((district, index) => {
      const expected = HOLLYWOOD_LAYOUT.districtLengthM * (index + 1);
      if (index === profile.districts.length - 1) {
        expect(district.untilM).toBe(Number.POSITIVE_INFINITY);
        return;
      }
      expect(district.untilM, district.id).toBe(expected);
    });
  });

  it('bakes the skeleton and none of the fill, however wide the area is', () => {
    /*
     * The property the size budget below was really guarding, asserted directly rather
     * than inferred from a byte count. Fill is generated per chunk (`generateChunkFill`)
     * and must never be merged back into the package: at 64 km that would be around
     * 2,900 facades and 29,000 props, a megabyte and a half of committed JSON rewritten
     * whole on every seed change.
     *
     * A byte count alone cannot tell that apart from the skeleton legitimately growing,
     * which is what happened when the boulevard gained a hundred and eighty junctions.
     */
    const definition = baked.area!.definition;
    expect(definition.props).toEqual([]);
    expect(definition.buildings.length).toBe(HOLLYWOOD_LAYOUT.frontageCount);
  });

  it('keeps the baked package to a size worth downloading before the player can move', () => {
    /*
     * A download budget, not a fill guard — the structural check above is the fill
     * guard now. What is in here is the authored skeleton: the chunk index, a hundred
     * and eighty junctions with their nodes, and the crossings either side of each of
     * them. That is a real and bounded cost, and it is what the area actually contains.
     *
     * Pretty-printed, which is roughly ten times what it compresses to over the wire
     * and is what makes the file diff sensibly in review.
     */
    const bytes = serializeBaked(baked.area).length;
    expect(bytes).toBeLessThan(700_000);
  });

  it('bakes byte-identical output for the same seed, twice', () => {
    // The determinism contract, exercised through the whole bake pipeline rather than
    // through the generator alone — this is what a change to the bake wiring, not just
    // the generator, would break.
    const first = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    const second = serializeBaked(bakeArea(hollywoodArea(), hollywoodInteriors()).area);
    expect(first).toBe(second);
  });

  it('generates a chunk identically from cold as from having driven there', () => {
    /*
     * The determinism contract that replaced "the bake was deterministic", and a
     * stronger one: it holds per chunk rather than per build, which is what lets the
     * client and the server agree about a street neither of them downloaded.
     */
    clearGenerationCache();
    const cold = generateChunkFill(definition, profile, 300);
    clearGenerationCache();
    for (let index = 290; index < 300; index++) generateChunkFill(definition, profile, index);
    expect(generateChunkFill(definition, profile, 300)).toEqual(cold);
  });

  it('changes character along the boulevard rather than repeating one district', () => {
    /*
     * The reason districts exist. A seed only ever varies *within* a character, so one
     * profile stretched over the whole boulevard would be the same three blocks
     * re-rolled — the street-level version of a background that loops every seven
     * seconds. Chunk 4 is in the theatre district (0–640 m) and chunk 32 up the canyon
     * (3,840–4,480 m); the eight districts are 640 m each across the 5,120 m area.
     */
    const stylesAt = (chunkIndex: number): Set<string> =>
      new Set(
        generateChunkFill(definition, profile, chunkIndex).buildings.map(
          (building) => building.assetId,
        ),
      );
    const theatre = stylesAt(4);
    const canyon = stylesAt(32);
    expect(theatre.size).toBeGreaterThan(0);
    expect(canyon.size).toBeGreaterThan(0);
    expect([...theatre].sort()).not.toEqual([...canyon].sort());

    // And the surface material underfoot changes with it.
    expect(generateChunkFill(definition, profile, 4).surfaces.pavingAssetId).toBe(
      'road_sidewalk_terrazzo_01',
    );
    expect(generateChunkFill(definition, profile, 32).surfaces.pavingAssetId).toBe(
      'road_sidewalk_dirt_01',
    );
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

    clearGenerationCache();
    const original = generateChunkFill(definition, profile, 6).buildings;
    const changed = generateChunkFill(reseeded, profile, 6).buildings;
    expect(changed).not.toEqual(original);

    // The skeleton — roads, authored buildings, spawns, zones — is exactly the same.
    expect(rebaked.area!.definition.roads).toEqual(baked.area!.definition.roads);
    expect(rebaked.area!.definition.buildings).toEqual(definition.buildings);
  });

  it('fails the bake loudly on a profile that cannot generate', () => {
    /*
     * The failure the bake still has to catch now that it no longer ships the fill: a
     * broken profile used to blow up here and would otherwise blow up in a player's
     * browser four hundred chunks into a boulevard instead.
     */
    const bogus = broken((area) => {
      (area.area as { generation: { profile: string } }).generation = {
        ...area.area.generation,
        profile: 'no_such_profile',
      };
    });
    const result = bakeArea(bogus, interiors);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('generation.unknown_profile');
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
      'venice',
      'santa_monica',
      'beverly_hills',
      'sunset_strip',
      'hollywood',
      'dtla',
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
