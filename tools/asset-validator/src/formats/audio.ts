/**
 * Audio header parsing.
 *
 * The validator enforces "mono whenever the engine positions the sound spatially"
 * (CLAUDE.md §5). That rule is worth nothing if channel count is inferred from a
 * filename, so both container headers are parsed for real.
 */

export interface AudioInfo {
  container: 'wav' | 'ogg';
  codec: string;
  channels: number;
  sampleRateHz: number;
  /** `null` when the container does not state it cheaply (Ogg needs a full scan). */
  durationSeconds: number | null;
}

export class AudioParseError extends Error {}

const ascii = (bytes: Uint8Array, offset: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

export function looksLikeWav(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE';
}

export function looksLikeOgg(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && ascii(bytes, 0, 4) === 'OggS';
}

const WAV_FORMAT_NAMES: Readonly<Record<number, string>> = {
  1: 'pcm',
  3: 'ieee_float',
  6: 'a_law',
  7: 'mu_law',
  0xfffe: 'extensible',
};

/** Parse a RIFF/WAVE `fmt ` chunk. */
export function parseWav(bytes: Uint8Array): AudioInfo {
  if (!looksLikeWav(bytes)) throw new AudioParseError('not a RIFF/WAVE file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let offset = 12;
  let channels = 0;
  let sampleRateHz = 0;
  let codec = 'unknown';
  let bitsPerSample = 0;
  let dataBytes = 0;
  let sawFormat = false;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = ascii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) throw new AudioParseError('WAVE fmt chunk is too short');
      const formatTag = view.getUint16(body, true);
      codec = WAV_FORMAT_NAMES[formatTag] ?? `unknown_0x${formatTag.toString(16)}`;
      channels = view.getUint16(body + 2, true);
      sampleRateHz = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
      sawFormat = true;
    } else if (chunkId === 'data') {
      dataBytes = chunkSize;
    }

    // RIFF chunks are word-aligned: an odd size is followed by a pad byte.
    offset = body + chunkSize + (chunkSize % 2);
  }

  if (!sawFormat) throw new AudioParseError('WAVE file has no fmt chunk');

  const bytesPerFrame = (bitsPerSample / 8) * channels;
  return {
    container: 'wav',
    codec,
    channels,
    sampleRateHz,
    durationSeconds:
      dataBytes > 0 && bytesPerFrame > 0 && sampleRateHz > 0
        ? dataBytes / bytesPerFrame / sampleRateHz
        : null,
  };
}

/**
 * Parse the identification header of the first logical Ogg stream.
 *
 * Recognises Vorbis and Opus, which are the two codecs a browser will reliably play.
 * Only the first page is read: that is where the identification header must live.
 */
export function parseOgg(bytes: Uint8Array): AudioInfo {
  if (!looksLikeOgg(bytes)) throw new AudioParseError('not an Ogg file');
  if (bytes.byteLength < 27) throw new AudioParseError('truncated Ogg file');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const segmentCount = bytes[26] as number;
  const packetStart = 27 + segmentCount;
  if (packetStart + 12 > bytes.byteLength) throw new AudioParseError('truncated Ogg first page');

  // Vorbis identification header: packet type 1 then the string "vorbis".
  if ((bytes[packetStart] as number) === 1 && ascii(bytes, packetStart + 1, 6) === 'vorbis') {
    return {
      container: 'ogg',
      codec: 'vorbis',
      channels: bytes[packetStart + 11] as number,
      sampleRateHz: view.getUint32(packetStart + 12, true),
      durationSeconds: null,
    };
  }

  if (ascii(bytes, packetStart, 8) === 'OpusHead') {
    return {
      container: 'ogg',
      codec: 'opus',
      channels: bytes[packetStart + 9] as number,
      sampleRateHz: view.getUint32(packetStart + 12, true),
      durationSeconds: null,
    };
  }

  throw new AudioParseError('Ogg stream is neither Vorbis nor Opus');
}

/** Dispatch on the container signature. */
export function parseAudio(bytes: Uint8Array): AudioInfo {
  if (looksLikeWav(bytes)) return parseWav(bytes);
  if (looksLikeOgg(bytes)) return parseOgg(bytes);
  throw new AudioParseError('unrecognised audio container: expected RIFF/WAVE or Ogg');
}
