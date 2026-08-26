/**
 * A deterministic PNG encoder.
 *
 * "Deterministic" is the whole requirement: the same generator input must produce the
 * same file, or every regeneration shows up as a diff and Git LFS grows without any
 * art having changed.
 *
 * Two choices serve that. Filter type 0 (None) is used on every scanline rather than
 * choosing adaptively per row — adaptive filtering is what a size-optimising encoder
 * does, and its choices depend on heuristics that are free to change. And deflate runs
 * with fixed parameters. Pixel art of this size compresses well regardless, so the
 * bytes saved by being clever are not worth the reproducibility.
 */

import { deflateSync, constants as zlibConstants } from 'node:zlib';
import { crc32 } from '@carstasy/utilities';

/** Assemble one PNG chunk: length, type, data, CRC. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // The CRC covers the type and the data, but not the length.
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Encode row-major RGBA pixels as an 8-bit non-interlaced PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4) {
    throw new Error(
      `encodePng: expected ${width * height * 4} bytes for ${width}x${height}, got ${rgba.length}`,
    );
  }

  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // no interlacing

  // One filter byte per scanline, always 0 (None), for reproducibility.
  const raw = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }

  const compressed = new Uint8Array(
    deflateSync(raw, {
      level: 9,
      strategy: zlibConstants.Z_DEFAULT_STRATEGY,
      memLevel: 8,
      windowBits: 15,
    }),
  );

  const parts = [
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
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
