import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AudioParseError, parseAudio, parseWav } from '../src/formats/audio.js';
import { validateAssets } from '../src/validate.js';

/** Build a minimal RIFF/WAVE file with the given format. */
function makeWav(channels: number, sampleRateHz: number, frames = 128, formatTag = 1): Uint8Array {
  const bitsPerSample = 16;
  const blockAlign = (bitsPerSample / 8) * channels;
  const dataBytes = frames * blockAlign;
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
  view.setUint16(20, formatTag, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return file;
}

/** Build an Ogg page carrying a Vorbis identification header. */
function makeOggVorbis(channels: number, sampleRateHz: number): Uint8Array {
  const packet = new Uint8Array(30);
  const packetView = new DataView(packet.buffer);
  packet[0] = 1;
  for (let i = 0; i < 6; i++) packet[1 + i] = 'vorbis'.charCodeAt(i);
  packetView.setUint32(7, 0, true); // vorbis version
  packet[11] = channels;
  packetView.setUint32(12, sampleRateHz, true);

  const file = new Uint8Array(27 + 1 + packet.length);
  const view = new DataView(file.buffer);
  for (let i = 0; i < 4; i++) file[i] = 'OggS'.charCodeAt(i);
  view.setUint8(26, 1); // one segment
  file[27] = packet.length;
  file.set(packet, 28);
  return file;
}

describe('parseWav', () => {
  it('reads channels, sample rate and duration', () => {
    const info = parseWav(makeWav(1, 48000, 48000));
    expect(info).toMatchObject({ container: 'wav', codec: 'pcm', channels: 1, sampleRateHz: 48000 });
    expect(info.durationSeconds).toBeCloseTo(1, 6);
  });

  it('reads a stereo file', () => {
    expect(parseWav(makeWav(2, 44100)).channels).toBe(2);
  });

  it('rejects a non-RIFF file', () => {
    expect(() => parseWav(new TextEncoder().encode('OggS not riff'))).toThrow(AudioParseError);
  });
});

describe('parseAudio', () => {
  it('dispatches on the container signature', () => {
    expect(parseAudio(makeWav(1, 48000)).container).toBe('wav');
    expect(parseAudio(makeOggVorbis(1, 48000))).toMatchObject({
      container: 'ogg',
      codec: 'vorbis',
      channels: 1,
      sampleRateHz: 48000,
    });
  });

  it('rejects an unknown container', () => {
    expect(() => parseAudio(new TextEncoder().encode('ID3 mp3 file'))).toThrow(/unrecognised/);
  });
});

describe('audio validation rules', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'carstasy-audio-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const write = async (relativePath: string, contents: Uint8Array): Promise<void> => {
    const absolute = join(root, relativePath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, contents);
  };

  const errorCodes = async (): Promise<string[]> => {
    const report = await validateAssets({ assetsRoot: root });
    return report.issues.filter((issue) => issue.level === 'error').map((issue) => issue.code);
  };

  it('accepts a mono engine loop inside a vehicle directory', async () => {
    await write(
      'vehicles/vehicle_sedan_001/audio/engine/idle_01.ogg',
      makeOggVorbis(1, 48000),
    );
    expect(await errorCodes()).toEqual([]);
  });

  it('rejects a stereo sound the engine positions spatially', async () => {
    // The engine supplies panning and distance; a stereo source fights it.
    await write(
      'vehicles/vehicle_sedan_001/audio/engine/idle_01.ogg',
      makeOggVorbis(2, 48000),
    );
    expect(await errorCodes()).toContain('audio.not_mono');
  });

  it('allows stereo for an intentionally stereo ambience bed', async () => {
    await write('audio/ambience/losangeles_day_01.ogg', makeOggVorbis(2, 48000));
    expect(await errorCodes()).not.toContain('audio.not_mono');
  });

  it('honours an allowStereo exemption', async () => {
    await write('vehicles/vehicle_sedan_001/audio/special/theme_01.ogg', makeOggVorbis(2, 48000));
    const report = await validateAssets({
      assetsRoot: root,
      config: { allowStereo: ['vehicles/**/special/**'] },
    });
    expect(report.issues.map((issue) => issue.code)).not.toContain('audio.not_mono');
  });

  it('rejects mp3', async () => {
    await write('audio/ambience/wind_01.mp3', new Uint8Array([0x49, 0x44, 0x33]));
    expect(await errorCodes()).toContain('audio.bad_container');
  });

  it('rejects a file whose extension lies about its container', async () => {
    await write('audio/ambience/rain_01.ogg', makeWav(1, 48000));
    expect(await errorCodes()).toContain('audio.extension_mismatch');
  });

  it('warns about an unusual sample rate without failing the build', async () => {
    await write('audio/ambience/rain_01.ogg', makeOggVorbis(1, 22050));
    const report = await validateAssets({ assetsRoot: root });
    expect(report.issues.map((issue) => issue.code)).toContain('audio.unusual_sample_rate');
    expect(report.ok).toBe(true);
  });

  it('warns when a WAV master is not PCM', async () => {
    await write('audio/ambience/rain_01.wav', makeWav(1, 48000, 128, 7));
    const report = await validateAssets({ assetsRoot: root });
    expect(report.issues.map((issue) => issue.code)).toContain('audio.compressed_master');
  });
});
