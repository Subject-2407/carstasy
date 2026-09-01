/**
 * The street cross-section every LA area shares, generalised from a lane count.
 *
 * `hollywood.ts` derives this inline for its fixed four lanes; every area built after
 * it (P2A-T13) has a different lane count, so the derivation is generalised here rather
 * than copied six times with a chance to disagree by a pixel. Every edge still meets
 * the next exactly, for the same reason `hollywood.ts` cares: a gap between a pavement
 * and its kerb is a strip of sky running down the middle of the street.
 */

import { LANE_SPACING_M, NATIVE_HEIGHT, PIXELS_PER_METER } from '@carstasy/game-data';

/** The kerb face is four native pixels — a quarter of a metre at 16 px/m. */
const KERB_DEPTH_M = 0.25;

export interface CrossSection {
  /** World y a facade/frontage line sits on — buildings' `groundY`. */
  facadeY: number;
  /** Centreline of the far pavement, between the facade and the far kerb. */
  farWalkY: number;
  farWalkWidthM: number;
  /** Centreline of the near pavement, on the near side of the carriageway. */
  nearWalkY: number;
  nearWalkWidthM: number;
  /** The near pavement's own near edge — the outer bound a crossing has to reach. */
  nearWalkNearEdgeY: number;
  /**
   * Where the facade line falls on screen, mirroring the client's own ground-row math
   * (`GROUND_SCREEN_Y + lateralM * PIXELS_PER_METER`), so a background layer's
   * `yOffsetPx` can bottom out on it exactly.
   */
  facadeScreenY: number;
}

/** Compute the cross-section for a carriageway with `laneCount` lanes, indices 0..n-1. */
export function crossSectionFor(laneCount: number, walkWidthM = 1.5): CrossSection {
  const farRoadEdgeY = -LANE_SPACING_M / 2;
  const nearRoadEdgeY = LANE_SPACING_M * (laneCount - 1) + LANE_SPACING_M / 2;

  const farWalkNearEdgeY = farRoadEdgeY - KERB_DEPTH_M;
  const facadeY = farWalkNearEdgeY - walkWidthM;
  const farWalkY = (facadeY + farWalkNearEdgeY) / 2;

  const nearKerbFarEdgeY = nearRoadEdgeY + KERB_DEPTH_M;
  const nearWalkNearEdgeY = nearKerbFarEdgeY + walkWidthM;
  const nearWalkY = (nearKerbFarEdgeY + nearWalkNearEdgeY) / 2;

  const facadeScreenY = Math.round(NATIVE_HEIGHT * 0.6) + Math.round(facadeY * PIXELS_PER_METER);

  return {
    facadeY,
    farWalkY,
    farWalkWidthM: walkWidthM,
    nearWalkY,
    nearWalkWidthM: walkWidthM,
    nearWalkNearEdgeY,
    facadeScreenY,
  };
}
