/**
 * `@carstasy/avatar-rig` — people, drawn from a look.
 *
 * Pure and deterministic like `packages/physics`: no DOM, no Phaser, no Node APIs, no
 * randomness. The client runs it to draw each player's frames once and caches them as
 * textures; `tools/asset-forge` runs the same code for review sheets. See `figure.ts`.
 */

export * from './look.js';
export { drawFigure, IDLE_POSE } from './figure.js';
export * from './animation.js';
export type { FigureContract, Pose } from './figure.js';
export type { RigImage } from './raster.js';
