/**
 * The chassis and everything bolted to it (Vehicle Feature Design §12).
 *
 * Nine slots that between them decide what the car weighs, what it looks like, and how
 * much of a crash it walks away from. Grouped because they share one currency —
 * material — and because that currency is the honest trade the design asks for: steel
 * is heavy and shrugs things off, carbon is light and shatters, and there is no
 * material that is simply better than the others.
 *
 * ## Mass here is absolute, never a delta
 *
 * A part's `massKg` is what the component itself weighs, and the resolver works out the
 * car's mass as its kerb figure plus the difference between what is fitted and what the
 * factory fitted (`part.ts`, "Mass is not an effect"). So a 6 kg carbon bonnet against
 * the factory's 16 kg steel one is ten kilograms off the car, stated once, in the place
 * a person would look for it. Nothing in this module writes a mass effect, and nothing
 * should.
 *
 * ## Why bumpers make aerodynamics
 *
 * The nose of a car is the largest single decision about how it moves air. An aggressive
 * bumper that adds downforce also adds drag, which is the rule the whole aero module
 * runs on (§36), and it is why bumpers are `hybrid` rather than cosmetic: they change
 * the look *and* the physics, and pretending otherwise would make the visual choice
 * free.
 *
 * ## Body kits
 *
 * A kit is one purchase that changes the whole silhouette. Internally §12.2 says it
 * "should resolve into the same modular components", and one day it will — the slot
 * vocabulary is already there for it. For now it is a single slot with a single sprite
 * layered over the panels, which is honest about what it currently does rather than
 * pretending to a decomposition that does not exist yet.
 */

import type { PartDefinition } from '@carstasy/shared-types';

/** Every panel here is authored on the sedan canvas and fits nothing else yet. */
const SEDAN_ONLY = Object.freeze({ sizeClasses: ['sedan'] as const });

export const PANEL_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Chassis
  // -------------------------------------------------------------------------
  {
    id: 'part_chassis_stock',
    slot: 'chassis',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Steel Monocoque',
    displayName: 'Factory Chassis',
    description: 'A pressed-steel shell built to be quiet, cheap and survivable.',
    priceCredits: 0,
    massKg: 210,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_chassis_stock',
  },
  {
    id: 'part_chassis_seam_welded',
    slot: 'chassis',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Seam-Welded Shell',
    displayName: 'Seam-Welded Chassis',
    description: 'Every spot weld turned into a seam. Stiffer, tougher and eight kilos heavier.',
    priceCredits: 3800,
    massKg: 218,
    effects: { scale: { toughness: 1.18 } },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_chassis_seam_welded',
  },
  {
    id: 'part_chassis_reinforced',
    slot: 'chassis',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Reinforced Shell',
    displayName: 'Reinforced Chassis',
    description: 'Braced across the strut towers and under the floor. Heavy, and it holds a line.',
    priceCredits: 9500,
    massKg: 232,
    effects: { scale: { toughness: 1.45, tyreGrip: 1.03 } },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_chassis_reinforced',
  },
  {
    id: 'part_chassis_lightweight',
    slot: 'chassis',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Lightweight Shell',
    displayName: 'Lightweight Chassis',
    description: 'Acid-dipped and drilled. Forty kilos lighter and it folds like a drink can.',
    priceCredits: 21000,
    massKg: 168,
    effects: {
      /*
       * The clearest material trade in the game, and deliberately a T4 rather than a T5:
       * it is genuinely the wrong choice for a car that will ever touch another car, and
       * a demolition build should be looking one tier *down*. Toughness at 0.62 means an
       * impact does over half again the damage it would to the factory shell.
       */
      scale: { toughness: 0.62 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_chassis_lightweight',
  },
  {
    id: 'part_chassis_race_tub',
    slot: 'chassis',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Race Tub',
    displayName: 'Composite Race Tub',
    description: 'Lighter than the stripped shell and stronger than the braced one. Costs a car.',
    priceCredits: 78000,
    massKg: 156,
    effects: {
      /*
       * Lighter than the stripped shell and stronger than the braced one, so the cost has
       * to be somewhere other than mass or toughness — and it is where it is in reality: a
       * tub with no flex in it has no compliance either. Every input reaches the tyres
       * undiluted, which is more grip and far less warning before it goes, exactly as the
       * coilovers trade. A driver who cannot feel the edge is slower in this than in the
       * reinforced shell that costs an eighth as much (§7A).
       */
      scale: { toughness: 1.35, tyreGrip: 1.05, tyrePeakSlip: 0.9 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_chassis_race_tub',
  },

  // -------------------------------------------------------------------------
  // Body panels
  // -------------------------------------------------------------------------
  {
    id: 'part_rear_quarter_stock',
    slot: 'rear_quarter',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Quarter',
    displayName: 'Factory Rear Quarter',
    description: 'The wing over the back wheel. Welded on, which is why nobody swaps one lightly.',
    priceCredits: 0,
    massKg: 14,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'rear_quarter', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_quarter_stock',
  },
  {
    id: 'part_boot_stock',
    slot: 'boot',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Boot Lid',
    displayName: 'Factory Boot Lid',
    description: 'Pressed steel with a lip pressed into it, which is the only spoiler it came with.',
    priceCredits: 0,
    massKg: 12,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'boot', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_boot_stock',
  },
  {
    id: 'part_rocker_stock',
    slot: 'rocker',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Rocker',
    displayName: 'Factory Rocker Panel',
    description: 'The sill between the arches. Structure, and the first thing a kerb finds.',
    priceCredits: 0,
    massKg: 9,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'rocker', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rocker_stock',
  },
  {
    id: 'part_front_bumper_stock',
    slot: 'front_bumper',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Bumper',
    displayName: 'Factory Front Bumper',
    description: 'Smooth, deep and shaped by a wind tunnel that cared about noise.',
    priceCredits: 0,
    massKg: 11,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'front_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_front_bumper_stock',
  },
  {
    id: 'part_front_bumper_street',
    slot: 'front_bumper',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Street Bumper',
    displayName: 'Street Front Bumper',
    description: 'A deeper lip and a bigger mouth. Looks meant, does very little.',
    priceCredits: 850,
    massKg: 9,
    effects: { delta: { downforceCoefficient: 0.02, dragAreaM2: 0.008 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'street', anchor: 'front_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_front_bumper_street',
  },
  {
    id: 'part_front_bumper_aggressive',
    slot: 'front_bumper',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Aggressive Bumper',
    displayName: 'Aggressive Front Bumper',
    description: 'Canards and a proper opening. Real front-end bite, and real drag with it.',
    priceCredits: 2600,
    massKg: 7.5,
    effects: {
      delta: { downforceCoefficient: 0.07, dragAreaM2: 0.03 },
      // The bigger mouth genuinely feeds the radiator better.
      scale: { engineCooling: 1.08 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'aggressive', anchor: 'front_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_front_bumper_aggressive',
  },
  {
    id: 'part_front_bumper_carbon',
    slot: 'front_bumper',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Carbon Bumper',
    displayName: 'Carbon Front Bumper',
    description: 'Bare weave, four kilos, and it will not survive meeting a bollard.',
    priceCredits: 7200,
    massKg: 4,
    effects: {
      delta: { downforceCoefficient: 0.08, dragAreaM2: 0.028 },
      scale: { engineCooling: 1.08, toughness: 0.9 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    // Bare carbon is not painted, so the car's colour must not be applied to it.
    sprite: { variant: 'carbon', anchor: 'front_bumper', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_front_bumper_carbon',
  },

  // -------------------------------------------------------------------------
  // Rear bumper
  // -------------------------------------------------------------------------
  {
    id: 'part_rear_bumper_stock',
    slot: 'rear_bumper',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Bumper',
    displayName: 'Factory Rear Bumper',
    description: 'Covers the tow eye and the exhaust and asks for nothing.',
    priceCredits: 0,
    massKg: 10,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'rear_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_bumper_stock',
  },
  {
    id: 'part_rear_bumper_street',
    slot: 'rear_bumper',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Street Bumper',
    displayName: 'Street Rear Bumper',
    description: 'Cut for a twin exit. Mostly so the exhaust has somewhere to be seen.',
    priceCredits: 780,
    massKg: 8.2,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'street', anchor: 'rear_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_bumper_street',
  },
  {
    id: 'part_rear_bumper_aggressive',
    slot: 'rear_bumper',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Aggressive Bumper',
    displayName: 'Aggressive Rear Bumper',
    description: 'Cut away underneath so a diffuser has clean air to work with.',
    priceCredits: 2300,
    massKg: 7,
    effects: { delta: { downforceCoefficient: 0.03, dragAreaM2: 0.006 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'aggressive', anchor: 'rear_bumper', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_bumper_aggressive',
  },
  {
    id: 'part_rear_bumper_carbon',
    slot: 'rear_bumper',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Carbon Bumper',
    displayName: 'Carbon Rear Bumper',
    description: 'Three and a half kilos of weave. Everyone will know what it cost.',
    priceCredits: 6400,
    massKg: 3.5,
    effects: {
      delta: { downforceCoefficient: 0.035, dragAreaM2: 0.006 },
      scale: { toughness: 0.92 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'carbon', anchor: 'rear_bumper', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_rear_bumper_carbon',
  },

  // -------------------------------------------------------------------------
  // Side skirts — no factory item; a saloon has sills, not skirts
  // -------------------------------------------------------------------------
  {
    id: 'part_side_skirt_street',
    slot: 'side_skirt',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Street Skirts',
    displayName: 'Street Side Skirts',
    description: 'Makes the car look two inches lower than it is. That is the entire brief.',
    priceCredits: 640,
    massKg: 5.5,
    effects: { delta: { dragAreaM2: -0.004 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'street', anchor: 'side_skirt', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_side_skirt_street',
  },
  {
    id: 'part_side_skirt_aero',
    slot: 'side_skirt',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Aero Skirts',
    displayName: 'Aero Side Skirts',
    description: 'Seals the air under the car. Works properly only when the car is low.',
    priceCredits: 1900,
    massKg: 6.4,
    effects: {
      /*
       * The one shape in the catalogue that makes downforce *and* takes drag away, and it
       * is not a mistake: a skirt works by sealing the air under the car, so it reduces
       * what spills out of the sides at the same time as it loads the floor. Ground effect
       * is genuinely the cheapest downforce there is.
       *
       * What it costs is clearance. A skirt that seals is a skirt that is very close to
       * the road, and the first kerb takes a piece out of it.
       */
      delta: { downforceCoefficient: 0.04, dragAreaM2: -0.008 },
      scale: { toughness: 0.97 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'aero', anchor: 'side_skirt', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_side_skirt_aero',
  },
  {
    id: 'part_side_skirt_race',
    slot: 'side_skirt',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Race Skirts',
    displayName: 'Race Side Skirts',
    description: 'Runs a centimetre off the tarmac. Anything taller than a kerb takes it off.',
    priceCredits: 5200,
    massKg: 4.2,
    effects: {
      delta: { downforceCoefficient: 0.08, dragAreaM2: -0.012 },
      scale: { toughness: 0.95 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'race', anchor: 'side_skirt', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_side_skirt_race',
  },

  // -------------------------------------------------------------------------
  // Hood
  // -------------------------------------------------------------------------
  {
    id: 'part_hood_stock',
    slot: 'hood',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Steel Bonnet',
    displayName: 'Factory Bonnet',
    description: 'Sixteen kilos of pressed steel with sound deadening glued to the back of it.',
    priceCredits: 0,
    massKg: 16,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'hood', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_hood_stock',
  },
  {
    id: 'part_hood_aluminium',
    slot: 'hood',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Aluminium Bonnet',
    displayName: 'Aluminium Bonnet',
    description: 'Six kilos off the highest point of the nose. Dents if you lean on it.',
    priceCredits: 1500,
    massKg: 10,
    effects: {
      scale: { toughness: 0.97 },
      // Lifting mass off the top of the nose genuinely lowers the centre of gravity.
      delta: { centreOfGravityHeightM: -0.006 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'aluminium',
    sprite: { variant: 'aluminium', anchor: 'hood', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_hood_aluminium',
  },
  {
    id: 'part_hood_vented',
    slot: 'hood',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Vented Bonnet',
    displayName: 'Vented Bonnet',
    description: 'Lets the heat out of the bay. Lets the rain in as well, and does not care.',
    priceCredits: 3400,
    massKg: 8.5,
    effects: {
      /*
       * The one bonnet with a mechanical reason to exist. Venting the bay is worth real
       * cooling to a build that is heat-limited, and worth exactly nothing to one that is
       * not — which is what makes it a decision rather than a step on a ladder.
       */
      scale: { engineCooling: 1.15, toughness: 0.95 },
      delta: { centreOfGravityHeightM: -0.009, dragAreaM2: 0.004 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'aluminium',
    sprite: { variant: 'vented', anchor: 'hood', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_hood_vented',
  },
  {
    id: 'part_hood_carbon',
    slot: 'hood',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Carbon Bonnet',
    displayName: 'Carbon Bonnet',
    description: 'Ten kilos off the nose, and it shatters rather than folds.',
    priceCredits: 8800,
    massKg: 6,
    effects: {
      scale: { engineCooling: 1.15, toughness: 0.86 },
      delta: { centreOfGravityHeightM: -0.012, dragAreaM2: 0.004 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'carbon', anchor: 'hood', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_hood_carbon',
  },

  // -------------------------------------------------------------------------
  // Roof
  // -------------------------------------------------------------------------
  {
    id: 'part_roof_stock',
    slot: 'roof',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Steel Roof',
    displayName: 'Factory Roof',
    description: 'The highest mass on the car, and the one nobody thinks about.',
    priceCredits: 0,
    massKg: 22,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'roof', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_roof_stock',
  },
  {
    id: 'part_roof_aluminium',
    slot: 'roof',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Aluminium Roof',
    displayName: 'Aluminium Roof',
    description: 'Eight kilos taken from the worst possible place to carry them.',
    priceCredits: 2800,
    massKg: 14,
    effects: {
      scale: { toughness: 0.95 },
      delta: { centreOfGravityHeightM: -0.014 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'aluminium',
    sprite: { variant: 'aluminium', anchor: 'roof', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_roof_aluminium',
  },
  {
    id: 'part_roof_carbon',
    slot: 'roof',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Carbon Roof',
    displayName: 'Carbon Roof',
    description: 'The single most effective kilogram-for-kilogram change on the whole car.',
    priceCredits: 11000,
    massKg: 7,
    effects: {
      scale: { toughness: 0.84 },
      delta: { centreOfGravityHeightM: -0.026 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'carbon', anchor: 'roof', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_roof_carbon',
  },

  /*
   * ---------------------------------------------------------------------------
   * The Seiran's own cut
   *
   * Three of these slots existed already and had no factory item, because the first
   * car's sill, lip and valance were drawn into its body sprite. They are panels now:
   * the body is cut along the lines on `docs/references/touya_seiran_splitted.jpg`,
   * and every pixel of the car belongs to exactly one part. A slot that draws nothing
   * would be a hole in the car.
   * ---------------------------------------------------------------------------
   */
  {
    id: 'part_widebody_stock',
    slot: 'widebody',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Flank',
    displayName: 'Factory Widebody',
    description: 'Front wing, rear quarter and both arch lips. One pressing, as it left the press.',
    priceCredits: 0,
    massKg: 17,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'widebody', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_widebody_stock',
  },
  {
    id: 'part_grille_stock',
    slot: 'grille',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Intake',
    displayName: 'Factory Grille',
    description: 'Black plastic slats. Enough air for the engine that came with the car.',
    priceCredits: 0,
    massKg: 2,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'plastic',
    sprite: { variant: 'stock', anchor: 'grille', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_grille_stock',
  },
  {
    id: 'part_pillar_stock',
    slot: 'pillar',
    category: 'cosmetic',
    tier: 1,
    labels: ['S'],
    identity: 'Gloss Black',
    displayName: 'Factory Pillars',
    description: 'The uprights and the window frames. Black on every car, whatever colour the car is.',
    priceCredits: 0,
    massKg: 3,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'plastic',
    sprite: { variant: 'stock', anchor: 'pillar', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_pillar_stock',
  },
  {
    id: 'part_side_skirt_stock',
    slot: 'side_skirt',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Sill',
    displayName: 'Factory Side Skirts',
    description: 'The sill the doors shut onto. Structural, and the first thing a kerb finds.',
    priceCredits: 0,
    massKg: 8,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'side_skirt', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_side_skirt_stock',
  },

  // -------------------------------------------------------------------------
  // Fenders
  // -------------------------------------------------------------------------
  {
    id: 'part_fender_stock',
    slot: 'fender',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Arches',
    displayName: 'Factory Fenders',
    description: 'Exactly wide enough for the wheels that came with the car.',
    priceCredits: 0,
    massKg: 9,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'fender', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_fender_stock',
  },
  {
    id: 'part_fender_flared',
    slot: 'fender',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Flared Arches',
    displayName: 'Flared Fenders',
    description: 'Rolled and pulled. Room for a wider tyre without a bodyshop bill.',
    priceCredits: 1100,
    massKg: 7.5,
    effects: { scale: { tyreGrip: 1.02 }, delta: { dragAreaM2: 0.006 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'flared', anchor: 'fender', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_fender_flared',
  },
  {
    id: 'part_fender_widebody',
    slot: 'fender',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Widebody Arches',
    displayName: 'Widebody Fenders',
    description: 'Six centimetres a side of track width. It is a different car afterwards.',
    priceCredits: 7600,
    massKg: 11,
    effects: {
      /*
       * Track width is the one thing a side view genuinely cannot show, so the payoff has
       * to be felt rather than seen: five percent more grip from a much wider contact
       * patch, bought with the drag of standing the arches out into clean air.
       */
      scale: { tyreGrip: 1.05 },
      delta: { dragAreaM2: 0.026 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'widebody', anchor: 'fender', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_fender_widebody',
  },

  // -------------------------------------------------------------------------
  // Doors
  // -------------------------------------------------------------------------
  {
    id: 'part_door_stock',
    slot: 'door',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Doors',
    displayName: 'Factory Doors',
    description: 'Side impact bars, window motors, speakers and forty kilos of it.',
    priceCredits: 0,
    massKg: 40,
    effects: {},
    compatibility: SEDAN_ONLY,
    panelMaterial: 'steel',
    sprite: { variant: 'stock', anchor: 'door', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_door_stock',
  },
  {
    id: 'part_door_lightweight',
    slot: 'door',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Lightweight Doors',
    displayName: 'Lightweight Doors',
    description: 'Everything electric taken out and a pull strap where the handle was.',
    priceCredits: 4400,
    massKg: 22,
    effects: { scale: { toughness: 0.9 }, delta: { centreOfGravityHeightM: -0.008 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'aluminium',
    sprite: { variant: 'lightweight', anchor: 'door', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_door_lightweight',
  },
  {
    id: 'part_door_carbon',
    slot: 'door',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Carbon Doors',
    displayName: 'Carbon Doors',
    description: 'Twenty-eight kilos gone, and no side impact protection whatsoever.',
    priceCredits: 15000,
    massKg: 12,
    effects: {
      /*
       * The lowest toughness of any single panel. Doors are what stands between a side
       * impact and the driver, and a competition build that has thrown them away should
       * be genuinely frightened of the demolition arena (§14.3).
       */
      scale: { toughness: 0.72 },
      delta: { centreOfGravityHeightM: -0.014 },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'carbon', anchor: 'door', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_door_carbon',
  },

  // -------------------------------------------------------------------------
  // Body kits
  // -------------------------------------------------------------------------
  {
    id: 'part_body_kit_street',
    slot: 'body_kit',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Street Kit',
    displayName: 'Street Body Kit',
    description: 'A matched set of extensions. Changes the whole shape for one price.',
    priceCredits: 5400,
    massKg: 18,
    effects: { delta: { downforceCoefficient: 0.05, dragAreaM2: 0.012 } },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'fiberglass',
    sprite: { variant: 'street', anchor: 'body_kit', tintable: true, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_body_kit_street',
  },
  {
    id: 'part_body_kit_race',
    slot: 'body_kit',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Race Kit',
    displayName: 'Race Body Kit',
    description: 'Homologation bodywork. Enormous downforce and it looks ridiculous parked.',
    priceCredits: 18000,
    massKg: 14,
    effects: {
      delta: { downforceCoefficient: 0.16, dragAreaM2: 0.055 },
      setupLimits: { aeroBalance: { min: 0.3, max: 0.7 } },
    },
    compatibility: SEDAN_ONLY,
    panelMaterial: 'carbon_fiber',
    sprite: { variant: 'race', anchor: 'body_kit', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_body_kit_race',
  },
]);
