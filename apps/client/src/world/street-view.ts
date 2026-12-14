/**
 * Drawing a chunk of street from region data.
 *
 * This is the seam where "lanes are data, not paint" is finally cashed in. Everything
 * here *reads* the region and paints over it: the lane bands come from `laneBand`, the
 * pavements from `pathBand`, the buildings from their declared extent. Nothing is
 * positioned by eye, and moving a road in the source moves the artwork with it.
 *
 * Surfaces are `TileSprite`s rather than runs of individual tiles. A 128 m chunk is
 * sixty-four 2 m tiles per lane, and four lanes plus markings plus two pavements would
 * be over four hundred display objects per chunk before a single building. One tile
 * sprite per band is eight, and it scrolls its texture rather than moving anything.
 *
 * Everything is borrowed from a pool and given back on unload, so driving a kilometre
 * of boulevard allocates roughly one chunk's worth of objects and then stops.
 * That pooling is what makes a 64 km area cost the same as a 1 km one.
 *
 * **A chunk's content is authored data plus generated fill.** The area definition holds
 * the skeleton — the roads, the lanes, the paths, the landmark frontages, the doors —
 * and `generateChunkFill` supplies the facades, furniture and surface materials for
 * this particular 128 m of it, computed on demand and thrown away on unload
 * (`packages/region-schema/src/generation.ts`). The two are drawn by the same code
 * paths here and are indistinguishable on screen, which is the point: an author who
 * likes a generated facade copies it into the skeleton and nothing about how it renders
 * changes.
 */

import Phaser from 'phaser';
import {
  BUILDING_FLOOR_PX,
  BUILDING_GLOW_ROLLS,
  BUILDING_MODULE_PX,
  BUILDING_PIECES,
  BUILDING_ROOF_PX,
  DEFAULT_PEDESTRIAN_PATH_WIDTH_M,
  JUNCTION_ARM_PX,
  KERB_DEPTH_PX,
  LANE_SPACING_M,
  LANE_SPACING_PX,
  NATIVE_HEIGHT,
  SIGNAL_HEAD_PX,
  buildingGlowAssetId,
  buildingStyleFromAssetId as canonicalBuildingStyle,
  getPaletteColour,
  glowAssetId,
  isSpriteBuildingAsset,
  metresToPixels,
} from '@carstasy/game-data';
import {
  JUNCTION_TEXTURES,
  SIGNAL_DIGIT_ASSET_IDS,
  hasArm,
  intersectionMouth,
  intersectionsInSpan,
  junctionSurfaceAssetId,
  laneBand,
  signalKerbFor,
  laneCentreY,
  pathBand,
  propInBounds,
  signalAt,
  signalBloomAssetId,
  signalCountdown,
  signalLensAssetId,
  stopLineM,
} from '@carstasy/region-schema';
import type {
  AreaDefinition,
  Building,
  ChunkFill,
  ChunkSurfaces,
  Intersection,
  PedestrianPath,
  Prop,
  Road,
  TrafficSignal,
} from '@carstasy/region-schema';
import type { DriveSide, SignalAspect } from '@carstasy/shared-types';
import {
  DEPTH_BIAS,
  PIXELS_PER_METER,
  ROAD_LIGHT_POOL_DEPTH,
  depthFor,
  groundSurfaceDepthFor,
  localY,
} from './world-geometry.js';
import { hashStringToSeed } from '@carstasy/utilities';
import {
  glowAlpha,
  glowKeyFor,
  phaseOf,
  swayFrameIndex,
  swayFrameKeys,
} from './prop-motion.js';
import type { ObjectPool } from '../game/object-pool.js';

import { emissiveGlowAlphaFor, roadLightAlphaFor } from './ambient-light.js';
import { VFX_TEXTURES, ensureLampEmitterOffset } from './light-textures.js';
import { clampTileSpriteVerticalWrap } from './tile-sprite-wrap.js';
/** Texture keys the street needs. Loaded as individual images, not from an atlas. */
export const STREET_TEXTURES = Object.freeze({
  lane: ['road_asphalt_lane_01', 'road_asphalt_lane_02', 'road_asphalt_lane_03'],
  dash: 'road_marking_dash_01',
  double: 'road_marking_double_01',
  crossing: 'road_crossing_zebra_01',
  kerbFar: 'road_kerb_far_01',
  kerbNear: 'road_kerb_near_01',
  paving: 'road_sidewalk_paving_01',
  barrier: 'road_barrier_concrete_01',
  speedSign: 'road_sign_speed_01',
  pole: 'env_losangeles_pole_01',
  billboard: 'env_losangeles_billboard_01',
});

/*
 * The piece list and the style parser are `@carstasy/game-data`'s
 * (`buildings.ts`) — three copies of that contract had grown, and two of them
 * disagreed about multi-word styles. Re-exported here so the rest of the client keeps
 * one import.
 */
export { BUILDING_PIECES };

/**
 * A building's style token, falling back to `stucco`.
 *
 * The fallback is this renderer's own policy rather than the parser's: an asset id it
 * cannot read still has to draw *something*, and a generic frontage is a better
 * failure than a missing building. The canonical parser returns `null` instead, which
 * is what a manifest or a validator wants.
 */
export function buildingStyleFromAssetId(assetId: string): string {
  return canonicalBuildingStyle(assetId) ?? 'stucco';
}

/** A prop that swaps between baked frames each step of a sway cycle. */
interface SwayingImage {
  image: Phaser.GameObjects.Image;
  /** Loaded frame keys, base frame first. */
  frames: readonly string[];
  phase: number;
  /** Which frame is currently set, so an unchanged frame costs no texture swap. */
  shown: number;
}

/** An emissive overlay whose alpha steps down a short ladder. */
interface GlowingImage {
  image: Phaser.GameObjects.Image;
  phase: number;
  shown: number;
}

/** A tinted additive light pool or cone (streetlamps, traffic signals) gated by dynamic lighting. */
interface DynamicLightImage {
  image: Phaser.GameObjects.Image;
  tint: number;
  baseAlpha: number;
}

/** Everything one chunk borrowed, so unloading can give all of it back. */
export interface ChunkContent {
  index: number;
  tiles: Phaser.GameObjects.TileSprite[];
  images: Phaser.GameObjects.Image[];
  /**
   * Subset of `tiles`: the buildings' lit-window overlays.
   *
   * Tracked separately because they are light sources and must never take the ambient
   * tint the rest of the street does — multiplying a lit window by the darkness it is
   * pushing back makes it dimmest at midnight.
   */
  glowTiles: Phaser.GameObjects.TileSprite[];
  /*
   * Subsets of `images`, not separate objects. The pool still owns every image and
   * still gets all of them back through `images`; these are the ones something has to
   * be told each frame.
   */
  swaying: SwayingImage[];
  glowing: GlowingImage[];
  /**
   * Every image in this chunk that is a *light* rather than a thing light falls on.
   *
   * One list, added to at creation, because the alternative was a skip-list assembled by
   * hand inside `setLighting` — and that list knew about the prop glows and not about the
   * traffic signals, so every lens, bloom and countdown digit got multiplied by the
   * night's dark blue the moment the hour changed. A signal that happened to be on
   * screen at the time went dim and stayed dim; one you drove to afterwards was built
   * untinted and looked right, which is a maddening bug to be told about and an obvious
   * one once the two are put side by side.
   *
   * A subset of `images` — the pool still owns them and still gets them all back.
   */
  emissiveImages: Phaser.GameObjects.Image[];
  /** Tinted additive road/cone illumination sprites gated by `dynamicLightsEnabled`. */
  dynamicLights: DynamicLightImage[];
  /** Signal heads in this chunk, each told what to show every frame. */
  signals: SignalView[];
  /** Remaining build work, or `null` once the chunk is complete. */
  build: ChunkBuild | null;
  /**
   * What `setVisible` last set this chunk to, so an unchanged frame costs nothing.
   *
   * `null` until the first cull, which is what makes a freshly built chunk always take
   * the first pass rather than inheriting a stale answer.
   */
  shownVisible: boolean | null;
}

/**
 * One signal head on screen, and what it is currently displaying.
 *
 * The head, its three lens overlays and its two countdown digits are all pooled images
 * created once when the chunk loads. Changing aspect is a visibility flip and changing
 * the count is a texture swap — nothing is created or destroyed while a signal runs,
 * which matters when a hundred and eighty of them are cycling in an area.
 *
 * `shownAspect` and `shownCount` are what is on screen right now, so a frame in which
 * nothing changed — most of them, since the count moves once a second — costs a
 * comparison and no Phaser calls at all. Same guard the prop sway and glow use.
 */
interface SignalView {
  signal: TrafficSignal;
  /** Lens overlays keyed by aspect, so a change is two `setVisible` calls. */
  lenses: Partial<Record<SignalAspect, Phaser.GameObjects.Image>>;
  /**
   * The spill each aspect throws after dark.
   *
   * A second set rather than part of the lens, because the two are on different
   * switches: a lens burns all day and a bloom only appears when the streetlights do.
   */
  blooms: Partial<Record<SignalAspect, Phaser.GameObjects.Image>>;
  /** Ground-level coloured reflection pool cast onto the kerb/road below the signal. */
  roadPool: Phaser.GameObjects.Image | null;
  /** Tens then units. The tens digit hides below ten and the units re-centres. */
  digits: readonly Phaser.GameObjects.Image[];
  /** Where a single centred digit sits, and where the units digit sits in a pair. */
  unitsCentredX: number;
  unitsPairedX: number;
  shownAspect: SignalAspect | null;
  shownCount: number;
}

/**
 * How far through building a chunk `advance` has got.
 *
 * Carried on the content rather than in a side table so that unloading a half-built
 * chunk needs no special case: whatever was borrowed is already in `tiles` and `images`,
 * and the streamer hands all of it back exactly as it would for a finished one.
 */
interface ChunkBuild {
  bounds: { startM: number; endM: number };
  startPx: number;
  widthPx: number;
  clip: PixelSpan;
  /** Generated in the first slice, then reused by every phase after it. */
  fill: ChunkFill | null;
  junctions: readonly Intersection[] | null;
  phase: number;
  cursor: number;
}

/** Monotonic milliseconds, falling back where `performance` is not present. */
const now = (): number =>
  typeof performance === 'undefined' ? Date.now() : performance.now();

/** A span along the street, native pixels. */
interface PixelSpan {
  fromPx: number;
  toPx: number;
}

/** A junction's mouth, in the pixel space the tile sprites are laid out in. */
function mouthPixels(junction: Intersection): PixelSpan {
  const mouth = intersectionMouth(junction);
  return { fromPx: metresToPixels(mouth.startM), toPx: metresToPixels(mouth.endM) };
}

/**
 * A run of street with the junction mouths cut out of it.
 *
 * Pavements, kerbs and lane markings are drawn as one wide tile sprite per band per
 * chunk, which is what keeps a 128 m chunk to a handful of display objects — but a
 * junction is a hole in some of those bands, and a tile sprite cannot have a hole. So
 * the band becomes a few tile sprites instead, one per surviving run. A chunk with no
 * junction in it still gets exactly one, which is the common case and costs nothing.
 */
function* segmentsAround(
  fromPx: number,
  toPx: number,
  gaps: readonly PixelSpan[],
): Generator<PixelSpan> {
  let cursor = fromPx;
  for (const gap of [...gaps].sort((a, b) => a.fromPx - b.fromPx)) {
    if (gap.toPx <= cursor) continue;
    if (gap.fromPx > cursor) yield { fromPx: cursor, toPx: Math.min(gap.fromPx, toPx) };
    cursor = Math.max(cursor, gap.toPx);
    if (cursor >= toPx) return;
  }
  if (cursor < toPx) yield { fromPx: cursor, toPx };
}

export interface StreetViewPools {
  tiles: ObjectPool<Phaser.GameObjects.TileSprite>;
  images: ObjectPool<Phaser.GameObjects.Image>;
}

/**
 * Height of the kerb face, native pixels.
 *
 * Imported rather than declared. It was a local `4` here, a local `4` in the forge and a
 * `0.25` in the region builder's cross-section, and the three had drifted: the geometry
 * reserved a quarter of a metre, the artwork filled four pixels of it, and at 64 px/m
 * that left the street with a six-centimetre kerb — which is to say no visible edge
 * between the pavement and the road at all.
 */
const KERB_PX = KERB_DEPTH_PX;

/**
 * Width of one building module, native pixels.
 *
 * Imported rather than declared, along with the storey and cap heights beside it. All
 * three used to be typed in here as the 32 px/m numbers — 32, 48 and 16 — while the forge
 * derived its own from `PIXELS_PER_METER`, and when the scale doubled only the forge's
 * moved. A `TileSprite` given a band shorter than its texture crops rather than scales,
 * so every storey in the game was the top quarter of a storey repeated up the wall. See
 * `BUILDING_MODULE_M` in `@carstasy/game-data`.
 */
const MODULE_PX = BUILDING_MODULE_PX;

/**
 * How lit the street is, and whether the lamps are on.
 *
 * Standing in for P4-T4's runtime lighting: `ambient` is a multiply tint over the
 * artwork and `lightsOn` decides whether the emissive overlays are drawn at all. Both
 * come from the *region's* own lighting profile for the current time state (the design specification,
 * invariant 6) — this class does not resolve either of them, it applies them.
 */
export interface StreetLighting {
  /** Packed `0xrrggbb` multiply tint. `0xffffff` is full daylight. */
  ambient: number;
  /**
   * Whether artificial lights are on, from the region profile's own
   * `artificialLightsOn` rather than from a guess about the hour.
   *
   * This is what stops a streetlight glowing at noon. The glow overlays are still
   * *created* when lights are off — they are pooled images either way, and keeping them
   * means a time-of-day change is a visibility flip rather than a full restream.
   */
  lightsOn: boolean;
  /**
   * `0..1`, how far up the lamps are. `lightsOn` is `artificialLight > 0`.
   *
   * Both, rather than one or the other, because they answer different questions.
   * *Whether* a glow exists on screen is a visibility flip and has to stay one — an
   * overlay at zero alpha still costs a draw call, and a hundred and eighty junctions'
   * worth of them costs a lot of draw calls. *How bright* it is has to be continuous, or
   * every streetlight in the district switches on in the same frame, which is the pop
   * this exists to remove.
   *
   * Multiplied into the glow's own alpha rather than replacing it: `buildingGlowAlpha`
   * is already deciding how much of a window's colour survives its ambient, and this is
   * a second, independent question about the same pixel.
   */
  artificialLight: number;
}

const DAYLIGHT: StreetLighting = { ambient: 0xffffff, lightsOn: false, artificialLight: 0 };

export interface StreetViewOptions {
  scene: Phaser.Scene;
  definition: AreaDefinition;
  /** Container every chunk's objects are added to — the gameplay parallax layer. */
  container: Phaser.GameObjects.Container;
  pools: StreetViewPools;
  /**
   * Which side of the road the region drives on.
   *
   * Passed in rather than read off the area, because it is a property of the *region*
   * (`Region.driveSide`) and an area does not carry one — the same reason the lighting
   * profile is handed in rather than looked up. Defaults to the right, which is what
   * every region in the game is so far and what a missing value should not silently
   * turn into a street signalled on the wrong side.
   */
  driveSide?: DriveSide;
  /**
   * Screen row the world container is placed on (`groundScreenYFor`).
   *
   * Only used to work out which of a building's storeys are above the top of the frame.
   * Handed in rather than derived because it is the *scene* that positions the container,
   * and a renderer that computed its own answer would be a second copy of that decision.
   */
  groundScreenY?: number;
  /**
   * The generated fill for a chunk.
   *
   * Injected rather than called directly so this class needs no opinion about seeds or
   * profiles, and so a test can hand it an empty fill and check the authored skeleton
   * in isolation.
   */
  fill: (index: number) => ChunkFill;
}

/**
 * Builds and tears down the artwork for a chunk.
 *
 * Written as a `ChunkSource` for the streamer, which is why `load` returns everything
 * it borrowed: the streamer hands that object straight back on unload and never has to
 * know what a chunk is made of.
 */
export class StreetView {
  private readonly scene: Phaser.Scene;
  private readonly definition: AreaDefinition;
  private readonly container: Phaser.GameObjects.Container;
  private readonly pools: StreetViewPools;
  private readonly fill: (index: number) => ChunkFill;
  private readonly driveSide: DriveSide;
  private groundScreenY: number;
  private lighting: StreetLighting = DAYLIGHT;
  /** `emissiveGlowAlphaFor(this.lighting.ambient)`, kept alongside it rather than
   *  recomputed per window — the ambient only changes on a time-state edge. */
  private buildingGlowAlpha = emissiveGlowAlphaFor(DAYLIGHT.ambient);
  private roadLightAlpha = roadLightAlphaFor(DAYLIGHT.ambient);
  /** Whether streetlamp cones & traffic signal road pools are enabled (Graphics: High). */
  private dynamicLightsEnabled = true;
  private readonly colLampWarm: number;
  private readonly colSignalRed: number;
  private readonly colSignalAmber: number;
  private readonly colSignalGreen: number;

  constructor(options: StreetViewOptions) {
    this.scene = options.scene;
    this.definition = options.definition;
    this.container = options.container;
    this.pools = options.pools;
    this.fill = options.fill;
    this.driveSide = options.driveSide ?? 'right';
    this.colLampWarm = Number.parseInt(getPaletteColour('light_amber_03').hex.slice(1), 16);
    this.colSignalRed = Number.parseInt(getPaletteColour('alert_00').hex.slice(1), 16);
    this.colSignalAmber = Number.parseInt(getPaletteColour('alert_01').hex.slice(1), 16);
    this.colSignalGreen = Number.parseInt(getPaletteColour('alert_02').hex.slice(1), 16);
    /*
     * `NATIVE_HEIGHT` as the fallback, which clips nothing: a container sitting a full
     * frame down puts every row of every building on screen. A wrong guess here would
     * silently saw the tops off buildings, so the safe default is to draw them all.
     */
    this.groundScreenY = options.groundScreenY ?? NATIVE_HEIGHT;
  }

  /** Toggle streetlamp cones and traffic-signal ground reflection pools on resident chunks. */
  setDynamicLightsEnabled(chunks: Iterable<ChunkContent>, enabled: boolean): void {
    if (this.dynamicLightsEnabled === enabled) return;
    this.dynamicLightsEnabled = enabled;
    const active = enabled && this.lighting.lightsOn;
    for (const content of chunks) {
      const shown = content.shownVisible ?? true;
      for (const dl of content.dynamicLights) {
        dl.image
          .setTint(dl.tint)
          .setAlpha(dl.baseAlpha * this.roadLightAlpha * this.lighting.artificialLight)
          .setVisible(shown && active);
      }
      for (const view of content.signals) {
        view.roadPool?.setVisible(shown && active && view.shownAspect !== null);
        view.shownAspect = null;
      }
    }
  }

  /**
   * Re-seat the renderer on a ground row that moved.
   *
   * Only storey culling reads it, so this changes nothing about chunks already built —
   * the caller hands those back to the streamer so they are rebuilt against the new row.
   */
  setGroundScreenY(groundScreenY: number): void {
    this.groundScreenY = groundScreenY;
  }

  private tile(
    content: ChunkContent,
    key: string,
    x: number,
    y: number,
    width: number,
    height: number,
    depth: number,
  ): Phaser.GameObjects.TileSprite | null {
    if (!this.scene.textures.exists(key)) return null;
    const tile = this.pools.tiles.acquire();
    tile
      .setTexture(key)
      /*
       * Top-left, not Phaser's default centre. A tile sprite sized to a lane band and
       * *centred* on the band's top edge draws half a lane too high — which looks like
       * the road being in the wrong place rather than like an origin being wrong, and
       * is the reason every band on screen was offset by ten pixels.
       */
      .setOrigin(0, 0)
      .setPosition(Math.round(x), Math.round(y))
      .setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))
      .setDepth(depth)
      .setTint(this.lighting.ambient)
      /*
       * The *chunk's* visibility, not `true`. A chunk is built over several frames now,
       * and some of those frames happen while it is still off screen behind the preload
       * margin — an object that switched itself on at birth would be the one thing the
       * cull never comes back to fix, since the cull skips a chunk whose answer has not
       * changed since last frame.
       */
      .setVisible(content.shownVisible ?? true);
    /*
     * The texture scrolls with world position rather than starting at zero for every
     * chunk. Without this, each chunk restarts its dashes at its own left edge and the
     * road develops a visible stutter every 128 metres — at exactly the chunk seams,
     * which makes it look like a streaming bug rather than an art one.
     */
    tile.tilePositionX = Math.round(x);
    tile.tilePositionY = 0;
    clampTileSpriteVerticalWrap(tile);
    this.container.add(tile);
    content.tiles.push(tile);
    return tile;
  }

  private image(
    content: ChunkContent,
    key: string,
    x: number,
    y: number,
    depth: number,
    origin: { x: number; y: number } = { x: 0.5, y: 1 },
  ): Phaser.GameObjects.Image | null {
    if (!this.scene.textures.exists(key)) return null;
    const image = this.pools.images.acquire();
    image
      .setTexture(key)
      .setOrigin(origin.x, origin.y)
      .setScale(1, 1)
      .setPosition(Math.round(x), Math.round(y))
      .setDepth(depth)
      .setTint(this.lighting.ambient)
      // As above: born into whatever state its chunk is already in.
      .setVisible(content.shownVisible ?? true);
    this.container.add(image);
    content.images.push(image);
    return image;
  }

  /** Build everything visible in one chunk. */
  load(index: number, bounds: { startM: number; endM: number }): ChunkContent {
    const startPx = metresToPixels(bounds.startM);
    return {
      index,
      tiles: [],
      images: [],
      glowTiles: [],
      emissiveImages: [],
      dynamicLights: [],
      shownVisible: null,
      swaying: [],
      glowing: [],
      signals: [],
      /*
       * Nothing is drawn here. `load` used to build the whole chunk, and building a
       * whole chunk is between five and fifteen milliseconds of a sixteen-millisecond
       * frame — generation, then a hundred and fifty display objects acquired, textured,
       * positioned, tinted and parented. That is the stutter at a chunk boundary, and it
       * is not fixable by making the work smaller; it is fixable by not doing all of it
       * at once. `advance` does it a slice at a time.
       */
      build: {
        bounds,
        startPx,
        widthPx: metresToPixels(bounds.endM - bounds.startM),
        clip: { fromPx: startPx, toPx: startPx + metresToPixels(bounds.endM - bounds.startM) },
        fill: null,
        junctions: null,
        phase: 0,
        cursor: 0,
      },
    };
  }

  /**
   * Build a little more of a chunk, stopping when the deadline passes.
   *
   * Returns `true` once there is nothing left to do. The streamer calls this every frame
   * for every resident chunk that is not finished, sharing one small budget between
   * them — and passes `Infinity` for a chunk that is *on screen* and still unbuilt,
   * because a half-drawn street is worse than a dropped frame and the preload margin
   * exists precisely so that should never happen.
   *
   * The work is a cursor over the same collections `load` used to walk in one go, so
   * resuming costs an integer comparison and no allocation. The clock is only read every
   * few items: `performance.now()` is not free, and checking it per prop would cost more
   * than the props.
   */
  advance(_index: number, content: ChunkContent, deadline: number): boolean {
    const build = content.build;
    if (build === null) return true;
    const { bounds, startPx, widthPx, clip } = build;

    /*
     * Phases in the order the street is assembled. Ordering is not a draw-order
     * requirement — the gameplay container is depth-sorted every frame, so an object
     * added late still lands in its own depth — it is a *legibility* requirement: the
     * road and pavements first means a chunk that does come into view early reads as an
     * unfinished street rather than as buildings floating over nothing.
     */
    const PHASE_FILL = 0;
    const PHASE_ROADS = 1;
    const PHASE_PATHS = 2;
    const PHASE_JUNCTIONS = 3;
    const PHASE_AUTHORED_BUILDINGS = 4;
    const PHASE_FILL_BUILDINGS = 5;
    const PHASE_AUTHORED_PROPS = 6;
    const PHASE_FILL_PROPS = 7;
    const PHASE_DONE = 8;

    let sinceClockCheck = 0;
    const outOfTime = (): boolean => {
      if (deadline === Infinity) return false;
      if (++sinceClockCheck < 4) return false;
      sinceClockCheck = 0;
      return now() >= deadline;
    };

    while (build.phase !== PHASE_DONE) {
      if (build.phase === PHASE_FILL) {
        // The generated fill, and the junctions every band below has to cut around.
        build.fill = this.fill(content.index);
        build.junctions = intersectionsInSpan(
          this.definition.intersections,
          bounds.startM,
          bounds.endM,
        );
        build.phase = PHASE_ROADS;
        build.cursor = 0;
        if (outOfTime()) return false;
        continue;
      }

      const fill = build.fill as ChunkFill;
      const junctions = build.junctions as readonly Intersection[];

      if (build.phase === PHASE_ROADS) {
        const road = this.definition.roads[build.cursor];
        if (road === undefined) {
          build.phase = PHASE_PATHS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        if (road.endM >= bounds.startM && road.startM <= bounds.endM) {
          this.drawRoad(content, road, bounds, startPx, widthPx, fill.surfaces, junctions);
          this.drawBarriers(content, road, bounds);
        }
      } else if (build.phase === PHASE_PATHS) {
        const path = this.definition.pedestrianPaths[build.cursor];
        if (path === undefined) {
          build.phase = PHASE_JUNCTIONS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        if (path.endM >= bounds.startM && path.startM <= bounds.endM) {
          this.drawPath(content, path, bounds, fill.surfaces, junctions);
        }
      } else if (build.phase === PHASE_JUNCTIONS) {
        const junction = junctions[build.cursor];
        if (junction === undefined) {
          build.phase = PHASE_AUTHORED_BUILDINGS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        const road = this.definition.roads.find((candidate) => candidate.id === junction.roadId);
        if (road !== undefined) this.drawJunction(content, junction, road, fill.surfaces);
      } else if (build.phase === PHASE_AUTHORED_BUILDINGS) {
        const building = this.definition.buildings[build.cursor];
        if (building === undefined) {
          build.phase = PHASE_FILL_BUILDINGS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        if (building.xM + building.widthM >= bounds.startM && building.xM <= bounds.endM) {
          this.drawBuilding(content, building, clip);
        }
      } else if (build.phase === PHASE_FILL_BUILDINGS) {
        const building = fill.buildings[build.cursor];
        if (building === undefined) {
          build.phase = PHASE_AUTHORED_PROPS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        this.drawBuilding(content, building, clip);
      } else if (build.phase === PHASE_AUTHORED_PROPS) {
        const prop = this.definition.props[build.cursor];
        if (prop === undefined) {
          build.phase = PHASE_FILL_PROPS;
          build.cursor = 0;
          continue;
        }
        build.cursor++;
        if (propInBounds(prop, bounds.startM, bounds.endM)) this.drawProp(content, prop);
      } else {
        // Generated props are already scoped to this chunk by the generator, so there is
        // nothing to filter — the whole area's props are never in hand at once.
        const prop = fill.props[build.cursor];
        if (prop === undefined) {
          build.phase = PHASE_DONE;
          break;
        }
        build.cursor++;
        this.drawProp(content, prop);
      }

      if (outOfTime()) return false;
    }

    content.build = null;
    return true;
  }

  private drawRoad(
    content: ChunkContent,
    road: Road,
    bounds: { startM: number; endM: number },
    startPx: number,
    widthPx: number,
    surfaces: ChunkSurfaces,
    junctions: readonly Intersection[],
  ): void {
    const lanes = [...road.lanes].sort((a, b) => a.index - b.index);
    /*
     * Which carriageway material this stretch is paved with comes from the district
     * (`DistrictSurfaces`), falling back to the default asphalt set. That is how the
     * boulevard changes from asphalt to 1930s concrete slab to freeway chipseal along
     * its length without any of it being new artwork *here* — a district names tiles and
     * this loop uses them.
     */
    const laneKeys = surfaces.laneAssetIds ?? STREET_TEXTURES.lane;

    /*
     * The carriageway itself is *not* broken at a junction — a junction is tarmac, and
     * cutting the lane surface out of it would leave a hole in the road. Only the
     * things that genuinely stop there do: the markings here, and the kerbs and
     * pavements below, each on the side its arm actually opens onto.
     */
    const mouthSpans = junctions.map(mouthPixels);
    const farGaps = junctions.filter((j) => hasArm(j, 'far')).map(mouthPixels);
    const nearGaps = junctions.filter((j) => hasArm(j, 'near')).map(mouthPixels);

    lanes.forEach((lane, order) => {
      const band = laneBand(road, lane);
      const top = localY({ lateralM: band.topY });
      const laneKey = laneKeys[order % laneKeys.length] as string;

      this.tile(
        content,
        laneKey,
        startPx,
        top,
        widthPx,
        metresToPixels(LANE_SPACING_M),
        groundSurfaceDepthFor(band.topY, DEPTH_BIAS.surface),
      );

      /*
       * A marking on the boundary *above* each lane after the first. Which marking is
       * a property of the data, not of the art: where the direction of travel changes,
       * that is the centre line and it is drawn as one.
       *
       * Broken across every junction box, regardless of which arms it has. Lane lines
       * stop at a junction on a real road — the box is space you cross rather than a
       * lane you are in — and it is a surprisingly strong cue: a dashed line running
       * unbroken through a mouth makes the mouth read as a texture painted on the road
       * rather than as somewhere you could turn.
       */
      if (order === 0) return;
      const previous = lanes[order - 1];
      const centreLine = previous !== undefined && previous.direction !== lane.direction;
      for (const run of segmentsAround(startPx, startPx + widthPx, mouthSpans)) {
        this.tile(
          content,
          centreLine ? STREET_TEXTURES.double : STREET_TEXTURES.dash,
          run.fromPx,
          top,
          run.toPx - run.fromPx,
          metresToPixels(LANE_SPACING_M),
          groundSurfaceDepthFor(band.topY, DEPTH_BIAS.marking),
        );
      }
    });

    // Kerbs at both edges of the carriageway, each broken where its own side opens.
    const first = lanes[0];
    const last = lanes[lanes.length - 1];
    if (first !== undefined) {
      const far = laneBand(road, first).topY;
      for (const run of segmentsAround(startPx, startPx + widthPx, farGaps)) {
        this.tile(
          content,
          STREET_TEXTURES.kerbFar,
          run.fromPx,
          localY({ lateralM: far }) - KERB_PX,
          run.toPx - run.fromPx,
          KERB_PX,
          groundSurfaceDepthFor(far, DEPTH_BIAS.kerb),
        );
      }
    }
    if (last !== undefined) {
      const near = laneBand(road, last).bottomY;
      for (const run of segmentsAround(startPx, startPx + widthPx, nearGaps)) {
        this.tile(
          content,
          STREET_TEXTURES.kerbNear,
          run.fromPx,
          localY({ lateralM: near }),
          run.toPx - run.fromPx,
          KERB_PX,
          groundSurfaceDepthFor(near, DEPTH_BIAS.kerb),
        );
      }
    }

    // Crossings, painted over the lanes they span.
    //
    // Drawn as a discrete image, not a tiled `TileSprite`: the crossing's own artwork is
    // now baked to `DEFAULT_CROSSING_WIDTH_M` with a fixed three stripes on it, so it is
    // a sprite at a size rather than a texture repeating across however wide the span
    // happens to be (`road-set.ts`'s `forgeCrossing`).
    for (const path of this.definition.pedestrianPaths) {
      if (path.kind !== 'crossing') continue;
      if (path.endM < bounds.startM || path.startM > bounds.endM) continue;
      for (const lane of lanes) {
        const band = laneBand(road, lane);
        this.image(
          content,
          STREET_TEXTURES.crossing,
          metresToPixels(path.startM),
          localY({ lateralM: band.topY }),
          groundSurfaceDepthFor(band.topY, DEPTH_BIAS.marking + 1),
          { x: 0, y: 0 },
        );
      }
    }
  }

  /**
   * A barrier across every lane at each end of a road that actually ends here, so a
   * road that simply stops reads as closed rather than as the world running out.
   *
   * Never at an end an `AreaLink` is anchored to (P2A-T4/T14): that end doesn't stop
   * anything, it continues into another area, and a concrete barrier sitting across a
   * through-road would tell the player the opposite of what is true. The chunk
   * streamer also renders one chunk past a linked edge (`world-scene.ts`) so the
   * road, pavement and markings themselves keep going up to the point the crossing
   * actually triggers, rather than a barrier being the only thing standing between
   * the street and a rendered void.
   *
   * One image per lane rather than one wide band: a run of segments across the
   * carriageway reads the same way a real lane closure does, and it lines up with the
   * per-lane collision the physics side already stops a car at (`roadBounds` in
   * `world-scene.ts`'s `vehicleEnvironment`) — there is something visibly in the way of
   * whatever actually stopped the car.
   */
  private drawBarriers(
    content: ChunkContent,
    road: Road,
    bounds: { startM: number; endM: number },
  ): void {
    const ends: number[] = [];
    if (road.startM >= bounds.startM && road.startM <= bounds.endM) ends.push(road.startM);
    if (road.endM >= bounds.startM && road.endM <= bounds.endM) ends.push(road.endM);
    if (ends.length === 0) return;

    const linkedAtM = new Set(this.definition.area.links.map((link) => link.atM));

    for (const xM of ends) {
      if (linkedAtM.has(xM)) continue;
      for (const lane of road.lanes) {
        const centreY = laneCentreY(road, lane);
        this.image(
          content,
          STREET_TEXTURES.barrier,
          metresToPixels(xM),
          localY({ lateralM: centreY }),
          depthFor(centreY, DEPTH_BIAS.prop),
          { x: 0.5, y: 0.5 },
        );
      }
    }
  }

  private drawPath(
    content: ChunkContent,
    path: PedestrianPath,
    bounds: { startM: number; endM: number },
    surfaces: ChunkSurfaces,
    junctions: readonly Intersection[],
  ): void {
    // A crossing is painted on the road, not paved; `drawRoad` handles it.
    if (path.kind === 'crossing') return;

    // The same default width `nearestSurfaceY` fits the area on screen with, so the
    // paving cannot be drawn deeper than the depth the ground row was placed for.
    const band = pathBand(path, DEFAULT_PEDESTRIAN_PATH_WIDTH_M);
    const from = Math.max(path.startM, bounds.startM);
    const to = Math.min(path.endM, bounds.endM);

    /*
     * Which side this pavement is on decides which junctions interrupt it — a cross
     * street running off to the far side does not break the near pavement. Told apart
     * by depth rather than by array order, the same rule `propLines` uses: y is
     * down-positive toward the camera, so the far pavement is the one above the road.
     */
    const road = this.definition.roads[0];
    const carriagewayY =
      road === undefined
        ? 0
        : (laneBand(road, road.lanes[0] as (typeof road.lanes)[number]).topY +
            laneBand(road, road.lanes[road.lanes.length - 1] as (typeof road.lanes)[number])
              .bottomY) /
          2;
    const arm = band.topY < carriagewayY ? 'far' : 'near';
    const gaps = junctions.filter((junction) => hasArm(junction, arm)).map(mouthPixels);

    // The paving is as deep as the path the region declares, not a fixed strip — a
    // property of the region rather than of this renderer.
    for (const run of segmentsAround(metresToPixels(from), metresToPixels(to), gaps)) {
      this.tile(
        content,
        surfaces.pavingAssetId ?? STREET_TEXTURES.paving,
        run.fromPx,
        localY({ lateralM: band.topY }),
        run.toPx - run.fromPx,
        metresToPixels(band.bottomY - band.topY),
        groundSurfaceDepthFor(band.topY, DEPTH_BIAS.kerb),
      );
    }
  }

  /**
   * The junction itself: its mouths, its stop lines and its signal heads.
   *
   * Drawn after the street around it has been drawn *with the holes already in it*, so
   * this only ever adds — nothing here has to paint over a pavement that should not
   * have been there.
   */
  private drawJunction(
    content: ChunkContent,
    junction: Intersection,
    road: Road,
    surfaces: ChunkSurfaces,
  ): void {
    const lanes = [...road.lanes].sort((a, b) => a.index - b.index);
    const first = lanes[0];
    const last = lanes[lanes.length - 1];
    if (first === undefined || last === undefined) return;

    const farEdgeY = laneBand(road, first).topY;
    const nearEdgeY = laneBand(road, last).bottomY;
    const mouth = intersectionMouth(junction);
    const fromPx = Math.round(metresToPixels(mouth.startM));
    const widthPx = Math.round(metresToPixels(mouth.endM)) - fromPx;

    /*
     * Both arms, and both the same depth. An arm is a pathway with road on it: room for
     * a cross-street vehicle to sit and for people to walk over, and nothing else. It
     * does not depict the street continuing — the far one used to, first in perspective
     * and then capped with the cross street's own kerb and pavement, and both read as a
     * road going nowhere rather than as a turning off this one.
     */
    if (hasArm(junction, 'far')) {
      this.drawArm(content, junction, surfaces, {
        fromPx,
        widthPx,
        /*
         * Anchored to the carriageway edge and measured *outward*: the far arm runs up
         * the screen, the near arm down, and every offset below is a distance from the
         * boulevard rather than a screen row. One set of numbers describes both.
         */
        edgePx: localY({ lateralM: farEdgeY }),
        outward: -1,
        depthAt: farEdgeY,
      });
    }

    if (hasArm(junction, 'near')) {
      this.drawArm(content, junction, surfaces, {
        fromPx,
        widthPx,
        edgePx: localY({ lateralM: nearEdgeY }),
        outward: 1,
        depthAt: nearEdgeY,
      });
    }

    /*
     * A stop line per approach, across only the lanes running that way. Painting it
     * across the whole carriageway would put a stop line in front of the oncoming
     * traffic, which is the one place a driver must not stop.
     */
    for (const facing of [1, -1] as const) {
      const atPx = metresToPixels(stopLineM(junction, facing));
      for (const lane of lanes) {
        if (lane.direction !== facing) continue;
        const band = laneBand(road, lane);
        this.tile(
          content,
          JUNCTION_TEXTURES.stopLine,
          facing >= 0 ? atPx : atPx - 4,
          localY({ lateralM: band.topY }),
          4,
          LANE_SPACING_PX,
          groundSurfaceDepthFor(band.topY, DEPTH_BIAS.marking + 2),
        );
      }
    }

    if (junction.signal !== undefined) this.drawSignals(content, junction, junction.signal, road);
  }

  /**
   * One arm of a junction: the cross street, seen end-on.
   *
   * A band of the district's own road material between two kerbs, with a crossing over
   * it, exactly as deep as the pavement it replaces. That is the whole thing, and it is
   * the third attempt at it — the first drew the street receding to a vanishing point,
   * the second drew it plain but capped it with the cross street's kerb and pavement,
   * and both were the same mistake: a side view cannot show depth it does not have, and
   * a picture of one reads as a picture. What is left is honest about being a mouth, and
   * it is what a front-view NPC (P10-T7) will stand in and what a pedestrian crosses.
   *
   * The surface comes from the district (`junctionSurfaceAssetId`), so a junction in the
   * concrete-slab stretch is concrete and one under the freeway is chipseal, with no new
   * artwork for either.
   */
  private drawArm(
    content: ChunkContent,
    junction: Intersection,
    surfaces: ChunkSurfaces,
    arm: {
      fromPx: number;
      widthPx: number;
      /** Screen row of the carriageway edge this arm hangs off. */
      edgePx: number;
      /** `-1` for the far arm (up the screen), `+1` for the near arm (down). */
      outward: -1 | 1;
      /** Lateral the arm sorts at — the carriageway edge it meets. */
      depthAt: number;
    },
  ): void {
    const { depth: armDepth, sideKerbWidth, crossingDepth, crossingOffset } = JUNCTION_ARM_PX;
    const { fromPx, widthPx, edgePx, outward } = arm;
    /*
     * Anchored to whichever end of the arm sits at the *smaller* lateral value, not to
     * the boulevard edge unconditionally. `depthFor` sorts by lateral position scaled a
     * hundred to the metre, and an avatar crossing the arm is sorted by its own real
     * position — which, out at the far end of a two-metre-deep arm, is a hundred and
     * more depth units away from the boulevard edge, dwarfing the couple of units of
     * headroom the kerb-to-entity bias gives it. Anchoring on the boulevard edge is
     * only safe when the arm's own outward direction *increases* lateral value (the
     * near arm, running toward the camera): then the boulevard edge already is the
     * smallest value the arm spans, and anything standing further out sorts above it
     * for free. The far arm runs the other way — outward *decreases* lateral value — so
     * its outer end, not its boulevard edge, is the smallest value, and a pedestrian
     * standing there was sorting *underneath* the road they were standing on.
     */
    const outerLateralM = arm.depthAt + outward * (armDepth / PIXELS_PER_METER);
    const anchorLateralM = Math.min(arm.depthAt, outerLateralM);
    const depth = groundSurfaceDepthFor(anchorLateralM, DEPTH_BIAS.kerb + 1);

    /** Screen row of a band that starts `out` pixels from the boulevard and runs `size`. */
    const rowAt = (out: number, size: number): number =>
      outward < 0 ? edgePx - out - size : edgePx + out;

    /*
     * The carriageway, in the district's own material — a flat variant of it, not the
     * lane tile. A lane tile carries the crown of a lane, a gradient built to tile
     * along the street, and running one up an arm repeats it every twenty pixels and
     * turns the cross street into a ladder. A material nobody has forged a flat variant
     * for falls back to the lane tile, which bands a little but is never missing.
     */
    const laneKey = (surfaces.laneAssetIds ?? STREET_TEXTURES.lane)[0] as string;
    const surfaceKey = junctionSurfaceAssetId(laneKey);
    this.tile(
      content,
      surfaceKey !== null && this.scene.textures.exists(surfaceKey) ? surfaceKey : laneKey,
      fromPx,
      rowAt(0, armDepth),
      widthPx,
      armDepth,
      depth,
    );

    // A kerb up each side, mirrored so both catch the light from the same direction.
    for (const side of [0, 1] as const) {
      const kerb = this.tile(
        content,
        JUNCTION_TEXTURES.sideKerb,
        side === 0 ? fromPx : fromPx + widthPx - sideKerbWidth,
        rowAt(0, armDepth),
        sideKerbWidth,
        armDepth,
        depth + 1,
      );
      kerb?.setFlipX(side === 1);
    }

    /*
     * The crossing, just off the boulevard — where somebody walking along the pavement
     * would actually step across the side street. Between the two side kerbs rather
     * than over them.
     */
    this.tile(
      content,
      JUNCTION_TEXTURES.armCrossing,
      fromPx + sideKerbWidth,
      rowAt(crossingOffset, crossingDepth),
      widthPx - sideKerbWidth * 2,
      crossingDepth,
      depth + 2,
    );
    void junction;
  }

  /**
   * Two heads per signalled junction, one for each direction of travel.
   *
   * **Each on the kerb its own traffic can see**, which on the right-hand side of the
   * road means the near pavement for a driver heading `+x` and the far one for a driver
   * heading `-x`. That does put a mast in the foreground at every signalled junction,
   * and an earlier version put both on the far kerb to avoid exactly that — but a
   * signal on the wrong side of the road is not furniture in the wrong place, it is a
   * rule nobody can read, and the near-side head is the one a driver actually stops at.
   *
   * The side comes from `Region.driveSide` rather than from a constant here, so a
   * left-hand region is a data change (`signalKerbFor`).
   *
   * Each stands *beyond* the mouth from the direction it serves, with its arm reaching
   * back over the road — which is where a driver stopped at the line can actually see
   * it, and is why the head is mirrored rather than duplicated as a second asset.
   */
  private drawSignals(
    content: ChunkContent,
    junction: Intersection,
    signal: TrafficSignal,
    road: Road,
  ): void {
    const lanes = [...road.lanes].sort((a, b) => a.index - b.index);
    const mouth = intersectionMouth(junction);
    const { width, postX, digitX, digitWidth, digitGap, height, digitY: digitRow } = SIGNAL_HEAD_PX;
    /** How far the mast stands from the canvas centre. The post is not centred. */
    const postOffset = postX - width / 2;
    /*
     * Which kerb a head stands on is the region's, not this renderer's. Los Angeles
     * drives on the right, so a driver heading +x reads the head on the *near* pavement
     * and one heading -x reads the far one — and a left-hand region would swap them
     * with no change here at all.
     */
    const driveSide = this.driveSide;

    for (const facing of [1, -1] as const) {
      const kerb = signalKerbFor(driveSide, facing);
      const edgeY =
        kerb === 'far'
          ? laneBand(road, lanes[0] as (typeof lanes)[number]).topY
          : laneBand(road, lanes[lanes.length - 1] as (typeof lanes)[number]).bottomY;
      const kerbY = localY({ lateralM: edgeY }) + (kerb === 'far' ? -KERB_PX : KERB_PX);
      const depth = depthFor(edgeY, DEPTH_BIAS.prop);

      /*
       * Beyond the junction as seen by the traffic it serves, with the arm reaching
       * back over the road — which is where a driver stopped at the line can actually
       * see it. The unmirrored mast reaches toward -x, so it serves +x traffic and
       * stands past the far edge of the mouth; the mirror serves the other direction.
       */
      const flip = facing < 0;
      const postAt = metresToPixels(facing >= 0 ? mouth.endM + 1 : mouth.startM - 1);
      // Placed by its *post*, not by its canvas: the mast has to land on the kerb, and
      // the canvas centre is thirty-six pixels away from it.
      const centreX = flip ? postAt + postOffset : postAt - postOffset;

      const head = this.image(content, signal.assetId, centreX, kerbY, depth);
      if (head === null) continue;
      head.setFlipX(flip);

      const lenses: Partial<Record<SignalAspect, Phaser.GameObjects.Image>> = {};
      const blooms: Partial<Record<SignalAspect, Phaser.GameObjects.Image>> = {};
      for (const aspect of ['red', 'amber', 'green'] as const) {
        /*
         * Additive and untinted, like every other emissive — but the lens is never
         * gated on `lightsOn`. A traffic signal is lit at noon, and running it through
         * the same visibility flip the streetlights use would leave every junction in
         * the region dark through the working day. The bloom *is* gated: a lamp haloed
         * at noon looks like a rendering error.
         */
        const lens = this.image(content, signalLensAssetId(signal.assetId, aspect), centreX, kerbY, depth + 2);
        if (lens !== null) {
          lens.setBlendMode(Phaser.BlendModes.ADD).clearTint().setFlipX(flip).setVisible(false);
          content.emissiveImages.push(lens);
          lenses[aspect] = lens;
        }
        const bloom = this.image(content, signalBloomAssetId(signal.assetId, aspect), centreX, kerbY, depth + 1);
        if (bloom !== null) {
          bloom.setBlendMode(Phaser.BlendModes.ADD).clearTint().setFlipX(flip).setVisible(false);
          content.emissiveImages.push(bloom);
          blooms[aspect] = bloom;
        }
      }

      /*
       * The countdown. Cells come from the shared head contract rather than from
       * measuring the sprite, and are reflected with the head — the recess is under the
       * outer head, well off the canvas centre, so a mirrored mast puts it on the other
       * side of the post.
       *
       * Mirroring moves the *cells*, and the tens digit still has to end up in the
       * left-hand one. Reflecting each cell and then filling them in canvas order is
       * how the flipped head came out reading 32 while the head opposite it read 23 —
       * a wonderful bug to look at and a terrible one to ship.
       */
      const cellLeft = (column: number): number =>
        flip ? centreX + width / 2 - column - digitWidth : centreX - width / 2 + column;
      const step = digitWidth + digitGap;
      const cells = [cellLeft(digitX), cellLeft(digitX + step)];
      if (flip) cells.reverse();

      const digitTop = kerbY - height + digitRow;
      const digits: Phaser.GameObjects.Image[] = [];
      for (const at of cells) {
        const digit = this.image(content, SIGNAL_DIGIT_ASSET_IDS[0] as string, at, digitTop, depth + 3, {
          x: 0,
          y: 0,
        });
        if (digit === null) continue;
        digit.setBlendMode(Phaser.BlendModes.ADD).clearTint().setVisible(false);
        content.emissiveImages.push(digit);
        digits.push(digit);
      }
      if (digits.length < 2) continue;

      // Ground reflection pool tinted dynamically to the active red/amber/green aspect.
      let roadPool: Phaser.GameObjects.Image | null = null;
      if (this.scene.textures.exists(VFX_TEXTURES.roadPool)) {
        roadPool = this.image(
          content,
          VFX_TEXTURES.roadPool,
          centreX,
          kerbY + 34,
          ROAD_LIGHT_POOL_DEPTH,
          { x: 0.5, y: 0.5 },
        );
        if (roadPool !== null) {
          roadPool
            .setBlendMode(Phaser.BlendModes.ADD)
            .setScale(1.65, 1.65)
            .setTint(this.colSignalGreen)
            .setAlpha(0.28 * this.roadLightAlpha * this.lighting.artificialLight)
            .setVisible(false);
        }
      }

      content.signals.push({
        signal,
        lenses,
        blooms,
        roadPool,
        digits,
        unitsPairedX: Math.round(cells[1] as number),
        unitsCentredX: Math.round(cellLeft(digitX + step / 2)),
        shownAspect: null,
        shownCount: -1,
      });
    }
  }

  /**
   * A building, composed from the modular kit.
   *
   * One tile sprite per storey rather than one image per module: a 36 m frontage is
   * eighteen modules wide, and drawing them individually would put three hundred
   * images on screen for one office block. The door is the exception — it is a single
   * module placed at the entrance the region declares, because that is where the
   * player will walk up to it.
   *
   * `clip` is the calling chunk's own pixel span; nothing is drawn outside it. See the
   * note at the call site for why a building is offered to two chunks and has to be cut
   * by each rather than drawn whole by both.
   */
  private drawBuilding(content: ChunkContent, building: Building, clip: PixelSpan): void {
    if (isSpriteBuildingAsset(building.assetId)) {
      this.drawSpriteBuilding(content, building, clip);
      return;
    }
    const style = buildingStyleFromAssetId(building.assetId);
    const ground = `building_${style}_ground_01`;
    const roof = `building_${style}_roof_01`;
    const door = `building_${style}_door_01`;
    /*
     * Two upper-storey variants, alternating. The kit has always forged `floor_02` — a
     * wider opening with a balcony rail under it — and this only ever drew `floor_01`,
     * so half the kit was unused and every storey of every building was the identical
     * band of windows. Alternating costs nothing and is most of what stops a tall
     * frontage reading as one texture stretched upward.
     */
    const floorFor = (storey: number): string =>
      `building_${style}_floor_0${(storey % 2) + 1}`;

    const widthPx = metresToPixels(building.widthM);
    const leftPx = metresToPixels(building.xM);
    const baseY = localY({ lateralM: building.groundY });
    const depth = depthFor(building.groundY, DEPTH_BIAS.building);

    const FLOOR_PX = BUILDING_FLOOR_PX;
    const ROOF_PX = BUILDING_ROOF_PX;
    const heightPx = metresToPixels(building.heightM);
    const storeys = Math.max(1, Math.round((heightPx - ROOF_PX) / FLOOR_PX));

    /*
     * The part of this frontage that is this chunk's to draw. Half-open at the right, so
     * a building ending exactly on a boundary is not drawn a column wide by the chunk
     * that starts there.
     */
    const fromPx = Math.max(leftPx, clip.fromPx);
    const toPx = Math.min(leftPx + widthPx, clip.toPx);
    const visiblePx = toPx - fromPx;
    if (visiblePx <= 0) return;

    /*
     * How many storeys are worth building at all.
     *
     * A storey is a tile sprite, and a lit one is that plus up to four more for its
     * window spans — so a tower costs its own height in display objects whether or not
     * anybody can see the top of it. In the Vine cluster that was the whole problem:
     * frontages 22 to 64 m tall on a 360 px frame, twenty storeys apiece, and only the
     * first three and a bit ever on screen. Sixty per cent of that district's tile
     * sprites were storeys drawn above the top of the viewport, allocated and tinted on
     * every chunk load, which is what the stutter at its chunk boundaries was.
     *
     * Screen row zero sits at container-local `-groundScreenY`, and storey `n` occupies
     * local rows `baseY - FLOOR_PX * (n + 1)` up to `baseY - FLOOR_PX * n`, so a storey
     * is on screen while its *bottom* edge is still below the top of the frame. One
     * spare storey past that, because the container can be nudged vertically by an area
     * that opts into vertical parallax and a missing top floor is far worse than a
     * wasted one.
     */
    const roomAbovePx = baseY + this.groundScreenY;
    const drawnStoreys = Math.max(1, Math.min(storeys, Math.ceil(roomAbovePx / FLOOR_PX) + 1));

    // Ground floor.
    this.tile(content, ground, fromPx, baseY - FLOOR_PX, visiblePx, FLOOR_PX, depth);
    this.litStorey(content, building, ground, 0, leftPx, baseY - FLOOR_PX, widthPx, FLOOR_PX, depth, clip);

    // Upper storeys.
    for (let storey = 1; storey < drawnStoreys; storey++) {
      const top = baseY - FLOOR_PX * (storey + 1);
      const piece = floorFor(storey);
      this.tile(content, piece, fromPx, top, visiblePx, FLOOR_PX, depth);
      this.litStorey(content, building, piece, storey, leftPx, top, widthPx, FLOOR_PX, depth, clip);
    }

    /*
     * The roof cap, at the building's real height — skipped when that is off the top of
     * the frame. Not moved down to the clipped height: a parapet drawn at storey four of
     * a twenty-storey tower is a roof in the middle of a wall.
     */
    const roofBottom = baseY - FLOOR_PX * storeys;
    if (roofBottom > -this.groundScreenY) {
      this.tile(content, roof, fromPx, roofBottom - ROOF_PX, visiblePx, ROOF_PX, depth);
    }

    /*
     * The way in, where the region says it is — drawn by whichever chunk the doorway
     * itself stands in. An image cannot be cut the way a tile sprite can, so this is
     * ownership rather than clipping, and it is safe for the same reason clipping is:
     * a door that is on screen is in a chunk that overlaps the screen, and an
     * overlapping chunk is never culled.
     */
    const entrance = building.entrance;
    const doorPx = entrance === undefined ? 0 : metresToPixels(entrance.xM);
    if (
      entrance?.interiorId !== undefined &&
      doorPx >= clip.fromPx &&
      doorPx < clip.toPx
    ) {
      this.image(content, door, doorPx, baseY, depth + 1, { x: 0.5, y: 1 });
    }
  }

  /**
   * A building that is one whole sprite, standing on its ground line at its own size.
   *
   * A tile sprite rather than an image, and clipped to the chunk like a kit frontage,
   * because a landmark is routinely wider than the part of it one chunk owns. An image
   * would belong to one chunk, and the cull would hide all of it the moment only its
   * neighbour was on screen. Its texture is registered to the building's own left edge, so
   * the two chunks that share it draw the two halves of one picture.
   */
  private drawSpriteBuilding(content: ChunkContent, building: Building, clip: PixelSpan): void {
    const key = building.assetId;
    if (!this.scene.textures.exists(key)) return;
    const source = this.scene.textures.get(key).getSourceImage();

    const leftPx = Math.round(metresToPixels(building.xM));
    const fromPx = Math.max(leftPx, clip.fromPx);
    const toPx = Math.min(leftPx + source.width, clip.toPx);
    if (toPx <= fromPx) return;

    const top = Math.round(localY({ lateralM: building.groundY })) - source.height;
    const depth = depthFor(building.groundY, DEPTH_BIAS.building);

    const place = (textureKey: string, depthAt: number): Phaser.GameObjects.TileSprite | null => {
      const tile = this.tile(content, textureKey, fromPx, top, toPx - fromPx, source.height, depthAt);
      if (tile !== null) tile.tilePositionX = fromPx - leftPx;
      return tile;
    };

    place(key, depth);
    if (building.glows !== true) return;

    const glowKey = glowAssetId(key);
    if (glowKey === null || !this.scene.textures.exists(glowKey)) return;
    const glow = place(glowKey, depth + 1);
    if (glow === null) return;
    // The same treatment as a lit storey: untinted, additive, shown with the lights.
    glow
      .setBlendMode(Phaser.BlendModes.ADD)
      .clearTint()
      .setAlpha(this.buildingGlowAlpha * this.lighting.artificialLight)
      .setVisible((content.shownVisible ?? true) && this.lighting.lightsOn);
    content.glowTiles.push(glow);
  }

  /**
   * Light one storey of a building — in spans, some of them dark.
   *
   * Three sources of variation, and it needs all three, because a storey is drawn as a
   * *tile sprite* repeating one 32 px module across the whole frontage and every one of
   * those repeats is otherwise identical:
   *
   * - the storey is split into spans of about six modules, each decided separately, so
   *   a floor can be lit at one end and dark at the other;
   * - each lit span picks one of the kit's lit rolls of that piece
   *   (`BUILDING_GLOW_ROLLS`), which changes both *which* windows are on and *how
   *   many*;
   * - and the whole thing is keyed off the building's own id, so it is stable — the
   *   same frontage lights the same windows every time its chunk streams back in,
   *   rather than reshuffling each time you drive past.
   *
   * Spans rather than modules: a decision per module would need a tile sprite per
   * module, which is three hundred display objects for one office block. A handful of
   * spans buys most of the variation for three or four.
   */
  private litStorey(
    content: ChunkContent,
    building: Building,
    pieceAssetId: string,
    storey: number,
    x: number,
    y: number,
    width: number,
    height: number,
    depth: number,
    clip: PixelSpan,
  ): void {
    // About six modules per span, and never more than four spans on one storey.
    const modules = Math.max(1, Math.round(width / MODULE_PX));
    const spans = Math.max(1, Math.min(4, Math.round(modules / 6)));

    /*
     * How lit a *building* reads, not just how lit a span does. A single fixed threshold
     * meant every office block and every walk-up on the street was inhabited to the same
     * degree — the only thing that varied span to span was which windows, never how many.
     * Rolled once per building rather than per span or per storey, so the whole frontage
     * commits to being the quiet one on the block or the busy one, instead of flickering
     * between the two a storey at a time.
     */
    const occupancyRoll = hashStringToSeed(`${building.id}:occupancy`) % 100;
    const litThreshold = 35 + (occupancyRoll % 40); // 35-74 spans in 100, building to building

    for (let span = 0; span < spans; span++) {
      const roll = hashStringToSeed(`${building.id}:${storey}:${span}`);
      if (roll % 100 >= litThreshold) continue;

      const glowKey = buildingGlowAssetId(pieceAssetId, (roll % BUILDING_GLOW_ROLLS) + 1);
      if (!this.scene.textures.exists(glowKey)) continue;

      /*
       * Span bounds from rounded fractions of the width rather than a fixed span width,
       * so the spans tile the frontage exactly and the last one cannot leave a sliver
       * of unlit wall against the edge of the building.
       *
       * Measured across the *whole* frontage and only then cut to the calling chunk, so
       * which windows are lit is a property of the building rather than of where the
       * chunk boundaries happen to fall — the two halves of a straddling frontage light
       * the same windows they would have if one chunk had drawn the lot.
       */
      const from = Math.max(x + Math.round((width * span) / spans), clip.fromPx);
      const to = Math.min(x + Math.round((width * (span + 1)) / spans), clip.toPx);
      if (to <= from) continue;
      const glow = this.tile(content, glowKey, from, y, to - from, height, depth + 1);
      if (glow === null) continue;
      /*
       * Untinted and additive: it is the light, not something the light falls on. Hidden
       * rather than skipped when the lamps are off, so a time-of-day change is a
       * visibility flip instead of a restream. The alpha is the other half of "untinted"
       * — `emissiveGlowAlphaFor` turns the glow down over a bright ambient so it reads as
       * a coloured window rather than a clipped-white one; a tint would recolour it, and
       * an untinted overlay cannot be dimmed any other way.
       */
      glow
        .setBlendMode(Phaser.BlendModes.ADD)
        .clearTint()
        .setAlpha(this.buildingGlowAlpha * this.lighting.artificialLight)
        .setVisible((content.shownVisible ?? true) && this.lighting.lightsOn);
      content.glowTiles.push(glow);
    }
  }

  /**
   * One piece of street furniture — a streetlight, a palm, a sign, a decal.
   *
   * The same read-the-data-and-paint-it pattern `drawBuilding` and `drawRoad` follow,
   * and it does not care whether the prop was authored into the skeleton or generated
   * for this chunk a moment ago: a `Prop` is a position and a picture either way.
   */
  private drawProp(content: ChunkContent, prop: Prop): void {
    // A decal lies flat on the pavement — centred on its own position rather than
    // standing on it, and drawn at the paving's own depth tier rather than the prop
    // tier above it, or a terrazzo star would render as a sign floating over the
    // sidewalk instead of a mark in it.
    const isDecal = prop.kind === 'decal';
    const x = metresToPixels(prop.xM);
    const y = localY({ lateralM: prop.yM });
    const depth = isDecal
      ? groundSurfaceDepthFor(prop.yM, DEPTH_BIAS.kerb + 2)
      : depthFor(prop.yM, DEPTH_BIAS.prop);

    const image = this.image(
      content,
      prop.assetId,
      x,
      y,
      depth,
      isDecal ? { x: 0.5, y: 0.5 } : undefined,
    );
    if (image === null) return;

    /*
     * Sway and glow are opt-in *by artwork*, not by prop kind or by a table: a prop
     * sways if its sway frames exist on disk and glows if its overlay does
     * (`prop-motion.ts` derives both key sets from the asset id). So the Content track
     * can give one palm a sway and leave the rest still, with no engine change
     *.
     */
    const frames = swayFrameKeys(prop.assetId).filter((key) => this.scene.textures.exists(key));
    if (frames.length > 1) {
      content.swaying.push({
        image,
        frames,
        phase: phaseOf(prop.id, frames.length + 1),
        shown: 0,
      });
    }

    const glowKey = glowKeyFor(prop.assetId);
    const hasGlowOverlay = glowKey !== null && this.scene.textures.exists(glowKey);
    if (hasGlowOverlay) {
      // Just above the fitting it lights, and additive so it reads as emission rather
      // than as a sticker over the lamp.
      const glow = this.image(content, glowKey, x, y, depth + 1, isDecal ? { x: 0.5, y: 0.5 } : undefined);
      if (glow !== null) {
        /*
         * Untinted, deliberately. The ambient tint darkens the world; a lamp is what
         * pushes back against it, and multiplying the glow by the darkness would make a
         * streetlight dimmest at midnight.
         */
        glow
          .setBlendMode(Phaser.BlendModes.ADD)
          .clearTint()
          .setVisible((content.shownVisible ?? true) && this.lighting.lightsOn);
        content.emissiveImages.push(glow);
        content.glowing.push({ image: glow, phase: phaseOf(prop.id, 4), shown: -1 });
      }
    }

    // Every streetlight (regardless of asset naming or whether a `_glow_` sheet exists)
    // casts a warm downward cone and wide illuminated pool onto the pavement/road.
    const isStreetLamp =
      prop.kind === 'streetlight' ||
      prop.assetId.includes('streetlight') ||
      prop.assetId.includes('lamp') ||
      prop.assetId.includes('light_street');
    if (isStreetLamp && this.scene.textures.exists(VFX_TEXTURES.lampCone)) {
      const lampHeight = Math.max(96, image.displayHeight || 224);
      const emitter = ensureLampEmitterOffset(
        this.scene,
        hasGlowOverlay ? glowKey : null,
        lampHeight,
      );
      const emitX = x + emitter.offsetX;
      const emitY = y + emitter.offsetY;
      const active =
        (content.shownVisible ?? true) && this.lighting.lightsOn && this.dynamicLightsEnabled;

      // Fallback subtle bulb bloom if a streetlight asset lacks a dedicated `_glow_` overlay.
      if (!hasGlowOverlay && this.scene.textures.exists(VFX_TEXTURES.roadPool)) {
        const bulbGlow = this.image(content, VFX_TEXTURES.roadPool, emitX, emitY, depth + 1, {
          x: 0.5,
          y: 0.5,
        });
        if (bulbGlow !== null) {
          bulbGlow
            .setBlendMode(Phaser.BlendModes.ADD)
            .setScale(0.24, 0.55)
            .setTint(this.colLampWarm)
            .setAlpha(0.55 * this.roadLightAlpha * this.lighting.artificialLight)
            .setVisible(active);
          content.dynamicLights.push({ image: bulbGlow, tint: this.colLampWarm, baseAlpha: 0.55 });
        }
      }

      const cone = this.image(content, VFX_TEXTURES.lampCone, emitX, emitY, depth + 0.5, {
        x: 0.5,
        y: 0,
      });
      if (cone !== null) {
        const coneScaleY = Math.max(0.6, (emitter.dropHeightPx * 1.12) / 224);
        cone
          .setBlendMode(Phaser.BlendModes.ADD)
          .setScale(1.45, coneScaleY)
          .setTint(this.colLampWarm)
          .setAlpha(0.24 * this.roadLightAlpha * this.lighting.artificialLight)
          .setVisible(active);
        content.dynamicLights.push({ image: cone, tint: this.colLampWarm, baseAlpha: 0.24 });
      }

      // Broad top-to-bottom reflection spilling past the kerb onto the asphalt lanes
      // (depth sits above all road surfaces/kerbs and below standing props/vehicles).
      const road = this.definition.roads[0];
      const carriagewayMidY =
        road !== undefined && road.lanes.length > 0
          ? (laneBand(road, road.lanes[0]!).topY +
              laneBand(road, road.lanes[road.lanes.length - 1]!).bottomY) /
            2
          : 1;
      const spillDir = prop.yM <= carriagewayMidY ? 1 : -1;
      const poolY = y + spillDir * 58;
      const pool = this.image(
        content,
        VFX_TEXTURES.roadPool,
        emitX,
        poolY,
        ROAD_LIGHT_POOL_DEPTH,
        { x: 0.5, y: 0.5 },
      );
      if (pool !== null) {
        pool
          .setBlendMode(Phaser.BlendModes.ADD)
          .setScale(2.45, 2.65)
          .setTint(this.colLampWarm)
          .setAlpha(0.34 * this.roadLightAlpha * this.lighting.artificialLight)
          .setVisible(active);
        content.dynamicLights.push({ image: pool, tint: this.colLampWarm, baseAlpha: 0.34 });
      }
    }
  }

  /**
   * Advance every animated prop in every resident chunk.
   *
   * Called once a frame with the scene's own clock. Both effects are pure functions of
   * elapsed time and a per-prop phase, so this only ever *reads* the clock — there is
   * no accumulator to drift and no per-prop timer to keep. The `shown` guards make an
   * unchanged frame free, which matters: most frames change nothing, because the whole
   * point is that these step a few times a second rather than every frame.
   */
  animate(chunks: Iterable<ChunkContent>, elapsedSeconds: number, signalSeconds: number): void {
    for (const content of chunks) {
      /*
       * Nothing off screen needs animating, and skipping it is now a correctness point
       * as well as a saving. `showSignal` sets a lens visible when its aspect comes
       * round; it has no idea whether its chunk is on screen, and it used to be tidied up
       * by the cull's own general pass running every frame. The cull skips unchanged
       * chunks now, so the tidying no longer happens — the fix is not to make the mess.
       */
      if (content.shownVisible === false) continue;
      for (const swaying of content.swaying) {
        const frame = Math.min(swayFrameIndex(elapsedSeconds, swaying.phase), swaying.frames.length - 1);
        if (frame === swaying.shown) continue;
        swaying.shown = frame;
        swaying.image.setTexture(swaying.frames[frame] as string);
      }

      for (const view of content.signals) this.showSignal(view, signalSeconds);

      if (!this.lighting.lightsOn) continue;
      for (const glowing of content.glowing) {
        /*
         * The prop's own flicker, scaled by how far up the lamps are. Rounded before the
         * guard compares it: the ladder `glowAlpha` walks is a handful of steps, and
         * without rounding a continuously-drifting `artificialLight` would defeat the
         * guard and write an alpha to every glow on every frame of a dusk.
         */
        const alpha =
          Math.round(glowAlpha(elapsedSeconds, glowing.phase) * this.lighting.artificialLight * 32) /
          32;
        if (alpha === glowing.shown) continue;
        glowing.shown = alpha;
        glowing.image.setAlpha(alpha);
      }
    }
  }

  /**
   * Put one signal head into the state its program says it is in.
   *
   * Two guarded writes and nothing else. The aspect changes a handful of times a
   * minute and the count once a second, so on almost every frame this is two integer
   * comparisons — which is the reason the shown values are tracked at all, with a
   * hundred and eighty junctions in the area and up to four heads on screen.
   */
  private showSignal(view: SignalView, seconds: number): void {
    const reading = signalAt(view.signal, seconds);

    if (reading.aspect !== view.shownAspect) {
      for (const [aspect, lens] of Object.entries(view.lenses)) {
        lens?.setVisible(aspect === reading.aspect);
      }
      for (const [aspect, bloom] of Object.entries(view.blooms)) {
        bloom?.setVisible(aspect === reading.aspect && this.lighting.lightsOn);
      }
      if (view.roadPool !== null) {
        const tint =
          reading.aspect === 'red'
            ? this.colSignalRed
            : reading.aspect === 'amber'
              ? this.colSignalAmber
              : this.colSignalGreen;
        view.roadPool
          .setTint(tint)
          .setAlpha(0.28 * this.roadLightAlpha * this.lighting.artificialLight)
          .setVisible(this.lighting.lightsOn && this.dynamicLightsEnabled);
      }
      view.shownAspect = reading.aspect;
    }

    const count = signalCountdown(reading);
    if (count === view.shownCount) return;
    view.shownCount = count;

    const tens = view.digits[0];
    const units = view.digits[1];
    if (tens === undefined || units === undefined) return;
    /*
     * No leading zero, which means a single digit has to move rather than just leaving
     * the tens hidden: a lone `7` hard against the right edge of the panel reads as a
     * broken display. Real countdown heads centre it too.
     */
    if (count >= 10) {
      tens.setTexture(SIGNAL_DIGIT_ASSET_IDS[Math.floor(count / 10)] as string).setVisible(true);
      units.setPosition(view.unitsPairedX, units.y);
    } else {
      tens.setVisible(false);
      units.setPosition(view.unitsCentredX, units.y);
    }
    units.setTexture(SIGNAL_DIGIT_ASSET_IDS[count % 10] as string).setVisible(true);
  }

  /**
   * Set the lighting new chunks are built under, and re-light the ones already built.
   *
   * Called when the light has actually moved, not every frame. Now that the ambient is
   * continuous that distinction is the scene's to make rather than a time state's, and
   * it makes it by quantising the colour (`AMBIENT_QUANTUM`) — walking every object in
   * every resident chunk sixty times a second to set a tint one part in a thousand away
   * from the one already on it is the kind of thing that quietly eats a frame budget.
   */
  setLighting(chunks: Iterable<ChunkContent>, lighting: StreetLighting): void {
    this.lighting = lighting;
    // Recomputed here, once per time-state change, rather than per window — see
    // `emissiveGlowAlphaFor` for why a bright "lights on" ambient (dawn, sunset) still
    // needs the glow turned down and a dark one does not.
    this.buildingGlowAlpha = emissiveGlowAlphaFor(lighting.ambient);
    this.roadLightAlpha = roadLightAlphaFor(lighting.ambient);
    for (const content of chunks) {
      const emissive = new Set<Phaser.GameObjects.Image>(content.emissiveImages);
      const dynamicSet = new Set<Phaser.GameObjects.Image>(content.dynamicLights.map((d) => d.image));
      for (const view of content.signals) {
        if (view.roadPool !== null) dynamicSet.add(view.roadPool);
      }
      const glowTiles = new Set(content.glowTiles);
      for (const tile of content.tiles) {
        if (glowTiles.has(tile)) continue;
        tile.setTint(lighting.ambient);
      }
      for (const image of content.images) {
        if (emissive.has(image) || dynamicSet.has(image)) continue;
        image.setTint(lighting.ambient);
      }
      /*
       * And put back any that a previous pass had already tinted. Clearing here rather
       * than only skipping above is what actually repairs a signal that has been dimmed
       * — skipping alone would leave last hour's multiply on it forever.
       */
      for (const image of content.emissiveImages) image.clearTint();
      // `&& shown`: a time-state change reaches every resident chunk, including the ones
      // the cull has parked off screen, and must not switch their lamps on.
      const shown = content.shownVisible ?? true;
      const dynamicLit = shown && lighting.lightsOn && this.dynamicLightsEnabled;
      for (const dl of content.dynamicLights) {
        dl.image
          .setTint(dl.tint)
          .setAlpha(dl.baseAlpha * this.roadLightAlpha * lighting.artificialLight)
          .setVisible(dynamicLit);
      }
      for (const tile of content.glowTiles) {
        tile
          .clearTint()
          .setAlpha(this.buildingGlowAlpha * lighting.artificialLight)
          .setVisible(shown && lighting.lightsOn);
      }
      // A signal's lens burns at noon and its bloom does not, so neither can be switched
      // from here — `showSignal` re-decides both, which the reset below asks it to do.
      for (const glowing of content.glowing) {
        glowing.image.setVisible(shown && lighting.lightsOn);
        // Force the next `animate` to write an alpha, since the visibility just changed.
        glowing.shown = -1;
      }
      /*
       * A signal's blooms switch with the streetlights while its lenses do not, so the
       * next `animate` has to re-decide. Clearing the shown aspect is what makes it:
       * the guard that normally makes `showSignal` free would otherwise leave a junction
       * blooming through the afternoon it was already lit for.
       */
      for (const view of content.signals) view.shownAspect = null;
    }
  }

  /** Give a chunk's objects back to the pools. */
  unload(_index: number, content: ChunkContent): void {
    for (const tile of content.tiles) {
      this.container.remove(tile);
      this.pools.tiles.release(tile);
    }
    for (const image of content.images) {
      this.container.remove(image);
      this.pools.images.release(image);
    }
    content.tiles.length = 0;
    content.images.length = 0;
    // These held references to objects the pools have just taken back; leaving them
    // would animate or re-light a sprite that now belongs to a different chunk.
    content.glowTiles.length = 0;
    content.emissiveImages.length = 0;
    content.dynamicLights.length = 0;
    content.swaying.length = 0;
    content.glowing.length = 0;
    content.signals.length = 0;
  }

  /**
   * Hide a chunk that is resident but off screen.
   *
   * Runs every frame, which is why the emissive objects are handled *after* the general
   * pass rather than being excluded from it. They are subsets of `tiles` and `images`,
   * so the first two loops turn them on with everything else; the last two turn them
   * back off unless the lights are actually on.
   *
   * Getting this wrong is what lit every building and every streetlight at noon: the
   * lighting change set their visibility correctly, and then the next frame's culling
   * pass immediately overrode it. A visibility flag with two owners needs the one that
   * runs last to know about the other.
   */
  setVisible(_index: number, content: ChunkContent, visible: boolean): void {
    /*
     * Nothing to do when the answer has not changed, which is almost every frame.
     *
     * This runs per resident chunk per frame, and the loops below touch *every* tile and
     * image in the chunk — five resident chunks of a busy district is six to eight
     * hundred `setVisible` calls a frame, essentially all of them setting the value that
     * was already there. It never showed up as a stutter because it is not a spike; it
     * is a floor, and a floor is what decides whether the next real spike fits inside
     * the frame budget.
     *
     * Safe to skip wholesale because nothing else turns these objects back on behind
     * this method's back: the emissive and signal states below are re-applied here only
     * to undo *this* method's own general pass, and `setLighting` and `showSignal` keep
     * them right in the meantime.
     */
    if (content.shownVisible === visible) return;
    content.shownVisible = visible;

    for (const tile of content.tiles) tile.setVisible(visible);
    for (const image of content.images) image.setVisible(visible);

    const lit = visible && this.lighting.lightsOn;
    const dynamicLit = lit && this.dynamicLightsEnabled;
    for (const tile of content.glowTiles) tile.setVisible(lit);
    for (const glowing of content.glowing) glowing.image.setVisible(lit);
    for (const dl of content.dynamicLights) dl.image.setVisible(dynamicLit);

    /*
     * A signal's lenses and digits are the exception to `lit`: they burn at noon. What
     * they are not exempt from is the general pass above, which has just turned all
     * three lenses and both digits on — so the head's actual state is re-applied here,
     * for the same reason the emissives are. Written as the state rather than as a
     * "redraw next frame" flag, because this runs every frame and a flag would defeat
     * the guard that makes `showSignal` free.
     */
    for (const view of content.signals) {
      for (const [aspect, lens] of Object.entries(view.lenses)) {
        lens?.setVisible(visible && aspect === view.shownAspect);
      }
      for (const [aspect, bloom] of Object.entries(view.blooms)) {
        bloom?.setVisible(lit && aspect === view.shownAspect);
      }
      view.roadPool?.setVisible(dynamicLit && view.shownAspect !== null);
      view.digits[0]?.setVisible(visible && view.shownCount >= 10);
      view.digits[1]?.setVisible(visible && view.shownCount >= 0);
    }
  }
}
