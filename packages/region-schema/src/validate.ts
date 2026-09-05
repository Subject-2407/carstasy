/**
 * Region and area definition validation.
 *
 * An area is data, and the whole bet of the design is that a new area is *only* data
 * (SRS §27.4). That bet only pays off if bad data fails at build time with a message
 * that says what is wrong — otherwise every authoring mistake becomes a runtime
 * mystery, and the answer to "why can't I drive down this street" turns out to be a
 * lane id with a typo in it.
 *
 * So this is deliberately unforgiving about references. A lane link to a lane that
 * does not exist, a door to a building that is not there, a crossing over a lane on
 * another road, an area link to an area that is not in the region: all errors, all
 * named.
 *
 * Hand-written rather than a schema library, matching `tools/asset-validator`: the
 * shape is small and stable, and the interesting checks are relational — that a
 * junction lists the lane that claims to leave through it — which a shape validator
 * cannot see anyway.
 */

import { GAMEPLAY_PARALLAX_FACTOR, isForeground } from './parallax.js';
import { pathsTouch } from './pedestrian.js';
import { laneCentreY } from './road.js';
import { intersectionClearance, intersectionMouth, signalCycleSeconds } from './intersection.js';
import type { AreaDefinition, RegionDefinition } from './definition.js';
import type { Lane, Road } from './road.js';
import type { Zone } from './surfaces.js';
import type { Region } from '@carstasy/shared-types';
import type { ZoneKind } from '@carstasy/shared-types';

export type IssueSeverity = 'error' | 'warning';

export interface RegionIssue {
  severity: IssueSeverity;
  /** Stable machine-readable code, e.g. `lane.unknown_link_target`. */
  code: string;
  /** Where in the definition, e.g. `roads[2].lanes[1].links[0]`. */
  path: string;
  message: string;
  hint?: string;
}

export interface RegionValidationResult {
  valid: boolean;
  issues: readonly RegionIssue[];
  errors: readonly RegionIssue[];
  warnings: readonly RegionIssue[];
}

class Report {
  readonly issues: RegionIssue[] = [];

  error(code: string, path: string, message: string, hint?: string): void {
    this.issues.push(hint === undefined ? { severity: 'error', code, path, message } : { severity: 'error', code, path, message, hint });
  }

  warn(code: string, path: string, message: string, hint?: string): void {
    this.issues.push(hint === undefined ? { severity: 'warning', code, path, message } : { severity: 'warning', code, path, message, hint });
  }
}

/** Collect duplicate values, preserving first-seen order. */
function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

// ---------------------------------------------------------------------------
// Region-level checks
// ---------------------------------------------------------------------------

function checkRegion(region: Region, report: Report): void {
  if (region.areaIds.length === 0) {
    report.error(
      'region.no_areas',
      'region.areaIds',
      `region "${region.id}" declares no areas`,
      'A region with nothing playable inside it is not a region yet.',
    );
  }
  for (const duplicate of duplicates(region.areaIds)) {
    report.error('region.duplicate_area_id', 'region.areaIds', `duplicate area id "${duplicate}"`);
  }
  if (!region.areaIds.includes(region.defaultAreaId)) {
    report.error(
      'region.unknown_default_area',
      'region.defaultAreaId',
      `defaultAreaId "${region.defaultAreaId}" is not one of the region's areaIds`,
    );
  }
  if (region.timezone.length === 0) {
    report.error(
      'region.missing_timezone',
      'region.timezone',
      'a region must declare an IANA timezone',
      'Region time is region-specific and never the player’s device clock (SRS §63.1).',
    );
  }
}

// ---------------------------------------------------------------------------
// Area-level checks
// ---------------------------------------------------------------------------

function checkArea(area: AreaDefinition, report: Report): void {
  if (area.schemaVersion !== 1) {
    report.error(
      'area.bad_schema_version',
      'schemaVersion',
      `unsupported schemaVersion ${String(area.schemaVersion)}`,
      'A baked area package built against a different schema will not load correctly.',
    );
  }

  const { widthM, defaultSpawnM } = area.area;
  if (!(widthM > 0)) {
    report.error('area.bad_width', 'area.widthM', `widthM must be positive, got ${widthM}`);
  }
  if (defaultSpawnM < 0 || defaultSpawnM > widthM) {
    report.error(
      'area.spawn_outside',
      'area.defaultSpawnM',
      `defaultSpawnM ${defaultSpawnM} is outside the area's 0..${widthM} m extent`,
    );
  }
}

function checkAreaLinks(areas: readonly AreaDefinition[], report: Report): void {
  const areaIds = new Set(areas.map((area) => area.area.id));

  areas.forEach((area, areaIndex) => {
    const seenAtM = new Map<number, number>();

    area.area.links.forEach((link, linkIndex) => {
      const path = `areas[${areaIndex}].area.links[${linkIndex}]`;
      if (!areaIds.has(link.toAreaId)) {
        report.error(
          'link.unknown_target',
          path,
          `area "${area.area.id}" links to unknown area "${link.toAreaId}"`,
        );
      }
      if (link.toAreaId === area.area.id) {
        report.error('link.self_link', path, `area "${area.area.id}" links to itself`);
      }
      if (link.atM < 0 || link.atM > area.area.widthM) {
        report.error(
          'link.at_outside_area',
          path,
          `link at ${link.atM} m is outside area "${area.area.id}"'s 0..${area.area.widthM} m extent`,
        );
      }
      const target = areas.find((candidate) => candidate.area.id === link.toAreaId);
      if (target !== undefined && (link.arrivalM < 0 || link.arrivalM > target.area.widthM)) {
        report.error(
          'link.arrival_outside_target',
          path,
          `link arrives at ${link.arrivalM} m, outside area "${link.toAreaId}"'s 0..${target.area.widthM} m extent`,
        );
      }
      /*
       * Links resolve both ways (SRS §6.1.2 "every link is bidirectional"). Missing the
       * reverse leaves a real place a player can drive out of but never back into, which
       * reads as a bug rather than a one-way road nobody authored on purpose.
       */
      if (target !== undefined && !target.area.links.some((back) => back.toAreaId === area.area.id)) {
        report.error(
          'link.not_reciprocated',
          path,
          `area "${area.area.id}" links to "${link.toAreaId}", which has no link back`,
        );
      }

      const clash = seenAtM.get(link.atM);
      if (clash !== undefined) {
        report.error(
          'link.overlapping_anchor',
          path,
          `link shares atM ${link.atM} with area.links[${clash}]`,
          'Two links anchored at the same point are indistinguishable to a player crossing it.',
        );
      }
      seenAtM.set(link.atM, linkIndex);
    });
  });
}

function checkParallax(area: AreaDefinition, report: Report): void {
  const layers = area.parallaxLayers;
  if (layers.length === 0) {
    report.error('parallax.empty', 'parallaxLayers', 'an area must declare at least a gameplay layer');
    return;
  }

  for (const duplicate of duplicates(layers.map((layer) => layer.id))) {
    report.error('parallax.duplicate_id', 'parallaxLayers', `duplicate layer id "${duplicate}"`);
  }
  for (const duplicate of duplicates(layers.map((layer) => String(layer.depth)))) {
    report.error(
      'parallax.duplicate_depth',
      'parallaxLayers',
      `two layers share depth ${duplicate}`,
      'Depth is the draw order; two layers at the same depth draw in an undefined order.',
    );
  }

  const gameplay = layers.filter((layer) => layer.factor === GAMEPLAY_PARALLAX_FACTOR);
  if (gameplay.length === 0) {
    report.error(
      'parallax.no_gameplay_layer',
      'parallaxLayers',
      `no layer has factor ${GAMEPLAY_PARALLAX_FACTOR}`,
      'The gameplay layer is the anchor every other factor is defined against, and the layer world-space entities draw on.',
    );
  } else if (gameplay.length > 1) {
    report.error(
      'parallax.multiple_gameplay_layers',
      'parallaxLayers',
      `${gameplay.length} layers have factor ${GAMEPLAY_PARALLAX_FACTOR}: ${gameplay.map((layer) => layer.id).join(', ')}`,
    );
  }

  layers.forEach((layer, index) => {
    const path = `parallaxLayers[${index}]`;
    if (layer.factor < 0) {
      report.error('parallax.negative_factor', path, `factor ${layer.factor} is negative`);
    }
    if (layer.tile === true && layer.assetId === undefined) {
      report.error('parallax.tile_without_asset', path, `layer "${layer.id}" is tiled but declares no assetId`);
    }
  });

  /*
   * Depth must agree with factor. A layer that moves faster is nearer, so it has to
   * draw later; a set where they disagree renders a distant skyline over the road and
   * the mistake is far easier to see here than in a screenshot.
   */
  const byDepth = [...layers].sort((a, b) => a.depth - b.depth);
  for (let index = 1; index < byDepth.length; index++) {
    const nearer = byDepth[index] as (typeof byDepth)[number];
    const further = byDepth[index - 1] as (typeof byDepth)[number];
    if (nearer.factor < further.factor) {
      report.error(
        'parallax.depth_factor_disagree',
        'parallaxLayers',
        `"${nearer.id}" draws in front of "${further.id}" but moves slower (${nearer.factor} < ${further.factor})`,
        'Ordering layers by depth must produce ascending parallax factors.',
      );
    }
  }

  const gameplayLayer = gameplay[0];
  if (gameplayLayer !== undefined) {
    for (const layer of layers) {
      if (layer.id === gameplayLayer.id) continue;
      const foreground = isForeground(layer);
      if (foreground && layer.depth < gameplayLayer.depth) {
        report.error(
          'parallax.foreground_behind_gameplay',
          'parallaxLayers',
          `"${layer.id}" occludes gameplay but is drawn behind it`,
        );
      }
      if (!foreground && layer.depth > gameplayLayer.depth) {
        report.error(
          'parallax.background_in_front',
          'parallaxLayers',
          `"${layer.id}" is a background layer but is drawn in front of gameplay`,
        );
      }
    }
  }
}

function checkRoads(area: AreaDefinition, report: Report): void {
  for (const duplicate of duplicates(area.roads.map((road) => road.id))) {
    report.error('road.duplicate_id', 'roads', `duplicate road id "${duplicate}"`);
  }

  const nodeIds = new Set(area.nodes.map((node) => node.id));
  const { widthM } = area.area;

  area.roads.forEach((road, roadIndex) => {
    const path = `roads[${roadIndex}]`;
    if (!(road.endM > road.startM)) {
      report.error('road.bad_extent', path, `road "${road.id}" ends at ${road.endM} m, at or before its start ${road.startM} m`);
    }
    if (road.startM < 0 || road.endM > widthM) {
      report.warn(
        'road.outside_area',
        path,
        `road "${road.id}" spans ${road.startM}..${road.endM} m, outside the area's 0..${widthM} m`,
      );
    }
    if (!(road.speedLimitKph > 0)) {
      report.error('road.bad_speed_limit', path, `road "${road.id}" has a non-positive speed limit`);
    }
    if (road.lanes.length === 0) {
      report.error('road.no_lanes', path, `road "${road.id}" declares no lanes`, 'A road with no lanes is undrivable and cannot be navigated.');
    }

    for (const duplicate of duplicates(road.lanes.map((lane) => String(lane.index)))) {
      report.error(
        'lane.duplicate_index',
        `${path}.lanes`,
        `road "${road.id}" has two lanes at index ${duplicate}`,
        'Lane index derives the centreline, so two lanes at one index occupy the same band.',
      );
    }

    road.lanes.forEach((lane, index) => {
      const lanePath = `${path}.lanes[${index}]`;
      if (!Number.isInteger(lane.index)) {
        report.error('lane.fractional_index', lanePath, `lane "${lane.id}" has a fractional index ${lane.index}`);
      }
      if (lane.direction !== 1 && lane.direction !== -1) {
        report.error('lane.bad_direction', lanePath, `lane "${lane.id}" direction must be -1 or 1, got ${String(lane.direction)}`);
      }
      if (lane.speedLimitKph !== undefined && !(lane.speedLimitKph > 0)) {
        report.error('lane.bad_speed_limit', lanePath, `lane "${lane.id}" has a non-positive speed limit`);
      }
      if (lane.widthM !== undefined && !(lane.widthM > 0)) {
        report.error('lane.bad_width', lanePath, `lane "${lane.id}" has a non-positive width`);
      }
      if (lane.allowedVehicleCategories?.length === 0) {
        report.error(
          'lane.admits_nothing',
          lanePath,
          `lane "${lane.id}" declares an empty allowedVehicleCategories`,
          'Omit the field to admit everything; an empty list admits nothing and makes the lane unusable.',
        );
      }
      for (const node of lane.entryNodes ?? []) {
        if (!nodeIds.has(node)) {
          report.error('lane.unknown_entry_node', lanePath, `lane "${lane.id}" enters from unknown node "${node}"`);
        }
      }
      for (const node of lane.exitNodes ?? []) {
        if (!nodeIds.has(node)) {
          report.error('lane.unknown_exit_node', lanePath, `lane "${lane.id}" exits through unknown node "${node}"`);
        }
      }
    });
  });

  for (const duplicate of duplicates(area.roads.flatMap((road) => road.lanes.map((lane) => lane.id)))) {
    report.error(
      'lane.duplicate_id',
      'roads',
      `duplicate lane id "${duplicate}"`,
      'Lane ids are referenced from links, spawns and crossings, so they must be unique across the area.',
    );
  }
}

function checkLaneLinks(area: AreaDefinition, report: Report, laneIndex: Map<string, { road: Road; lane: Lane }>): void {
  const nodesById = new Map(area.nodes.map((node) => [node.id, node]));

  area.roads.forEach((road, roadIndex) => {
    road.lanes.forEach((lane, index) => {
      (lane.links ?? []).forEach((link, linkIndex) => {
        const path = `roads[${roadIndex}].lanes[${index}].links[${linkIndex}]`;
        const target = laneIndex.get(link.to);
        if (target === undefined) {
          report.error('lane.unknown_link_target', path, `lane "${lane.id}" links to unknown lane "${link.to}"`);
          return;
        }
        if (link.to === lane.id) {
          report.error('lane.self_link', path, `lane "${lane.id}" links to itself`);
          return;
        }
        if (link.minHandling !== undefined && (link.minHandling < 0 || link.minHandling > 100)) {
          report.error('lane.bad_min_handling', path, `minHandling ${link.minHandling} is outside 0..100`);
        }

        if (link.kind === 'adjacent') {
          /*
           * An adjacent link is a lane change — sideways, at speed, within one road.
           * Declaring one across roads or across a gap means a vehicle could slide
           * over a central reservation, so both are errors rather than warnings.
           */
          if (target.road.id !== road.id) {
            report.error(
              'lane.adjacent_across_roads',
              path,
              `lane "${lane.id}" claims lane "${link.to}" on road "${target.road.id}" is adjacent`,
              'Adjacent means a lane change within one road. Use "merge" or "junction" between roads.',
            );
          } else if (Math.abs(target.lane.index - lane.index) !== 1) {
            report.error(
              'lane.adjacent_not_neighbour',
              path,
              `lanes "${lane.id}" (index ${lane.index}) and "${link.to}" (index ${target.lane.index}) are not neighbouring`,
            );
          }
        }

        if (link.kind === 'junction') {
          if (link.viaNode === undefined) {
            report.error('lane.junction_without_node', path, `junction link from "${lane.id}" to "${link.to}" names no viaNode`);
          } else {
            const node = nodesById.get(link.viaNode);
            if (node === undefined) {
              report.error('lane.unknown_via_node', path, `junction link goes via unknown node "${link.viaNode}"`);
            } else if (!node.laneIds.includes(lane.id) || !node.laneIds.includes(link.to)) {
              report.error(
                'lane.node_missing_lane',
                path,
                `node "${link.viaNode}" does not list both "${lane.id}" and "${link.to}"`,
                'A junction and the lanes that use it must agree, or routing sees a connection the node does not.',
              );
            }
          }
        }
      });
    });
  });

  area.nodes.forEach((node, index) => {
    for (const laneId of node.laneIds) {
      if (!laneIndex.has(laneId)) {
        report.error('node.unknown_lane', `nodes[${index}]`, `node "${node.id}" lists unknown lane "${laneId}"`);
      }
    }
    if (node.laneIds.length < 2) {
      report.warn(
        'node.degenerate',
        `nodes[${index}]`,
        `node "${node.id}" joins ${node.laneIds.length} lane(s)`,
        'A junction connecting fewer than two lanes connects nothing.',
      );
    }
  });
}

function checkPaths(area: AreaDefinition, report: Report, laneIndex: Map<string, { road: Road; lane: Lane }>): void {
  const pathIds = new Set(area.pedestrianPaths.map((path) => path.id));
  const buildingIds = new Set(area.buildings.map((building) => building.id));

  for (const duplicate of duplicates(area.pedestrianPaths.map((path) => path.id))) {
    report.error('path.duplicate_id', 'pedestrianPaths', `duplicate pedestrian path id "${duplicate}"`);
  }

  area.pedestrianPaths.forEach((walk, index) => {
    const at = `pedestrianPaths[${index}]`;
    if (!(walk.endM > walk.startM)) {
      report.error('path.bad_extent', at, `path "${walk.id}" ends at or before it starts`);
    }
    if (walk.widthM !== undefined && !(walk.widthM > 0)) {
      report.error('path.bad_width', at, `path "${walk.id}" has a non-positive width`);
    }
    for (const other of walk.connectsToPathIds ?? []) {
      if (!pathIds.has(other)) {
        report.error('path.unknown_connection', at, `path "${walk.id}" connects to unknown path "${other}"`);
        continue;
      }
      /*
       * Connected surfaces have to meet. Two paths that declare each other but do not
       * overlap put an avatar on the far one from a standing start, which reads as a
       * teleport — and the usual cause is a crossing drawn too shallow to reach the
       * pavement it serves.
       */
      const target = area.pedestrianPaths.find((candidate) => candidate.id === other);
      if (target !== undefined && !pathsTouch(walk, target)) {
        report.warn(
          'path.connection_not_touching',
          at,
          `paths "${walk.id}" and "${other}" are connected but their surfaces do not overlap`,
          'An avatar stepping between them would jump the gap. Widen one, or join them with a third path.',
        );
      }
    }
    for (const building of walk.servesBuildingIds ?? []) {
      if (!buildingIds.has(building)) {
        report.error('path.unknown_building', at, `path "${walk.id}" serves unknown building "${building}"`);
      }
    }
    if (walk.crossesLaneIds !== undefined && walk.kind !== 'crossing') {
      report.error(
        'path.crosses_without_crossing',
        at,
        `path "${walk.id}" is a "${walk.kind}" but declares crossesLaneIds`,
        'Only a crossing may span lanes; anywhere else pedestrians and vehicles are on separate surfaces (SRS §9.4).',
      );
    }
    for (const laneId of walk.crossesLaneIds ?? []) {
      if (!laneIndex.has(laneId)) {
        report.error('path.unknown_crossed_lane', at, `crossing "${walk.id}" crosses unknown lane "${laneId}"`);
      }
    }
  });
}

function checkBuildings(area: AreaDefinition, report: Report): void {
  const layerIds = new Set(area.parallaxLayers.map((layer) => layer.id));

  for (const duplicate of duplicates(area.buildings.map((building) => building.id))) {
    report.error('building.duplicate_id', 'buildings', `duplicate building id "${duplicate}"`);
  }

  area.buildings.forEach((building, index) => {
    const at = `buildings[${index}]`;
    if (!(building.widthM > 0) || !(building.heightM > 0)) {
      report.error('building.bad_size', at, `building "${building.id}" has a non-positive size`);
    }
    if (building.assetId.length === 0) {
      report.error('building.missing_asset', at, `building "${building.id}" declares no assetId`);
    }
    if (building.parallaxLayerId !== undefined && !layerIds.has(building.parallaxLayerId)) {
      report.error('building.unknown_layer', at, `building "${building.id}" draws on unknown layer "${building.parallaxLayerId}"`);
    }

    const needsEntrance = building.kind === 'enterable' || building.kind === 'special';
    if (needsEntrance && building.entrance === undefined) {
      report.error(
        'building.missing_entrance',
        at,
        `${building.kind} building "${building.id}" has no entrance`,
        'A player has no way in, so the building is decorative whatever it claims to be.',
      );
    }
    if (!needsEntrance && building.entrance !== undefined) {
      report.warn('building.decorative_entrance', at, `decorative building "${building.id}" declares an entrance that nothing will use`);
    }
    if (building.kind === 'special' && building.service === undefined) {
      report.error('building.missing_service', at, `special building "${building.id}" declares no service`);
    }
    if (building.entrance !== undefined) {
      const { startM, endM } = { startM: building.xM, endM: building.xM + building.widthM };
      if (building.entrance.xM < startM || building.entrance.xM > endM) {
        report.error(
          'building.entrance_outside',
          `${at}.entrance`,
          `entrance at ${building.entrance.xM} m is outside building "${building.id}" (${startM}..${endM} m)`,
        );
      }
      if (needsEntrance && building.entrance.interiorId === undefined) {
        report.error(
          'building.entrance_without_interior',
          `${at}.entrance`,
          `${building.kind} building "${building.id}" has a door that leads nowhere`,
        );
      }
    }
  });
}

function checkSpawns(area: AreaDefinition, report: Report, laneIndex: Map<string, { road: Road; lane: Lane }>): void {
  for (const duplicate of duplicates(area.spawnPoints.map((spawn) => spawn.id))) {
    report.error('spawn.duplicate_id', 'spawnPoints', `duplicate spawn point id "${duplicate}"`);
  }

  if (!area.spawnPoints.some((spawn) => spawn.kind === 'player_default')) {
    report.error(
      'spawn.no_player_default',
      'spawnPoints',
      'no player_default spawn point',
      'A player arriving with no saved position would have nowhere to appear.',
    );
  }

  area.spawnPoints.forEach((spawn, index) => {
    const at = `spawnPoints[${index}]`;
    if (spawn.laneId === undefined && spawn.yM === undefined) {
      report.error('spawn.no_position', at, `spawn "${spawn.id}" declares neither a laneId nor a yM`);
    }
    if (spawn.laneId !== undefined) {
      const target = laneIndex.get(spawn.laneId);
      if (target === undefined) {
        report.error('spawn.unknown_lane', at, `spawn "${spawn.id}" spawns into unknown lane "${spawn.laneId}"`);
      } else if (spawn.yM !== undefined && Math.abs(spawn.yM - laneCentreY(target.road, target.lane)) > 0.01) {
        report.warn(
          'spawn.y_contradicts_lane',
          at,
          `spawn "${spawn.id}" declares y ${spawn.yM} m but lane "${spawn.laneId}" is at ${laneCentreY(target.road, target.lane)} m`,
          'The lane wins. Drop the yM rather than leaving two answers in the data.',
        );
      }
    }
    if (spawn.facing !== 1 && spawn.facing !== -1) {
      report.error('spawn.bad_facing', at, `spawn "${spawn.id}" facing must be -1 or 1`);
    }
    if (spawn.xM < 0 || spawn.xM > area.area.widthM) {
      report.error('spawn.outside_area', at, `spawn "${spawn.id}" at ${spawn.xM} m is outside the area`);
    }
    if (spawn.kind === 'interior_exit' && spawn.fromInteriorId === undefined) {
      report.error('spawn.exit_without_interior', at, `interior_exit spawn "${spawn.id}" names no interior`);
    }
    if (spawn.kind === 'event_start' && spawn.gridOrder === undefined) {
      report.warn('spawn.grid_without_order', at, `event_start spawn "${spawn.id}" has no gridOrder, so grid position is undefined`);
    }
  });
}

/**
 * Junctions, their crossings and their signals (SRS §7.3.8).
 *
 * The rules are mostly about the two ways a junction can be a lie. It can point at
 * things that are not there — a road, a node, a crossing — and it can *claim* to
 * control traffic while its signal program says nothing. Both produce a street that
 * looks right and behaves wrongly, which is the failure mode the whole validator is
 * for.
 */
function checkIntersections(
  area: AreaDefinition,
  report: Report,
  laneIndex: Map<string, { road: Road; lane: Lane }>,
): void {
  const roadIds = new Set(area.roads.map((road) => road.id));
  const nodeIds = new Set(area.nodes.map((node) => node.id));
  const pathIds = new Map(area.pedestrianPaths.map((path) => [path.id, path]));

  for (const duplicate of duplicates(area.intersections.map((junction) => junction.id))) {
    report.error(
      'intersection.duplicate_id',
      'intersections',
      `duplicate intersection id "${duplicate}"`,
    );
  }
  for (const duplicate of duplicates(
    area.intersections.flatMap((junction) => (junction.signal === undefined ? [] : [junction.signal.id])),
  )) {
    report.error('signal.duplicate_id', 'intersections', `duplicate signal id "${duplicate}"`);
  }

  const sorted = [...area.intersections].sort((a, b) => a.xM - b.xM);
  for (let index = 1; index < sorted.length; index++) {
    const left = sorted[index - 1] as (typeof sorted)[number];
    const right = sorted[index] as (typeof sorted)[number];
    if (intersectionClearance(left).endM > intersectionClearance(right).startM) {
      report.error(
        'intersection.overlapping',
        'intersections',
        `junctions "${left.id}" and "${right.id}" overlap at ${right.xM} m`,
        'Two mouths sharing a stretch of kerb would each cut the other in half, and the generator would leave a gap in the frontage the width of both.',
      );
    }
  }

  area.intersections.forEach((junction, index) => {
    const at = `intersections[${index}]`;

    if (!roadIds.has(junction.roadId)) {
      report.error('intersection.unknown_road', at, `junction "${junction.id}" is on unknown road "${junction.roadId}"`);
    }
    if (!nodeIds.has(junction.nodeId)) {
      report.error(
        'intersection.unknown_node',
        at,
        `junction "${junction.id}" names unknown node "${junction.nodeId}"`,
        'A junction is where lanes meet, so it needs a RoadNode for them to meet at — turns through it are lane links via that node, never proximity (SRS §9.3).',
      );
    }
    if (!(junction.widthM > 0)) {
      report.error('intersection.bad_width', at, `junction "${junction.id}" has a non-positive mouth width`);
    }
    if (junction.arms.length === 0) {
      report.error(
        'intersection.no_arms',
        at,
        `junction "${junction.id}" has no arms`,
        'A junction with no cross street is a stop line in the middle of a road.',
      );
    }
    for (const duplicate of duplicates([...junction.arms])) {
      report.error('intersection.duplicate_arm', at, `junction "${junction.id}" declares the "${duplicate}" arm twice`);
    }

    const road = area.roads.find((candidate) => candidate.id === junction.roadId);
    const mouth = intersectionMouth(junction);
    if (road !== undefined && (mouth.startM < road.startM || mouth.endM > road.endM)) {
      report.error(
        'intersection.off_road',
        at,
        `junction "${junction.id}" spans ${mouth.startM}–${mouth.endM} m, outside road "${road.id}" (${road.startM}–${road.endM} m)`,
      );
    }

    if (junction.crossingPathIds.length === 0) {
      report.warn(
        'intersection.no_crossing',
        at,
        `junction "${junction.id}" has no crossing`,
        'People cross at junctions. One without a crossing leaves pedestrians on whichever pavement they started on.',
      );
    }
    for (const pathId of junction.crossingPathIds) {
      const path = pathIds.get(pathId);
      if (path === undefined) {
        report.error('intersection.unknown_crossing', at, `junction "${junction.id}" names unknown path "${pathId}"`);
        continue;
      }
      if (path.kind !== 'crossing') {
        report.error(
          'intersection.crossing_wrong_kind',
          at,
          `junction "${junction.id}" names "${pathId}", which is a "${path.kind}" and not a crossing`,
        );
      }
      /*
       * A crossing belonging to a junction has to be *at* it. One drifted a block away
       * still connects the pavements, so nothing looks broken — but the signal
       * controlling it is nowhere near, and the zebra ends up painted across open road.
       */
      const clearance = intersectionClearance(junction);
      if (path.endM < clearance.startM || path.startM > clearance.endM) {
        report.error(
          'intersection.crossing_not_at_junction',
          at,
          `crossing "${pathId}" (${path.startM}–${path.endM} m) is outside junction "${junction.id}" (${clearance.startM}–${clearance.endM} m)`,
        );
      }
    }

    const signal = junction.signal;
    if (signal === undefined) return;

    if (signal.assetId.length === 0) {
      report.error('signal.no_asset', at, `signal "${signal.id}" declares no assetId`);
    }
    if (signal.phases.length === 0) {
      report.error(
        'signal.no_phases',
        at,
        `signal "${signal.id}" declares no phases`,
        'A signal is a function of time over its phase list; an empty one can only ever show red.',
      );
    }
    signal.phases.forEach((phase, phaseIndex) => {
      if (!(phase.seconds > 0)) {
        report.error(
          'signal.bad_phase_length',
          `${at}.signal.phases[${phaseIndex}]`,
          `phase ${phaseIndex} of signal "${signal.id}" lasts ${phase.seconds} s`,
        );
      }
    });
    const cycle = signalCycleSeconds(signal);
    if (cycle > 0 && (signal.offsetSeconds < 0 || signal.offsetSeconds >= cycle)) {
      report.warn(
        'signal.offset_outside_cycle',
        at,
        `signal "${signal.id}" is offset ${signal.offsetSeconds} s into a ${cycle} s cycle`,
        'It still works — the reading wraps — but an offset outside the cycle hides what it actually is.',
      );
    }
    /*
     * A signalled junction whose boulevard never rests on red never lets the cross
     * street move, and never lets anybody walk over the crossings it declares. That is
     * a legitimate thing to author on a slip road and almost never what somebody meant
     * on a boulevard, so it is a warning rather than an error.
     */
    if (signal.phases.length > 0 && !signal.phases.some((phase) => phase.aspect === 'red')) {
      report.warn(
        'signal.never_red',
        at,
        `signal "${signal.id}" never shows red`,
        'The cross street\u2019s program is derived as the complement of this one, so a boulevard that never stops is a cross street that never goes.',
      );
    }

    // Everything a lane needs to turn through this junction has to be reachable from it.
    const node = area.nodes.find((candidate) => candidate.id === junction.nodeId);
    if (node !== undefined) {
      for (const laneId of node.laneIds) {
        if (!laneIndex.has(laneId)) {
          report.error(
            'intersection.unknown_node_lane',
            at,
            `node "${node.id}" at junction "${junction.id}" lists unknown lane "${laneId}"`,
          );
        }
      }
    }
  });
}

function checkProps(area: AreaDefinition, report: Report): void {
  const layerIds = new Set(area.parallaxLayers.map((layer) => layer.id));

  for (const duplicate of duplicates(area.props.map((prop) => prop.id))) {
    report.error('prop.duplicate_id', 'props', `duplicate prop id "${duplicate}"`);
  }

  area.props.forEach((prop, index) => {
    const at = `props[${index}]`;
    if (prop.assetId.length === 0) {
      report.error('prop.missing_asset', at, `prop "${prop.id}" declares no assetId`);
    }
    if (prop.xM < 0 || prop.xM > area.area.widthM) {
      report.error('prop.outside_area', at, `prop "${prop.id}" at ${prop.xM} m is outside the area`);
    }
    if (!layerIds.has(prop.parallaxLayerId)) {
      report.error('prop.unknown_layer', at, `prop "${prop.id}" draws on unknown layer "${prop.parallaxLayerId}"`);
    }
  });
}

function checkZones(area: AreaDefinition, report: Report): void {
  for (const duplicate of duplicates(area.zones.map((zone) => zone.id))) {
    report.error('zone.duplicate_id', 'zones', `duplicate zone id "${duplicate}"`);
  }

  const required: Readonly<Partial<Record<ZoneKind, keyof Zone>>> = {
    acoustic: 'acousticZone',
    surface: 'surface',
    event: 'eventId',
    trigger: 'triggerId',
  };

  area.zones.forEach((zone, index) => {
    const at = `zones[${index}]`;
    if (!(zone.endM > zone.startM)) {
      report.error('zone.bad_extent', at, `zone "${zone.id}" ends at or before it starts`);
    }
    if (zone.topY !== undefined && zone.bottomY !== undefined && !(zone.bottomY > zone.topY)) {
      report.error('zone.bad_bounds', at, `zone "${zone.id}" has bottomY at or above topY`);
    }
    if (zone.reverbMix !== undefined && (zone.reverbMix < 0 || zone.reverbMix > 1)) {
      report.error('zone.bad_reverb_mix', at, `zone "${zone.id}" reverbMix ${zone.reverbMix} is outside 0..1`);
    }
    const field = required[zone.kind];
    if (field !== undefined && zone[field] === undefined) {
      report.error(
        'zone.missing_field',
        at,
        `${zone.kind} zone "${zone.id}" declares no ${String(field)}`,
        'Systems read the override off the zone rather than working it out themselves (CLAUDE.md invariant 6), so an absent one means nothing happens.',
      );
    }
  });
}

/**
 * Validate one area on its own terms.
 *
 * Returns every problem found in one pass rather than throwing on the first, so an
 * author fixes an area once instead of running the tool repeatedly. Deliberately does
 * not check area links resolve — that needs every area in the region at once, and lives
 * in `validateRegionSource`/`checkAreaLinks`.
 */
export function validateAreaDefinition(area: AreaDefinition): RegionValidationResult {
  const report = new Report();

  const laneIndex = new Map<string, { road: Road; lane: Lane }>();
  for (const road of area.roads) {
    for (const lane of road.lanes) {
      if (!laneIndex.has(lane.id)) laneIndex.set(lane.id, { road, lane });
    }
  }

  checkArea(area, report);
  checkParallax(area, report);
  checkRoads(area, report);
  checkLaneLinks(area, report, laneIndex);
  checkPaths(area, report, laneIndex);
  checkBuildings(area, report);
  checkSpawns(area, report, laneIndex);
  checkZones(area, report);
  checkProps(area, report);
  checkIntersections(area, report, laneIndex);

  const errors = report.issues.filter((issue) => issue.severity === 'error');
  const warnings = report.issues.filter((issue) => issue.severity === 'warning');
  return { valid: errors.length === 0, issues: report.issues, errors, warnings };
}

/**
 * Validate a whole region: its own identity, every area inside it, and the links
 * between them.
 */
export function validateRegionSource(source: RegionDefinition): RegionValidationResult {
  const report = new Report();
  checkRegion(source.region, report);
  checkAreaLinks(source.areas, report);

  const issues: RegionIssue[] = [...report.issues];
  for (const area of source.areas) {
    for (const issue of validateAreaDefinition(area).issues) {
      issues.push({ ...issue, path: `areas[${area.area.id}].${issue.path}` });
    }
  }

  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  return { valid: errors.length === 0, issues, errors, warnings };
}

/** One-line-per-issue rendering, for a CLI or a test failure message. */
export function formatRegionIssues(issues: readonly RegionIssue[]): string {
  return issues
    .map((issue) => {
      const head = `${issue.severity === 'error' ? 'ERROR' : 'warn '} ${issue.path}: ${issue.message} [${issue.code}]`;
      return issue.hint === undefined ? head : `${head}\n        ${issue.hint}`;
    })
    .join('\n');
}
