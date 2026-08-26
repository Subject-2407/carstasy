/**
 * A RIFF/WAVE writer.
 *
 * 16-bit signed PCM, mono by default. Mono is not laziness: the engine positions
 * vehicle sounds spatially, and a stereo source fights the panner rather than being
 * placed by it (CLAUDE.md §5). `tools/asset-validator` rejects a stereo file in a
 * spatial category, so this defaults to the shape that passes.
 */

export interface WavOptions {
  sampleRateHz?: number;
  channels?: number;
}

/**
 * Encode float samples in `-1..1` as a WAVE file.
 *
 * Samples outside the range are clamped rather than allowed to wrap. Integer overflow
 * on a sample turns a loud peak into a full-scale click in the opposite direction,
 * which on a looping engine layer is an audible tick once per loop.
 */
export function encodeWav(samples: Float64Array | Float32Array, options: WavOptions = {}): Uint8Array {
  const sampleRateHz = options.sampleRateHz ?? 48000;
  const channels = options.channels ?? 1;
  const bitsPerSample = 16;

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = bytesPerSample * channels;
  const dataBytes = samples.length * bytesPerSample;

  const file = new Uint8Array(44 + dataBytes);
  const view = new DataView(file.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) file[offset + i] = text.charCodeAt(i);
  };

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');

  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] as number;
    const clamped = value > 1 ? 1 : value < -1 ? -1 : value;
    // 32767 rather than 32768, so +1.0 does not overflow to -32768.
    view.setInt16(44 + i * bytesPerSample, Math.round(clamped * 32767), true);
  }

  return file;
}
