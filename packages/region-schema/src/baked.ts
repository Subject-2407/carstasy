/**
 * The shape of a *baked* region/area package.
 *
 * The format lives here rather than in `tools/region-builder` because three parties
 * need to agree on it: the builder that writes it, the client that fetches it, and the
 * server that will load the same file in Phase 3. A tool cannot own a contract its
 * consumers must not depend on — the client importing a build tool would put a
 * directory walker and a PNG encoder in the browser bundle.
 *
 * What distinguishes this from an `AreaDefinition`/`RegionDefinition` is that it has
 * been *checked* and *indexed*. Everything downstream of a baked package may assume the
 * references resolve, which is what lets the queries in this package be as blunt as
 * they are.
 *
 * A region bakes to two kinds of file: one small `BakedRegion` (identity, so a client
 * can learn `defaultAreaId` before fetching anything else) and one `BakedArea` per area
 * (the thing that is actually streamed, per the design specification — a player only ever needs the
 * area they are standing in, plus the one they are about to cross into).
 */

import type { AreaId } from '@carstasy/shared-types';
import type { AreaDefinition } from './definition.js';
import type { Region } from '@carstasy/shared-types';

/** What a chunk holds, as ids. The definitions themselves are in the package. */
export interface BakedChunk {
  index: number;
  startM: number;
  endM: number;
  roadIds: readonly string[];
  pedestrianPathIds: readonly string[];
  buildingIds: readonly string[];
  zoneIds: readonly string[];
  spawnPointIds: readonly string[];
  propIds: readonly string[];
  /** Junctions whose clearance reaches into this chunk. */
  intersectionIds: readonly string[];
}

export interface AreaManifest {
  /**
   * Every asset id the area references, sorted and deduplicated.
   *
   * Ids, not paths. The atlas builder decides where an asset ends up, and a manifest
   * of paths would be stale the moment anything was repacked.
   */
  assetIds: readonly string[];
  /** Interiors that belong to this area, loaded separately when a door opens. */
  interiorIds: readonly string[];
  /** Chunks the area spans, so a loader can size its cache before it starts. */
  chunkCount: number;
}

export interface BakedArea {
  schemaVersion: 1;
  /** The chunk width this package was indexed against. */
  chunkWidthM: number;
  definition: AreaDefinition;
  chunks: readonly BakedChunk[];
  manifest: AreaManifest;
}

export interface RegionManifest {
  /** Every region-level asset id (ambience beds, music), sorted and deduplicated. */
  assetIds: readonly string[];
  /** Every area that belongs to this region, so a client knows what it can fetch. */
  areaIds: readonly AreaId[];
}

/** The small package a client fetches first, to learn identity and where to start. */
export interface BakedRegion {
  schemaVersion: 1;
  region: Region;
  manifest: RegionManifest;
}
