/**
 * Procedural area fill (SRS §8A, P2A-T7/T8).
 *
 * Generation produces volume, never semantics (CLAUDE.md invariant 15): this file may
 * place a `decorative` building or a `Prop`, and it may never place a road, a lane, a
 * zone, or an entrance, because those carry gameplay meaning a generator cannot invent.
 *
 * **Authored anchors always win, by construction.** The generator never looks at an
 * empty area and decides where things go from nothing; it looks at the authored
 * `buildings` array, finds the gaps *between* them, and only ever fills those gaps. An
 * authored building at a given position is therefore never overwritten, never
 * shortened, never nudged — there is no code path that touches it. "Pinning" a
 * generated element into the skeleton is consequently not a schema feature: an author
 * who likes a generated facade copies its literal values into the area's authored
 * `buildings` array, at which point the gap-finder sees an authored span there and
 * generation naturally stops touching it. Changing the seed after that reshuffles
 * everything else and leaves the pinned building exactly where it was.
 *
 * Deterministic and free of wall-clock reads, same contract as `tools/asset-forge`
 * (SRS §40, §43.9, §8A.4): the same area, profile and seed produce byte-identical
 * output, forever, so client prediction and server authority can never disagree about
 * what a street looks like.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { LANE_SPACING_M } from '@carstasy/game-data';
import type { GenerationProfile } from '@carstasy/game-data';
import type { AreaDefinition } from './definition.js';
import type { Building } from './surfaces.js';
import type { Prop } from './props.js';
import { laneCentreY } from './road.js';

export interface GeneratedFill {
  buildings: readonly Building[];
  props: readonly Prop[];
}

interface Span {
  startM: number;
  endM: number;
}

/** The gaps between authored buildings' footprints, spanning the whole area width. */
function findGaps(area: AreaDefinition): readonly Span[] {
  const spans = area.buildings
    .map((building) => ({ startM: building.xM, endM: building.xM + building.widthM }))
    .sort((a, b) => a.startM - b.startM);

  const gaps: Span[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.startM > cursor) gaps.push({ startM: cursor, endM: span.startM });
    cursor = Math.max(cursor, span.endM);
  }
  if (cursor < area.area.widthM) gaps.push({ startM: cursor, endM: area.area.widthM });
  return gaps;
}

/** A style drawn from the profile's relative weights. */
function pickStyle(rng: Rng, weights: Readonly<Record<string, number>>): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng.range(0, total);
  for (const [style, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return style;
  }
  return (entries[entries.length - 1] as [string, number])[0];
}

/**
 * Fill the gaps between authored buildings with generated facades.
 *
 * Every authored building shares one `groundY` and `parallaxLayerId` — the street's
 * facade line and the layer street frontage draws on — so generated facades read them
 * off the first authored building rather than duplicating them in the profile.
 */
function generateBuildings(
  area: AreaDefinition,
  profile: GenerationProfile,
  rng: Rng,
): readonly Building[] {
  const anchor = area.buildings[0];
  const groundY = anchor?.groundY ?? 0;
  const parallaxLayerId = anchor?.parallaxLayerId ?? 'gameplay';
  const { styleWeights, heightM, frontageM, gapM } = profile.building;

  const generated: Building[] = [];
  for (const gap of findGaps(area)) {
    let cursor = gap.startM + rng.range(gapM.min, gapM.max);
    while (cursor < gap.endM) {
      const widthM = rng.range(frontageM.min, frontageM.max);
      if (cursor + widthM > gap.endM) break;
      const style = pickStyle(rng, styleWeights);

      generated.push({
        id: `building_${area.area.id}_generated_${generated.length + 1}`,
        // Always decorative: a generator cannot invent a door (invariant 15) — an
        // enterable or special building is authored or it does not exist.
        kind: 'decorative',
        xM: cursor,
        widthM,
        heightM: rng.range(heightM.min, heightM.max),
        groundY,
        assetId: `building_${style}_ground_01`,
        parallaxLayerId,
      });

      cursor += widthM + rng.range(gapM.min, gapM.max);
    }
  }
  return generated;
}

/** The far and near kerb lines of the area's primary road, the same derivation the
 * client used to make at render time — computed here instead, once, at bake time. */
function kerbLines(area: AreaDefinition): { farY: number; nearY: number } | null {
  const road = area.roads[0];
  if (road === undefined || road.lanes.length === 0) return null;
  const lanes = [...road.lanes].sort((a, b) => a.index - b.index);
  const far = lanes[0] as (typeof lanes)[number];
  const near = lanes[lanes.length - 1] as (typeof lanes)[number];
  return {
    farY: laneCentreY(road, far) - LANE_SPACING_M,
    nearY: laneCentreY(road, near) + LANE_SPACING_M,
  };
}

/**
 * Streetlights along the far kerb and vegetation along the near kerb, each at the
 * profile's spacing, vegetation phase-shifted by half a spacing so the two rhythms
 * interleave rather than lining up every time. Plus a ground-level decal along the
 * pavement itself, for areas whose profile declares one (the Walk of Fame's terrazzo
 * stars, `docs/regions/losangeles.md` §3.2 — "a sidewalk decal the generator scatters").
 */
function generateProps(area: AreaDefinition, profile: GenerationProfile): readonly Prop[] {
  const kerbs = kerbLines(area);
  if (kerbs === null) return [];

  const { streetlightSpacingM, vegetation, decal } = profile.props;
  const props: Prop[] = [];

  for (let xM = streetlightSpacingM / 2; xM < area.area.widthM; xM += streetlightSpacingM) {
    props.push({
      id: `prop_${area.area.id}_streetlight_${props.length + 1}`,
      kind: 'streetlight',
      assetId: 'road_light_street_01',
      xM,
      yM: kerbs.farY,
      parallaxLayerId: 'gameplay',
    });
  }

  let variant = 0;
  for (
    let xM = streetlightSpacingM;
    xM < area.area.widthM;
    xM += streetlightSpacingM, variant++
  ) {
    props.push({
      id: `prop_${area.area.id}_vegetation_${props.length + 1}`,
      kind: 'vegetation',
      // `env_<regionId>_<vegetationStyle>_0{1,2}`, alternating two variants — the same
      // convention every other environment asset in the region follows.
      assetId: `env_${area.area.regionId}_${vegetation}_0${(variant % 2) + 1}`,
      xM,
      yM: kerbs.nearY,
      parallaxLayerId: 'gameplay',
    });
  }

  if (decal !== undefined) {
    // On the pavement, not the kerb — the far sidewalk, the one buildings' doors
    // actually open onto, matching where a real Walk of Fame star is walked over.
    const pavement = area.pedestrianPaths.find((path) => path.kind === 'sidewalk');
    if (pavement !== undefined) {
      for (let xM = decal.spacingM / 2; xM < area.area.widthM; xM += decal.spacingM) {
        props.push({
          id: `prop_${area.area.id}_decal_${props.length + 1}`,
          kind: 'decal',
          assetId: decal.assetId,
          xM,
          yM: pavement.centreY,
          parallaxLayerId: 'gameplay',
        });
      }
    }
  }

  return props;
}

/**
 * Generate an area's fill: facades in the gaps between authored buildings, and street
 * furniture along its kerb lines. Pure and seeded — call it with the same arguments
 * twice and get the same arrays back, element for element.
 */
export function generateFill(
  area: AreaDefinition,
  profile: GenerationProfile,
  seed: number,
): GeneratedFill {
  const rng = createRng(seed);
  return {
    buildings: generateBuildings(area, profile, rng.fork('buildings')),
    props: generateProps(area, profile),
  };
}
