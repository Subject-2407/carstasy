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
 * of boulevard allocates roughly one chunk's worth of objects and then stops (SRS §45).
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
  BUILDING_GLOW_ROLLS,
  BUILDING_PIECES,
  DEFAULT_PEDESTRIAN_PATH_WIDTH_M,
  LANE_SPACING_M,
  buildingGlowAssetId,
  buildingStyleFromAssetId as canonicalBuildingStyle,
  metresToPixels,
} from '@carstasy/game-data';
import { laneBand, laneCentreY, pathBand, propInBounds } from '@carstasy/region-schema';
import type {
  AreaDefinition,
  Building,
  ChunkFill,
  ChunkSurfaces,
  PedestrianPath,
  Prop,
  Road,
} from '@carstasy/region-schema';
import { DEPTH_BIAS, depthFor, localY } from './world-geometry.js';
import { hashStringToSeed } from '@carstasy/utilities';
import {
  glowAlpha,
  glowKeyFor,
  phaseOf,
  swayFrameIndex,
  swayFrameKeys,
} from './prop-motion.js';
import type { ObjectPool } from '../game/object-pool.js';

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
}

export interface StreetViewPools {
  tiles: ObjectPool<Phaser.GameObjects.TileSprite>;
  images: ObjectPool<Phaser.GameObjects.Image>;
}

/** Height of the kerb face, native pixels. Matches the forged art. */
const KERB_PX = 4;

/**
 * Width of one building module, native pixels. Matches the kit's own `MODULE_PX`.
 *
 * Only used to count how many modules wide a frontage is when splitting its lit
 * storeys into spans, so it wants the kit's number rather than a derived one.
 */
const MODULE_PX = 32;

/**
 * How lit the street is, and whether the lamps are on.
 *
 * Standing in for P4-T4's runtime lighting: `ambient` is a multiply tint over the
 * artwork and `lightsOn` decides whether the emissive overlays are drawn at all. Both
 * come from the *region's* own lighting profile for the current time state (SRS §51,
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
}

const DAYLIGHT: StreetLighting = { ambient: 0xffffff, lightsOn: false };

export interface StreetViewOptions {
  scene: Phaser.Scene;
  definition: AreaDefinition;
  /** Container every chunk's objects are added to — the gameplay parallax layer. */
  container: Phaser.GameObjects.Container;
  pools: StreetViewPools;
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
  private lighting: StreetLighting = DAYLIGHT;

  constructor(options: StreetViewOptions) {
    this.scene = options.scene;
    this.definition = options.definition;
    this.container = options.container;
    this.pools = options.pools;
    this.fill = options.fill;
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
      .setVisible(true);
    /*
     * The texture scrolls with world position rather than starting at zero for every
     * chunk. Without this, each chunk restarts its dashes at its own left edge and the
     * road develops a visible stutter every 128 metres — at exactly the chunk seams,
     * which makes it look like a streaming bug rather than an art one.
     */
    tile.tilePositionX = Math.round(x);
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
      .setPosition(Math.round(x), Math.round(y))
      .setDepth(depth)
      .setTint(this.lighting.ambient)
      .setVisible(true);
    this.container.add(image);
    content.images.push(image);
    return image;
  }

  /** Build everything visible in one chunk. */
  load(index: number, bounds: { startM: number; endM: number }): ChunkContent {
    const content: ChunkContent = {
      index,
      tiles: [],
      images: [],
      glowTiles: [],
      swaying: [],
      glowing: [],
    };
    const startPx = metresToPixels(bounds.startM);
    const widthPx = metresToPixels(bounds.endM - bounds.startM);
    const fill = this.fill(index);

    for (const road of this.definition.roads) {
      if (road.endM < bounds.startM || road.startM > bounds.endM) continue;
      this.drawRoad(content, road, bounds, startPx, widthPx, fill.surfaces);
      this.drawBarriers(content, road, bounds);
    }

    for (const path of this.definition.pedestrianPaths) {
      if (path.endM < bounds.startM || path.startM > bounds.endM) continue;
      this.drawPath(content, path, bounds, fill.surfaces);
    }

    for (const building of this.definition.buildings) {
      if (building.xM + building.widthM < bounds.startM || building.xM > bounds.endM) continue;
      this.drawBuilding(content, building);
    }
    for (const building of fill.buildings) this.drawBuilding(content, building);

    for (const prop of this.definition.props) {
      if (!propInBounds(prop, bounds.startM, bounds.endM)) continue;
      this.drawProp(content, prop);
    }
    // Generated props are already scoped to this chunk by the generator, so there is
    // nothing to filter — the whole area's props are never in hand at once.
    for (const prop of fill.props) this.drawProp(content, prop);

    return content;
  }

  private drawRoad(
    content: ChunkContent,
    road: Road,
    bounds: { startM: number; endM: number },
    startPx: number,
    widthPx: number,
    surfaces: ChunkSurfaces,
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
        depthFor(band.topY, DEPTH_BIAS.surface),
      );

      /*
       * A marking on the boundary *above* each lane after the first. Which marking is
       * a property of the data, not of the art: where the direction of travel changes,
       * that is the centre line and it is drawn as one.
       */
      if (order === 0) return;
      const previous = lanes[order - 1];
      const centreLine = previous !== undefined && previous.direction !== lane.direction;
      this.tile(
        content,
        centreLine ? STREET_TEXTURES.double : STREET_TEXTURES.dash,
        startPx,
        top,
        widthPx,
        metresToPixels(LANE_SPACING_M),
        depthFor(band.topY, DEPTH_BIAS.marking),
      );
    });

    // Kerbs at both edges of the carriageway.
    const first = lanes[0];
    const last = lanes[lanes.length - 1];
    if (first !== undefined) {
      const far = laneBand(road, first).topY;
      this.tile(
        content,
        STREET_TEXTURES.kerbFar,
        startPx,
        localY({ lateralM: far }) - KERB_PX,
        widthPx,
        KERB_PX,
        depthFor(far, DEPTH_BIAS.kerb),
      );
    }
    if (last !== undefined) {
      const near = laneBand(road, last).bottomY;
      this.tile(
        content,
        STREET_TEXTURES.kerbNear,
        startPx,
        localY({ lateralM: near }),
        widthPx,
        KERB_PX,
        depthFor(near, DEPTH_BIAS.kerb),
      );
    }

    // Crossings, painted over the lanes they span.
    for (const path of this.definition.pedestrianPaths) {
      if (path.kind !== 'crossing') continue;
      if (path.endM < bounds.startM || path.startM > bounds.endM) continue;
      for (const lane of lanes) {
        const band = laneBand(road, lane);
        this.tile(
          content,
          STREET_TEXTURES.crossing,
          metresToPixels(path.startM),
          localY({ lateralM: band.topY }),
          metresToPixels(path.endM - path.startM),
          metresToPixels(LANE_SPACING_M),
          depthFor(band.topY, DEPTH_BIAS.marking + 1),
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
  ): void {
    // A crossing is painted on the road, not paved; `drawRoad` handles it.
    if (path.kind === 'crossing') return;

    // The same default width `nearestSurfaceY` fits the area on screen with, so the
    // paving cannot be drawn deeper than the depth the ground row was placed for.
    const band = pathBand(path, DEFAULT_PEDESTRIAN_PATH_WIDTH_M);
    const from = Math.max(path.startM, bounds.startM);
    const to = Math.min(path.endM, bounds.endM);
    // The paving is as deep as the path the region declares, not a fixed strip — a
    // property of the region rather than of this renderer.
    this.tile(
      content,
      surfaces.pavingAssetId ?? STREET_TEXTURES.paving,
      metresToPixels(from),
      localY({ lateralM: band.topY }),
      metresToPixels(to - from),
      metresToPixels(band.bottomY - band.topY),
      depthFor(band.topY, DEPTH_BIAS.kerb),
    );
  }

  /**
   * A building, composed from the modular kit.
   *
   * One tile sprite per storey rather than one image per module: a 36 m frontage is
   * eighteen modules wide, and drawing them individually would put three hundred
   * images on screen for one office block. The door is the exception — it is a single
   * module placed at the entrance the region declares, because that is where the
   * player will walk up to it.
   */
  private drawBuilding(content: ChunkContent, building: Building): void {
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

    const FLOOR_PX = 48;
    const ROOF_PX = 16;
    const heightPx = metresToPixels(building.heightM);
    const storeys = Math.max(1, Math.round((heightPx - ROOF_PX) / FLOOR_PX));

    // Ground floor.
    this.tile(content, ground, leftPx, baseY - FLOOR_PX, widthPx, FLOOR_PX, depth);
    this.litStorey(content, building, ground, 0, leftPx, baseY - FLOOR_PX, widthPx, FLOOR_PX, depth);

    // Upper storeys.
    for (let storey = 1; storey < storeys; storey++) {
      const top = baseY - FLOOR_PX * (storey + 1);
      const piece = floorFor(storey);
      this.tile(content, piece, leftPx, top, widthPx, FLOOR_PX, depth);
      this.litStorey(content, building, piece, storey, leftPx, top, widthPx, FLOOR_PX, depth);
    }

    // Roof cap.
    this.tile(
      content,
      roof,
      leftPx,
      baseY - FLOOR_PX * storeys - ROOF_PX,
      widthPx,
      ROOF_PX,
      depth,
    );

    // The way in, where the region says it is.
    const entrance = building.entrance;
    if (entrance?.interiorId !== undefined) {
      this.image(content, door, metresToPixels(entrance.xM), baseY, depth + 1, { x: 0.5, y: 1 });
    }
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
  ): void {
    // About six modules per span, and never more than four spans on one storey.
    const modules = Math.max(1, Math.round(width / MODULE_PX));
    const spans = Math.max(1, Math.min(4, Math.round(modules / 6)));

    for (let span = 0; span < spans; span++) {
      const roll = hashStringToSeed(`${building.id}:${storey}:${span}`);
      // Roughly three spans in five are lit. Enough that a street reads as inhabited,
      // few enough that the dark ones still register as dark.
      if (roll % 100 >= 58) continue;

      const glowKey = buildingGlowAssetId(pieceAssetId, (roll % BUILDING_GLOW_ROLLS) + 1);
      if (!this.scene.textures.exists(glowKey)) continue;

      /*
       * Span bounds from rounded fractions of the width rather than a fixed span width,
       * so the spans tile the frontage exactly and the last one cannot leave a sliver
       * of unlit wall against the edge of the building.
       */
      const from = Math.round((width * span) / spans);
      const to = Math.round((width * (span + 1)) / spans);
      const glow = this.tile(content, glowKey, x + from, y, to - from, height, depth + 1);
      if (glow === null) continue;
      /*
       * Untinted and additive: it is the light, not something the light falls on. Hidden
       * rather than skipped when the lamps are off, so a time-of-day change is a
       * visibility flip instead of a restream.
       */
      glow.setBlendMode(Phaser.BlendModes.ADD).clearTint().setVisible(this.lighting.lightsOn);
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
    const depth = depthFor(prop.yM, isDecal ? DEPTH_BIAS.kerb : DEPTH_BIAS.prop);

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
     * (CLAUDE.md invariant 10).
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
    if (glowKey !== null && this.scene.textures.exists(glowKey)) {
      // Just above the fitting it lights, and additive so it reads as emission rather
      // than as a sticker over the lamp.
      const glow = this.image(content, glowKey, x, y, depth + 1, isDecal ? { x: 0.5, y: 0.5 } : undefined);
      if (glow !== null) {
        /*
         * Untinted, deliberately. The ambient tint darkens the world; a lamp is what
         * pushes back against it, and multiplying the glow by the darkness would make a
         * streetlight dimmest at midnight.
         */
        glow.setBlendMode(Phaser.BlendModes.ADD).clearTint().setVisible(this.lighting.lightsOn);
        content.glowing.push({ image: glow, phase: phaseOf(prop.id, 4), shown: -1 });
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
  animate(chunks: Iterable<ChunkContent>, elapsedSeconds: number): void {
    for (const content of chunks) {
      for (const swaying of content.swaying) {
        const frame = Math.min(swayFrameIndex(elapsedSeconds, swaying.phase), swaying.frames.length - 1);
        if (frame === swaying.shown) continue;
        swaying.shown = frame;
        swaying.image.setTexture(swaying.frames[frame] as string);
      }
      if (!this.lighting.lightsOn) continue;
      for (const glowing of content.glowing) {
        const alpha = glowAlpha(elapsedSeconds, glowing.phase);
        if (alpha === glowing.shown) continue;
        glowing.shown = alpha;
        glowing.image.setAlpha(alpha);
      }
    }
  }

  /**
   * Set the lighting new chunks are built under, and re-light the ones already built.
   *
   * Called once when the time state changes rather than every frame: a tint that has
   * not changed costs nothing to leave alone, and walking every object in every resident
   * chunk sixty times a second to set it to the value it already has is the kind of
   * thing that quietly eats a frame budget.
   */
  setLighting(chunks: Iterable<ChunkContent>, lighting: StreetLighting): void {
    this.lighting = lighting;
    for (const content of chunks) {
      const glowImages = new Set(content.glowing.map((glowing) => glowing.image));
      const glowTiles = new Set(content.glowTiles);
      for (const tile of content.tiles) {
        if (glowTiles.has(tile)) continue;
        tile.setTint(lighting.ambient);
      }
      for (const image of content.images) {
        if (glowImages.has(image)) continue;
        image.setTint(lighting.ambient);
      }
      for (const tile of content.glowTiles) {
        tile.clearTint().setVisible(lighting.lightsOn);
      }
      for (const glowing of content.glowing) {
        glowing.image.clearTint().setVisible(lighting.lightsOn);
        // Force the next `animate` to write an alpha, since the visibility just changed.
        glowing.shown = -1;
      }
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
    content.swaying.length = 0;
    content.glowing.length = 0;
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
    for (const tile of content.tiles) tile.setVisible(visible);
    for (const image of content.images) image.setVisible(visible);

    const lit = visible && this.lighting.lightsOn;
    for (const tile of content.glowTiles) tile.setVisible(lit);
    for (const glowing of content.glowing) glowing.image.setVisible(lit);
  }
}
