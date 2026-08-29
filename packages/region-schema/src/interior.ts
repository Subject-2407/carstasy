/**
 * Interiors: separately-loaded sub-maps (P2-T8, SRS §23.3).
 *
 * An interior is its own small world — its own walkable extent, its own props, its own
 * acoustics, its own way out — and it is loaded only when someone goes through the
 * door. That is the whole point of the split: a region with forty shops in it should
 * not be rendering forty shop interiors nobody is standing in.
 *
 * It is deliberately **not** a `RegionDefinition`. An interior has no weather, no
 * timezone, no roads and no parallax structure; giving it one would be inheriting a
 * dozen fields that are meaningless inside a garage and then having to decide what
 * they mean anyway. What it does have is a link back to the region and the door it
 * belongs to, so leaving is unambiguous.
 *
 * Note what an interior does keep: a `RegionState`-derived acoustic zone and lighting
 * override. Standing in a garage at 3 a.m. in the rain, the lighting is the garage's
 * and the reverb is the garage's, but the *time* and the *weather* are still the
 * region's — because there is one world state and interiors are inside it, not beside
 * it (CLAUDE.md invariant 6).
 */

import type { RegionDefinition } from './definition.js';
import type {
  AcousticZone,
  BuildingId,
  Facing,
  InteriorId,
  RegionId,
  SpawnPointId,
} from '@carstasy/shared-types';

/** Something inside an interior a player can walk up to and use. */
export interface InteriorFixture {
  id: string;
  /**
   * What using it does: `garage_storage`, `shop_counter`, `event_signup`.
   *
   * An opaque string dispatched on by whatever system owns that service. Interiors are
   * data, so adding a new kind of counter must not mean editing this file.
   */
  service: string;
  /** World x within the interior, metres. Interiors have their own origin. */
  xM: number;
  /** Where the avatar stands to use it. */
  standY: number;
  promptRadiusM?: number;
  assetId?: string;
}

/** Where an avatar appears, and where they leave from. */
export interface InteriorDoor {
  id: SpawnPointId;
  /** World x within the interior. */
  xM: number;
  standY: number;
  facing: Facing;
  /**
   * Region spawn point an avatar leaving through this door arrives at.
   *
   * Named rather than computed from the building's position. A shop whose door is
   * round the side, or one that comes out onto a different pavement, is then just data.
   */
  exitsToSpawnPointId: SpawnPointId;
}

export interface InteriorDefinition {
  schemaVersion: 1;
  id: InteriorId;
  /** The region and building this belongs to, so leaving is never ambiguous. */
  regionId: RegionId;
  buildingId: BuildingId;
  displayName: string;

  /** Walkable extent, metres, in the interior's own coordinates. */
  startM: number;
  endM: number;
  /** Walkable band across the room. */
  floorY: number;
  depthM: number;
  /** Ceiling height, metres. Drives the backdrop and where lights hang. */
  heightM: number;

  /** Backdrop asset. Art is swapped by changing this, never by touching code. */
  assetId: string;

  /**
   * Acoustics inside (SRS §21.6). Applied over the region's live weather and time,
   * never instead of them.
   */
  acousticZone: AcousticZone;
  /** `0..1` ambient light multiplier applied to the region's own lighting. */
  ambientScale?: number;

  doors: readonly InteriorDoor[];
  fixtures: readonly InteriorFixture[];
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** The walkable band of an interior floor, world metres. */
export function floorBand(interior: InteriorDefinition): { topY: number; bottomY: number } {
  const half = interior.depthM / 2;
  return { topY: interior.floorY - half, bottomY: interior.floorY + half };
}

/** Keep an avatar inside the room. */
export function clampToInterior(
  interior: InteriorDefinition,
  xM: number,
  yM: number,
): { xM: number; yM: number } {
  const band = floorBand(interior);
  return {
    xM: Math.min(Math.max(xM, interior.startM), interior.endM),
    yM: Math.min(Math.max(yM, band.topY), band.bottomY),
  };
}

/** Default reach for a fixture when it declares none, metres. */
export const DEFAULT_FIXTURE_REACH_M = 1.5;

/** Fixtures an avatar at this position could use, nearest first. */
export function reachableFixtures(
  interior: InteriorDefinition,
  xM: number,
): readonly { fixture: InteriorFixture; distanceM: number }[] {
  return interior.fixtures
    .map((fixture) => ({ fixture, distanceM: Math.abs(xM - fixture.xM) }))
    .filter(
      (entry) => entry.distanceM <= (entry.fixture.promptRadiusM ?? DEFAULT_FIXTURE_REACH_M),
    )
    .sort((a, b) => a.distanceM - b.distanceM);
}

/** The nearest usable fixture, or `null`. */
export function nearestFixture(
  interior: InteriorDefinition,
  xM: number,
): { fixture: InteriorFixture; distanceM: number } | null {
  return reachableFixtures(interior, xM)[0] ?? null;
}

/** The door an avatar at this position can leave through, or `null`. */
export function doorInReach(
  interior: InteriorDefinition,
  xM: number,
  reachM = DEFAULT_FIXTURE_REACH_M,
): InteriorDoor | null {
  let best: InteriorDoor | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const door of interior.doors) {
    const distance = Math.abs(xM - door.xM);
    if (distance > reachM || distance >= bestDistance) continue;
    best = door;
    bestDistance = distance;
  }
  return best;
}

/** Where an avatar arriving through a given door should be put down. */
export function arrivalAt(interior: InteriorDefinition, doorId?: SpawnPointId): InteriorDoor | null {
  if (doorId !== undefined) {
    return interior.doors.find((door) => door.id === doorId) ?? null;
  }
  return interior.doors[0] ?? null;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface InteriorIssue {
  severity: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
  hint?: string;
}

/**
 * Check an interior on its own terms.
 *
 * Deliberately does not take the region: an interior is loaded separately and must be
 * checkable separately, or the build would have to hold every region in memory to
 * validate one shop. Cross-checking that its `buildingId` exists and that the door it
 * exits to is real belongs with the region, and lives in `validateRegionInteriors`.
 */
export function validateInterior(interior: InteriorDefinition): readonly InteriorIssue[] {
  const issues: InteriorIssue[] = [];
  const fail = (code: string, path: string, message: string, hint?: string): void => {
    issues.push(hint === undefined ? { severity: 'error', code, path, message } : { severity: 'error', code, path, message, hint });
  };

  if (interior.schemaVersion !== 1) {
    fail('interior.bad_schema_version', 'schemaVersion', `unsupported version ${String(interior.schemaVersion)}`);
  }
  if (!(interior.endM > interior.startM)) {
    fail('interior.bad_extent', 'startM', `interior "${interior.id}" ends at or before it starts`);
  }
  if (!(interior.depthM > 0) || !(interior.heightM > 0)) {
    fail('interior.bad_size', 'depthM', `interior "${interior.id}" has a non-positive size`);
  }
  if (interior.assetId.length === 0) {
    fail('interior.missing_asset', 'assetId', `interior "${interior.id}" declares no backdrop`);
  }
  if (interior.ambientScale !== undefined && (interior.ambientScale < 0 || interior.ambientScale > 1)) {
    fail('interior.bad_ambient', 'ambientScale', `ambientScale ${interior.ambientScale} is outside 0..1`);
  }

  if (interior.doors.length === 0) {
    fail(
      'interior.no_doors',
      'doors',
      `interior "${interior.id}" has no doors`,
      'A player who walked in would have no way out, which is a softlock rather than a room.',
    );
  }

  const doorIds = new Set<string>();
  interior.doors.forEach((door, index) => {
    const path = `doors[${index}]`;
    if (doorIds.has(door.id)) fail('interior.duplicate_door', path, `duplicate door id "${door.id}"`);
    doorIds.add(door.id);
    if (door.xM < interior.startM || door.xM > interior.endM) {
      fail('interior.door_outside', path, `door "${door.id}" is outside the room`);
    }
    if (door.facing !== 1 && door.facing !== -1) {
      fail('interior.bad_door_facing', path, `door "${door.id}" facing must be -1 or 1`);
    }
  });

  const fixtureIds = new Set<string>();
  interior.fixtures.forEach((fixture, index) => {
    const path = `fixtures[${index}]`;
    if (fixtureIds.has(fixture.id)) {
      fail('interior.duplicate_fixture', path, `duplicate fixture id "${fixture.id}"`);
    }
    fixtureIds.add(fixture.id);
    if (fixture.xM < interior.startM || fixture.xM > interior.endM) {
      fail('interior.fixture_outside', path, `fixture "${fixture.id}" is outside the room`);
    }
    if (fixture.service.length === 0) {
      fail('interior.fixture_without_service', path, `fixture "${fixture.id}" declares no service`);
    }
  });

  return issues;
}

/**
 * Cross-check a region against the interiors it links to.
 *
 * Separate from `validateInterior` because it needs both halves, and separate from the
 * region validator because a region is perfectly valid without its interiors loaded —
 * that is the point of loading them separately. The build runs this when it has both.
 */
export function validateRegionInteriors(
  definition: RegionDefinition,
  interiors: readonly InteriorDefinition[],
): readonly InteriorIssue[] {
  const issues: InteriorIssue[] = [];
  const fail = (code: string, path: string, message: string, hint?: string): void => {
    issues.push(hint === undefined ? { severity: 'error', code, path, message } : { severity: 'error', code, path, message, hint });
  };
  const warn = (code: string, path: string, message: string, hint?: string): void => {
    issues.push(hint === undefined ? { severity: 'warning', code, path, message } : { severity: 'warning', code, path, message, hint });
  };

  const byId = new Map(interiors.map((interior) => [interior.id, interior]));
  const buildingIds = new Set(definition.buildings.map((building) => building.id));
  const spawnById = new Map(definition.spawnPoints.map((spawn) => [spawn.id, spawn]));
  const linked = new Set<InteriorId>();

  definition.buildings.forEach((building, index) => {
    const target = building.entrance?.interiorId;
    if (target === undefined) return;
    linked.add(target);
    if (!byId.has(target)) {
      fail(
        'interior.missing',
        `buildings[${index}].entrance`,
        `building "${building.id}" opens onto interior "${target}", which was not supplied`,
        'A player walking through the door would arrive nowhere.',
      );
    }
  });

  interiors.forEach((interior, index) => {
    const path = `interiors[${index}]`;
    if (interior.regionId !== definition.region.id) {
      fail(
        'interior.wrong_region',
        path,
        `interior "${interior.id}" belongs to region "${interior.regionId}", not "${definition.region.id}"`,
      );
    }
    if (!buildingIds.has(interior.buildingId)) {
      fail('interior.unknown_building', path, `interior "${interior.id}" names unknown building "${interior.buildingId}"`);
    }
    if (!linked.has(interior.id)) {
      warn(
        'interior.orphaned',
        path,
        `nothing in the region opens onto interior "${interior.id}"`,
        'It will be shipped and never reachable.',
      );
    }

    interior.doors.forEach((door, doorIndex) => {
      const doorPath = `${path}.doors[${doorIndex}]`;
      const spawn = spawnById.get(door.exitsToSpawnPointId);
      if (spawn === undefined) {
        fail(
          'interior.unknown_exit_spawn',
          doorPath,
          `door "${door.id}" exits to unknown spawn point "${door.exitsToSpawnPointId}"`,
        );
        return;
      }
      if (spawn.kind !== 'interior_exit') {
        fail(
          'interior.exit_not_an_exit',
          doorPath,
          `door "${door.id}" exits to spawn "${spawn.id}", which is a "${spawn.kind}"`,
          'An interior exit needs a spawn point of kind interior_exit, or a player leaving would land on a starting grid.',
        );
      } else if (spawn.fromInteriorId !== interior.id) {
        fail(
          'interior.exit_mismatch',
          doorPath,
          `spawn "${spawn.id}" says it comes from "${String(spawn.fromInteriorId)}", not "${interior.id}"`,
        );
      }
    });
  });

  return issues;
}
