import { describe, expect, it } from 'vitest';
import { formatRegionIssues, validateRegionDefinition } from '../src/index.js';
import type { RegionDefinition, RegionIssue } from '../src/index.js';
import { regionWith, validRegion } from './fixture.js';

/** Validate and return the codes reported, so assertions read as a list of faults. */
function codes(definition: RegionDefinition): string[] {
  return validateRegionDefinition(definition).issues.map((issue: RegionIssue) => issue.code);
}

/** Deep-clone the fixture so a test can reach in and break one field. */
function broken(mutate: (definition: RegionDefinition) => void): RegionDefinition {
  const definition = structuredClone(validRegion()) as RegionDefinition;
  mutate(definition);
  return definition;
}

describe('a well-formed region', () => {
  it('passes with no errors and no warnings', () => {
    const result = validateRegionDefinition(validRegion());
    expect(formatRegionIssues(result.issues)).toBe('');
    expect(result.valid).toBe(true);
  });

  it('reports every problem in one pass rather than throwing on the first', () => {
    // An author fixing a region should fix it once, not run the tool eleven times.
    const result = validateRegionDefinition(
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

  it('rejects a building drawn on a layer the region does not have', () => {
    const result = codes(
      broken((definition) => {
        definition.buildings[2]!.parallaxLayerId = 'layer_imaginary';
      }),
    );
    expect(result).toContain('building.unknown_layer');
  });

  it('warns about a decorative building with an entrance nothing will use', () => {
    const result = validateRegionDefinition(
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
    const result = codes(regionWith({ spawnPoints: [] }));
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
    const result = validateRegionDefinition(
      broken((definition) => {
        definition.spawnPoints[2]!.yM = 9;
      }),
    );
    expect(result.warnings.map((issue) => issue.code)).toContain('spawn.y_contradicts_lane');
  });

  it('rejects a spawn outside the region', () => {
    const result = codes(
      broken((definition) => {
        definition.spawnPoints[0]!.xM = 9000;
      }),
    );
    expect(result).toContain('spawn.outside_region');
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

describe('the region itself', () => {
  it('rejects a default spawn outside the region extent', () => {
    const result = codes(
      broken((definition) => {
        (definition.region as { defaultSpawnM: number }).defaultSpawnM = 5000;
      }),
    );
    expect(result).toContain('region.spawn_outside');
  });

  it('rejects a region with no timezone, because region time is region-specific', () => {
    const result = codes(
      broken((definition) => {
        (definition.region as { timezone: string }).timezone = '';
      }),
    );
    expect(result).toContain('region.missing_timezone');
  });

  it('warns about a road that runs off the end of the region', () => {
    const result = validateRegionDefinition(
      broken((definition) => {
        definition.roads[1]!.endM = 900;
      }),
    );
    expect(result.warnings.map((issue) => issue.code)).toContain('road.outside_region');
  });
});

describe('issue formatting', () => {
  it('renders severity, path, message, code and any hint', () => {
    const result = validateRegionDefinition(regionWith({ spawnPoints: [] }));
    const text = formatRegionIssues(result.errors);
    expect(text).toContain('ERROR');
    expect(text).toContain('spawnPoints');
    expect(text).toContain('[spawn.no_player_default]');
    expect(text).toContain('nowhere to appear');
  });
});
