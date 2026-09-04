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
 */

import Phaser from 'phaser';
import {
  DEFAULT_PEDESTRIAN_PATH_WIDTH_M,
  LANE_SPACING_M,
  metresToPixels,
} from '@carstasy/game-data';
import { laneBand, laneCentreY, pathBand, propInBounds } from '@carstasy/region-schema';
import type { AreaDefinition, Building, PedestrianPath, Road } from '@carstasy/region-schema';
import { DEPTH_BIAS, depthFor, localY } from './world-geometry.js';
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

/** The five asset pieces every building style ships: ground, door, two floors, a roof. */
export const BUILDING_PIECES = ['ground_01', 'door_01', 'floor_01', 'floor_02', 'roof_01'] as const;

/**
 * Recover a building's style token from one of its own asset ids
 * (`building_<style>_<piece>`, e.g. `building_capitol_records_ground_01`).
 *
 * The piece suffix is always exactly two underscore-joined segments (`BUILDING_PIECES`),
 * so slicing those off the end — rather than reading a fixed second segment — is what
 * lets a style contain underscores of its own (`capitol_records`, `chinese_theatre`)
 * without being cut short at the first one.
 */
export function buildingStyleFromAssetId(assetId: string): string {
  const parts = assetId.split('_');
  return parts.slice(1, -2).join('_') || 'stucco';
}

/** Everything one chunk borrowed, so unloading can give all of it back. */
export interface ChunkContent {
  index: number;
  tiles: Phaser.GameObjects.TileSprite[];
  images: Phaser.GameObjects.Image[];
}

export interface StreetViewPools {
  tiles: ObjectPool<Phaser.GameObjects.TileSprite>;
  images: ObjectPool<Phaser.GameObjects.Image>;
}

/** Height of the kerb face, native pixels. Matches the forged art. */
const KERB_PX = 4;

export interface StreetViewOptions {
  scene: Phaser.Scene;
  definition: AreaDefinition;
  /** Container every chunk's objects are added to — the gameplay parallax layer. */
  container: Phaser.GameObjects.Container;
  pools: StreetViewPools;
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

  constructor(options: StreetViewOptions) {
    this.scene = options.scene;
    this.definition = options.definition;
    this.container = options.container;
    this.pools = options.pools;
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
      .setVisible(true);
    this.container.add(image);
    content.images.push(image);
    return image;
  }

  /** Build everything visible in one chunk. */
  load(index: number, bounds: { startM: number; endM: number }): ChunkContent {
    const content: ChunkContent = { index, tiles: [], images: [] };
    const startPx = metresToPixels(bounds.startM);
    const widthPx = metresToPixels(bounds.endM - bounds.startM);

    for (const road of this.definition.roads) {
      if (road.endM < bounds.startM || road.startM > bounds.endM) continue;
      this.drawRoad(content, road, bounds, startPx, widthPx);
      this.drawBarriers(content, road, bounds);
    }

    for (const path of this.definition.pedestrianPaths) {
      if (path.endM < bounds.startM || path.startM > bounds.endM) continue;
      this.drawPath(content, path, bounds);
    }

    for (const building of this.definition.buildings) {
      if (building.xM + building.widthM < bounds.startM || building.xM > bounds.endM) continue;
      this.drawBuilding(content, building);
    }

    this.drawProps(content, bounds);
    return content;
  }

  private drawRoad(
    content: ChunkContent,
    road: Road,
    bounds: { startM: number; endM: number },
    startPx: number,
    widthPx: number,
  ): void {
    const lanes = [...road.lanes].sort((a, b) => a.index - b.index);

    lanes.forEach((lane, order) => {
      const band = laneBand(road, lane);
      const top = localY({ lateralM: band.topY });
      const laneKey = STREET_TEXTURES.lane[order % STREET_TEXTURES.lane.length] as string;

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
      STREET_TEXTURES.paving,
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
    const floor = `building_${style}_floor_01`;
    const roof = `building_${style}_roof_01`;
    const door = `building_${style}_door_01`;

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

    // Upper storeys.
    for (let storey = 1; storey < storeys; storey++) {
      this.tile(
        content,
        floor,
        leftPx,
        baseY - FLOOR_PX * (storey + 1),
        widthPx,
        FLOOR_PX,
        depth,
      );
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
   * Street furniture — streetlights, vegetation, signage — drawn straight from the
   * area's `props` (P2A-T7/T9). These are baked, not computed here: generation runs
   * once at build time and every prop already carries its own position and asset id,
   * so this is exactly the same read-the-data-and-paint-it pattern `drawBuilding` and
   * `drawRoad` already follow.
   */
  private drawProps(content: ChunkContent, bounds: { startM: number; endM: number }): void {
    for (const prop of this.definition.props) {
      if (!propInBounds(prop, bounds.startM, bounds.endM)) continue;

      // A decal lies flat on the pavement — centred on its own position rather than
      // standing on it, and drawn at the paving's own depth tier rather than the prop
      // tier above it, or a terrazzo star would render as a sign floating over the
      // sidewalk instead of a mark in it.
      const isDecal = prop.kind === 'decal';
      this.image(
        content,
        prop.assetId,
        metresToPixels(prop.xM),
        localY({ lateralM: prop.yM }),
        depthFor(prop.yM, isDecal ? DEPTH_BIAS.kerb : DEPTH_BIAS.prop),
        isDecal ? { x: 0.5, y: 0.5 } : undefined,
      );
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
  }

  /** Hide a chunk that is resident but off screen. */
  setVisible(_index: number, content: ChunkContent, visible: boolean): void {
    for (const tile of content.tiles) tile.setVisible(visible);
    for (const image of content.images) image.setVisible(visible);
  }
}
