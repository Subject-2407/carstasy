/**
 * `@carstasy/audio-forge` — procedural audio synthesis.
 *
 * Engine audio is layered loops crossfaded by RPM, never one long file.
 * Loops here are seamless *by construction* rather than by trimming: a loop's length is
 * chosen so every component completes a whole number of cycles within it, so there is
 * no seam to hide and the loop survives the pitch and volume modulation the runtime
 * applies to track exact RPM.
 */

export * from './wav.js';
export * from './synth.js';
export * from './engine.js';
export type { VehicleSfxManifest } from './ingest-cc0.js';
