/**
 * The shape of a *baked* region package.
 *
 * The format lives here rather than in `tools/region-builder` because three parties
 * need to agree on it: the builder that writes it, the client that fetches it, and the
 * server that will load the same file in Phase 3. A tool cannot own a contract its
 * consumers must not depend on — the client importing a build tool would put a
 * directory walker and a PNG encoder in the browser bundle.
 *
 * What distinguishes this from a `RegionDefinition` is that it has been *checked* and
 * *indexed*. Everything downstream of a baked package may assume the references
 * resolve, which is what lets the queries in this package be as blunt as they are.
 */

import type { RegionDefinition } from './definition.js';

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
}

export interface RegionManifest {
  /**
   * Every asset id the region references, sorted and deduplicated.
   *
   * Ids, not paths. The atlas builder decides where an asset ends up, and a manifest
   * of paths would be stale the moment anything was repacked.
   */
  assetIds: readonly string[];
  /** Interiors that belong to this region, loaded separately when a door opens. */
  interiorIds: readonly string[];
  /** Chunks the region spans, so a loader can size its cache before it starts. */
  chunkCount: number;
}

export interface BakedRegion {
  schemaVersion: 1;
  /** The chunk width this package was indexed against. */
  chunkWidthM: number;
  definition: RegionDefinition;
  chunks: readonly BakedChunk[];
  manifest: RegionManifest;
}
