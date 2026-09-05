/**
 * `@carstasy/region-schema` — what a region *is*, and what makes one invalid.
 *
 * A region is data (SRS §27.3): roads, lanes, pedestrian paths, buildings, spawn
 * points, zones and a parallax depth structure, laid out inside the `Region`
 * descriptor from `@carstasy/shared-types`. Adding Los Angeles, or Tokyo after it,
 * should be authoring one of these plus its assets and nothing else.
 *
 * Two invariants live here rather than in the renderer that consumes them:
 *
 * - **Lanes are data, not paint** (CLAUDE.md invariant 5). Every navigational fact —
 *   position, direction, limit, what may use it, what it connects to — is declared.
 *   Nothing is inferred from a sprite.
 * - **Parallax is visual only** (invariant 9). A layer's factor moves artwork and
 *   nothing else; every entity stays in ordinary world coordinates.
 *
 * The validator exists because both of those only hold if bad data fails loudly.
 */

export * from './road.js';
export * from './intersection.js';
export * from './surfaces.js';
export * from './props.js';
export * from './occupancy.js';
export * from './pedestrian.js';
export * from './parallax.js';
export * from './definition.js';
export * from './generation.js';
export * from './chunks.js';
export * from './baked.js';
export * from './interior.js';
export * from './validate.js';
