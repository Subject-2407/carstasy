/**
 * Props: streetlights, signage, benches, bins, hydrants, poles, vegetation, decals
 * (SRS §8A.2-8A.3, P2A-T7).
 *
 * Deliberately the thinnest type in this package. Generation may produce volume —
 * facades, props, vegetation, decals — but never semantics (CLAUDE.md invariant 15):
 * a `Prop` carries a position and a picture and nothing else. It has no lane, no zone,
 * no interaction, no entrance, because nothing that carries gameplay meaning is allowed
 * to come out of a generator. Anything that needs one of those is a `Road`, a `Zone` or
 * a `Building`, all of which stay authored.
 */

import type { ParallaxLayerId, PropId, PropKind } from '@carstasy/shared-types';

/*
 * `PropKind` itself lives in `@carstasy/shared-types` (see its `enums.ts`), because
 * `game-data`'s generation profiles declare which kinds a district scatters and this
 * package's `Prop` consumes the same union. Re-exported here so a consumer that thinks
 * in terms of region data has one import rather than two.
 */
export type { PropKind };

export interface Prop {
  id: PropId;
  kind: PropKind;
  /** Sprite asset id. Art is swapped by changing this, never code. */
  assetId: string;
  /** World x, area-local metres. */
  xM: number;
  /** World y (lateral/depth position), metres. */
  yM: number;
  /** Which parallax layer this draws on — usually `gameplay`, sometimes a background one. */
  parallaxLayerId: ParallaxLayerId;
  /** Which way the sprite faces. Absent means the art is symmetric or facing is moot. */
  facing?: 1 | -1;
}

/** Whether a prop's x falls within a chunk's bounds. Mirrors the other content queries. */
export function propInBounds(prop: Prop, startM: number, endM: number): boolean {
  return prop.xM >= startM && prop.xM <= endM;
}
