/**
 * `@carstasy/region-builder` — turns region source data into a runtime package.
 *
 * The source of a region is a `RegionDefinition`; what a player loads is the baked
 * package this produces. Validation, the chunk index and the asset manifest are all
 * paid for once here rather than per client, per session, forever.
 */

export * from './bake.js';
export * from './regions/losangeles.js';
