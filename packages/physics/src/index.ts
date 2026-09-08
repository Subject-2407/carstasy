/**
 * `@carstasy/physics` — the deterministic, headless vehicle simulation.
 *
 * This package runs **verbatim** on the client for prediction and on the server for
 * authority. That is the mechanism by which the two stay in agreement, and it is why
 * the package may not import Phaser, touch the DOM, use Node-only APIs, call
 * `Math.random()`, or read a wall clock (CLAUDE.md invariant 2). `scripts/
 * check-architecture.mjs` enforces every one of those, and the package's `tsconfig`
 * omits the DOM lib so a stray `window` will not even compile.
 */

export * from './engine.js';
export * from './driveline.js';
export * from './tyre.js';
export * from './chassis.js';
export * from './surface.js';
export * from './energy.js';
export * from './thermal.js';
export * from './induction.js';
export * from './nitrous.js';
export * from './degradation.js';
export * from './slipstream.js';
export * from './lane.js';
export * from './direction.js';
export * from './perfect-shift.js';
export * from './state.js';
export * from './step.js';
export * from './collision.js';
export * from './avatar.js';
export * from './boarding.js';
