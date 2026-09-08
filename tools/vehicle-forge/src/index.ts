/**
 * `@carstasy/vehicle-forge` — the path from an idea to a drivable car.
 *
 * Two interviews and their emitters. `vehicle:new` produces a data module, a prompt pack
 * pinned to the sprite contract, and the folders the finished art lands in; `part:new`
 * produces a catalogue entry ready to paste next to the parts it competes with.
 *
 * Everything is exported rather than hidden behind the CLI, because the interviews are
 * plain functions over plain data — which is what makes the whole thing testable without
 * a terminal, and what would let a future editor UI drive exactly the same emitters.
 */

export * from './interview.js';
export * from './prompts.js';
export * from './vehicle.js';
export * from './part.js';
