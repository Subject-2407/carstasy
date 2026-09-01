/**
 * Los Angeles: region identity plus every area inside it, composed into one
 * `RegionSource` for the builder to bake (`tools/region-builder/src/bake.ts`).
 */

import { beverlyHillsArea, beverlyHillsInteriors } from './areas/beverly-hills.js';
import { dtlaArea, dtlaInteriors } from './areas/dtla.js';
import { hollywoodArea, hollywoodInteriors } from './areas/hollywood.js';
import { i10Area, i10Interiors } from './areas/i10.js';
import { santaMonicaArea, santaMonicaInteriors } from './areas/santa-monica.js';
import { sunsetStripArea, sunsetStripInteriors } from './areas/sunset-strip.js';
import { veniceArea, veniceInteriors } from './areas/venice.js';
import { losAngelesRegion } from './region.js';
import type { RegionSource } from '../../bake.js';

export { beverlyHillsArea, beverlyHillsInteriors } from './areas/beverly-hills.js';
export { dtlaArea, dtlaInteriors } from './areas/dtla.js';
export { hollywoodArea, hollywoodInteriors, HOLLYWOOD_LAYOUT } from './areas/hollywood.js';
export { i10Area, i10Interiors } from './areas/i10.js';
export { santaMonicaArea, santaMonicaInteriors } from './areas/santa-monica.js';
export { sunsetStripArea, sunsetStripInteriors } from './areas/sunset-strip.js';
export { veniceArea, veniceInteriors } from './areas/venice.js';
export { losAngelesRegion } from './region.js';

export function losAngelesRegionSource(): RegionSource {
  return {
    region: losAngelesRegion(),
    areas: [
      { definition: dtlaArea(), interiors: dtlaInteriors() },
      { definition: hollywoodArea(), interiors: hollywoodInteriors() },
      { definition: sunsetStripArea(), interiors: sunsetStripInteriors() },
      { definition: beverlyHillsArea(), interiors: beverlyHillsInteriors() },
      { definition: santaMonicaArea(), interiors: santaMonicaInteriors() },
      { definition: veniceArea(), interiors: veniceInteriors() },
      { definition: i10Area(), interiors: i10Interiors() },
    ],
  };
}
