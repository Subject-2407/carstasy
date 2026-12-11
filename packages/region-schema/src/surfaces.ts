/**
 * The non-road navigation surfaces: pedestrian paths, buildings, spawns and zones.
 *
 * All four are structured region data for the same reason lanes are (the architecture contract
 * invariant 5): the engine must be able to answer "can I walk here", "is there a door
 * here", "where do I put an arriving player" and "does this sound reverberate" from
 * the region definition alone, without looking at a single pixel.
 */

import type {
  AcousticZone,
  BuildingId,
  EventId,
  Facing,
  InteriorId,
  LaneId,
  PedestrianPathId,
  PedestrianPathKind,
  BuildingKind,
  SpawnPointId,
  SpawnPointKind,
  SurfaceType,
  ZoneId,
  ZoneKind,
} from '@carstasy/shared-types';

// ---------------------------------------------------------------------------
// Pedestrian paths
// ---------------------------------------------------------------------------

/**
 * A pedestrian navigation surface.
 *
 * Deliberately *not* a lane. Vehicles are excluded from these by type, not by a flag
 * on a shared structure — mixing the two would make "should a car be here" a runtime
 * question with an answer that could be got wrong, rather than something the data
 * model makes unrepresentable.
 */
export interface PedestrianPath {
  id: PedestrianPathId;
  kind: PedestrianPathKind;
  startM: number;
  endM: number;
  /** World y of the walking centreline, metres. */
  centreY: number;
  /** Vertical extent of the walkable band, metres. */
  widthM?: number;
  /** Paths reachable from this one on foot. */
  connectsToPathIds?: readonly PedestrianPathId[];
  /** Buildings whose entrances open onto this path. */
  servesBuildingIds?: readonly BuildingId[];
  /**
   * Lanes this path crosses. Only meaningful on a `crossing`, and the reason a
   * crossing is its own kind: it is the one surface where cars and people meet.
   */
  crossesLaneIds?: readonly LaneId[];
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------

/** Where an avatar stands to use a building, and what happens when they do. */
export interface BuildingEntrance {
  /** World x of the door, metres. */
  xM: number;
  /** World y the avatar stands at to interact, metres. */
  standY: number;
  /** How close, in metres, the avatar must be for the prompt to appear. */
  promptRadiusM?: number;
  /** Interior sub-map this door leads to. Absent on a door that is only scenery. */
  interiorId?: InteriorId;
}

export interface Building {
  id: BuildingId;
  kind: BuildingKind;
  /** World x of the building's left edge, metres. */
  xM: number;
  widthM: number;
  heightM: number;
  /** World y the building stands on, metres. Its roof is `groundY - heightM`. */
  groundY: number;
  /** Sprite or composed-kit asset id. Art is swapped by changing this, never code. */
  assetId: string;
  /**
   * Whether a sprite building (`isSpriteBuildingAsset`) has an emissive companion,
   * `glowAssetId(assetId)`, drawn additively over it after dark. Declared rather than
   * probed so the manifest can list it without guessing. Ignored on kit buildings,
   * whose lit windows come from the kit's own glow pieces.
   */
  glows?: boolean;
  /**
   * Parallax layer this draws on. Absent means the gameplay layer.
   *
   * Purely a rendering choice — a building on a background layer still occupies the
   * world coordinates declared above, because parallax never redefines gameplay
   * space.
   */
  parallaxLayerId?: string;
  /** Required on `enterable` and `special`, absent on `decorative`. */
  entrance?: BuildingEntrance;
  /** What a `special` building offers: `garage`, `shop`, `event_venue`. */
  service?: string;
}

// ---------------------------------------------------------------------------
// Spawn points
// ---------------------------------------------------------------------------

export interface SpawnPoint {
  id: SpawnPointId;
  kind: SpawnPointKind;
  xM: number;
  /** World y. Ignored when `laneId` is set, which supplies the y instead. */
  yM?: number;
  /** Lane to spawn into. A vehicle spawn should use this rather than a raw y. */
  laneId?: LaneId;
  /** Which way whatever spawns here faces. Never assumed (invariant 4). */
  facing: Facing;
  /** For `interior_exit`, the interior a player emerging here came from. */
  fromInteriorId?: InteriorId;
  /** For `event_start`, the grid position. Lower is further forward. */
  gridOrder?: number;
}

// ---------------------------------------------------------------------------
// Zones
// ---------------------------------------------------------------------------

/**
 * A region area where something is overridden.
 *
 * A zone states the override; it does not implement it. The acoustic system reads
 * `acousticZone`, the grip model reads `surface` through `RegionState`, and neither
 * works out for itself that it is in a tunnel — which is the whole point of one world
 * state driving everything.
 */
export interface Zone {
  id: ZoneId;
  kind: ZoneKind;
  startM: number;
  endM: number;
  /** Vertical bounds, metres. Absent means the zone spans the full height. */
  topY?: number;
  bottomY?: number;
  /** Required when `kind` is `acoustic`. */
  acousticZone?: AcousticZone;
  /** `0..1` wet mix for the zone's reverb. Absent lets the audio system choose. */
  reverbMix?: number;
  /** Required when `kind` is `surface`. */
  surface?: SurfaceType;
  /** Required when `kind` is `event`. */
  eventId?: EventId;
  /** Opaque identifier the trigger system dispatches on. Required on `trigger`. */
  triggerId?: string;
}

// ---------------------------------------------------------------------------
// Derived geometry
// ---------------------------------------------------------------------------

/** Whether a world x falls within a zone's horizontal extent. */
export function zoneContainsX(zone: Zone, xM: number): boolean {
  return xM >= zone.startM && xM <= zone.endM;
}

/** Whether a world point falls inside a zone, respecting optional vertical bounds. */
export function zoneContains(zone: Zone, xM: number, yM: number): boolean {
  if (!zoneContainsX(zone, xM)) return false;
  if (zone.topY !== undefined && yM < zone.topY) return false;
  if (zone.bottomY !== undefined && yM > zone.bottomY) return false;
  return true;
}

/** The band, in world metres, an avatar must be within to be on this path. */
export function pathBand(
  path: PedestrianPath,
  defaultWidthM: number,
): { topY: number; bottomY: number } {
  const half = (path.widthM ?? defaultWidthM) / 2;
  return { topY: path.centreY - half, bottomY: path.centreY + half };
}

/** A building's world extent along x, metres. */
export function buildingSpan(building: Building): { startM: number; endM: number } {
  return { startM: building.xM, endM: building.xM + building.widthM };
}
