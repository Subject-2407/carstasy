/**
 * `@carstasy/asset-forge` — procedural pixel-art generation.
 *
 * Assets are generated as code first and swappable by file second: dropping a
 * hand-drawn or AI-generated PNG onto the same path with the same canvas and origin
 * must work with no engine changes (CLAUDE.md §5). Everything here exists to make the
 * generated version satisfy that contract by construction — the canvas cannot hold an
 * off-palette pixel, and the metadata is derived from the same model the physics runs.
 */

export * from './png.js';
export * from './canvas.js';
export * from './metadata.js';
export * from './vehicles/sedan-001.js';
export * from './vehicles/sedan-001-parts.js';
export * from './ui/part-icons.js';
export * from './props/pickup.js';
