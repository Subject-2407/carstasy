import { describe, expect, it } from 'vitest';
import { formatRegionIssues, validateAreaDefinition, validateRegionSource } from '../src/index.js';
import type { AreaDefinition, RegionDefinition, RegionIssue } from '../src/index.js';
import { areaWith, validArea, validRegionSource } from './fixture.js';

/** Validate and return the codes reported, so assertions read as a list of faults. */
function codes(area: AreaDefinition): string[] {
  return validateAreaDefinition(area).issues.map((issue: RegionIssue) => issue.code);
}

/** Deep-clone the fixture so a test can reach in and break one field. */
function broken(mutate: (definition: AreaDefinition) => void): AreaDefinition {
  const definition = structuredClone(validArea()) as AreaDefinition;
  mutate(definition);
  return definition;
}

/** Deep-clone the region source so a test can reach in and break one field. */
function brokenSource(mutate: (source: RegionDefinition) => void): RegionDefinition {
  const source = structuredClone(validRegionSource()) as RegionDefinition;
  mutate(source);
  return source;
}

describe('a well-formed area', () => {
  it('passes with no errors and no warnings', () => {
    const result = validateAreaDefinition(validArea());
    expect(formatRegionIssues(result.issues)).toBe('');
    expect(result.valid).toBe(true);
  });

  it('reports every problem in one pass rather than throwing on the first', () => {
    // An author fixing an area should fix it once, not run the tool eleven times.
    const result = validateAreaDefinition(
      broken((definition) => {
        (definition as { schemaVersion: number }).schemaVersion = 2;
        definition.spawnPoints = [];
        definition.roads[0]!.lanes[0]!.links = [{ to: 'road_nowhere_0', kind: 'adjacent' }];
      }),
    );
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
    expect(result.valid).toBe(false);
  });
});

describe('lanes are data, not paint (invariant 5)', () => {
  it('rejects a link to a lane that does not exist', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[0]!.links = [{ to: 'road_ghost_0', kind: 'adjacent' }];
      }),
    );
    expect(result).toContain('lane.unknown_link_target');
  });

  it('rejects a lane change declared between lanes that do not neighbour', () => {
    /*
     * "Adjacent" is a claim about geometry as well as permission. Two lanes three
     * indices apart are 3.75 m and two lanes of traffic away from each other, and a
     * vehicle allowed to slide between them would cross both.
     */
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[1]!.index = 4;
        definition.roads[0]!.lanes[0]!.links = [{ to: 'road_main_1', kind: 'adjacent' }];
      }),
    );
    expect(result).toContain('lane.adjacent_not_neighbour');
  });

  it('rejects a lane change declared across two different roads', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[0]!.links = [{ to: 'road_side_0', kind: 'adjacent' }];
      }),
    );
    expect(result).toContain('lane.adjacent_across_roads');
  });

  it('rejects a junction link whose node does not list both lanes', () => {
    // The node and the lanes have to agree, or routing believes in a connection the
    // junction has never heard of.
    const result = codes(
      broken((definition) => {
        definition.nodes[0]!.laneIds = ['road_main_1'];
      }),
    );
    expect(result).toContain('lane.node_missing_lane');
  });

  it('rejects a junction link with no node at all', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[1]!.links = [{ to: 'road_side_0', kind: 'junction' }];
      }),
    );
    expect(result).toContain('lane.junction_without_node');
  });

  it('rejects two lanes of one road sharing an index', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[1]!.index = 0;
      }),
    );
    expect(result).toContain('lane.duplicate_index');
  });

  it('rejects a duplicate lane id across roads', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[1]!.lanes[0]!.id = 'road_main_0';
      }),
    );
    expect(result).toContain('lane.duplicate_id');
  });

  it('rejects a lane that admits nothing', () => {
    // An empty list is almost always a half-finished restriction, and it silently
    // makes the lane undrivable; omitting the field is how you admit everything.
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[0]!.allowedVehicleCategories = [];
      }),
    );
    expect(result).toContain('lane.admits_nothing');
  });

  it('rejects an entry node that does not exist', () => {
    const result = codes(
      broken((definition) => {
        definition.roads[0]!.lanes[1]!.entryNodes = ['node_imaginary'];
      }),
    );
    expect(result).toContain('lane.unknown_entry_node');
  });
});

describe('parallax is visual only (invariant 9)', () => {
  it('requires exactly one gameplay layer', () => {
    expect(
      codes(
        broken((definition) => {
          definition.parallaxLayers[4]!.factor = 0.9;
        }),
      ),
    ).toContain('parallax.no_gameplay_layer');

    expect(
      codes(
        broken((definition) => {
          definition.parallaxLayers[3]!.factor = 1;
        }),
      ),
    ).toContain('parallax.multiple_gameplay_layers');
  });

  it('rejects a depth order that contradicts the parallax factors', () => {
    // Draw order and factor are two statements of the same depth. When they disagree
    // a distant skyline renders over the road, and catching it here beats catching it
    // in a screenshot.
    const result = codes(
      broken((definition) => {
        definition.parallaxLayers[1]!.factor = 0.9;
      }),
    );
    expect(result).toContain('parallax.depth_factor_disagree');
  });

  it('rejects a foreground layer drawn behind gameplay', () => {
    const result = codes(
      broken((definition) => {
        definition.parallaxLayers[0]!.occludesGameplay = true;
      }),
    );
    expect(result).toContain('parallax.foreground_behind_gameplay');
  });

  it('rejects two layers at one depth', () => {
    const result = codes(
      broken((definition) => {
        definition.parallaxLayers[2]!.depth = 3;
      }),
    );
    expect(result).toContain('parallax.duplicate_depth');
  });

  it('rejects a tiled layer with no artwork to tile', () => {
    const result = codes(
      broken((definition) => {
        definition.parallaxLayers[2]!.tile = true;
      }),
    );
    expect(result).toContain('parallax.tile_without_asset');
  });
});

describe('pedestrian paths are a separate surface (SRS §9.4)', () => {
  it('lets only a crossing span lanes', () => {
    const result = codes(
      broken((definition) => {
        definition.pedestrianPaths[0]!.crossesLaneIds = ['road_main_0'];
      }),
    );
    expect(result).toContain('path.crosses_without_crossing');
  });

  it('rejects a crossing over a lane that does not exist', () => {
    const result = codes(
      broken((definition) => {
        definition.pedestrianPaths[1]!.crossesLaneIds = ['road_ghost_0'];
      }),
    );
    expect(result).toContain('path.unknown_crossed_lane');
  });

  it('rejects a path serving a building that is not there', () => {
    const result = codes(
      broken((definition) => {
        definition.pedestrianPaths[0]!.servesBuildingIds = ['building_imaginary'];
      }),
    );
    expect(result).toContain('path.unknown_building');
  });
});

describe('buildings', () => {
  it('rejects an enterable building with no way in', () => {
    const result = codes(
      broken((definition) => {
        delete definition.buildings[1]!.entrance;
      }),
    );
    expect(result).toContain('building.missing_entrance');
  });

  it('rejects a door that leads nowhere', () => {
    const result = codes(
      broken((definition) => {
        delete definition.buildings[1]!.entrance!.interiorId;
      }),
    );
    expect(result).toContain('building.entrance_without_interior');
  });

  it('rejects an entrance outside the building it belongs to', () => {
    const result = codes(
      broken((definition) => {
        definition.buildings[1]!.entrance!.xM = 400;
      }),
    );
    expect(result).toContain('building.entrance_outside');
  });

  it('rejects a special building with no service', () => {
    const result = codes(
      broken((definition) => {
        delete definition.buildings[0]!.service;
      }),
    );
    expect(result).toContain('building.missing_service');
  });

  it('rejects a building drawn on a layer the area does not have', () => {
    const result = codes(
      broken((definition) => {
        definition.buildings[2]!.parallaxLayerId = 'layer_imaginary';
      }),
    );
    expect(result).toContain('building.unknown_layer');
  });

  it('warns about a decorative building with an entrance nothing will use', () => {
    const result = validateAreaDefinition(
      broken((definition) => {
        definition.buildings[2]!.entrance = { xM: 210, standY: -3 };
      }),
    );
    expect(result.warnings.map((issue) => issue.code)).toContain('building.decorative_entrance');
    expect(result.valid).toBe(true);
  });
});

describe('spawn points', () => {
  it('requires somewhere for a player with no saved position to arrive', () => {
    const result = codes(areaWith({ spawnPoints: [] }));
    expect(result).toContain('spawn.no_player_default');
  });

  it('rejects a spawn into a lane that does not exist', () => {
    const result = codes(
      broken((definition) => {
        definition.spawnPoints[2]!.laneId = 'road_ghost_0';
      }),
    );
    expect(result).toContain('spawn.unknown_lane');
  });

  it('warns when a spawn declares a y that contradicts its lane', () => {
    // Two answers to one question. The lane wins; the point of saying so is that the
    // author knows which one was ignored.
    const result = validateAreaDefinition(
      broken((definition) => {
        definition.spawnPoints[2]!.yM = 9;
      }),
    );
    expect(result.warnings.map((issue) => issue.code)).toContain('spawn.y_contradicts_lane');
  });

  it('rejects a spawn outside the area', () => {
    const result = codes(
      broken((definition) => {
        definition.spawnPoints[0]!.xM = 9000;
      }),
    );
    expect(result).toContain('spawn.outside_area');
  });

  it('rejects an interior exit that names no interior', () => {
    const result = codes(
      broken((definition) => {
        definition.spawnPoints[1]!.kind = 'interior_exit';
      }),
    );
    expect(result).toContain('spawn.exit_without_interior');
  });
});

describe('zones', () => {
  it('requires the override each kind of zone exists to state', () => {
    expect(
      codes(
        broken((definition) => {
          delete definition.zones[0]!.acousticZone;
        }),
      ),
    ).toContain('zone.missing_field');

    expect(
      codes(
        broken((definition) => {
          delete definition.zones[1]!.surface;
        }),
      ),
    ).toContain('zone.missing_field');
  });

  it('rejects a reverb mix outside 0..1', () => {
    const result = codes(
      broken((definition) => {
        definition.zones[0]!.reverbMix = 1.5;
      }),
    );
    expect(result).toContain('zone.bad_reverb_mix');
  });

  it('rejects a zone that ends before it starts', () => {
    const result = codes(
      broken((definition) => {
        definition.zones[0]!.endM = 10;
      }),
    );
    expect(result).toContain('zone.bad_extent');
  });
});

describe('props (SRS §8A.3)', () => {
  it('rejects a duplicate prop id', () => {
    const result = codes(
      broken((definition) => {
        definition.props = [...definition.props, { ...definition.props[0]!, xM: 200 }];
      }),
    );
    expect(result).toContain('prop.duplicate_id');
  });

  it('rejects a prop with no asset', () => {
    const result = codes(
      broken((definition) => {
        definition.props[0]!.assetId = '';
      }),
    );
    expect(result).toContain('prop.missing_asset');
  });

  it('rejects a prop outside the area', () => {
    const result = codes(
      broken((definition) => {
        definition.props[0]!.xM = 9000;
      }),
    );
    expect(result).toContain('prop.outside_area');
  });

  it('rejects a prop drawn on a layer the area does not have', () => {
    const result = codes(
      broken((definition) => {
        definition.props[0]!.parallaxLayerId = 'layer_imaginary';
      }),
    );
    expect(result).toContain('prop.unknown_layer');
  });
});

/**
 * A junction wired correctly into the fixture, for the rules to be broken against.
 *
 * Added by a helper rather than to `validArea()` itself: a junction suppresses
 * generated frontages and street furniture across its clearance, so putting one in the
 * shared fixture would quietly change what every generation test is counting.
 */
function withJunction(mutate: (definition: AreaDefinition) => void = () => {}): AreaDefinition {
  return broken((definition) => {
    definition.nodes = [
      ...definition.nodes,
      { id: 'node_junction', xM: 122, yM: 0, laneIds: ['road_main_0', 'road_main_1'] },
    ];
    definition.intersections = [
      {
        id: 'junction_a',
        roadId: 'road_main',
        xM: 122,
        widthM: 7,
        arms: ['far', 'near'],
        nodeId: 'node_junction',
        signal: {
          id: 'signal_a',
          assetId: 'env_testville_traffic_signal_01',
          phases: [
            { aspect: 'green', seconds: 30 },
            { aspect: 'amber', seconds: 4 },
            { aspect: 'red', seconds: 26 },
          ],
          offsetSeconds: 0,
        },
        crossingPathIds: ['path_crossing_a'],
      },
    ];
    mutate(definition);
  });
}

describe('intersections (SRS §7.3.8, §9.3)', () => {
  it('accepts a junction wired to a road, a node and a crossing', () => {
    expect(codes(withJunction())).toEqual([]);
  });

  it('rejects one pointing at a road, a node or a crossing that is not there', () => {
    expect(codes(withJunction((d) => { d.intersections[0]!.roadId = 'road_ghost'; }))).toContain(
      'intersection.unknown_road',
    );
    expect(codes(withJunction((d) => { d.intersections[0]!.nodeId = 'node_ghost'; }))).toContain(
      'intersection.unknown_node',
    );
    expect(
      codes(withJunction((d) => { d.intersections[0]!.crossingPathIds = ['path_ghost']; })),
    ).toContain('intersection.unknown_crossing');
  });

  it('rejects a crossing that is not a crossing, or is nowhere near the junction', () => {
    expect(
      codes(withJunction((d) => { d.intersections[0]!.crossingPathIds = ['path_main_north']; })),
    ).toContain('intersection.crossing_wrong_kind');
    /*
     * A crossing drifted a block away still connects the pavements, so nothing *looks*
     * broken — but the signal controlling it is nowhere near it and the zebra ends up
     * painted across open road.
     */
    expect(codes(withJunction((d) => { d.intersections[0]!.xM = 300; }))).toContain(
      'intersection.crossing_not_at_junction',
    );
  });

  it('rejects a junction with no arms, a bad width, or a duplicate arm', () => {
    expect(codes(withJunction((d) => { d.intersections[0]!.arms = []; }))).toContain(
      'intersection.no_arms',
    );
    expect(codes(withJunction((d) => { d.intersections[0]!.widthM = 0; }))).toContain(
      'intersection.bad_width',
    );
    expect(codes(withJunction((d) => { d.intersections[0]!.arms = ['far', 'far']; }))).toContain(
      'intersection.duplicate_arm',
    );
  });

  it('rejects a mouth that runs off the end of its road', () => {
    expect(codes(withJunction((d) => { d.intersections[0]!.xM = 399; }))).toContain(
      'intersection.off_road',
    );
  });

  it('rejects two junctions whose clearances overlap', () => {
    // Two mouths sharing a stretch of kerb would each cut the other in half, and the
    // generator would leave a gap in the frontage the width of both.
    const codesFor = codes(
      withJunction((d) => {
        d.intersections = [
          d.intersections[0]!,
          { ...d.intersections[0]!, id: 'junction_b', xM: 126 },
        ];
      }),
    );
    expect(codesFor).toContain('intersection.overlapping');
  });

  it('rejects duplicate junction and signal ids', () => {
    expect(
      codes(
        withJunction((d) => {
          d.intersections = [d.intersections[0]!, { ...d.intersections[0]!, xM: 300 }];
        }),
      ),
    ).toContain('intersection.duplicate_id');
    expect(
      codes(
        withJunction((d) => {
          d.intersections = [
            d.intersections[0]!,
            { ...d.intersections[0]!, id: 'junction_b', xM: 300 },
          ];
        }),
      ),
    ).toContain('signal.duplicate_id');
  });

  it('rejects a signal with no phases, no art, or a phase of no length', () => {
    expect(codes(withJunction((d) => { d.intersections[0]!.signal!.phases = []; }))).toContain(
      'signal.no_phases',
    );
    expect(codes(withJunction((d) => { d.intersections[0]!.signal!.assetId = ''; }))).toContain(
      'signal.no_asset',
    );
    expect(
      codes(withJunction((d) => { d.intersections[0]!.signal!.phases[0]!.seconds = 0; })),
    ).toContain('signal.bad_phase_length');
  });

  it('warns about a boulevard that never stops, because its cross street never goes', () => {
    /*
     * The cross street's program is *derived* as the complement of this one, so a
     * signal with no red phase releases nothing and nobody may ever walk over the
     * crossings it declares. Legitimate on a slip road, almost never what somebody
     * meant on a boulevard — a warning, not an error.
     */
    expect(
      codes(
        withJunction((d) => {
          d.intersections[0]!.signal!.phases = [{ aspect: 'green', seconds: 60 }];
        }),
      ),
    ).toContain('signal.never_red');
  });

  it('warns about an offset outside the cycle, and about a junction with no crossing', () => {
    expect(codes(withJunction((d) => { d.intersections[0]!.signal!.offsetSeconds = 90; }))).toContain(
      'signal.offset_outside_cycle',
    );
    expect(codes(withJunction((d) => { d.intersections[0]!.crossingPathIds = []; }))).toContain(
      'intersection.no_crossing',
    );
  });

  it('rejects a junction node listing a lane that does not exist', () => {
    expect(
      codes(
        withJunction((d) => {
          d.nodes[d.nodes.length - 1]!.laneIds = ['road_ghost_0'];
        }),
      ),
    ).toContain('intersection.unknown_node_lane');
  });
});

describe('the area itself', () => {
  it('rejects a default spawn outside the area extent', () => {
    const result = codes(
      broken((definition) => {
        (definition.area as { defaultSpawnM: number }).defaultSpawnM = 5000;
      }),
    );
    expect(result).toContain('area.spawn_outside');
  });

  it('warns about a road that runs off the end of the area', () => {
    const result = validateAreaDefinition(
      broken((definition) => {
        definition.roads[1]!.endM = 900;
      }),
    );
    expect(result.warnings.map((issue) => issue.code)).toContain('road.outside_area');
  });
});

describe('region composition (SRS §7.1, §63.13)', () => {
  it('passes a region and the area(s) inside it with no errors', () => {
    const result = validateRegionSource(validRegionSource());
    expect(result.valid).toBe(true);
  });

  it('rejects a region with no areas', () => {
    const result = validateRegionSource(
      brokenSource((source) => {
        (source.region as unknown as { areaIds: string[] }).areaIds = [];
      }),
    );
    expect(result.errors.map((issue) => issue.code)).toContain('region.no_areas');
  });

  it('rejects a defaultAreaId that is not one of the region\'s areas', () => {
    const result = validateRegionSource(
      brokenSource((source) => {
        (source.region as { defaultAreaId: string }).defaultAreaId = 'nowhere';
      }),
    );
    expect(result.errors.map((issue) => issue.code)).toContain('region.unknown_default_area');
  });

  it('rejects a region with no timezone, because region time is region-specific', () => {
    const result = validateRegionSource(
      brokenSource((source) => {
        (source.region as { timezone: string }).timezone = '';
      }),
    );
    expect(result.errors.map((issue) => issue.code)).toContain('region.missing_timezone');
  });

  it('aggregates area-level issues too, with the area id in the path', () => {
    const result = validateRegionSource(
      brokenSource((source) => {
        (source.areas[0] as unknown as { spawnPoints: unknown[] }).spawnPoints = [];
      }),
    );
    expect(result.errors.map((issue) => issue.code)).toContain('spawn.no_player_default');
    expect(result.errors.some((issue) => issue.path.startsWith('areas[testville_main].'))).toBe(true);
  });
});

describe('area links (SRS §6.1.2)', () => {
  /** A second area, linking back to `testville_main` so links resolve both ways. */
  function otherArea(): AreaDefinition {
    const clone = structuredClone(validArea()) as AreaDefinition;
    (clone.area as { id: string }).id = 'testville_other';
    (clone.area as unknown as { links: unknown[] }).links = [
      { toAreaId: 'testville_main', kind: 'boulevard', atM: 5, arrivalM: 500 },
    ];
    return clone;
  }

  function sourceWithLink(patch: Partial<RegionDefinition['areas'][number]['area']['links'][number]>): RegionDefinition {
    const source = validRegionSource() as RegionDefinition;
    const main = structuredClone(source.areas[0]!) as AreaDefinition;
    (main.area as unknown as { links: unknown[] }).links = [
      { toAreaId: 'testville_other', kind: 'boulevard', atM: 500, arrivalM: 10, ...patch },
    ];
    (source.region as unknown as { areaIds: string[] }).areaIds = ['testville_main', 'testville_other'];
    return { ...source, areas: [main, otherArea()] };
  }

  it('rejects a link whose target has no link back', () => {
    const source = validRegionSource() as RegionDefinition;
    const main = structuredClone(source.areas[0]!) as AreaDefinition;
    (main.area as unknown as { links: unknown[] }).links = [
      { toAreaId: 'testville_other', kind: 'boulevard', atM: 500, arrivalM: 10 },
    ];
    (source.region as unknown as { areaIds: string[] }).areaIds = ['testville_main', 'testville_other'];
    const lonely = structuredClone(validArea()) as AreaDefinition;
    (lonely.area as { id: string }).id = 'testville_other';
    // No links back to testville_main.
    const result = validateRegionSource({ ...source, areas: [main, lonely] });
    expect(result.errors.map((issue) => issue.code)).toContain('link.not_reciprocated');
  });

  it('passes a link that resolves to a real area within both extents', () => {
    const result = validateRegionSource(sourceWithLink({}));
    expect(result.valid).toBe(true);
  });

  it('rejects a link to an area that is not in the region', () => {
    const result = validateRegionSource(sourceWithLink({ toAreaId: 'nowhere' }));
    expect(result.errors.map((issue) => issue.code)).toContain('link.unknown_target');
  });

  it('rejects a link an area declares to itself', () => {
    const result = validateRegionSource(sourceWithLink({ toAreaId: 'testville_main' }));
    expect(result.errors.map((issue) => issue.code)).toContain('link.self_link');
  });

  it('rejects an anchor outside the declaring area\'s own extent', () => {
    const result = validateRegionSource(sourceWithLink({ atM: 9000 }));
    expect(result.errors.map((issue) => issue.code)).toContain('link.at_outside_area');
  });

  it('rejects an arrival point outside the target area\'s extent', () => {
    const result = validateRegionSource(sourceWithLink({ arrivalM: 9000 }));
    expect(result.errors.map((issue) => issue.code)).toContain('link.arrival_outside_target');
  });

  it('rejects two links anchored at the same point', () => {
    const source = validRegionSource() as RegionDefinition;
    const main = structuredClone(source.areas[0]!) as AreaDefinition;
    (main.area as unknown as { links: unknown[] }).links = [
      { toAreaId: 'testville_other', kind: 'boulevard', atM: 500, arrivalM: 10 },
      { toAreaId: 'testville_other', kind: 'freeway', atM: 500, arrivalM: 20 },
    ];
    (source.region as unknown as { areaIds: string[] }).areaIds = ['testville_main', 'testville_other'];
    const result = validateRegionSource({ ...source, areas: [main, otherArea()] });
    expect(result.errors.map((issue) => issue.code)).toContain('link.overlapping_anchor');
  });
});

describe('issue formatting', () => {
  it('renders severity, path, message, code and any hint', () => {
    const result = validateAreaDefinition(areaWith({ spawnPoints: [] }));
    const text = formatRegionIssues(result.errors);
    expect(text).toContain('ERROR');
    expect(text).toContain('spawnPoints');
    expect(text).toContain('[spawn.no_player_default]');
    expect(text).toContain('nowhere to appear');
  });
});
