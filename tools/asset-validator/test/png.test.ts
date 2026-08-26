import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { crc32 } from '@carstasy/utilities';
import { PngDecodeError, decodePng, looksLikePng, readPngHeader } from '../src/formats/png.js';
import { encodePng, makePixels, opaque, TRANSPARENT } from './helpers/make-png.js';

describe('decodePng', () => {
  it('round-trips an RGBA image', () => {
    const pixels = makePixels(4, 3, (x, y) => (x === y ? opaque('#ff8800') : TRANSPARENT));
    const decoded = decodePng(encodePng(4, 3, pixels));

    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(3);
    expect(decoded.pixels).toEqual(pixels);
  });

  it('preserves exact channel values, which the palette rule depends on', () => {
    const pixels = makePixels(2, 1, (x) => (x === 0 ? opaque('#1b1f26') : opaque('#5c6575')));
    const decoded = decodePng(encodePng(2, 1, pixels));
    expect([...decoded.pixels.subarray(0, 4)]).toEqual([0x1b, 0x1f, 0x26, 255]);
    expect([...decoded.pixels.subarray(4, 8)]).toEqual([0x5c, 0x65, 0x75, 255]);
  });

  it('handles a larger image with every filter type', () => {
    // Re-encode with mixed filters to exercise Sub, Up, Average and Paeth.
    const width = 16;
    const height = 8;
    const pixels = makePixels(width, height, (x, y) => ({
      r: (x * 16) & 0xff,
      g: (y * 32) & 0xff,
      b: (x + y) & 0xff,
      a: 255,
    }));

    const raw = new Uint8Array(height * (width * 4 + 1));
    for (let y = 0; y < height; y++) {
      const rowStart = y * (width * 4 + 1);
      // Cycle filter types 0..4 across rows.
      const filterType = y % 5;
      raw[rowStart] = filterType;
      for (let i = 0; i < width * 4; i++) {
        const value = pixels[y * width * 4 + i] as number;
        const left = i >= 4 ? (pixels[y * width * 4 + i - 4] as number) : 0;
        const up = y > 0 ? (pixels[(y - 1) * width * 4 + i] as number) : 0;
        const upLeft = y > 0 && i >= 4 ? (pixels[(y - 1) * width * 4 + i - 4] as number) : 0;

        let encoded: number;
        switch (filterType) {
          case 1:
            encoded = value - left;
            break;
          case 2:
            encoded = value - up;
            break;
          case 3:
            encoded = value - ((left + up) >> 1);
            break;
          case 4: {
            const p = left + up - upLeft;
            const pa = Math.abs(p - left);
            const pb = Math.abs(p - up);
            const pc = Math.abs(p - upLeft);
            const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
            encoded = value - predictor;
            break;
          }
          default:
            encoded = value;
        }
        raw[rowStart + 1 + i] = encoded & 0xff;
      }
    }

    const file = assemble(width, height, 8, 6, new Uint8Array(deflateSync(raw)));
    expect(decodePng(file).pixels).toEqual(pixels);
  });

  it('reads dimensions without inflating pixel data', () => {
    const file = encodePng(128, 64, makePixels(128, 64, () => TRANSPARENT));
    expect(readPngHeader(file)).toMatchObject({
      width: 128,
      height: 64,
      bitDepth: 8,
      colourType: 6,
      interlaced: false,
    });
  });

  it('recognises the signature', () => {
    expect(looksLikePng(encodePng(1, 1, makePixels(1, 1, () => TRANSPARENT)))).toBe(true);
    expect(looksLikePng(new TextEncoder().encode('OggS...'))).toBe(false);
  });
});

describe('decodePng rejections', () => {
  const rgbaPixels = makePixels(2, 2, () => opaque('#ffffff'));

  it('rejects a non-PNG', () => {
    expect(() => decodePng(new TextEncoder().encode('not a png at all'))).toThrow(PngDecodeError);
  });

  it('rejects 16-bit images with an actionable message', () => {
    const file = assemble(2, 2, 16, 6, new Uint8Array(deflateSync(new Uint8Array(2 * (2 * 8 + 1)))));
    expect(() => decodePng(file)).toThrow(/8-bit/);
  });

  it('rejects interlaced images', () => {
    const file = assemble(2, 2, 8, 6, new Uint8Array(deflateSync(new Uint8Array(16))), true);
    expect(() => decodePng(file)).toThrow(/interlac/i);
  });

  it('rejects a truncated file', () => {
    const file = encodePng(2, 2, rgbaPixels);
    expect(() => decodePng(file.subarray(0, file.length - 20))).toThrow(PngDecodeError);
  });

  it('rejects an indexed image with no palette', () => {
    const file = assemble(2, 2, 8, 3, new Uint8Array(deflateSync(new Uint8Array(2 * 3))));
    expect(() => decodePng(file)).toThrow(/PLTE/);
  });
});

/** Assemble a PNG from an explicit IHDR and pre-compressed pixel data. */
function assemble(
  width: number,
  height: number,
  bitDepth: number,
  colourType: number,
  idat: Uint8Array,
  interlaced = false,
): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = bitDepth;
  ihdr[9] = colourType;
  ihdr[12] = interlaced ? 1 : 0;

  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const chunkView = new DataView(out.buffer);
    chunkView.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    chunkView.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const file = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    file.set(part, offset);
    offset += part.length;
  }
  return file;
}
