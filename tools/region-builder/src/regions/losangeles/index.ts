/**
 * Los Angeles: region identity plus every area inside it, composed into one
 * `RegionSource` for the builder to bake (`tools/region-builder/src/bake.ts`).
 */

import { hollywoodArea, hollywoodInteriors } from './areas/hollywood.js';
import { losAngelesRegion } from './region.js';
import type { RegionSource } from '../../bake.js';

export { hollywoodArea, hollywoodInteriors, HOLLYWOOD_LAYOUT } from './areas/hollywood.js';
export { losAngelesRegion } from './region.js';

export function losAngelesRegionSource(): RegionSource {
  return {
    region: losAngelesRegion(),
    areas: [{ definition: hollywoodArea(), interiors: hollywoodInteriors() }],
  };
}
