import { describe, expect, it } from 'vitest';
import {
  AtlasError,
  DEFAULT_PADDING,
  PackError,
  buildAtlas,
  contentBounds,
  nextPowerOfTwo,
  packRects,
  serializeManifest,
} from '../src/index.js';
import type { AtlasSource, PackInput, PackedRect } from '../src/index.js';

const box = (id: string, width: number, height: number): PackInput => ({ id, width, height });

/** Whether two placed rectangles overlap, gutters included. */
function overlaps(a: PackedRect, b: PackedRect, padding: number): boolean {
  return (
    a.x - padding < b.x + b.width + padding &&
    b.x - padding < a.x + a.width + padding &&
    a.y - padding < b.y + b.height + padding &&
    b.y - padding < a.y + a.height + padding
  );
}

/** A sprite with an opaque rectangle inside a larger transparent canvas. */
function sprite(
  id: string,
  canvas: { width: number; height: number },
  content: { x: number; y: number; width: number; height: number },
): AtlasSource {
  const pixels = new Uint8Array(canvas.width * canvas.height * 4);
  for (let y = content.y; y < content.y + content.height; y++) {
    for (let x = content.x; x < content.x + content.width; x++) {
      const i = (y * canvas.width + x) * 4;
      pixels[i] = 200;
      pixels[i + 1] = 100;
      pixels[i + 2] = 50;
      pixels[i + 3] = 255;
    }
  }
  return { id, width: canvas.width, height: canvas.height, pixels };
}

describe('packRects', () => {
  it('places nothing for nothing', () => {
    expect(packRects([])).toEqual({ width: 0, height: 0, rects: [], occupancy: 0 });
  });

  it('never overlaps two frames, gutters included', () => {
    const inputs = Array.from({ length: 40 }, (_, index) =>
      box(`sprite_${String(index).padStart(2, '0')}`, 10 + (index % 7) * 6, 8 + (index % 5) * 9),
    );
    const packed = packRects(inputs, { pageWidth: 128 });

    for (let i = 0; i < packed.rects.length; i++) {
      for (let j = i + 1; j < packed.rects.length; j++) {
        const a = packed.rects[i] as PackedRect;
        const b = packed.rects[j] as PackedRect;
        expect(overlaps(a, b, 0), `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }
  });

  it('keeps every frame inside the page', () => {
    const packed = packRects(
      Array.from({ length: 25 }, (_, index) => box(`s${index}`, 12 + index, 20)),
      { pageWidth: 128 },
    );
    for (const rect of packed.rects) {
      expect(rect.x, rect.id).toBeGreaterThanOrEqual(DEFAULT_PADDING);
      expect(rect.x + rect.width, rect.id).toBeLessThanOrEqual(packed.width);
      expect(rect.y + rect.height, rect.id).toBeLessThanOrEqual(packed.height);
    }
  });

  it('leaves a gutter around every frame', () => {
    /*
     * Strictly unnecessary with nearest-neighbour and integer scaling, and here anyway
     * because "integer-only" is a property of the current renderer: the first shader or
     * odd viewport that samples between texels bleeds a neighbour's edge into every
     * frame, and the symptom is one stray pixel nobody can reproduce.
     */
    const packed = packRects([box('a', 10, 10), box('b', 10, 10)], { pageWidth: 64, padding: 2 });
    const [a, b] = packed.rects as readonly [PackedRect, PackedRect];
    expect(a.x).toBeGreaterThanOrEqual(2);
    expect(Math.abs(b.x - (a.x + a.width))).toBeGreaterThanOrEqual(4);
  });

  it('is deterministic however the inputs arrive', () => {
    /*
     * An atlas whose layout shifts between builds invalidates every cached page for
     * every player and turns a change to one sprite into a change to every frame's
     * coordinates. Insertion order is a property of whatever walked the directory, so
     * it must not reach the output.
     */
    const inputs = Array.from({ length: 30 }, (_, index) => box(`s${index}`, 16 + (index % 4) * 8, 12 + (index % 6) * 4));
    const forwards = packRects(inputs, { pageWidth: 128 });
    const backwards = packRects([...inputs].reverse(), { pageWidth: 128 });
    expect(backwards).toEqual(forwards);
  });

  it('returns frames sorted by id, whatever order it placed them in', () => {
    const packed = packRects([box('zebra', 8, 40), box('alpha', 8, 10)], { pageWidth: 64 });
    expect(packed.rects.map((rect) => rect.id)).toEqual(['alpha', 'zebra']);
  });

  it('shrinks the page to the width it actually used', () => {
    // `pageWidth` is a limit, not a size: a category with a dozen frames should not
    // carry a kilobyte-wide texture that is mostly nothing.
    const packed = packRects([box('a', 10, 10), box('b', 10, 10)], { pageWidth: 1024 });
    expect(packed.width).toBeLessThan(64);
  });

  it('keeps the full width when asked not to shrink', () => {
    const packed = packRects([box('a', 10, 10)], { pageWidth: 256, shrinkToFit: false });
    expect(packed.width).toBe(256);
  });

  it('refuses a frame wider than the page rather than clipping it', () => {
    expect(() => packRects([box('wide', 600, 10)], { pageWidth: 512 })).toThrow(PackError);
  });

  it('refuses to grow past its height limit', () => {
    const many = Array.from({ length: 200 }, (_, index) => box(`s${index}`, 60, 60));
    expect(() => packRects(many, { pageWidth: 128, maxPageHeight: 256 })).toThrow(PackError);
  });

  it('offers a power-of-two rounding it does not apply', () => {
    expect(nextPowerOfTwo(1)).toBe(1);
    expect(nextPowerOfTwo(129)).toBe(256);
    expect(nextPowerOfTwo(256)).toBe(256);
  });
});

describe('trimming', () => {
  it('finds the content inside a mostly-transparent canvas', () => {
    const bounds = contentBounds(sprite('s', { width: 32, height: 32 }, { x: 8, y: 4, width: 10, height: 20 }));
    expect(bounds).toEqual({ x: 8, y: 4, width: 10, height: 20 });
  });

  it('reports nothing for an empty canvas', () => {
    expect(contentBounds({ id: 's', width: 4, height: 4, pixels: new Uint8Array(64) })).toBeNull();
  });

  it('packs the trimmed size, not the shared canvas', () => {
    /*
     * The whole reason atlasing pays for itself here. Every sprite in this project sits
     * on a shared canvas so modular parts compose with no offsets; that contract is
     * about authoring, and an atlas that honoured it literally would be three quarters
     * transparency.
     */
    const page = buildAtlas(
      'test',
      [sprite('a', { width: 128, height: 64 }, { x: 20, y: 10, width: 40, height: 20 })],
      { imageName: 'test.atlas.png', pageWidth: 256 },
    );
    const frame = page.manifest.frames['a'];
    expect(frame?.frame.w).toBe(40);
    expect(frame?.frame.h).toBe(20);
    expect(page.width).toBeLessThan(60);
  });

  it('records where the content sat, so the renderer can put it back', () => {
    // Phaser reads `spriteSourceSize` and `sourceSize` and re-applies the offset, so
    // the shared-canvas contract survives untouched.
    const page = buildAtlas(
      'test',
      [sprite('a', { width: 128, height: 64 }, { x: 20, y: 10, width: 40, height: 20 })],
      { imageName: 'test.atlas.png' },
    );
    const frame = page.manifest.frames['a'];
    expect(frame?.trimmed).toBe(true);
    expect(frame?.spriteSourceSize).toEqual({ x: 20, y: 10, w: 40, h: 20 });
    expect(frame?.sourceSize).toEqual({ w: 128, h: 64 });
  });

  it('marks an untrimmed sprite as untrimmed', () => {
    const page = buildAtlas(
      'test',
      [sprite('a', { width: 8, height: 8 }, { x: 0, y: 0, width: 8, height: 8 })],
      { imageName: 'test.atlas.png' },
    );
    expect(page.manifest.frames['a']?.trimmed).toBe(false);
  });

  it('refuses an entirely transparent sprite rather than packing a hole', () => {
    // The validator already rejects these, so reaching here means something upstream
    // changed — and a zero-sized frame draws as nothing and gets blamed on the renderer.
    expect(() =>
      buildAtlas('test', [{ id: 'blank', width: 4, height: 4, pixels: new Uint8Array(64) }], {
        imageName: 'test.atlas.png',
      }),
    ).toThrow(AtlasError);
  });
});

describe('compositing', () => {
  it('copies each sprite into its frame, pixel for pixel', () => {
    const page = buildAtlas(
      'test',
      [
        sprite('a', { width: 16, height: 16 }, { x: 2, y: 2, width: 6, height: 6 }),
        sprite('b', { width: 16, height: 16 }, { x: 4, y: 1, width: 8, height: 4 }),
      ],
      { imageName: 'test.atlas.png', pageWidth: 64 },
    );

    for (const [id, frame] of Object.entries(page.manifest.frames)) {
      for (let y = 0; y < frame.frame.h; y++) {
        for (let x = 0; x < frame.frame.w; x++) {
          const i = ((frame.frame.y + y) * page.width + frame.frame.x + x) * 4;
          expect(page.pixels[i + 3], `${id} ${x},${y}`).toBe(255);
          expect(page.pixels[i]).toBe(200);
        }
      }
    }
  });

  it('leaves the gutter transparent', () => {
    const page = buildAtlas(
      'test',
      [sprite('a', { width: 8, height: 8 }, { x: 0, y: 0, width: 8, height: 8 })],
      { imageName: 'test.atlas.png', pageWidth: 64, padding: 1 },
    );
    // The top-left pixel is gutter, not content.
    expect(page.pixels[3]).toBe(0);
  });

  it('names the image the manifest points at', () => {
    const page = buildAtlas(
      'roads',
      [sprite('a', { width: 8, height: 8 }, { x: 0, y: 0, width: 8, height: 8 })],
      { imageName: 'roads.atlas.png' },
    );
    expect(page.manifest.meta.image).toBe('roads.atlas.png');
    expect(page.manifest.meta.size).toEqual({ w: page.width, h: page.height });
    expect(page.manifest.meta.scale).toBe('1');
  });
});

describe('the manifest is stable', () => {
  it('sorts frame names, so adding one sprite is not a rewrite of the file', () => {
    // Same reason the region builder sorts its keys: insertion order is a property of
    // the code that built the object, not of the data.
    const page = buildAtlas(
      'test',
      [
        sprite('zebra', { width: 8, height: 8 }, { x: 0, y: 0, width: 8, height: 8 }),
        sprite('alpha', { width: 8, height: 8 }, { x: 0, y: 0, width: 8, height: 8 }),
      ],
      { imageName: 'test.atlas.png' },
    );
    const text = serializeManifest(page.manifest);
    expect(text.indexOf('"alpha"')).toBeLessThan(text.indexOf('"zebra"'));
    expect(text.endsWith('\n')).toBe(true);
  });

  it('produces identical output for two builds of the same input', () => {
    const sources = [
      sprite('a', { width: 32, height: 32 }, { x: 4, y: 4, width: 12, height: 20 }),
      sprite('b', { width: 32, height: 32 }, { x: 2, y: 8, width: 20, height: 10 }),
    ];
    const build = () =>
      serializeManifest(buildAtlas('test', sources, { imageName: 'test.atlas.png' }).manifest);
    expect(build()).toBe(build());
  });
});
