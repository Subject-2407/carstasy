/**
 * A minimal PNG decoder.
 *
 * Written rather than taken from a dependency for two reasons: the validator must be
 * able to inspect *every* pixel to enforce the palette and binary-alpha contracts,
 * and the asset pipeline should not gain a native or transitive dependency to read
 * its own output. Inflation uses Node's built-in `zlib`.
 *
 * Supports the subset the asset contract allows: 8-bit greyscale, RGB, greyscale +
 * alpha and RGBA, plus 1/2/4/8-bit indexed colour. 16-bit and interlaced images are
 * rejected with a clear message rather than silently mishandled — neither belongs in
 * a pixel-art asset.
 */

import { inflateSync } from 'node:zlib';

export interface DecodedPng {
  width: number;
  height: number;
  /** Row-major RGBA, 4 bytes per pixel. */
  pixels: Uint8Array;
  /** PNG colour type from the IHDR chunk. */
  colourType: number;
  bitDepth: number;
  /** Whether the file carried a PLTE chunk. */
  indexed: boolean;
}

export class PngDecodeError extends Error {}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const COLOUR_TYPE_GREY = 0;
const COLOUR_TYPE_RGB = 2;
const COLOUR_TYPE_INDEXED = 3;
const COLOUR_TYPE_GREY_ALPHA = 4;
const COLOUR_TYPE_RGBA = 6;

const CHANNELS: Readonly<Record<number, number>> = {
  [COLOUR_TYPE_GREY]: 1,
  [COLOUR_TYPE_RGB]: 3,
  [COLOUR_TYPE_INDEXED]: 1,
  [COLOUR_TYPE_GREY_ALPHA]: 2,
  [COLOUR_TYPE_RGBA]: 4,
};

/** Cheap check used to route a file to the right decoder. */
export function looksLikePng(bytes: Uint8Array): boolean {
  return SIGNATURE.every((byte, index) => bytes[index] === byte);
}

/**
 * Read just the IHDR dimensions.
 *
 * Dimension checks are the most common validation and run over every asset, so they
 * do not pay for inflating pixel data.
 */
export function readPngHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
  interlaced: boolean;
} {
  if (!looksLikePng(bytes)) throw new PngDecodeError('not a PNG file (bad signature)');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Chunk layout: 4-byte length, 4-byte type, data, 4-byte CRC. IHDR is always first.
  if (bytes.byteLength < 33) throw new PngDecodeError('truncated PNG: no IHDR');
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
    bitDepth: bytes[24] as number,
    colourType: bytes[25] as number,
    interlaced: bytes[28] !== 0,
  };
}

interface Chunk {
  type: string;
  data: Uint8Array;
}

function* readChunks(bytes: Uint8Array): Generator<Chunk> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4] as number,
      bytes[offset + 5] as number,
      bytes[offset + 6] as number,
      bytes[offset + 7] as number,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.byteLength) {
      throw new PngDecodeError(`truncated PNG: chunk ${type} claims ${length} bytes`);
    }
    yield { type, data: bytes.subarray(dataStart, dataEnd) };
    if (type === 'IEND') return;
    offset = dataEnd + 4;
  }
  throw new PngDecodeError('truncated PNG: no IEND chunk');
}

/** Paeth predictor from the PNG specification. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Reverse the per-scanline filters, in place, producing raw sample bytes. */
function unfilter(
  data: Uint8Array,
  width: number,
  height: number,
  bitsPerPixel: number,
): Uint8Array {
  const bytesPerScanline = Math.ceil((width * bitsPerPixel) / 8);
  // The filter offset is whole bytes per pixel, rounded up to at least one.
  const filterOffset = Math.max(1, bitsPerPixel >> 3);
  const expected = height * (bytesPerScanline + 1);
  if (data.byteLength < expected) {
    throw new PngDecodeError(
      `PNG pixel data is ${data.byteLength} bytes, expected at least ${expected}`,
    );
  }

  const out = new Uint8Array(height * bytesPerScanline);
  let inputOffset = 0;

  for (let row = 0; row < height; row++) {
    const filterType = data[inputOffset++] as number;
    const rowStart = row * bytesPerScanline;
    const previousStart = rowStart - bytesPerScanline;

    for (let i = 0; i < bytesPerScanline; i++) {
      const raw = data[inputOffset + i] as number;
      const left = i >= filterOffset ? (out[rowStart + i - filterOffset] as number) : 0;
      const up = row > 0 ? (out[previousStart + i] as number) : 0;
      const upLeft =
        row > 0 && i >= filterOffset ? (out[previousStart + i - filterOffset] as number) : 0;

      let value: number;
      switch (filterType) {
        case 0:
          value = raw;
          break;
        case 1:
          value = raw + left;
          break;
        case 2:
          value = raw + up;
          break;
        case 3:
          value = raw + ((left + up) >> 1);
          break;
        case 4:
          value = raw + paeth(left, up, upLeft);
          break;
        default:
          throw new PngDecodeError(`unknown PNG filter type ${filterType} on row ${row}`);
      }
      out[rowStart + i] = value & 0xff;
    }
    inputOffset += bytesPerScanline;
  }

  return out;
}

/** Read the `index`-th sample of `bitDepth` bits from a packed scanline. */
function readPackedSample(row: Uint8Array, index: number, bitDepth: number): number {
  const samplesPerByte = 8 / bitDepth;
  const byte = row[Math.floor(index / samplesPerByte)] as number;
  const shift = 8 - bitDepth * ((index % samplesPerByte) + 1);
  return (byte >> shift) & ((1 << bitDepth) - 1);
}

/** Decode a PNG to RGBA. Throws {@link PngDecodeError} on anything unsupported. */
export function decodePng(bytes: Uint8Array): DecodedPng {
  const header = readPngHeader(bytes);
  const { width, height, bitDepth, colourType, interlaced } = header;

  if (width === 0 || height === 0) throw new PngDecodeError('PNG has zero width or height');
  if (interlaced) {
    throw new PngDecodeError('interlaced (Adam7) PNGs are not supported; save without interlacing');
  }
  if (CHANNELS[colourType] === undefined) {
    throw new PngDecodeError(`unsupported PNG colour type ${colourType}`);
  }
  if (bitDepth === 16) {
    throw new PngDecodeError('16-bit PNGs are not supported; pixel art must be 8-bit');
  }
  if (colourType === COLOUR_TYPE_INDEXED) {
    if (![1, 2, 4, 8].includes(bitDepth)) {
      throw new PngDecodeError(`unsupported indexed PNG bit depth ${bitDepth}`);
    }
  } else if (bitDepth !== 8) {
    throw new PngDecodeError(
      `unsupported PNG bit depth ${bitDepth} for colour type ${colourType}; use 8-bit`,
    );
  }

  const compressed: Uint8Array[] = [];
  let palette: Uint8Array | undefined;
  let paletteAlpha: Uint8Array | undefined;
  let transparentGrey: number | undefined;
  let transparentRgb: [number, number, number] | undefined;

  for (const chunk of readChunks(bytes)) {
    switch (chunk.type) {
      case 'PLTE':
        palette = chunk.data;
        break;
      case 'tRNS':
        if (colourType === COLOUR_TYPE_INDEXED) paletteAlpha = chunk.data;
        else if (colourType === COLOUR_TYPE_GREY) transparentGrey = ((chunk.data[0] as number) << 8) | (chunk.data[1] as number);
        else if (colourType === COLOUR_TYPE_RGB) {
          transparentRgb = [chunk.data[1] as number, chunk.data[3] as number, chunk.data[5] as number];
        }
        break;
      case 'IDAT':
        compressed.push(chunk.data);
        break;
      default:
        break;
    }
  }

  if (compressed.length === 0) throw new PngDecodeError('PNG has no IDAT chunk');
  if (colourType === COLOUR_TYPE_INDEXED && palette === undefined) {
    throw new PngDecodeError('indexed PNG has no PLTE chunk');
  }

  const totalCompressed = compressed.reduce((sum, part) => sum + part.byteLength, 0);
  const joined = new Uint8Array(totalCompressed);
  let writeOffset = 0;
  for (const part of compressed) {
    joined.set(part, writeOffset);
    writeOffset += part.byteLength;
  }

  let inflated: Uint8Array;
  try {
    inflated = new Uint8Array(inflateSync(joined));
  } catch (cause) {
    throw new PngDecodeError(`PNG pixel data could not be inflated: ${String(cause)}`);
  }

  const channels = CHANNELS[colourType] as number;
  const bitsPerPixel = channels * bitDepth;
  const raw = unfilter(inflated, width, height, bitsPerPixel);
  const bytesPerScanline = Math.ceil((width * bitsPerPixel) / 8);

  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const row = raw.subarray(y * bytesPerScanline, (y + 1) * bytesPerScanline);
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;

      if (colourType === COLOUR_TYPE_INDEXED) {
        const index = readPackedSample(row, x, bitDepth);
        const source = index * 3;
        pixels[out] = (palette as Uint8Array)[source] ?? 0;
        pixels[out + 1] = (palette as Uint8Array)[source + 1] ?? 0;
        pixels[out + 2] = (palette as Uint8Array)[source + 2] ?? 0;
        pixels[out + 3] = paletteAlpha?.[index] ?? 255;
        continue;
      }

      const source = x * channels;
      switch (colourType) {
        case COLOUR_TYPE_GREY: {
          const grey = row[source] as number;
          pixels[out] = grey;
          pixels[out + 1] = grey;
          pixels[out + 2] = grey;
          pixels[out + 3] = transparentGrey !== undefined && grey === transparentGrey ? 0 : 255;
          break;
        }
        case COLOUR_TYPE_GREY_ALPHA: {
          const grey = row[source] as number;
          pixels[out] = grey;
          pixels[out + 1] = grey;
          pixels[out + 2] = grey;
          pixels[out + 3] = row[source + 1] as number;
          break;
        }
        case COLOUR_TYPE_RGB: {
          const r = row[source] as number;
          const g = row[source + 1] as number;
          const b = row[source + 2] as number;
          pixels[out] = r;
          pixels[out + 1] = g;
          pixels[out + 2] = b;
          pixels[out + 3] =
            transparentRgb !== undefined &&
            r === transparentRgb[0] &&
            g === transparentRgb[1] &&
            b === transparentRgb[2]
              ? 0
              : 255;
          break;
        }
        default: {
          pixels[out] = row[source] as number;
          pixels[out + 1] = row[source + 1] as number;
          pixels[out + 2] = row[source + 2] as number;
          pixels[out + 3] = row[source + 3] as number;
          break;
        }
      }
    }
  }

  return {
    width,
    height,
    pixels,
    colourType,
    bitDepth,
    indexed: colourType === COLOUR_TYPE_INDEXED,
  };
}
