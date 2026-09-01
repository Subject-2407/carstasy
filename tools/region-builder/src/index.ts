/**
 * `@carstasy/region-builder` — turns region source data into runtime packages.
 *
 * The source of a region is a `Region` plus its `AreaDefinition`s; what a player loads
 * is the baked packages this produces. Validation, the chunk index and the asset
 * manifest are all paid for once here rather than per client, per session, forever.
 */

export * from './bake.js';
export * from './regions/losangeles/index.js';
