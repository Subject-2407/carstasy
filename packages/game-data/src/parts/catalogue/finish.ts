/**
 * Paint, decals and underglow (Vehicle Feature Design §17).
 *
 * Purely cosmetic. Nothing in this module has a single `replace`, `scale` or `delta` —
 * a livery that made a car faster would be the most obviously wrong thing the catalogue
 * could contain, and the only cost any of it carries is the mass it genuinely has.
 *
 * ## Paint is the finish, not the colour
 *
 * This is the one place in the whole system where two things could look like duplicates
 * and are not. `Vehicle.paint` is a **palette id**, applied to every tintable layer as a
 * runtime tint — never a second copy of the artwork (SRS §43.1, CLAUDE.md invariant 10).
 * The `paint` *slot* is the **finish**: gloss, matte, metallic, pearl, chrome. Choosing
 * a colour and choosing a finish are separate decisions, exactly as they are at a body
 * shop, and keeping them separate is what avoids a catalogue containing forty entries
 * that are the same paint in different colours.
 *
 * A finish therefore has no sprite. It changes how the tint is applied, which is a
 * rendering concern, and the renderer reads the fitted finish rather than the catalogue
 * shipping five copies of every panel.
 *
 * The colours themselves live in `colour.ts`, in a slot of their own. A finish carries
 * the mass of what goes *over* the base coat — the clear, the flake, the wrap — and the
 * base coat's own two kilograms are on the colour, so a car still ends up wearing about
 * eight kilograms of paint however the two are combined.
 *
 * ## Underglow draws behind the car
 *
 * `neon` sits at sprite layer 0, below the base body, so the glow spills onto the road
 * rather than washing over the sill. It is emissive, so it is exempt from the ambient
 * darkening — which is the entire point of fitting it, since it exists to be seen at
 * midnight.
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const FINISH_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Paint finishes
  // -------------------------------------------------------------------------
  {
    id: 'part_paint_stock',
    slot: 'paint',
    category: 'cosmetic',
    tier: 1,
    labels: ['I'],
    identity: 'Gloss',
    displayName: 'Factory Gloss',
    description: 'Solid colour, clear coat over it. What every car in the street is wearing.',
    priceCredits: 0,
    massKg: 6,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_paint_stock',
  },
  {
    id: 'part_paint_matte',
    slot: 'paint',
    category: 'cosmetic',
    tier: 2,
    labels: ['I'],
    identity: 'Matte',
    displayName: 'Matte Finish',
    description: 'Flat, chalky and it eats the highlights. Looks extraordinary and marks easily.',
    priceCredits: 1600,
    massKg: 6,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_paint_matte',
  },
  {
    id: 'part_paint_metallic',
    slot: 'paint',
    category: 'cosmetic',
    tier: 2,
    labels: ['I'],
    identity: 'Metallic',
    displayName: 'Metallic Finish',
    description: 'Flake in the base coat. Comes alive under a streetlight and dies in the shade.',
    priceCredits: 1200,
    massKg: 6.4,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_paint_metallic',
  },
  {
    id: 'part_paint_pearl',
    slot: 'paint',
    category: 'cosmetic',
    tier: 3,
    labels: ['I'],
    identity: 'Pearl',
    displayName: 'Pearlescent Finish',
    description: 'Shifts colour with the angle. Four coats, and it costs what four coats cost.',
    priceCredits: 4800,
    massKg: 7.6,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_paint_pearl',
  },
  {
    id: 'part_paint_chrome',
    slot: 'paint',
    category: 'cosmetic',
    tier: 4,
    labels: ['I'],
    identity: 'Chrome',
    displayName: 'Chrome Wrap',
    description: 'A mirror the shape of a car. Absurd, expensive, and nobody will miss you.',
    priceCredits: 14000,
    massKg: 9,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_paint_chrome',
  },

  // -------------------------------------------------------------------------
  // Decals — no factory item
  // -------------------------------------------------------------------------
  {
    id: 'part_decal_stripes',
    slot: 'decal',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Stripes',
    displayName: 'Racing Stripes',
    description: 'Two down the middle. Older than almost everything else on this list.',
    priceCredits: 220,
    massKg: 0.4,
    effects: {},
    compatibility: { sizeClasses: ['sedan'] },
    // A decal carries its own colours, so the car's paint tint must not be applied.
    sprite: { variant: 'stripes', anchor: 'decal', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_decal_stripes',
  },
  {
    id: 'part_decal_racing_numbers',
    slot: 'decal',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Race Numbers',
    displayName: 'Racing Numbers',
    description: 'Door roundels and a number. Makes any car look like it is entered in something.',
    priceCredits: 180,
    massKg: 0.4,
    effects: {},
    compatibility: { sizeClasses: ['sedan'] },
    sprite: { variant: 'racing_numbers', anchor: 'decal', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_decal_racing_numbers',
  },
  {
    id: 'part_decal_tribal',
    slot: 'decal',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Tribal',
    displayName: 'Tribal Graphics',
    description: 'Sweeping vinyl down the flank. Committed to a particular decade and proud of it.',
    priceCredits: 260,
    massKg: 0.5,
    effects: {},
    compatibility: { sizeClasses: ['sedan'] },
    sprite: { variant: 'tribal', anchor: 'decal', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_decal_tribal',
  },
  {
    id: 'part_decal_flames',
    slot: 'decal',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Flames',
    displayName: 'Flame Graphics',
    description: 'Off the front arch and down the door. Nobody has ever fitted these ironically.',
    priceCredits: 300,
    massKg: 0.5,
    effects: {},
    compatibility: { sizeClasses: ['sedan'] },
    sprite: { variant: 'flames', anchor: 'decal', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_decal_flames',
  },
  {
    id: 'part_decal_sponsor',
    slot: 'decal',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Sponsor Livery',
    displayName: 'Sponsor Livery',
    description: 'Panels of logos for companies that do not exist. Completes a race build.',
    priceCredits: 540,
    massKg: 0.6,
    effects: {},
    compatibility: { sizeClasses: ['sedan'] },
    sprite: { variant: 'sponsor', anchor: 'decal', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_decal_sponsor',
  },

  // -------------------------------------------------------------------------
  // Underglow — no factory item. Colours come from real palette ramps: there is no
  // violet in the master palette, and inventing one would fail the validator (SRS §43).
  // -------------------------------------------------------------------------
  {
    id: 'part_neon_blue',
    slot: 'neon',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Blue Underglow',
    displayName: 'Blue Underglow',
    description: 'A pool of light under the sills. Invisible at noon and the whole car at midnight.',
    priceCredits: 700,
    massKg: 2,
    effects: {},
    compatibility: {},
    sprite: { variant: 'blue', anchor: 'neon', tintable: false, emissive: true, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_neon_blue',
  },
  {
    id: 'part_neon_red',
    slot: 'neon',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Red Underglow',
    displayName: 'Red Underglow',
    description: 'Warmer and angrier. Reads best against dark asphalt and a wet road.',
    priceCredits: 700,
    massKg: 2,
    effects: {},
    compatibility: {},
    sprite: { variant: 'red', anchor: 'neon', tintable: false, emissive: true, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_neon_red',
  },
  {
    id: 'part_neon_green',
    slot: 'neon',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Green Underglow',
    displayName: 'Green Underglow',
    description: 'The brightest of the four to the eye, and the hardest to park subtly.',
    priceCredits: 700,
    massKg: 2,
    effects: {},
    compatibility: {},
    sprite: { variant: 'green', anchor: 'neon', tintable: false, emissive: true, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_neon_green',
  },
  {
    id: 'part_neon_amber',
    slot: 'neon',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Amber Underglow',
    displayName: 'Amber Underglow',
    description: 'Warm and low. Reads like a sodium streetlight that decided to follow you.',
    priceCredits: 700,
    massKg: 2,
    effects: {},
    compatibility: {},
    sprite: { variant: 'amber', anchor: 'neon', tintable: false, emissive: true, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_neon_amber',
  },
]);
