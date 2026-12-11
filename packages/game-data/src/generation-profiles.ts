/**
 * Generation profiles (P2A-T6).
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
 * uniform character declares one district covering the whole width; Hollywood declares
 * eight, one per 640 m of its 5,120.
 *
 * The districts exist because length alone is not content. The first plan for widening
 * Hollywood was to keep one profile and let the seed vary — and a seed only ever varies
 * *within* a character, so a whole boulevard of `losangeles_boulevard` would have been
 * the same three blocks re-rolled a hundred times. It is the same failure the parallax panels
 * had at 512 px, one order of magnitude larger: what the eye locks onto is not the
 * repeat, it is the absence of change. Eight districts mean the drive goes theatre
 * district, Walk of Fame, boulevard sprawl, tower cluster, freeway underpass,
 * residential palms, hillside canyon, Strip approach — and the dense signature detail
 * (terrazzo stars, marquee signs, ticket kiosks) is confined to the stretch it belongs
 * to instead of repeating the length of the area.
 *
 * District boundaries are **absolute metres**, which does couple a multi-district
 * profile to one area's width. That is honest: a profile describing a specific journey
 * is that area's profile, and the five single-district profiles below stay genuinely
 * reusable.
 *
 * Hollywood's eight are **evenly spaced**, 640 m each across its 5,120 m. Unevenly
 * weighted districts were the earlier version, sized by how much of the real corridor
 * each stood for — and at 64 km that meant the residential stretch alone was twelve
 * kilometres of bungalows. Once the area came down to a length somebody drives end to
 * end, every district has to earn its place in the journey rather than in the atlas,
 * and eight equal stretches is what gives each of them one.
 *
 * ## Both sides of the street
 *
 * A street has two pavements and they carry the same kinds of thing. Every scatter
 * below therefore takes the line it stands on as an argument, and the districts call
 * most of them twice — once for the far pavement, once for the near — at *different*
 * spacings, so the two sides have the same vocabulary without lock-stepping into a
 * mirror image of each other.
 *
 * The exceptions are deliberate. Kerb-mounted fittings that are *installed to a spec*
 * rather than accumulated — streetlights, traffic signals, utility poles — use
 * `mirror` instead, which puts the twin at the same position across the road, because
 * that is what a lighting contractor actually does. And the largest signage stays on
 * the far side only: the near pavement is in front of the car, so a billboard there is
 * a wall between the camera and the player.
 *
 * ## What a profile may not say
 *
 * Nothing here carries gameplay meaning. A district may weight building styles, set
 * height and frontage ranges, and scatter props and surface artwork — it cannot place a
 * road, a lane, a zone, an entrance or a spawn, because generation produces volume and
 * never semantics. Landmark building styles are likewise absent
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
 * The same fitting, at the same position, on the other side of the street.
 *
 * For furniture that is *installed* rather than accumulated. A streetlight run is laid
 * out by somebody with a drawing, and the drawing puts one opposite the other; a
 * boulevard lit down one side only reads as a back alley. Anything that merely
 * collected on a pavement over the years — bins, benches, news boxes, litter — should
 * be a second scatter on the other line at its own spacing instead, because those
 * genuinely do not line up.
 */
export interface PropMirror {
  /** The line the twin stands on. Must not be the scatter's own line. */
  readonly line: PropLine;
  /**
   * Chance that a filled slot stands on *both* lines, `0..1`. Defaults to 1.
   *
   * When it does not, exactly one of the two sides stands — never neither, because the
   * scatter's own `chance` has already decided whether the slot is filled at all.
   * Below 1 is what keeps a paired run from looking stamped: a real street loses one
   * side of a pair to a driveway, a corner or a junction every so often.
   */
  readonly chance?: number;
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
   * Metres of pavement this prop needs to itself. Defaults from `kind`.
   *
   * Two props on the same line whose footprints overlap cannot both stand, and the
   * generator drops the lower-priority one (`packages/region-schema/src/generation.ts`).
   * The numbers are the sprite widths in metres — a 40 px streetlight is 2.5 m at
   * `PIXELS_PER_METER` — which is why they are stated per scatter rather than guessed
   * from the kind: a parking meter and a billboard are both `sign` and are twelve and
   * eighty-eight pixels wide.
   *
   * **Zero means "may overlap"**, and it is a real answer rather than a missing one.
   * Hedges, scrub and chain-link are scattered at four to nine metres precisely so
   * their sections run together into a continuous hedge or fence, and decals lie flat
   * — an oil stain over a tar seam is not a collision, it is a road.
   */
  readonly footprintM?: number;
  /** The same fitting opposite, for furniture that is installed in pairs. */
  readonly mirror?: PropMirror;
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

/**
 * How much room a prop of each kind needs when its scatter does not say.
 *
 * A fallback, not a specification: every scatter that stands something wider than its
 * kind's typical post states its own `footprintM`. Decals and barriers default to zero
 * because overlapping is what they are *for* — see `PropScatter.footprintM`.
 */
export const DEFAULT_PROP_FOOTPRINT_M: Readonly<Record<PropKind, number>> = Object.freeze({
  streetlight: 2.5,
  sign: 2,
  bench: 2.75,
  bin: 1.25,
  hydrant: 1,
  pole: 1.75,
  vegetation: 3,
  structure: 4,
  decal: 0,
  barrier: 0,
});

/** How much room a scatter's props need to themselves, metres. */
export function propFootprintM(scatter: PropScatter): number {
  return scatter.footprintM ?? DEFAULT_PROP_FOOTPRINT_M[scatter.kind];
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
    /**
     * Relative weight per *generic* building style id — never a landmark style.
     *
     * Empty is an **open frontage**: a stretch where nothing is built and the background
     * shows through between whatever the area authors there, which is what a beachfront is.
     */
    readonly styleWeights: Readonly<Record<string, number>>;
    readonly heightM: Range;
    readonly frontageM: Range;
    /** Gap left between one generated facade and the next, metres. */
    readonly gapM: Range;
  };
  /**
   * The runs of furniture along this stretch, **in priority order**.
   *
   * The order is load-bearing rather than cosmetic: where two props on one line would
   * overlap, the one from the earlier scatter stands and the other is dropped. So the
   * lists below start with what a street cannot do without — lighting, signals, the
   * trees — and end with the litter, which is what should give way.
   */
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
      // A mirrored scatter stands the same artwork on the other line, so there is
      // nothing extra to preload for it.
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
 * One factory per object, so a change of mind about how often a hydrant appears — or
 * how wide one is — is one edit rather than eleven. Each takes the line it stands on,
 * because the districts call most of them twice, once per pavement.
 *
 * The footprints are the sprites' own widths at `PIXELS_PER_METER`, noted beside each
 * so the number is checkable rather than felt: `hydrant_01.png` is 14 px, so a hydrant
 * needs about a metre.
 */

/**
 * The pairing every kerb-mounted fitting uses: the twin stands opposite, usually.
 *
 * Not always, because a real street loses one side of a pair to a driveway, a corner
 * or a junction every so often, and the occasional single is what stops a lit
 * boulevard from reading as a corridor of stamps.
 */
const OPPOSITE_KERB: PropMirror = { line: 'near_kerb', chance: 0.85 };

/** Hollywood's own cast-iron post. 40 px. */
const hollywoodStreetlights = (spacingM: number): PropScatter => ({
  kind: 'streetlight',
  assetIds: ['env_hollywood_streetlight_01'],
  line: 'far_kerb',
  spacingM,
  footprintM: 2.5,
  glows: true,
  mirror: OPPOSITE_KERB,
});

/** The plain galvanised cobra head every other street in the ring uses. 20 px. */
const genericStreetlights = (spacingM: number): PropScatter => ({
  kind: 'streetlight',
  assetIds: ['road_light_street_01'],
  line: 'far_kerb',
  spacingM,
  footprintM: 1.25,
  // The shared fitting has an emissive companion of its own now, so the five districts
  // that use it are lit after dark rather than only the ones with Hollywood's own post.
  glows: true,
  mirror: OPPOSITE_KERB,
});

/*
 * There is no traffic-signal scatter here any more, and that is the point of the
 * junction work rather than a casualty of it.
 *
 * A signal used to be dropped every couple of hundred metres like a bin — furniture
 * with no junction under it, no crossing beside it and nothing it could possibly be
 * controlling. A prop may not carry meaning (invariant 15), so as a prop it could only
 * ever be a lie. Signals are now a property of an authored `Intersection`
 * (`packages/region-schema/src/intersection.ts`), which means a light on the boulevard
 * implies a cross street, a node, two crossings and a phase program, by construction.
 */

/**
 * Power poles. Nine metres to the top, 166 x 576 px.
 *
 * Los Angeles runs its distribution overhead and it runs down both sides of the
 * street, so these pair like the lighting does — just less reliably, because a pole is
 * put where the span needs it rather than to a rhythm.
 *
 * `footprintM` is what the pole needs *along the street*, not what its crossarms span:
 * the arms are two and a half metres wide and they are four metres up in the air, where
 * nothing else is competing for the space.
 */
const utilityPoles = (spacingM: number, line: PropLine = 'near_kerb'): PropScatter => ({
  kind: 'pole',
  assetIds: ['env_losangeles_pole_01'],
  line,
  spacingM,
  footprintM: 1.75,
  mirror: { line: line === 'near_kerb' ? 'far_kerb' : 'near_kerb', chance: 0.6 },
});

/** Hollywood's taller, more swept palm, in three baked sway frames. 5 m by 9.2. */
const hollywoodPalms = (spacingM: number, line: PropLine = 'near_kerb'): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_palm_01', 'env_hollywood_palm_02'],
  line,
  spacingM,
  footprintM: 4.5,
  jitterM: 1.5,
  sways: true,
});

/** The shared Los Angeles palm the rest of the ring plants. 4 m by 7.2. */
const regionPalms = (spacingM: number, line: PropLine = 'near_kerb'): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_losangeles_palm_01', 'env_losangeles_palm_02'],
  line,
  spacingM,
  footprintM: 3.5,
  jitterM: 1.5,
});

/**
 * A theatre's blade sign. 40 px.
 *
 * Far pavement only, and so is every other piece of large signage below. The near
 * pavement is *in front of* the car — a marquee there is a hundred and twelve pixels
 * of wall between the camera and the player, which is a worse trade than an asymmetric
 * street.
 */
const marqueeSigns = (spacingM: number, chance: number): PropScatter => ({
  kind: 'sign',
  assetIds: ['env_hollywood_marquee_sign_01'],
  line: 'far_walk',
  spacingM,
  chance,
  footprintM: 2.5,
  glows: true,
});

/**
 * A hoarding on a vacant lot or a shopfront roof. 4.5 m by 5.25, far side only — see
 * above.
 *
 * Four of them, and the variety is the point: they carry designed posters rather than a
 * blank plate now, so a street that placed the same one every 170 m would be a street
 * running one advertisement. The scatter picks between them the way it picks between the
 * two palms.
 */
const billboards = (spacingM: number, chance?: number): PropScatter => ({
  kind: 'sign',
  assetIds: [
    'env_hollywood_billboard_01',
    'env_hollywood_billboard_02',
    'env_hollywood_billboard_03',
    'env_hollywood_billboard_04',
  ],
  line: 'far_walk',
  spacingM,
  ...(chance === undefined ? {} : { chance }),
  footprintM: 5.5,
});

/** A ticket or souvenir kiosk. 64 px. */
const kiosks = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'structure',
  assetIds: ['env_hollywood_kiosk_01'],
  line,
  spacingM,
  chance,
  footprintM: 4,
});

/** A bus shelter. 96 px — the widest thing that stands on a pavement. */
const busShelters = (spacingM: number, line: PropLine): PropScatter => ({
  kind: 'structure',
  assetIds: ['env_hollywood_bus_shelter_01'],
  line,
  spacingM,
  footprintM: 6,
});

/** A public bench. 42 px. */
const benches = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'bench',
  assetIds: ['env_hollywood_bench_01'],
  line,
  spacingM,
  chance,
  footprintM: 2.75,
});

/** A litter bin. 20 px. */
const bins = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'bin',
  assetIds: ['env_hollywood_bin_01'],
  line,
  spacingM,
  chance,
  footprintM: 1.25,
});

/** A parking meter. 12 px, and the densest standing prop on the boulevard. */
const parkingMeters = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'sign',
  assetIds: ['env_hollywood_parking_meter_01'],
  line,
  spacingM,
  chance,
  footprintM: 0.75,
});

/** A fire hydrant. 14 px. */
const hydrants = (spacingM: number, line: PropLine, chance = 0.8): PropScatter => ({
  kind: 'hydrant',
  assetIds: ['env_hollywood_hydrant_01'],
  line,
  spacingM,
  chance,
  footprintM: 1,
});

/** A rank of news boxes. 36 px. */
const newsBoxes = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'sign',
  assetIds: ['env_hollywood_news_boxes_01'],
  line,
  spacingM,
  chance,
  footprintM: 2.25,
});

/** A USPS collection box. 22 px. */
const mailboxes = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'sign',
  assetIds: ['env_hollywood_mailbox_01'],
  line,
  spacingM,
  chance,
  footprintM: 1.5,
});

/** A street planter. 38 px. */
const planters = (spacingM: number, line: PropLine, chance?: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_planter_01'],
  line,
  spacingM,
  ...(chance === undefined ? {} : { chance }),
  footprintM: 2.5,
});

/** Bougainvillea over a garden wall. 40 px. */
const bougainvillea = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_bougainvillea_01'],
  line,
  spacingM,
  chance,
  footprintM: 2.5,
});

/** Clipped hedge, scattered close so the sections run together. Overlap is the point. */
const hedges = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_hedge_01'],
  line,
  spacingM,
  chance,
  footprintM: 0,
});

/** Dry canyon scrub. Runs together like the hedge does. */
const scrub = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_hollywood_scrub_01'],
  line,
  spacingM,
  chance,
  footprintM: 0,
});

/** Chain-link fence, in abutting sections. */
const chainlink = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'barrier',
  assetIds: ['env_hollywood_chainlink_01'],
  line,
  spacingM,
  chance,
});

/** The Walk of Fame's terrazzo stars. Flat in the pavement. */
const terrazzoStars = (spacingM: number, line: PropLine): PropScatter => ({
  kind: 'decal',
  assetIds: ['env_hollywood_terrazzo_star_01'],
  line,
  spacingM,
});

/** Road wear, at a density that says how looked-after a stretch is. */
const roadWear = (spacingM: number, heavy = false): PropScatter => ({
  kind: 'decal',
  assetIds: heavy
    ? [
        'env_hollywood_tar_seam_01',
        'env_hollywood_oil_stain_01',
        'road_asphalt_crack_01',
        'env_hollywood_manhole_01',
        'road_asphalt_patch_01',
      ]
    : ['env_hollywood_manhole_01', 'env_hollywood_tar_seam_01', 'road_asphalt_patch_01'],
  line: 'carriageway',
  spacingM,
  chance: heavy ? 0.9 : 0.5,
  jitterM: 3,
});

/** Pavement wear. Small, and most of what makes a pavement look walked on. */
const pavementWear = (spacingM: number, line: PropLine): PropScatter => ({
  kind: 'decal',
  assetIds: [
    'env_hollywood_sidewalk_crack_01',
    'env_hollywood_gum_spots_01',
    'env_hollywood_grate_01',
    'env_hollywood_leaf_litter_01',
  ],
  line,
  spacingM,
  chance: 0.6,
  jitterM: 2,
});

/** Fallen frond litter, which is what collects under a run of palms. */
const leafLitter = (spacingM: number, line: PropLine, chance: number): PropScatter => ({
  kind: 'decal',
  assetIds: ['env_hollywood_leaf_litter_01'],
  line,
  spacingM,
  chance,
  jitterM: 2,
});

// ---------------------------------------------------------------------------
// Hollywood Boulevard: eight districts over 64 km
// ---------------------------------------------------------------------------

/**
 * The Los Angeles layout — "much beautiful background, lively environments,
 * non generic buildings" — worked out along the whole length of the boulevard.
 *
 * The height, frontage and gap ranges of the first district are the specification own worked
 * example under this profile name; the rest are drawn from what the real corridor
 * actually turns into as it runs west and then up into the hills.
 *
 * Every district's prop list is written in priority order — lighting, then trees, then
 * furniture, then wear — because that is the order overlaps are resolved in.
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
      untilM: 640,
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
        hollywoodPalms(33, 'far_kerb'),
        // The Walk of Fame itself: stars every eight metres, which is roughly their
        // real spacing, and the one scatter dense enough to read as a pattern. The
        // terrazzo runs both pavements, as it does in life.
        terrazzoStars(8, 'far_walk'),
        terrazzoStars(8, 'near_walk'),
        marqueeSigns(62, 0.8),
        busShelters(150, 'near_walk'),
        busShelters(176, 'far_walk'),
        kiosks(96, 'near_walk', 0.7),
        kiosks(118, 'far_walk', 0.55),
        planters(74, 'far_walk', 0.6),
        benches(104, 'near_walk', 0.6),
        bins(46, 'near_kerb', 0.7),
        bins(53, 'far_kerb', 0.6),
        parkingMeters(12, 'near_kerb', 0.6),
        parkingMeters(13, 'far_kerb', 0.5),
        hydrants(110, 'near_kerb'),
        hydrants(127, 'far_kerb', 0.7),
        pavementWear(14, 'far_walk'),
        pavementWear(15, 'near_walk'),
        roadWear(30),
      ],
    },

    /*
     * The Walk of Fame's quieter continuation: souvenir shops, tattoo parlours, brick
     * frontages with awnings. Stars thin out; the furniture stays.
     */
    {
      id: 'walk_of_fame',
      untilM: 1280,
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
        hollywoodPalms(39, 'far_kerb'),
        utilityPoles(68),
        terrazzoStars(18, 'far_walk'),
        terrazzoStars(21, 'near_walk'),
        marqueeSigns(130, 0.6),
        benches(88, 'near_walk', 0.7),
        benches(97, 'far_walk', 0.5),
        newsBoxes(120, 'near_walk', 0.6),
        newsBoxes(141, 'far_walk', 0.5),
        planters(70, 'far_walk', 0.6),
        planters(83, 'near_walk', 0.45),
        bins(60, 'near_kerb', 0.6),
        bins(67, 'far_kerb', 0.5),
        parkingMeters(14, 'near_kerb', 0.5),
        parkingMeters(15, 'far_kerb', 0.45),
        hydrants(120, 'near_kerb'),
        hydrants(139, 'far_kerb', 0.7),
        pavementWear(18, 'far_walk'),
        pavementWear(19, 'near_walk'),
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
      untilM: 1920,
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
        utilityPoles(52),
        regionPalms(46),
        regionPalms(57, 'far_kerb'),
        billboards(210, 0.7),
        chainlink(4, 'far_walk', 0.22),
        chainlink(4, 'near_walk', 0.12),
        mailboxes(260, 'near_walk', 0.6),
        mailboxes(233, 'far_walk', 0.5),
        bins(96, 'near_kerb', 0.4),
        hydrants(160, 'near_kerb', 0.7),
        hydrants(181, 'far_kerb', 0.6),
        pavementWear(26, 'far_walk'),
        pavementWear(29, 'near_walk'),
        roadWear(22),
      ],
    },

    /*
     * The Vine tower cluster: the one stretch with genuine height. Narrow frontages,
     * concrete underfoot, and — unlike every other district — buildings tall enough that
     * the gaps between them are the only thing you see the hills through.
     *
     * That last part is why the gaps are what they are. The Hollywood Sign sits at screen
     * rows 72-81, and a frontage of two storeys already covers rows 66 to the pavement;
     * nothing here is shorter than seven. So in this district a gap is not decoration, it
     * is the sightline, and at `0..2 m` there effectively wasn't one — towers touching or
     * a 16 px slot, against a sign 70 px wide — which walled the landmark off for the
     * whole district. `2..9 m` averages 88 px of sky between frontages, comfortably wider
     * than the sign, so it comes and goes between the towers the way it does on the real
     * street rather than disappearing behind them.
     */
    {
      id: 'vine_tower_cluster',
      untilM: 2560,
      building: {
        styleWeights: { office: 0.6, moderne: 0.25, brick: 0.15 },
        heightM: { min: 22, max: 64 },
        frontageM: { min: 8, max: 18 },
        gapM: { min: 2, max: 9 },
      },
      surfaces: {
        laneAssetIds: ['road_concrete_lane_01', 'road_concrete_lane_02'],
        pavingAssetId: 'road_sidewalk_concrete_01',
      },
      props: [
        hollywoodStreetlights(26),
        planters(24, 'near_kerb'),
        planters(29, 'far_kerb'),
        benches(110, 'near_walk', 0.6),
        benches(127, 'far_walk', 0.5),
        newsBoxes(160, 'far_walk', 0.5),
        bins(50, 'near_kerb', 0.8),
        bins(57, 'far_kerb', 0.7),
        parkingMeters(13, 'near_kerb', 0.7),
        parkingMeters(14, 'far_kerb', 0.6),
        pavementWear(30, 'far_walk'),
        pavementWear(33, 'near_walk'),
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
      untilM: 3200,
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
        utilityPoles(40),
        billboards(170, 0.8),
        chainlink(4, 'far_walk', 0.85),
        chainlink(4, 'near_walk', 0.6),
        {
          kind: 'barrier',
          assetIds: ['road_barrier_concrete_01'],
          line: 'near_kerb',
          spacingM: 90,
          chance: 0.5,
        },
        {
          kind: 'barrier',
          assetIds: ['road_barrier_concrete_01'],
          line: 'far_kerb',
          spacingM: 103,
          chance: 0.4,
        },
        scrub(26, 'far_walk', 0.5),
        scrub(31, 'near_walk', 0.4),
        hydrants(190, 'near_kerb', 0.5),
        roadWear(9, true),
        pavementWear(20, 'far_walk'),
        pavementWear(23, 'near_walk'),
      ],
    },

    /*
     * Residential: bungalows behind hedges, driveways, dense planting, and the quietest
     * stretch of street furniture in the area. Wide gaps — the gardens are the content.
     */
    {
      id: 'residential_palms',
      untilM: 3840,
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
        hollywoodPalms(26, 'far_kerb'),
        utilityPoles(58),
        hedges(6, 'far_walk', 0.55),
        hedges(6, 'near_walk', 0.4),
        bougainvillea(34, 'far_walk', 0.7),
        bougainvillea(41, 'near_walk', 0.55),
        mailboxes(44, 'far_walk', 0.7),
        mailboxes(49, 'near_walk', 0.6),
        hydrants(140, 'near_kerb'),
        hydrants(163, 'far_kerb', 0.7),
        leafLitter(16, 'near_walk', 0.5),
        leafLitter(17, 'far_walk', 0.5),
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
      untilM: 4480,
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
        utilityPoles(46, 'far_kerb'),
        {
          kind: 'barrier',
          assetIds: ['env_hollywood_retaining_wall_01'],
          line: 'far_walk',
          spacingM: 4,
          chance: 0.72,
        },
        {
          kind: 'barrier',
          assetIds: ['road_barrier_guardrail_01'],
          line: 'near_kerb',
          spacingM: 6,
          chance: 0.7,
        },
        {
          kind: 'barrier',
          assetIds: ['road_barrier_guardrail_01'],
          line: 'far_kerb',
          spacingM: 6,
          chance: 0.35,
        },
        scrub(9, 'far_walk', 0.6),
        scrub(11, 'near_walk', 0.5),
        {
          kind: 'vegetation',
          assetIds: ['env_hollywood_palm_02'],
          line: 'near_kerb',
          spacingM: 64,
          chance: 0.6,
          footprintM: 4.5,
          sways: true,
        },
        {
          kind: 'vegetation',
          assetIds: ['env_hollywood_palm_02'],
          line: 'far_kerb',
          spacingM: 71,
          chance: 0.5,
          footprintM: 4.5,
          sways: true,
        },
        leafLitter(20, 'near_walk', 0.6),
        leafLitter(23, 'far_walk', 0.5),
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
        hollywoodPalms(29, 'far_kerb'),
        billboards(74),
        marqueeSigns(54, 0.75),
        busShelters(190, 'near_walk'),
        busShelters(214, 'far_walk'),
        kiosks(132, 'near_walk', 0.5),
        newsBoxes(150, 'near_walk', 0.5),
        planters(88, 'far_walk', 0.5),
        bins(48, 'near_kerb', 0.7),
        bins(55, 'far_kerb', 0.6),
        parkingMeters(12, 'near_kerb', 0.6),
        parkingMeters(13, 'far_kerb', 0.5),
        hydrants(130, 'near_kerb'),
        hydrants(151, 'far_kerb', 0.7),
        pavementWear(16, 'far_walk'),
        pavementWear(17, 'near_walk'),
        roadWear(24),
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// The rest of the Los Angeles ring: one district each
// ---------------------------------------------------------------------------

/*
 * These five keep the character they had before districts existed — the same style
 * weights, ranges and planting, expressed as a single district covering any width.
 * They are the reusable profiles; anything that wants a journey rather than a character
 * writes its own list, as Hollywood does above.
 *
 * Their palms are spaced a few metres off the streetlights rather than exactly with
 * them. Identical spacings on two adjacent lines is a lock-step artefact — the palm
 * always beside the lamp, the whole length of the area — and it became a visible one
 * once the lighting started standing on both kerbs, because a palm sharing a slot with
 * a lamp post now loses the slot.
 */

/** DTLA: office/highrise weights, tall, narrow, dense. */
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
      props: [genericStreetlights(28), regionPalms(33)],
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
      props: [genericStreetlights(26), regionPalms(31)],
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
      props: [genericStreetlights(40), regionPalms(47)],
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
      props: [genericStreetlights(36), regionPalms(43)],
    },
  ],
};

/** Venice's boardwalk palm: tall and thin, with baked sway frames. 5.2 m by 11.6. */
const venicePalms = (spacingM: number, line: PropLine, chance = 1): PropScatter => ({
  kind: 'vegetation',
  assetIds: ['env_venice_palm_01', 'env_venice_palm_02'],
  line,
  spacingM,
  chance,
  footprintM: 3,
  jitterM: 2.5,
  sways: true,
});

/** The solar lamps along Ocean Front Walk. 1.8 m by 5.6. */
const veniceLamps = (spacingM: number): PropScatter => ({
  kind: 'streetlight',
  assetIds: ['env_venice_lamp_01'],
  line: 'far_walk',
  spacingM,
  footprintM: 1.8,
  glows: true,
});

/** Painted trash barrels, the boardwalk's commonest object. */
const veniceBarrels = (spacingM: number, chance: number): PropScatter => ({
  kind: 'bin',
  assetIds: ['env_venice_barrel_01', 'env_venice_barrel_02'],
  line: 'far_walk',
  spacingM,
  chance,
  jitterM: 2,
  footprintM: 1,
});

/** No generated buildings: the beach itself, and the authored landmarks on it. */
const OPEN_FRONTAGE = {
  styleWeights: {},
  heightM: { min: 0, max: 0 },
  frontageM: { min: 0, max: 0 },
  gapM: { min: 0, max: 0 },
};

const BOARDWALK: DistrictSurfaces = { pavingAssetId: 'road_sidewalk_boardwalk_01' };

/** What every beachfront district stands along the walk and the kerbs. */
const beachfrontProps = (palmSpacingM: number): readonly PropScatter[] => [
  genericStreetlights(42),
  veniceLamps(26),
  venicePalms(palmSpacingM, 'near_kerb'),
  venicePalms(palmSpacingM * 1.7, 'far_walk', 0.55),
  veniceBarrels(19, 0.6),
  benches(31, 'far_walk', 0.45),
];

/**
 * Venice (§3.6): Pacific Avenue, facing the sea, 1.5 km from the I-10 end in the south
 * to Rose Avenue and Santa Monica in the north.
 *
 * The districts follow the real Ocean Front Walk south to north, and most of them build
 * *nothing*: the frontage is the beach, and every landmark on it is authored in the area
 * skeleton, so the generator's job there is the furniture along the walk. Only the Rose
 * Avenue end, where the beach gives way to houses, generates buildings.
 */
const LOSANGELES_VENICE: GenerationProfile = {
  id: 'losangeles_venice',
  districts: [
    { id: 'south_beach', untilM: 118, building: OPEN_FRONTAGE, props: beachfrontProps(15), surfaces: BOARDWALK },
    { id: 'muscle_beach', untilM: 330, building: OPEN_FRONTAGE, props: beachfrontProps(13), surfaces: BOARDWALK },
    { id: 'recreation', untilM: 640, building: OPEN_FRONTAGE, props: beachfrontProps(12), surfaces: BOARDWALK },
    { id: 'windward', untilM: 1060, building: OPEN_FRONTAGE, props: beachfrontProps(14), surfaces: BOARDWALK },
    { id: 'north_walk', untilM: 1320, building: OPEN_FRONTAGE, props: beachfrontProps(13), surfaces: BOARDWALK },
    {
      id: 'rose',
      untilM: Number.POSITIVE_INFINITY,
      building: {
        styleWeights: { stucco: 0.75, moderne: 0.25 },
        heightM: { min: 5, max: 7.5 },
        frontageM: { min: 10, max: 16 },
        gapM: { min: 2, max: 6 },
      },
      props: [genericStreetlights(38), venicePalms(17, 'near_kerb'), utilityPoles(44), benches(40, 'far_walk', 0.3)],
      surfaces: { pavingAssetId: 'road_sidewalk_concrete_01' },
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
