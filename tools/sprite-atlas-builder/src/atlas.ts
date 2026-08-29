/**
 * Building an atlas page and its manifest (P2-T14).
 *
 * Takes decoded sprites, trims the transparency off each one, packs what is left, and
 * composites it into a single page with a Phaser JSON-Hash manifest beside it.
 *
 * **Trimming is the whole reason this pays for itself.** Every sprite in this project
 * lives on a shared canvas — 128 x 64 for a sedan, 32 x 32 for an avatar — because a
 * shared canvas is what lets modular parts compose with no offsets. That contract is
 * about *authoring*; an atlas that honoured it literally would be three quarters
 * transparency. Trimming records where the content sat inside its canvas, Phaser puts
 * it back at draw time, and the shared-canvas contract survives untouched while the
 * texture holds four times as much.
 *
 * **The manifest is Phaser's JSON Hash format, not one of our own.** Inventing a
 * format would mean writing a loader for it, and the loader would be the only thing
 * standing between a correct atlas and a game that draws nothing. Phaser already reads
 * this one, including `trimmed`/`spriteSourceSize`, which is exactly the trimming
 * bookkeeping above.
 */

import { packRects } from './pack.js';
import type { PackOptions, PackedRect } from './pack.js';

/** A decoded sprite, ready to pack. */
export interface AtlasSource {
  /** The asset id the frame will be known by. */
  id: string;
  width: number;
  height: number;
  /** Row-major RGBA. */
  pixels: Uint8Array;
}

/** Content bounds of a sprite, or `null` when it is entirely transparent. */
export function contentBounds(
  source: AtlasSource,
): { x: number; y: number; width: number; height: number } | null {
  let minX = source.width;
  let minY = source.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (source.pixels[(y * source.width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** One frame's entry in the Phaser manifest. */
export interface AtlasFrame {
  frame: { x: number; y: number; w: number; h: number };
  rotated: false;
  trimmed: boolean;
  /** Where the trimmed content sat inside the original canvas. */
  spriteSourceSize: { x: number; y: number; w: number; h: number };
  /** The original canvas, which is what a sprite's origin is measured against. */
  sourceSize: { w: number; h: number };
}

export interface AtlasManifest {
  frames: Record<string, AtlasFrame>;
  meta: {
    app: string;
    format: 'RGBA8888';
    image: string;
    size: { w: number; h: number };
    scale: '1';
  };
}

export interface AtlasPage {
  name: string;
  width: number;
  height: number;
  /** Row-major RGBA of the composited page. */
  pixels: Uint8Array;
  manifest: AtlasManifest;
  /** Fraction of the page covered by frames. Diagnostics only. */
  occupancy: number;
}

export class AtlasError extends Error {}

export interface BuildAtlasOptions extends PackOptions {
  /** File name the manifest points at, e.g. `vehicles.atlas.png`. */
  imageName: string;
}

/**
 * Build one atlas page from a set of sprites.
 *
 * Sources are packed by their *trimmed* size and composited at their trimmed origin;
 * everything else is bookkeeping so the renderer can undo it.
 */
export function buildAtlas(
  name: string,
  sources: readonly AtlasSource[],
  options: BuildAtlasOptions,
): AtlasPage {
  interface Trimmed {
    source: AtlasSource;
    bounds: { x: number; y: number; width: number; height: number };
  }

  const trimmed: Trimmed[] = [];
  for (const source of sources) {
    const bounds = contentBounds(source);
    if (bounds === null) {
      /*
       * The validator already rejects a fully transparent sprite, so reaching here
       * means something upstream changed. Failing loudly beats packing a zero-sized
       * frame that draws as nothing and is blamed on the renderer.
       */
      throw new AtlasError(`"${source.id}" is entirely transparent and cannot be packed`);
    }
    trimmed.push({ source, bounds });
  }

  const packed = packRects(
    trimmed.map((entry) => ({
      id: entry.source.id,
      width: entry.bounds.width,
      height: entry.bounds.height,
    })),
    options,
  );

  const pixels = new Uint8Array(packed.width * packed.height * 4);
  const byId = new Map(trimmed.map((entry) => [entry.source.id, entry]));
  const frames: Record<string, AtlasFrame> = {};

  for (const rect of packed.rects as readonly PackedRect[]) {
    const entry = byId.get(rect.id);
    if (entry === undefined) continue;
    const { source, bounds } = entry;

    for (let y = 0; y < bounds.height; y++) {
      for (let x = 0; x < bounds.width; x++) {
        const from = ((bounds.y + y) * source.width + bounds.x + x) * 4;
        const to = ((rect.y + y) * packed.width + rect.x + x) * 4;
        pixels[to] = source.pixels[from] as number;
        pixels[to + 1] = source.pixels[from + 1] as number;
        pixels[to + 2] = source.pixels[from + 2] as number;
        pixels[to + 3] = source.pixels[from + 3] as number;
      }
    }

    frames[rect.id] = {
      frame: { x: rect.x, y: rect.y, w: bounds.width, h: bounds.height },
      rotated: false,
      trimmed: bounds.width !== source.width || bounds.height !== source.height,
      spriteSourceSize: { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height },
      sourceSize: { w: source.width, h: source.height },
    };
  }

  return {
    name,
    width: packed.width,
    height: packed.height,
    pixels,
    occupancy: packed.occupancy,
    manifest: {
      frames,
      meta: {
        app: 'carstasy sprite-atlas-builder',
        format: 'RGBA8888',
        image: options.imageName,
        size: { w: packed.width, h: packed.height },
        scale: '1',
      },
    },
  };
}

/**
 * Serialize a manifest with sorted frame names and a trailing newline.
 *
 * Same reason the region builder sorts its keys: insertion order is a property of the
 * code that built the object, so without this, adding one sprite rewrites the whole
 * file and every atlas shows up in every commit.
 */
export function serializeManifest(manifest: AtlasManifest): string {
  const frames: Record<string, AtlasFrame> = {};
  for (const key of Object.keys(manifest.frames).sort()) {
    frames[key] = manifest.frames[key] as AtlasFrame;
  }
  return `${JSON.stringify({ frames, meta: manifest.meta }, null, 2)}\n`;
}
