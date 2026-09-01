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
    /**
     * A ground-level decal scattered along the area's pavement, e.g. the Hollywood
     * Walk of Fame's terrazzo stars. Optional: most areas have nothing to scatter here.
     */
    readonly decal?: {
      readonly assetId: string;
      readonly spacingM: number;
    };
  };
}

/**
 * Hollywood Boulevard's character (SRS §8A.5, `docs/regions/losangeles.md` §3.2):
 * mixed stucco/brick/office, medium heights, wide frontages. Height/frontage/gap and
 * the stucco:brick:office ratio are the SRS's own worked example under this exact
 * profile name; `moderne` was added for the P2A content pass carved out of that same
 * ratio (the real Hollywood Boulevard theatre district is genuinely Streamline Art
 * Deco) rather than reshuffled from scratch.
 */
const LOSANGELES_BOULEVARD: GenerationProfile = {
  id: 'losangeles_boulevard',
  building: {
    styleWeights: { stucco: 0.4, brick: 0.15, office: 0.25, moderne: 0.2 },
    heightM: { min: 6, max: 28 },
    frontageM: { min: 12, max: 34 },
    gapM: { min: 0, max: 6 },
  },
  props: {
    streetlightSpacingM: 32,
    vegetation: 'palm',
    // Walk of Fame terrazzo stars (§3.2: "a sidewalk decal the generator scatters").
    decal: { assetId: 'env_hollywood_terrazzo_star_01', spacingM: 8 },
  },
};

/** DTLA (`docs/regions/losangeles.md` §3.1): office/highrise weights, tall, narrow, dense. */
const LOSANGELES_DOWNTOWN: GenerationProfile = {
  id: 'losangeles_downtown',
  building: {
    styleWeights: { office: 0.6, brick: 0.15, stucco: 0.25 },
    heightM: { min: 20, max: 60 },
    frontageM: { min: 8, max: 18 },
    gapM: { min: 0, max: 3 },
  },
  props: {
    streetlightSpacingM: 28,
    vegetation: 'palm',
  },
};

/** Sunset Strip (§3.3): low-rise clubs, dense signage, tall skinny palms. */
const LOSANGELES_STRIP: GenerationProfile = {
  id: 'losangeles_strip',
  building: {
    styleWeights: { stucco: 0.7, brick: 0.25, office: 0.05 },
    heightM: { min: 4, max: 12 },
    frontageM: { min: 8, max: 20 },
    gapM: { min: 0, max: 2 },
  },
  props: {
    streetlightSpacingM: 26,
    vegetation: 'palm',
  },
};

/** Beverly Hills (§3.4): low-rise, wide frontages, large gaps — the emptiness is the wealth. */
const LOSANGELES_LUXURY: GenerationProfile = {
  id: 'losangeles_luxury',
  building: {
    styleWeights: { stucco: 0.6, brick: 0.35, office: 0.05 },
    heightM: { min: 4, max: 10 },
    frontageM: { min: 14, max: 30 },
    gapM: { min: 4, max: 12 },
  },
  props: {
    streetlightSpacingM: 40,
    vegetation: 'palm',
  },
};

/** Santa Monica (§3.5): low-rise, pastel, wide gaps, beach frontage. */
const LOSANGELES_COASTAL: GenerationProfile = {
  id: 'losangeles_coastal',
  building: {
    styleWeights: { stucco: 0.8, brick: 0.15, office: 0.05 },
    heightM: { min: 4, max: 8 },
    frontageM: { min: 10, max: 26 },
    gapM: { min: 3, max: 10 },
  },
  props: {
    streetlightSpacingM: 36,
    vegetation: 'palm',
  },
};

/** Venice (§3.6): low-rise, saturated palette, dense murals and vendor stalls. No office towers. */
const LOSANGELES_VENICE: GenerationProfile = {
  id: 'losangeles_venice',
  building: {
    styleWeights: { stucco: 0.6, brick: 0.4 },
    heightM: { min: 3, max: 7 },
    frontageM: { min: 6, max: 16 },
    gapM: { min: 0, max: 2 },
  },
  props: {
    streetlightSpacingM: 20,
    vegetation: 'palm',
  },
};

const GENERATION_PROFILES: Readonly<Record<string, GenerationProfile>> = {
  losangeles_boulevard: LOSANGELES_BOULEVARD,
  losangeles_downtown: LOSANGELES_DOWNTOWN,
  losangeles_strip: LOSANGELES_STRIP,
  losangeles_luxury: LOSANGELES_LUXURY,
  losangeles_coastal: LOSANGELES_COASTAL,
  losangeles_venice: LOSANGELES_VENICE,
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
