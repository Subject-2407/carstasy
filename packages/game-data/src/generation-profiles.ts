/**
 * Generation profiles (SRS §8A.5, P2A-T6).
 *
 * A profile describes the *character* of an area's procedural fill — how tall its
 * buildings run, how wide their frontages are, how densely its streetlights stand —
 * so that two areas seeded differently still look like the places they are meant to
 * be. Profiles are data and are shared between areas of similar character; a new area
 * should usually pick an existing profile and a new seed rather than introduce a new
 * one.
 *
 * Lives in `game-data` rather than `region-schema` so the generator (which does live in
 * `region-schema`) can depend on this package for the type, the same direction
 * `region-schema` already depends on `game-data` for `CHUNK_WIDTH_M` — putting the type
 * in `region-schema` instead would close a cycle.
 */

/** An inclusive numeric range a generator draws from. */
export interface Range {
  readonly min: number;
  readonly max: number;
}

export interface GenerationProfile {
  readonly id: string;
  readonly building: {
    /** Relative weight per building style id, e.g. `stucco`/`brick`/`office`. */
    readonly styleWeights: Readonly<Record<string, number>>;
    readonly heightM: Range;
    readonly frontageM: Range;
    /** Gap left between one generated facade and the next, metres. */
    readonly gapM: Range;
  };
  readonly props: {
    readonly streetlightSpacingM: number;
    /** Vegetation style id, e.g. `palm`. */
    readonly vegetation: string;
  };
}

/**
 * Hollywood Boulevard's character (SRS §8A.5, `docs/regions/losangeles.md` §3.2):
 * mixed stucco/brick/office, medium heights, wide frontages. The values are the SRS's
 * own worked example under this exact profile name.
 */
const LOSANGELES_BOULEVARD: GenerationProfile = {
  id: 'losangeles_boulevard',
  building: {
    styleWeights: { stucco: 0.5, brick: 0.2, office: 0.3 },
    heightM: { min: 6, max: 28 },
    frontageM: { min: 12, max: 34 },
    gapM: { min: 0, max: 6 },
  },
  props: {
    streetlightSpacingM: 32,
    vegetation: 'palm',
  },
};

const GENERATION_PROFILES: Readonly<Record<string, GenerationProfile>> = {
  losangeles_boulevard: LOSANGELES_BOULEVARD,
};

/** Look a profile up by id. Throws rather than returning `undefined`: a bake that
 * references a profile that does not exist should fail loudly, not fall back silently
 * to an arbitrary default and generate the wrong city. */
export function getGenerationProfile(id: string): GenerationProfile {
  const profile = GENERATION_PROFILES[id];
  if (profile === undefined) {
    throw new Error(`unknown generation profile "${id}"`);
  }
  return profile;
}

/** Every profile defined, for tooling that wants to list or validate against all of them. */
export function listGenerationProfiles(): readonly GenerationProfile[] {
  return Object.values(GENERATION_PROFILES);
}
