/**
 * `@carstasy/sprite-atlas-builder` — packs sprites into atlas pages.
 *
 * One page per asset category, trimmed and gutter-padded, with a Phaser JSON-Hash
 * manifest beside it. The packer is separate from the compositor so the part that has
 * to be deterministic is also the part that is trivial to test.
 */

export * from './pack.js';
export * from './atlas.js';
