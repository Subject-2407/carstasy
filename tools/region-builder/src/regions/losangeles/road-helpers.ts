/**
 * A symmetric two-way carriageway: `lanesPerSide` lanes running one way, the same
 * number running the other, split down the centre.
 *
 * Every area in the ring wants this shape with a different lane count (the design specification "roads
 * ... individual road lanes"), so it is generalised here rather than hand-written per
 * area the way `hollywood.ts` (written before this existed) hand-writes its four.
 * Matches `hollywood.ts`'s exact rule: a lane change within one carriageway is free,
 * and only the pair of lanes that actually straddles the centre line is gated by
 * `minHandlingToCross` — crossing into oncoming traffic is a real decision, shuffling
 * within your own carriageway is not.
 */

import type { Lane, LaneLink } from '@carstasy/region-schema';

export interface CarriagewayLanes {
  laneIds: readonly string[];
  lanes: readonly Lane[];
}

export function symmetricCarriageway(
  roadId: string,
  lanesPerSide: number,
  minHandlingToCross: number,
): CarriagewayLanes {
  const total = lanesPerSide * 2;
  const laneIds = Array.from({ length: total }, (_, index) => `${roadId}_${index}`);

  const isCentreBoundary = (a: number, b: number): boolean =>
    (a === lanesPerSide - 1 && b === lanesPerSide) || (a === lanesPerSide && b === lanesPerSide - 1);

  const lanes: Lane[] = laneIds.map((id, index) => {
    const direction: 1 | -1 = index < lanesPerSide ? -1 : 1;
    const links: LaneLink[] = [];

    if (index > 0) {
      links.push({
        to: laneIds[index - 1] as string,
        kind: 'adjacent',
        ...(isCentreBoundary(index, index - 1) ? { minHandling: minHandlingToCross } : {}),
      });
    }
    if (index < total - 1) {
      links.push({
        to: laneIds[index + 1] as string,
        kind: 'adjacent',
        ...(isCentreBoundary(index, index + 1) ? { minHandling: minHandlingToCross } : {}),
      });
    }

    return { id, index, direction, links };
  });

  return { laneIds, lanes };
}
