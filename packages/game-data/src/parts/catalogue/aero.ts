/**
 * Wings, splitters and diffusers (Vehicle Feature Design §14, §36).
 *
 * No factory items. A family saloon has none of these, which is why fitting one adds
 * the whole of its mass rather than the difference against something it replaced.
 *
 * ## The trade-off axis
 *
 * Downforce costs drag, and the *ratio* is the entire decision. A wing is roughly one
 * for one: it makes a lot of grip at speed and it takes a lot of top end doing it. A
 * diffuser is close to three to one in the player's favour, because it works by
 * accelerating air that was going under the car anyway — but its ceiling is far lower,
 * so it cannot be the answer to everything.
 *
 * That gives three genuinely different answers to "make the car stick", and the right
 * one depends on the road. Downforce only exists above about 100 km/h; drag is charged
 * at every speed and compounds with the square of it. So a large wing on a street car
 * is a straight loss — slower everywhere it will ever be driven — and a diffuser on the
 * same car is a small, free-ish gain. Neither is the better part (§7A).
 *
 * ## Balance
 *
 * The T4 and T5 parts unlock the aero-balance slider. Until something is making
 * downforce the slider has nothing to move, so `resolveSetupLimits` keeps it pinned at
 * the centre and the garage greys it out — a rule that lives in the parts rather than
 * in the UI.
 */

import type { PartDefinition } from '@carstasy/shared-types';

const SEDAN_ONLY = Object.freeze({ sizeClasses: ['sedan'] as const });

export const AERO_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Spoilers
  // -------------------------------------------------------------------------
  {
    id: 'part_spoiler_stock',
    slot: 'spoiler',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Lip',
    displayName: 'Factory Boot Lip',
    description: 'The kick the boot lid leaves the factory with. Worth a little at speed.',
    priceCredits: 0,
    massKg: 2,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'stock', anchor: 'spoiler', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_spoiler_stock',
  },
  {
    id: 'part_rear_diffuser_stock',
    slot: 'rear_diffuser',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Valance',
    displayName: 'Factory Valance',
    description: 'The black moulding under the rear bumper. Tidies the air, and stays black.',
    priceCredits: 0,
    massKg: 3,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'stock', anchor: 'rear_diffuser', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_diffuser_stock',
  },
  {
    id: 'part_spoiler_lip',
    slot: 'spoiler',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Lip Spoiler',
    displayName: 'Lip Spoiler',
    description: 'Tidies the air off the boot lid. You will not feel it, and it costs nothing.',
    priceCredits: 420,
    massKg: 1.8,
    effects: { delta: { downforceCoefficient: 0.03, dragAreaM2: 0.004 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'lip', anchor: 'spoiler', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_spoiler_lip',
  },
  {
    id: 'part_spoiler_ducktail',
    slot: 'spoiler',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Ducktail',
    displayName: 'Ducktail Spoiler',
    description: 'The honest street answer. Enough rear stability to notice on a motorway.',
    priceCredits: 1300,
    massKg: 3.2,
    effects: { delta: { downforceCoefficient: 0.09, dragAreaM2: 0.014 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'ducktail', anchor: 'spoiler', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_spoiler_ducktail',
  },
  {
    id: 'part_spoiler_gt_wing',
    slot: 'spoiler',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'GT Wing',
    displayName: 'GT Wing',
    description: 'Serious rear grip above 120 km/h, and a wall of drag below it.',
    priceCredits: 4800,
    massKg: 7.5,
    effects: {
      /*
       * Close to one for one. This is the part that makes the aero trade legible: the
       * top-speed figure in the garage visibly falls the moment it is fitted, and the
       * car is transformed anywhere it is actually leaning on the tyres.
       */
      delta: { downforceCoefficient: 0.26, dragAreaM2: 0.062 },
      setupLimits: { aeroBalance: { min: 0.3, max: 0.7 } },
    },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'gt_wing', anchor: 'spoiler', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_spoiler_gt_wing',
  },
  {
    id: 'part_spoiler_swan_neck',
    slot: 'spoiler',
    category: 'hybrid',
    tier: 5,
    labels: ['S', 'I'],
    identity: 'Swan-Neck Wing',
    displayName: 'Swan-Neck Wing',
    description: 'Mounted from above so the underside works properly. More of everything.',
    priceCredits: 16000,
    massKg: 6,
    effects: {
      // A better ratio than the GT wing, not simply a bigger number — which is what the
      // swan-neck mounting actually buys in reality.
      delta: { downforceCoefficient: 0.38, dragAreaM2: 0.078 },
      setupLimits: { aeroBalance: { min: 0.25, max: 0.75 } },
    },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'swan_neck', anchor: 'spoiler', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_spoiler_swan_neck',
  },

  // -------------------------------------------------------------------------
  // Front splitters
  // -------------------------------------------------------------------------
  {
    id: 'part_front_splitter_street',
    slot: 'front_splitter',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Street Splitter',
    displayName: 'Street Splitter',
    description: 'A blade under the bumper. Scrapes on every driveway in the city.',
    priceCredits: 520,
    massKg: 2.4,
    effects: { delta: { downforceCoefficient: 0.04, dragAreaM2: 0.006 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'street', anchor: 'front_splitter', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_front_splitter_street',
  },
  {
    id: 'part_front_splitter_aero',
    slot: 'front_splitter',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Aero Splitter',
    displayName: 'Aero Splitter',
    description: 'Balances a rear wing. On its own it just makes the nose heavy at speed.',
    priceCredits: 2200,
    massKg: 4.5,
    effects: { delta: { downforceCoefficient: 0.11, dragAreaM2: 0.018 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'aero', anchor: 'front_splitter', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_front_splitter_aero',
  },
  {
    id: 'part_front_splitter_race',
    slot: 'front_splitter',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Race Splitter',
    displayName: 'Race Splitter',
    description: 'Supported on rods and set two centimetres off the ground. It will not last.',
    priceCredits: 6800,
    massKg: 5.8,
    effects: {
      delta: { downforceCoefficient: 0.22, dragAreaM2: 0.03 },
      scale: { toughness: 0.96 },
      setupLimits: { aeroBalance: { min: 0.3, max: 0.7 } },
    },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'race', anchor: 'front_splitter', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_front_splitter_race',
  },

  // -------------------------------------------------------------------------
  // Rear diffusers
  // -------------------------------------------------------------------------
  {
    id: 'part_rear_diffuser_street',
    slot: 'rear_diffuser',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Street Diffuser',
    displayName: 'Street Diffuser',
    description: 'Cheap downforce, in the sense that it barely costs any drag at all.',
    priceCredits: 1800,
    massKg: 4,
    /*
     * Three to one, against the GT wing's roughly one to one. A diffuser works on air
     * that was already going under the car, so almost none of what it makes is paid for
     * at the front. Its ceiling is much lower, which is exactly why it does not simply
     * replace a wing.
     */
    effects: { delta: { downforceCoefficient: 0.1, dragAreaM2: 0.008 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'street', anchor: 'rear_diffuser', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_rear_diffuser_street',
  },
  {
    id: 'part_rear_diffuser_race',
    slot: 'rear_diffuser',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Race Diffuser',
    displayName: 'Race Diffuser',
    description: 'Only works with skirts and a low car. With them it is the best value on the list.',
    priceCredits: 6200,
    massKg: 5.5,
    effects: {
      delta: { downforceCoefficient: 0.2, dragAreaM2: 0.016 },
      setupLimits: { aeroBalance: { min: 0.3, max: 0.7 } },
    },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'race', anchor: 'rear_diffuser', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_rear_diffuser_race',
  },
]);
