/**
 * Everything you sit in, look through, or bolt on afterwards
 * (Vehicle Feature Design §13, §17, §18).
 *
 * Eight slots that are mostly about how the car reads rather than how it drives, with
 * two exceptions that matter a great deal: seats and the interior, which are where the
 * cheapest real weight in the game lives. Grouped because they are all the same kind of
 * decision — a small, cheap change with a clear consequence — rather than because they
 * do the same thing.
 *
 * ## Where the weight actually is
 *
 * A full interior is 46 kg and it is all above the sill line. Stripping it is the
 * single largest change a player can make for under a thousand credits, and it costs
 * them their passengers — which in a game with a passenger system (SRS §10.4) is a real
 * social price, not a stat. That is the trade the module is built around.
 *
 * ## The lights are emissive
 *
 * Headlights and tail lights draw additively and are exempt from the world's ambient
 * darkening, because a lamp multiplied by the night it is pushing back is dimmest at
 * midnight. That is declared on the part, so nothing downstream has to keep a list of
 * which sprites are allowed to glow.
 */

import type { PartDefinition } from '@carstasy/shared-types';

const SEDAN_ONLY = Object.freeze({ sizeClasses: ['sedan'] as const });

export const TRIM_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Mirrors
  // -------------------------------------------------------------------------
  {
    id: 'part_mirror_stock',
    slot: 'mirror',
    category: 'cosmetic',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Mirrors',
    displayName: 'Factory Mirrors',
    description: 'Heated, folding, and shaped so the wind does not whistle past them.',
    priceCredits: 0,
    massKg: 2.4,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'stock', anchor: 'mirror', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_mirror_stock',
  },
  {
    id: 'part_mirror_slim',
    slot: 'mirror',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Slim Mirrors',
    displayName: 'Slim Mirrors',
    description: 'Half the size and none of the electrics. Almost entirely a look.',
    priceCredits: 260,
    massKg: 1.2,
    effects: { delta: { dragAreaM2: -0.002 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'slim', anchor: 'mirror', tintable: true, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_mirror_slim',
  },
  {
    id: 'part_mirror_carbon_race',
    slot: 'mirror',
    category: 'cosmetic',
    /*
     * T2, not T3, and the catalogue test is what settled it. Tier is significance (§6),
     * and a pair of mirrors that saves a kilogram and six thousandths of a square metre is
     * not a Sport-tier component however much carbon it is made of. Calling it T3 would
     * have put it under the rule that a T3 must cost something — and the honest answer is
     * that it costs nothing, because it barely does anything.
     */
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Race Mirrors',
    displayName: 'Carbon Race Mirrors',
    description: 'Teardrop stalks in bare weave. The gain is a rounding error and you want them.',
    priceCredits: 940,
    massKg: 0.8,
    effects: { delta: { dragAreaM2: -0.004 } },
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'carbon_race', anchor: 'mirror', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_mirror_carbon_race',
  },

  // -------------------------------------------------------------------------
  // Seats
  // -------------------------------------------------------------------------
  {
    id: 'part_seat_stock',
    slot: 'seat',
    category: 'hybrid',
    tier: 1,
    labels: ['I'],
    identity: 'Factory Seats',
    displayName: 'Factory Seats',
    description: 'Motors, heaters, lumbar adjustment and twenty-two kilograms of it.',
    priceCredits: 0,
    massKg: 22,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_seat_stock',
  },
  {
    id: 'part_seat_sport',
    slot: 'seat',
    category: 'hybrid',
    tier: 2,
    labels: ['I'],
    identity: 'Sport Seats',
    displayName: 'Sport Seats',
    description: 'Manual, bolstered and seven kilos lighter. Still a seat you can live with.',
    priceCredits: 1200,
    massKg: 15,
    effects: { delta: { centreOfGravityHeightM: -0.005 } },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_seat_sport',
  },
  {
    id: 'part_seat_bucket',
    slot: 'seat',
    category: 'hybrid',
    tier: 3,
    labels: ['I'],
    identity: 'Bucket Seats',
    displayName: 'Bucket Seats',
    description: 'Fixed back, fixed rails. Fourteen kilos gone and getting in is a manoeuvre.',
    priceCredits: 2900,
    massKg: 8,
    effects: {
      /*
       * Fourteen kilograms out of the cabin, and §37's consequence with it: a fixed-back
       * shell has none of the side-impact structure a factory seat is built around, so the
       * occupant takes more of what the car does not absorb. Every lightweight part in this
       * catalogue pays that, and a seat is where it is most literally true.
       */
      scale: { toughness: 0.98 },
      delta: { centreOfGravityHeightM: -0.011 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_seat_bucket',
  },
  {
    id: 'part_seat_carbon_bucket',
    slot: 'seat',
    category: 'hybrid',
    tier: 4,
    labels: ['I'],
    identity: 'Carbon Buckets',
    displayName: 'Carbon Bucket Seats',
    description: 'Six kilos for the pair, and every bump in the road arrives undiluted.',
    priceCredits: 8400,
    massKg: 6,
    effects: {
      // The same trade as the bucket, further along it: six kilograms, and a shell that
      // shatters rather than folds.
      scale: { toughness: 0.95 },
      delta: { centreOfGravityHeightM: -0.014 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_seat_carbon_bucket',
  },

  // -------------------------------------------------------------------------
  // Windows
  // -------------------------------------------------------------------------
  {
    id: 'part_window_stock',
    slot: 'window',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Laminated Glass',
    displayName: 'Factory Glass',
    description: 'Laminated, tough and heavy, exactly where you least want the weight.',
    priceCredits: 0,
    massKg: 26,
    effects: {},
    compatibility: SEDAN_ONLY,
    /*
     * The one layer with a tint channel of its own. Glass is a second material with two
     * dials — a film colour and a darkness — and a player sets them independently of the
     * body colour, so it cannot be expressed as `tintable: true`. The sprite is drawn
     * neutral and the stock tint is a neutral grey; the opacity is what makes the cabin
     * behind it show through.
     *
     * 0.4 since the glass became genuinely see-through (the backdrop is cut away behind
     * it): at the old 0.59 a sheet of grey hid the driver, which was fine while there was
     * only a black cabin to hide. The films keep their 0.72 to 0.93 — they are privacy
     * glass, and hiding who is inside is what they are for.
     */
    sprite: {
      variant: 'stock',
      anchor: 'window',
      tintable: false,
      tintChannel: 'glass',
      tintPaletteId: 'glazing_film_00',
      opacity: 0.4,
      emissive: false,
      coversStock: true,
    },
    audio: null,
    iconAssetId: 'ui_part_window_stock',
  },
  {
    id: 'part_window_tinted',
    slot: 'window',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Tinted Glass',
    displayName: 'Tinted Windows',
    description: 'A film, and a much darker cabin. Purely how the car looks from outside.',
    priceCredits: 340,
    massKg: 26.4,
    effects: {},
    compatibility: SEDAN_ONLY,
    /*
     * The same sheet, a darker film and less of it let through. A tinted window is not a
     * second drawing of the glass; it is two numbers.
     */
    sprite: {
      variant: 'stock',
      anchor: 'window',
      tintable: false,
      tintChannel: 'glass',
      tintPaletteId: 'glazing_film_01',
      opacity: 0.82,
      emissive: false,
      coversStock: true,
    },
    audio: null,
    iconAssetId: 'ui_part_window_tinted',
  },
  {
    id: 'part_window_polycarbonate',
    slot: 'window',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Polycarbonate',
    displayName: 'Polycarbonate Windows',
    description: 'Eighteen kilos out of the top half of the car. Scratches if you look at it.',
    priceCredits: 3600,
    massKg: 8,
    effects: {
      scale: { toughness: 0.96 },
      delta: { centreOfGravityHeightM: -0.017 },
    },
    compatibility: SEDAN_ONLY,
    /*
     * Lighter, thinner and slightly hazier than glass: the sheet reads a touch paler and
     * lets a little more of the cabin through. Same artwork, different two numbers.
     */
    sprite: {
      variant: 'stock',
      anchor: 'window',
      tintable: false,
      tintChannel: 'glass',
      tintPaletteId: 'glazing_film_00',
      opacity: 0.5,
      emissive: false,
      coversStock: true,
    },
    audio: null,
    iconAssetId: 'ui_part_window_polycarbonate',
  },

  // -------------------------------------------------------------------------
  // Headlights
  // -------------------------------------------------------------------------
  {
    id: 'part_headlight_stock',
    slot: 'headlight',
    category: 'cosmetic',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Halogen Headlights',
    displayName: 'Factory Headlights',
    description: 'Warm, yellow and not especially bright. It is a 2019 family saloon.',
    priceCredits: 0,
    massKg: 4.2,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'stock', anchor: 'headlight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_headlight_stock',
  },
  {
    id: 'part_headlight_led',
    slot: 'headlight',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'LED Headlights',
    displayName: 'LED Headlights',
    description: 'Cold white and unmistakable at night. Everyone knows you changed them.',
    priceCredits: 700,
    massKg: 3.4,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'led', anchor: 'headlight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_headlight_led',
  },
  {
    id: 'part_headlight_projector',
    slot: 'headlight',
    category: 'cosmetic',
    // T2 for the same reason the race mirrors are: tier is significance, and swapping a
    // lamp for a better-looking lamp is not a Sport-tier modification.
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Projector Headlights',
    displayName: 'Projector Headlights',
    description: 'A hard, flat cut-off and a much longer throw down the street.',
    priceCredits: 1900,
    massKg: 3.8,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'projector', anchor: 'headlight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_headlight_projector',
  },

  // -------------------------------------------------------------------------
  // Tail lights
  // -------------------------------------------------------------------------
  {
    id: 'part_taillight_stock',
    slot: 'taillight',
    category: 'cosmetic',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Factory Tail Lights',
    displayName: 'Factory Tail Lights',
    description: 'Red, wide and legible from a long way back, which is the whole job.',
    priceCredits: 0,
    massKg: 3.1,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'stock', anchor: 'taillight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_taillight_stock',
  },
  {
    id: 'part_taillight_led',
    slot: 'taillight',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'LED Tail Lights',
    displayName: 'LED Tail Lights',
    description: 'Lights the instant the pedal moves. Slightly less time for the car behind to think.',
    priceCredits: 620,
    massKg: 2.6,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'led', anchor: 'taillight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_taillight_led',
  },
  {
    id: 'part_taillight_smoked',
    slot: 'taillight',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Smoked Tail Lights',
    displayName: 'Smoked Tail Lights',
    description: 'Dark until they are lit. Looks superb and is genuinely harder to see.',
    priceCredits: 880,
    massKg: 2.8,
    effects: {},
    compatibility: SEDAN_ONLY,
    sprite: { variant: 'smoked', anchor: 'taillight', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_taillight_smoked',
  },

  // -------------------------------------------------------------------------
  // Brake calipers — no factory item; the standard ones are inside the rim
  // -------------------------------------------------------------------------
  {
    id: 'part_brake_caliper_red',
    slot: 'brake_caliper',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Red Calipers',
    displayName: 'Red Calipers',
    description: 'Two pixels of colour through the spokes, and everybody notices them.',
    priceCredits: 180,
    massKg: 0.4,
    effects: {},
    compatibility: {},
    sprite: { variant: 'red', anchor: 'brake_caliper', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_brake_caliper_red',
  },
  {
    id: 'part_brake_caliper_gold',
    slot: 'brake_caliper',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Gold Calipers',
    displayName: 'Gold Calipers',
    description: 'The rally colour. Works far better behind a dark wheel than a light one.',
    priceCredits: 180,
    massKg: 0.4,
    effects: {},
    compatibility: {},
    sprite: { variant: 'gold', anchor: 'brake_caliper', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_brake_caliper_gold',
  },
  {
    id: 'part_brake_caliper_blue',
    slot: 'brake_caliper',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Blue Calipers',
    displayName: 'Blue Calipers',
    description: 'Cool against a warm paint. The safest of the four and nobody minds.',
    priceCredits: 180,
    massKg: 0.4,
    effects: {},
    compatibility: {},
    sprite: { variant: 'blue', anchor: 'brake_caliper', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_brake_caliper_blue',
  },
  {
    id: 'part_brake_caliper_black',
    slot: 'brake_caliper',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Black Calipers',
    displayName: 'Black Calipers',
    description: 'Disappears into the wheel. For people who would rather you looked elsewhere.',
    priceCredits: 180,
    massKg: 0.4,
    effects: {},
    compatibility: {},
    sprite: { variant: 'black', anchor: 'brake_caliper', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_brake_caliper_black',
  },

  // -------------------------------------------------------------------------
  // Accessories — no factory item
  // -------------------------------------------------------------------------
  {
    id: 'part_accessory_tow_hook',
    slot: 'accessory',
    category: 'cosmetic',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Tow Hook',
    displayName: 'Tow Hook',
    description: 'A loop of anodised aluminium bolted through the bumper. Purely a statement.',
    priceCredits: 150,
    massKg: 0.9,
    effects: {},
    compatibility: {},
    sprite: { variant: 'tow_hook', anchor: 'accessory', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_accessory_tow_hook',
  },
  {
    id: 'part_accessory_bumper_guard',
    slot: 'accessory',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Bumper Guard',
    displayName: 'Front Bumper Guard',
    description: 'Steel tube across the nose. Ugly, heavy, and it will still be there afterwards.',
    priceCredits: 620,
    massKg: 12,
    effects: { scale: { toughness: 1.14 }, delta: { dragAreaM2: 0.02 } },
    compatibility: {},
    sprite: { variant: 'bumper_guard', anchor: 'accessory', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_accessory_bumper_guard',
  },
  {
    id: 'part_accessory_roof_rack',
    slot: 'accessory',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Roof Rack',
    displayName: 'Roof Rack',
    description: 'Carries anything and ruins the aerodynamics doing it. Worth it for the look.',
    priceCredits: 380,
    massKg: 8,
    effects: {
      // Weight at the highest point of the car, plus a wall of drag. Both real.
      delta: { dragAreaM2: 0.055, centreOfGravityHeightM: 0.012 },
    },
    compatibility: {},
    sprite: { variant: 'roof_rack', anchor: 'accessory', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_accessory_roof_rack',
  },
  {
    id: 'part_accessory_roll_cage',
    slot: 'accessory',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Roll Cage',
    displayName: 'Bolt-In Roll Cage',
    description: 'Ties the shell together and takes the back seats out. Nobody rides with you now.',
    priceCredits: 4200,
    massKg: 32,
    effects: {
      scale: { toughness: 1.55, tyreGrip: 1.03 },
      /*
       * The cage occupies the rear bench. A player who fits one for the toughness has
       * given up carrying passengers to do it, which in a game with a passenger system is
       * a social cost as well as a mechanical one (SRS §10.4).
       */
      delta: { passengerSeats: -2, centreOfGravityHeightM: 0.004 },
    },
    compatibility: {},
    sprite: { variant: 'roll_cage', anchor: 'accessory', tintable: false, emissive: false, coversStock: false },
    audio: null,
    iconAssetId: 'ui_part_accessory_roll_cage',
  },

  // -------------------------------------------------------------------------
  // Interior
  // -------------------------------------------------------------------------
  {
    id: 'part_interior_gutting_stock',
    slot: 'interior_gutting',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Full Interior',
    displayName: 'Full Interior',
    description: 'Carpet, trim, insulation, air conditioning. Forty-six kilos of being comfortable.',
    priceCredits: 0,
    massKg: 46,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_interior_gutting_stock',
  },
  {
    id: 'part_interior_gutting_partial',
    slot: 'interior_gutting',
    category: 'performance',
    tier: 2,
    labels: ['I', 'A'],
    identity: 'Partial Strip',
    displayName: 'Partially Stripped Interior',
    description: 'Rear seats and boot trim gone. Twenty-two kilos, and it is noisier in there.',
    priceCredits: 400,
    massKg: 24,
    effects: {
      delta: { passengerSeats: -2, centreOfGravityHeightM: -0.006 },
    },
    compatibility: {},
    sprite: null,
    audio: {
      /*
       * What you actually hear in a stripped car is the suspension and the road, because
       * the insulation that used to stand between you and them is in a skip. Speaking
       * through the suspension family rather than inventing a "cabin" one keeps the
       * mixing honest — there is no new sound here, only less of something in the way.
       */
      family: 'suspension',
      profile: 'partial_strip',
      gain: 1.35,
      pitchScale: 1,
      brightnessHz: 5200,
    },
    iconAssetId: 'ui_part_interior_gutting_partial',
  },
  {
    id: 'part_interior_gutting_stripped',
    slot: 'interior_gutting',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Stripped',
    displayName: 'Stripped Interior',
    description: 'Bare metal, one seat and a fire extinguisher. Thirty-eight kilos and deafening.',
    priceCredits: 1400,
    massKg: 8,
    effects: {
      delta: { passengerSeats: -3, centreOfGravityHeightM: -0.013 },
    },
    compatibility: {},
    sprite: null,
    audio: {
      family: 'suspension',
      profile: 'stripped',
      gain: 1.9,
      pitchScale: 1.04,
      brightnessHz: 7200,
    },
    iconAssetId: 'ui_part_interior_gutting_stripped',
  },
]);
