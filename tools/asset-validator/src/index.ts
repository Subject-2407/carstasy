/**
 * `@carstasy/asset-validator` — enforces the asset contracts before anything ships.
 *
 * The validator exists *before* the first generated asset, by design: a contract
 * that arrives after the content it governs is a contract nobody meets.
 */

export * from './types.js';
export * from './asset-id.js';
export * from './glob.js';
export * from './validate.js';
export * from './vehicle-metadata.js';
export { decodePng, readPngHeader, looksLikePng, PngDecodeError } from './formats/png.js';
export type { DecodedPng } from './formats/png.js';
export { parseAudio, parseWav, parseOgg, AudioParseError } from './formats/audio.js';
export type { AudioInfo } from './formats/audio.js';
