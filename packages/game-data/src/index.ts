/**
 * `@carstasy/game-data` — canonical constants and the data every system agrees on.
 *
 * Constants live here so nothing hardcodes them locally; the palette
 * lives here so all art draws from one ramp; the surface table lives here so grip,
 * tyre audio and VFX cannot disagree about what the car is driving on.
 *
 * New vehicles, parts, regions and events should arrive as *data* in this package,
 * not as new systems elsewhere.
 */

export * from './constants.js';
export * from './palette.js';
export * from './lighting.js';
export * from './sky-gradient.js';
export * from './buildings.js';
export * from './surfaces.js';
export * from './time-state.js';
export * from './ratings.js';
export * from './carstasy.js';
export * from './brands.js';
export * from './vehicles/index.js';
export * from './parts/index.js';
export * from './oem-parts.js';
export * from './vehicle-build.js';
export * from './energy.js';
export * from './condition.js';
export * from './part-state.js';
export * from './items.js';
export * from './generation-profiles.js';
export * from './avatar/index.js';
