/**
 * `@carstasy/shared-types` — the cross-cutting vocabulary of the game.
 *
 * Every concept in Carstasy has exactly **one** representation, and it lives here.
 * If a feature needs a Player, a Vehicle, a Region, an Area or a LiveRegionState, it
 * extends the canonical type in this package rather than declaring a parallel one
 * (CLAUDE.md §7).
 *
 * This package carries no runtime dependencies. Colyseus schema classes mirroring
 * these interfaces arrive with the network track in P3-T2 and will be the only
 * exception (`@colyseus/schema`).
 */

export * from './ids.js';
export * from './geometry.js';
export * from './enums.js';
export * from './input.js';
export * from './vehicle.js';
export * from './part.js';
export * from './inventory.js';
export * from './avatar.js';
export * from './player.js';
export * from './area.js';
export * from './region.js';
