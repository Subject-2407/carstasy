/**
 * `Area`: the playable map (SRS §6.1, §27.4).
 *
 * A region carries identity and environmental context; an area carries everything a
 * player actually stands on. Every area belongs to exactly one region and inherits that
 * region's clock, weather and lighting — an area may declare *modifiers* on top of the
 * regional `WeatherState` (a coastal area biasing fog upward, a canyon sheltering from
 * wind), but it never runs its own clock and never re-derives weather from scratch
 * (CLAUDE.md invariant 13, SRS §6.1.1).
 *
 * Coordinates are area-local: x runs from 0 at the area's own start, and chunk indices
 * are therefore area-local too, so resizing one area can never renumber another's
 * chunks (SRS §7.2, §44.1).
 */

import type { AreaId, InteriorId, RegionId } from './ids.js';

/** How an `AreaLink` connects two areas — a real street continuing, never an invented seam. */
export type AreaLinkKind = 'boulevard' | 'freeway' | 'tunnel' | 'promenade';

/**
 * A declared connection between two areas (SRS §6.1.2). Navigation between areas is
 * data, exactly as lanes are within one (CLAUDE.md invariant 5) — never inferred from
 * two areas happening to be adjacent in a list.
 */
export interface AreaLink {
  toAreaId: AreaId;
  kind: AreaLinkKind;
  /** Position in this area's local coordinates where the link triggers. */
  atM: number;
  /** Position in the destination area's local coordinates an arriving player lands at. */
  arrivalM: number;
}

/**
 * Local adjustments layered on top of the region's `WeatherState` (SRS §6.1.1, §7.2).
 * A modifier adjusts the regional state; it never replaces it.
 */
export interface AreaWeatherModifiers {
  /** Added to regional fog density before clamping to 0..1. */
  fogBias: number;
  /** Subtracted from regional wind speed before clamping to 0 or above. */
  windShelter: number;
}

/** Seed and profile driving this area's procedural fill (SRS §8A.5). */
export interface AreaGenerationConfig {
  seed: number;
  /** Id of a `GenerationProfile` in `@carstasy/game-data`, e.g. `losangeles_boulevard`. */
  profile: string;
}

/** A playable area (SRS §27.4). Adding one should be data, not engine code. */
export interface Area {
  id: AreaId;
  regionId: RegionId;
  displayName: string;
  /** World extent in metres along x, area-local. */
  widthM: number;
  /** Spawn point for players arriving with no saved position. */
  defaultSpawnM: number;
  interiorIds: readonly InteriorId[];
  links: readonly AreaLink[];
  weatherModifiers: AreaWeatherModifiers;
  generation: AreaGenerationConfig;
}
