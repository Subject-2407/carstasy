/**
 * Generation profiles (SRS §8A.5, P2A-T6).
 *
 * A profile describes the *character* of an area's procedural fill — how tall its
 * buildings run, how wide their frontages are, what furniture stands along its kerbs —
 * so that two areas seeded differently still look like the places they are meant to be.
 * Profiles are data and are shared between areas of similar character; a new area should
 * usually pick an existing profile and a new seed rather than introduce a new one.
 *
 * ## Districts
 *
 * A profile is a list of **districts**, and that is the only shape it has. An area with
 * uniform character declares one district covering the whole width; Hollywood, which is
 * 64 km long, declares eight.
 *
 * The districts exist because length alone is not content. The first plan for widening
 * Hollywood was to keep one profile and let the seed vary — and a seed only ever varies
 * *within* a character, so 64 km of `losangeles_boulevard` would have been the same
 * three blocks re-rolled five hundred times. It is the same failure the parallax panels
 * had at 512 px, one order of magnitude larger: what the eye locks onto is not the
 * repeat, it is the absence of change. Eight districts mean the drive goes theatre
 * district, Walk of Fame, boulevard sprawl, tower cluster, freeway underpass,
 * residential palms, hillside canyon, Strip approach — and the dense signature detail
 * (terrazzo stars, marquee signs, ticket kiosks) is confined to the stretch it belongs
 * to instead of repeating for forty miles.
 *
 * District boundaries are **absolute metres**, which does couple a multi-district
 * profile to one area's width. That is honest: a profile describing a specific 64 km
 * journey is that area's profile, and the five single-district profiles below stay
 * genuinely reusable.
 *
 * ## What a profile may not say
 *
 * Nothing here carries gameplay meaning. A district may weight building styles, set
 * height and frontage ranges, and scatter props and surface artwork — it cannot place a
 * road, a lane, a zone, an entrance or a spawn, because generation produces volume and
 * never semantics (CLAUDE.md invariant 15). Landmark building styles are likewise absent
 * from every `styleWeights` below: `capitol_records`, `chinese_theatre` and `marquee`
 * exist so a hand-placed building can look like the specific place it is, and a
 * generator that could pick them would scatter Capitol Records down the boulevard.
 *
 * Lives in `game-data` rather than `region-schema` so the generator (which does live in
 * `region-schema`) can depend on this package for the type, the same direction
 * `region-schema` already depends on `game-data` for `CHUNK_WIDTH_M` — putting the type
 * in `region-schema` instead would close a cycle.
 */

import type { PropKind, PropLine } from '@carstasy/shared-types';

/** An inclusive numeric range a generator draws from. */
export interface Range {
  readonly min: number;
  readonly max: number;
}

/**
 * A run of one kind of prop along one line of the street.
 *
 * Positions are slots at `spacingM` intervals from the area's origin, so a scatter's
 * rhythm is a property of the *area* rather than of the chunk that happens to be
 * generating it — which is what lets a chunk be generated on demand and still agree
 * with its neighbours about where the streetlights are.
 */
export interface PropScatter {
  /** How the renderer should treat it. Decals lie flat; everything else stands. */
  readonly kind: PropKind;
  /**
   * Asset ids, cycled in order across successive slots.
   *
   * A list rather than one id, because alternating two palms or three litter decals
   * costs nothing and is most of what stops a run of props reading as a stamp.
   */
  readonly assetIds: readonly string[];
  readonly line: PropLine;
  /** Metres between one slot and the next. */
  readonly spacingM: number;
  /**
   * Chance a slot is actually filled, `0..1`. Defaults to 1.
   *
   * Below 1 the rhythm breaks up, which is what distinguishes furniture somebody put
   * there over decades (benches, bins, hydrants) from furniture installed to a spec
   * (streetlights, which really are evenly spaced).
   */
  readonly chance?: number;
  /** Metres of random slop either side of the exact slot. Defaults to 0. */
  readonly jitterM?: number;
  /**
   * Whether this prop's artwork has baked sway frames beside it, and whether it has an
   * emissive overlay.
   *
   * Declared rather than guessed. The companion keys are *derived* from the asset id at
   * draw time (`apps/client/src/world/prop-motion.ts`), which is what keeps new sway art
   * from needing engine changes — but the *preload* cannot derive them, because it would
   * have to speculatively request three keys for every asset in the manifest and take a
   * 404 on almost all of them. So the scatter says which of its assets have companions,
   * the manifest lists them, and the client preloads a set it knows exists.
   *
   * The renderer still checks that a texture loaded before animating anything, so a
   * flag set here with no art behind it degrades to a still prop rather than an error.
   */
  readonly sways?: boolean;
  readonly glows?: boolean;
}

/** Surface artwork for a stretch of street. Absent parts fall back to the defaults. */
export interface DistrictSurfaces {
  /**
   * Carriageway tile asset ids, cycled per lane.
   *
   * Different *materials*, not different noise: Hollywood's older stretches are
   * concrete slab with expansion joints and its freeway underpass is coarse chipseal,
   * and those read as different roads. Three variants of the same asphalt speckle do
   * not, which is why the road set draws wear as scattered decals instead.
   */
  readonly laneAssetIds?: readonly string[];
  /** Pavement tile asset id. */
  readonly pavingAssetId?: string;
}

/** One stretch of an area, with its own character. */
export interface District {
  readonly id: string;
  /**
   * Metres along the area this district runs up to, exclusive.
   *
   * Ascending across a profile's list. Anything past the last district's `untilM` uses
   * the last district, so a single-district profile can declare `Infinity` and cover
   * any area width.
   */
  readonly untilM: number;
  readonly building: {
    /** Relative weight per *generic* building style id — never a landmark style. */
    readonly styleWeights: Readonly<Record<string, number>>;
    readonly heightM: Range;
    readonly frontageM: Range;
    /** Gap left between one generated facade and the next, metres. */
    readonly gapM: Range;
  };
  readonly props: readonly PropScatter[];
  readonly surfaces?: DistrictSurfaces;
}

export interface GenerationProfile {
  readonly id: string;
  /** The stretches this profile describes, ascending by `untilM`. Never empty. */
  readonly districts: readonly District[];
}

/**
 * The district covering a position, or the last one past the end.
 *
 * The fallback is deliberate rather than an error: an area whose width outgrows its
 * profile should keep generating in the character of its final stretch, not stop having
 * buildings.
 */
export function districtAt(profile: GenerationProfile, xM: number): District {
  for (const district of profile.districts) {
    if (xM < district.untilM) return district;
  }
  return profile.districts[profile.districts.length - 1] as District;
}

/**
 * The sway-frame keys for an asset, base frame first.
 *
 * The forge writes `<id>_sway_01` and `<id>_sway_02` beside `<id>`, and the client
 * derives the same names at draw time. Both derivations live next to the thing that
 * needs them rather than in a shared table, because the rule is one line and a table
 * would be a second place to keep the convention.
 */
export function swayAssetIds(assetId: string): readonly string[] {
  return [`${assetId}_sway_01`, `${assetId}_sway_02`];
}

/** The emissive-overlay key for an asset: `..._01` becomes `..._glow_01`. */
export function glowAssetId(assetId: string): string | null {
  const match = /^(.*)_(\d+)$/.exec(assetId);
  return match === null ? null : `${match[1] as string}_glow_${match[2] as string}`;
}

/** Every asset id a profile can ever emit, sorted. What a manifest needs to preload. */
export function profileAssetIds(profile: GenerationProfile): readonly string[] {
  const ids = new Set<string>();
  for (const district of profile.districts) {
    for (const scatter of district.props) {
      for (const id of scatter.assetIds) {
        ids.add(id);
        if (scatter.sways === true) for (const frame of swayAssetIds(id)) ids.add(frame);
        if (scatter.glows === true) {
          const glow = glowAssetId(id);
          if (glow !== null) ids.add(glow);
        }
      }
    }
    for (const id of district.surfaces?.laneAssetIds ?? []) ids.add(id);
    if (district.surfaces?.pavingAssetId !== undefined) ids.add(district.surfaces.pavingAssetId);
  }
  return [...ids].sort();
}

/** Every building style a profile can ever pick, sorted. */
export function profileBuildingStyles(profile: GenerationProfile): readonly string[] {
  const styles = new Set<string>();
  for (const district of profile.districts) {
    for (const style of Object.keys(district.building.styleWeights)) styles.add(style);
  }
  return [...styles].sort();
}

// ---------------------------------------------------------------------------
// Shared scatter fragments
// ---------------------------------------------------------------------------

/*
 * Reused across districts so a change of mind about, say, how often a hydrant appears
 * is one edit. Each is a factory rather than a constant because the spacing usually
 * wants tuning per district even when the rest does not.
 */

const hollywoodStreetlights = (spacingM: number): PropScatter => ({
  kind: 'streetlight',
  assetIds: ['env_hollywood_streetlight_01'],
  line: 'far_kerb',
  spacingM,
  glows: true,
});

const genericStreetlights = (spacingM: number): PropScatter => ({
  kind: 'streetlight',
  assetIds: ['road_light_street_01'],
  line: 'far_kerb',
  spacingM,
  // The shared fitting has an emissive companion of its own now, so the five districts
  // that use it are lit after dark rather than only the ones with Hollywood's own post.
  glows: true,
});

const hollywoodPalms = (spacingM: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_palm_01', 'env_hollywood_palm_02'],
  line: 'near_kerb',
  spacingM,
  jitterM: 1.5,
  sways: true,
});

const regionPalms = (spacingM: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_losangeles_palm_01', 'env_losangeles_palm_02'],
  line: 'near_kerb',
  spacingM,
});

/** Road wear, at a density that says how looked-after a stretch is. */
const roadWear = (spacingM: number, heavy = false): PropScatter => ({
  kind: 'decal',
  assetIds: heavy
    ? ['env_hollywood_tar_seam_01', 'env_hollywood_oil_stain_01', 'road_asphalt_crack_01', 'env_hollywood_manhole_01', 'road_asphalt_patch_01']
    : ['env_hollywood_manhole_01', 'env_hollywood_tar_seam_01', 'road_asphalt_patch_01'],
  line: 'carriageway',
  spacingM,
  chance: heavy ? 0.9 : 0.5,
  jitterM: 3,
});

/** Pavement wear. Small, and most of what makes a pavement look walked on. */
const pavementWear = (spacingM: number): PropScatter => ({
  kind: 'decal',
  assetIds: [
    'env_hollywood_sidewalk_crack_01',
    'env_hollywood_gum_spots_01',
    'env_hollywood_grate_01',
    'env_hollywood_leaf_litter_01',
  ],
  line: 'far_walk',
  spacingM,
  chance: 0.6,
  jitterM: 2,
});

// ---------------------------------------------------------------------------
// Hollywood Boulevard: eight districts over 64 km
// ---------------------------------------------------------------------------

/**
 * `docs/regions/losangeles.md` §3.2 — "much beautiful background, lively environments,
 * non generic buildings" — worked out along the whole length of the boulevard.
 *
 * The height, frontage and gap ranges of the first district are the SRS's own worked
 * example under this profile name; the rest are drawn from what the real corridor
 * actually turns into as it runs west and then up into the hills.
 */
const LOSANGELES_BOULEVARD: GenerationProfile = {
  id: 'losangeles_boulevard',
  districts: [
    /*
     * The theatre district: Highland to Vine, the two and a half kilometres everybody
     * means by "Hollywood". Densest of the eight — small gaps, terrazzo underfoot,
     * ticket kiosks and blade signs and a bus shelter on every block.
     */
    {
      id: 'theatre_district',
      untilM: 2560,
      building: {
        styleWeights: { moderne: 0.45, stucco: 0.3, brick: 0.15, office: 0.1 },
        heightM: { min: 8, max: 26 },
        frontageM: { min: 12, max: 30 },
        gapM: { min: 0, max: 3 },
      },
      surfaces: {
        laneAssetIds: ['road_asphalt_lane_01', 'road_asphalt_lane_02'],
        pavingAssetId: 'road_sidewalk_terrazzo_01',
      },
      props: [
        hollywoodStreetlights(24),
        hollywoodPalms(28),
        // The Walk of Fame itself: stars every eight metres, which is roughly their
        // real spacing, and the one scatter dense enough to read as a pattern.
        { kind: 'decal', assetIds: ['env_hollywood_terrazzo_star_01'], line: 'far_walk', spacingM: 8 },
        { kind: 'sign', assetIds: ['env_hollywood_marquee_sign_01'], line: 'far_walk', spacingM: 62, chance: 0.8, glows: true },
        { kind: 'structure', assetIds: ['env_hollywood_kiosk_01'], line: 'near_walk', spacingM: 96, chance: 0.7 },
        { kind: 'structure', assetIds: ['env_hollywood_bus_shelter_01'], line: 'near_walk', spacingM: 150 },
        { kind: 'bin', assetIds: ['env_hollywood_bin_01'], line: 'near_kerb', spacingM: 46, chance: 0.7 },
        { kind: 'sign', assetIds: ['env_hollywood_parking_meter_01'], line: 'near_kerb', spacingM: 12, chance: 0.6 },
        { kind: 'sign', assetIds: ['env_hollywood_traffic_signal_01'], line: 'far_kerb', spacingM: 240 },
        { kind: 'hydrant', assetIds: ['env_hollywood_hydrant_01'], line: 'near_kerb', spacingM: 110, chance: 0.8 },
        pavementWear(14),
        roadWear(30),
      ],
    },

    /*
     * The Walk of Fame's quieter continuation: souvenir shops, tattoo parlours, brick
     * frontages with awnings. Stars thin out; the furniture stays.
     */
    {
      id: 'walk_of_fame',
      untilM: 7168,
      building: {
        styleWeights: { stucco: 0.4, brick: 0.3, moderne: 0.2, office: 0.1 },
        heightM: { min: 6, max: 20 },
        frontageM: { min: 10, max: 26 },
        gapM: { min: 0, max: 5 },
      },
      surfaces: {
        laneAssetIds: ['road_asphalt_lane_02', 'road_asphalt_lane_03'],
        pavingAssetId: 'road_sidewalk_terrazzo_01',
      },
      props: [
        hollywoodStreetlights(30),
        hollywoodPalms(34),
        { kind: 'decal', assetIds: ['env_hollywood_terrazzo_star_01'], line: 'far_walk', spacingM: 18 },
        { kind: 'sign', assetIds: ['env_hollywood_marquee_sign_01'], line: 'far_walk', spacingM: 130, chance: 0.6, glows: true },
        { kind: 'bench', assetIds: ['env_hollywood_bench_01'], line: 'near_walk', spacingM: 88, chance: 0.7 },
        { kind: 'sign', assetIds: ['env_hollywood_news_boxes_01'], line: 'near_walk', spacingM: 120, chance: 0.6 },
        { kind: 'bin', assetIds: ['env_hollywood_bin_01'], line: 'near_kerb', spacingM: 60, chance: 0.6 },
        { kind: 'sign', assetIds: ['env_hollywood_parking_meter_01'], line: 'near_kerb', spacingM: 14, chance: 0.5 },
        { kind: 'hydrant', assetIds: ['env_hollywood_hydrant_01'], line: 'near_kerb', spacingM: 120, chance: 0.8 },
        { kind: 'vegetation', assetIds: ['env_hollywood_planter_01'], line: 'far_walk', spacingM: 70, chance: 0.6 },
        pavementWear(18),
        roadWear(26),
      ],
    },

    /*
     * Boulevard sprawl: the long stretch that is what Los Angeles is actually made of.
     * Strip malls, forecourts, big gaps, billboards, utility poles. Deliberately the
     * least eventful district, because a drive with no quiet stretches has no loud ones.
     */
    {
      id: 'boulevard_sprawl',
      untilM: 16384,
      building: {
        styleWeights: { stucco: 0.55, brick: 0.25, office: 0.2 },
        heightM: { min: 4, max: 14 },
        frontageM: { min: 12, max: 34 },
        gapM: { min: 4, max: 16 },
      },
      surfaces: {
        laneAssetIds: ['road_asphalt_lane_01', 'road_asphalt_lane_03'],
        pavingAssetId: 'road_sidewalk_concrete_01',
      },
      props: [
        genericStreetlights(38),
        regionPalms(46),
        { kind: 'pole', assetIds: ['env_losangeles_pole_01'], line: 'near_kerb', spacingM: 52 },
        { kind: 'sign', assetIds: ['env_hollywood_billboard_01'], line: 'far_walk', spacingM: 210, chance: 0.7 },
        { kind: 'barrier', assetIds: ['env_hollywood_chainlink_01'], line: 'far_walk', spacingM: 4, chance: 0.22 },
        { kind: 'hydrant', assetIds: ['env_hollywood_hydrant_01'], line: 'near_kerb', spacingM: 160, chance: 0.7 },
        { kind: 'sign', assetIds: ['env_hollywood_mailbox_01'], line: 'near_walk', spacingM: 260, chance: 0.6 },
        pavementWear(26),
        roadWear(22),
      ],
    },

    /*
     * The Vine tower cluster: the one stretch with genuine height. Narrow frontages,
     * almost no gaps, concrete underfoot.
     */
    {
      id: 'vine_tower_cluster',
      untilM: 21504,
      building: {
        styleWeights: { office: 0.6, moderne: 0.25, brick: 0.15 },
        heightM: { min: 22, max: 64 },
        frontageM: { min: 8, max: 18 },
        gapM: { min: 0, max: 2 },
      },
      surfaces: {
        laneAssetIds: ['road_concrete_lane_01', 'road_concrete_lane_02'],
        pavingAssetId: 'road_sidewalk_concrete_01',
      },
      props: [
        hollywoodStreetlights(26),
        { kind: 'vegetation', assetIds: ['env_hollywood_planter_01'], line: 'near_kerb', spacingM: 24 },
        { kind: 'sign', assetIds: ['env_hollywood_traffic_signal_01'], line: 'far_kerb', spacingM: 200 },
        { kind: 'bin', assetIds: ['env_hollywood_bin_01'], line: 'near_kerb', spacingM: 50, chance: 0.8 },
        { kind: 'bench', assetIds: ['env_hollywood_bench_01'], line: 'near_walk', spacingM: 110, chance: 0.6 },
        { kind: 'sign', assetIds: ['env_hollywood_parking_meter_01'], line: 'near_kerb', spacingM: 13, chance: 0.7 },
        pavementWear(30),
        roadWear(34),
      ],
    },

    /*
     * Under the 101: warehouses, roller doors, graffiti, chain-link, and a road surface
     * nobody has resurfaced in thirty years. The one district with heavy road wear and
     * almost no planting.
     */
    {
      id: 'underpass_industrial',
      untilM: 27648,
      building: {
        styleWeights: { brick: 0.6, stucco: 0.25, office: 0.15 },
        heightM: { min: 5, max: 16 },
        frontageM: { min: 16, max: 40 },
        gapM: { min: 2, max: 10 },
      },
      surfaces: {
        laneAssetIds: ['road_chipseal_lane_01', 'road_chipseal_lane_02'],
        pavingAssetId: 'road_sidewalk_concrete_01',
      },
      props: [
        genericStreetlights(44),
        { kind: 'pole', assetIds: ['env_losangeles_pole_01'], line: 'near_kerb', spacingM: 40 },
        { kind: 'barrier', assetIds: ['env_hollywood_chainlink_01'], line: 'far_walk', spacingM: 4, chance: 0.85 },
        { kind: 'barrier', assetIds: ['road_barrier_concrete_01'], line: 'near_kerb', spacingM: 90, chance: 0.5 },
        { kind: 'vegetation', assetIds: ['env_hollywood_scrub_01'], line: 'far_walk', spacingM: 26, chance: 0.5 },
        { kind: 'sign', assetIds: ['env_hollywood_billboard_01'], line: 'far_walk', spacingM: 170, chance: 0.8 },
        roadWear(9, true),
        pavementWear(20),
      ],
    },

    /*
     * Residential: bungalows behind hedges, driveways, dense planting, and the quietest
     * stretch of street furniture in the area. Wide gaps — the gardens are the content.
     */
    {
      id: 'residential_palms',
      untilM: 39936,
      building: {
        styleWeights: { stucco: 0.7, brick: 0.3 },
        heightM: { min: 3, max: 8 },
        frontageM: { min: 10, max: 22 },
        gapM: { min: 8, max: 24 },
      },
      surfaces: {
        laneAssetIds: ['road_asphalt_lane_02'],
        pavingAssetId: 'road_sidewalk_paving_01',
      },
      props: [
        genericStreetlights(56),
        hollywoodPalms(22),
        { kind: 'vegetation', assetIds: ['env_hollywood_hedge_01'], line: 'far_walk', spacingM: 6, chance: 0.55 },
        { kind: 'vegetation', assetIds: ['env_hollywood_bougainvillea_01'], line: 'far_walk', spacingM: 34, chance: 0.7 },
        { kind: 'sign', assetIds: ['env_hollywood_mailbox_01'], line: 'far_walk', spacingM: 44, chance: 0.7 },
        { kind: 'hydrant', assetIds: ['env_hollywood_hydrant_01'], line: 'near_kerb', spacingM: 140, chance: 0.8 },
        { kind: 'decal', assetIds: ['env_hollywood_leaf_litter_01'], line: 'near_walk', spacingM: 16, chance: 0.5 },
        roadWear(40),
      ],
    },

    /*
     * The canyon: hillside frontages on retaining walls, dry scrub, guardrail, and long
     * stretches of nothing built at all. The emptiest district and the one where the
     * background layers do most of the work.
     */
    {
      id: 'hillside_canyon',
      untilM: 52224,
      building: {
        styleWeights: { stucco: 0.65, brick: 0.2, moderne: 0.15 },
        heightM: { min: 3, max: 10 },
        frontageM: { min: 8, max: 18 },
        gapM: { min: 20, max: 60 },
      },
      surfaces: {
        laneAssetIds: ['road_chipseal_lane_01', 'road_asphalt_lane_03'],
        pavingAssetId: 'road_sidewalk_dirt_01',
      },
      props: [
        genericStreetlights(78),
        { kind: 'barrier', assetIds: ['env_hollywood_retaining_wall_01'], line: 'far_walk', spacingM: 4, chance: 0.72 },
        { kind: 'barrier', assetIds: ['road_barrier_guardrail_01'], line: 'near_kerb', spacingM: 6, chance: 0.7 },
        { kind: 'vegetation', assetIds: ['env_hollywood_scrub_01'], line: 'far_walk', spacingM: 9, chance: 0.6 },
        { kind: 'vegetation', assetIds: ['env_hollywood_scrub_01'], line: 'near_walk', spacingM: 11, chance: 0.5 },
        { kind: 'vegetation', assetIds: ['env_hollywood_palm_02'], line: 'near_kerb', spacingM: 64, chance: 0.6, sways: true },
        { kind: 'decal', assetIds: ['env_hollywood_leaf_litter_01'], line: 'near_walk', spacingM: 20, chance: 0.6 },
        roadWear(28),
      ],
    },

    /*
     * The Strip approach: billboards stacked on billboards, clubs, neon, and low-rise
     * frontages jammed together. Runs to the far link, where Sunset Strip takes over.
     */
    {
      id: 'sunset_strip_approach',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.5, brick: 0.2, moderne: 0.2, office: 0.1 },
        heightM: { min: 4, max: 15 },
        frontageM: { min: 8, max: 20 },
        gapM: { min: 0, max: 4 },
      },
      surfaces: {
        laneAssetIds: ['road_asphalt_lane_01', 'road_asphalt_lane_02', 'road_asphalt_lane_03'],
        pavingAssetId: 'road_sidewalk_paving_01',
      },
      props: [
        hollywoodStreetlights(28),
        hollywoodPalms(24),
        { kind: 'sign', assetIds: ['env_hollywood_billboard_01'], line: 'far_walk', spacingM: 74 },
        { kind: 'sign', assetIds: ['env_hollywood_marquee_sign_01'], line: 'far_walk', spacingM: 54, chance: 0.75, glows: true },
        { kind: 'structure', assetIds: ['env_hollywood_bus_shelter_01'], line: 'near_walk', spacingM: 190 },
        { kind: 'bin', assetIds: ['env_hollywood_bin_01'], line: 'near_kerb', spacingM: 48, chance: 0.7 },
        { kind: 'sign', assetIds: ['env_hollywood_parking_meter_01'], line: 'near_kerb', spacingM: 12, chance: 0.6 },
        { kind: 'hydrant', assetIds: ['env_hollywood_hydrant_01'], line: 'near_kerb', spacingM: 130, chance: 0.8 },
        pavementWear(16),
        roadWear(24),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// The rest of the Los Angeles ring: one district each
// ---------------------------------------------------------------------------

/*
 * These five keep exactly the character they had before districts existed — the same
 * style weights, ranges, streetlight spacing and palms, expressed as a single district
 * covering any width. They are the reusable profiles; anything that wants a journey
 * rather than a character writes its own list, as Hollywood does above.
 */

/** DTLA (`docs/regions/losangeles.md` §3.1): office/highrise weights, tall, narrow, dense. */
const LOSANGELES_DOWNTOWN: GenerationProfile = {
  id: 'losangeles_downtown',
  districts: [
    {
      id: 'downtown',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { office: 0.6, brick: 0.15, stucco: 0.25 },
        heightM: { min: 20, max: 60 },
        frontageM: { min: 8, max: 18 },
        gapM: { min: 0, max: 3 },
      },
      props: [genericStreetlights(28), regionPalms(28)],
    },
  ],
};

/** Sunset Strip (§3.3): low-rise clubs, dense signage, tall skinny palms. */
const LOSANGELES_STRIP: GenerationProfile = {
  id: 'losangeles_strip',
  districts: [
    {
      id: 'strip',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.7, brick: 0.25, office: 0.05 },
        heightM: { min: 4, max: 12 },
        frontageM: { min: 8, max: 20 },
        gapM: { min: 0, max: 2 },
      },
      props: [genericStreetlights(26), regionPalms(26)],
    },
  ],
};

/** Beverly Hills (§3.4): low-rise, wide frontages, large gaps — the emptiness is the wealth. */
const LOSANGELES_LUXURY: GenerationProfile = {
  id: 'losangeles_luxury',
  districts: [
    {
      id: 'luxury',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.6, brick: 0.35, office: 0.05 },
        heightM: { min: 4, max: 10 },
        frontageM: { min: 14, max: 30 },
        gapM: { min: 4, max: 12 },
      },
      props: [genericStreetlights(40), regionPalms(40)],
    },
  ],
};

/** Santa Monica (§3.5): low-rise, pastel, wide gaps, beach frontage. */
const LOSANGELES_COASTAL: GenerationProfile = {
  id: 'losangeles_coastal',
  districts: [
    {
      id: 'coastal',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.8, brick: 0.15, office: 0.05 },
        heightM: { min: 4, max: 8 },
        frontageM: { min: 10, max: 26 },
        gapM: { min: 3, max: 10 },
      },
      props: [genericStreetlights(36), regionPalms(36)],
    },
  ],
};

/** Venice (§3.6): low-rise, saturated palette, dense murals and vendor stalls. No office towers. */
const LOSANGELES_VENICE: GenerationProfile = {
  id: 'losangeles_venice',
  districts: [
    {
      id: 'venice',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.6, brick: 0.4 },
        heightM: { min: 3, max: 7 },
        frontageM: { min: 6, max: 16 },
        gapM: { min: 0, max: 2 },
      },
      props: [genericStreetlights(20), regionPalms(20)],
    },
  ],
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
