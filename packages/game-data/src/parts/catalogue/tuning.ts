/**
 * The tune, what feeds it, and what survives it.
 *
 * Four slots that never appear on a photograph of a car and decide most of what it can
 * do. Grouped because they are one argument: the ECU asks the engine for more, the fuel
 * system decides whether there is anything to give, the internals decide whether the
 * engine lives through it, and nitrous is the same argument compressed into six seconds.
 *
 * ## The trade-off axis
 *
 * Every part here is a *permission* rather than a gain. A T5 fuel system on a stock
 * engine does nothing at all — it is not a slow upgrade, it is no upgrade — and that is
 * deliberate: these are the slots that make a big-power build a project instead of a
 * purchase. What the tunes take in exchange is margin. A sport tune runs the engine
 * closer to its limits, so it makes less of what heat and fuel there was to spare; a
 * competition tune has none left at all.
 *
 * ## Why they cost efficiency
 *
 * A tune that only raised power would be free, and §7A forbids free. The honest cost is
 * the one real tuners pay: a richer, more advanced map makes more power *and* wastes
 * more of every litre making it, everywhere in the rev range, including the motorway
 * cruise where nobody wanted the power. That is a real reason to leave a road car on a
 * street tune, which is exactly the decision the tier system exists to create.
 *
 * ## Nitrous is the odd one
 *
 * It is the only part in the catalogue whose benefit runs out. Everything else here is
 * bought once and owned; a bottle is a decision made at speed about whether the next
 * four seconds are the right four seconds. It replaces the whole `NitrousSpec` because
 * a bottle *is* the system, and the sim knows nothing about it beyond that spec.
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const TUNING_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // ECU / tune
  // -------------------------------------------------------------------------
  {
    id: 'part_ecu_stock',
    slot: 'ecu',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Factory Map',
    displayName: 'Factory ECU',
    description: 'Conservative, quiet and it will still be running in ten years.',
    priceCredits: 0,
    massKg: 1.4,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_ecu_stock',
  },
  {
    id: 'part_ecu_street_tune',
    slot: 'ecu',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Street Tune',
    displayName: 'Street Tune',
    description: 'Takes back the timing the factory left on the table. Nothing else changes.',
    priceCredits: 900,
    massKg: 1.4,
    /*
     * The one part in this module with no downside, and that is the point of a T2: the
     * factory map is genuinely conservative for emissions and for fuel nobody can
     * guarantee, and recovering that costs the engine nothing it was using.
     */
    effects: { scale: { engineTorque: 1.04, throttleResponseTime: 0.94 }, removeSpeedLimiter: true },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_ecu_street_tune',
  },
  {
    id: 'part_ecu_sport_tune',
    slot: 'ecu',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Sport Tune',
    displayName: 'Sport Tune',
    description: 'Four hundred more revs and a sharper pedal, bought with fuel and heat.',
    priceCredits: 3200,
    massKg: 1.4,
    effects: {
      scale: {
        engineTorque: 1.06,
        throttleResponseTime: 0.86,
        // Running closer to the edge everywhere, including at a cruise nobody tuned for.
        efficiency: 0.95,
        engineCooling: 0.97,
      },
      delta: { redlineRpm: 400, maxRpm: 400, boostBar: 0.12 },
      removeSpeedLimiter: true,
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], requires: [{ slot: 'fuel_system', minTier: 2 }] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_ecu_sport_tune',
  },
  {
    id: 'part_ecu_race_tune',
    slot: 'ecu',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Race Tune',
    displayName: 'Race Tune',
    description: 'Written for a full tank of race fuel and a cold day. Drinks accordingly.',
    priceCredits: 11000,
    massKg: 1.6,
    effects: {
      scale: {
        engineTorque: 1.1,
        throttleResponseTime: 0.78,
        efficiency: 0.87,
        engineCooling: 0.94,
        idleDraw: 1.25,
      },
      delta: { redlineRpm: 700, maxRpm: 700, boostBar: 0.3, idleRpm: 120 },
      removeSpeedLimiter: true,
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      requires: [
        { slot: 'fuel_system', minTier: 3 },
        { slot: 'engine_internals', minTier: 3 },
      ],
    },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_ecu_race_tune',
  },
  {
    id: 'part_ecu_aggressive_tune',
    slot: 'ecu',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Aggressive Tune',
    displayName: 'Aggressive Tune',
    description: 'Everything the engine has, and none of the margin it had left.',
    priceCredits: 34000,
    massKg: 1.6,
    effects: {
      scale: {
        engineTorque: 1.16,
        throttleResponseTime: 0.7,
        efficiency: 0.76,
        engineCooling: 0.88,
        idleDraw: 1.5,
        /*
         * A map this aggressive lands the revs somewhere different every time — hot,
         * cold, half a tank, full. Narrowing the perfect-shift window is the honest
         * consequence, and it is the sharpest anti-meta edge in the catalogue: the
         * fastest engine in the game is also the hardest to shift well, so a player who
         * has learned the car can genuinely be quicker one tier down.
         */
        shiftWindow: 0.82,
      },
      delta: { redlineRpm: 1000, maxRpm: 1100, boostBar: 0.55, idleRpm: 260 },
      removeSpeedLimiter: true,
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      requires: [
        { slot: 'fuel_system', minTier: 4 },
        { slot: 'engine_internals', minTier: 4 },
      ],
    },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_ecu_aggressive_tune',
  },

  // -------------------------------------------------------------------------
  // Fuel system
  // -------------------------------------------------------------------------
  {
    id: 'part_fuel_system_stock',
    slot: 'fuel_system',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Factory Fuel System',
    displayName: 'Factory Fuel System',
    description: 'Pump, lines and injectors sized for exactly the engine they came with.',
    priceCredits: 0,
    massKg: 8.2,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_fuel_system_stock',
  },
  {
    id: 'part_fuel_system_uprated_pump',
    slot: 'fuel_system',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Uprated Pump',
    displayName: 'Uprated Fuel Pump',
    description: 'Headroom for a tune. On a stock engine it is a heavier pump and nothing else.',
    priceCredits: 620,
    massKg: 9,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_fuel_system_uprated_pump',
  },
  {
    id: 'part_fuel_system_sport_injectors',
    slot: 'fuel_system',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Sport Injectors',
    displayName: 'Sport Injectors',
    description: 'Enough delivery for real boost, and slightly clumsy at a light-throttle cruise.',
    priceCredits: 2400,
    massKg: 9.4,
    /*
     * A larger injector is worse at small quantities — the thing it is bad at is exactly
     * the thing a road car does most of the time. Small, real, and a genuine argument for
     * leaving a street car alone.
     */
    effects: { scale: { efficiency: 0.97 } },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_fuel_system_sport_injectors',
  },
  {
    id: 'part_fuel_system_race',
    slot: 'fuel_system',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Race Fuel System',
    displayName: 'Race Fuel System',
    description: 'Surge tank, twin pumps, no manners at all below a quarter throttle.',
    priceCredits: 9800,
    massKg: 13.5,
    effects: { scale: { efficiency: 0.93, idleDraw: 1.2 } },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_fuel_system_race',
  },
  {
    id: 'part_fuel_system_competition',
    slot: 'fuel_system',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Competition Fuel System',
    displayName: 'Competition Fuel System',
    description: 'Feeds anything you can build. Empties a tank doing it.',
    priceCredits: 28000,
    massKg: 15.8,
    effects: { scale: { efficiency: 0.88, idleDraw: 1.35 } },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_fuel_system_competition',
  },

  // -------------------------------------------------------------------------
  // Engine internals
  // -------------------------------------------------------------------------
  {
    id: 'part_engine_internals_stock',
    slot: 'engine_internals',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Cast Internals',
    displayName: 'Factory Internals',
    description: 'Cast pistons and a cast crank. Quiet, cheap, and not interested in boost.',
    priceCredits: 0,
    massKg: 26,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_engine_internals_stock',
  },
  {
    id: 'part_engine_internals_uprated',
    slot: 'engine_internals',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Uprated Internals',
    displayName: 'Uprated Internals',
    description: 'Better bearings and better bolts. Buys reliability, not revs.',
    priceCredits: 1900,
    massKg: 26.5,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_engine_internals_uprated',
  },
  {
    id: 'part_engine_internals_forged',
    slot: 'engine_internals',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Forged Internals',
    displayName: 'Forged Internals',
    description: 'Survives boost. Heavier reciprocating mass, so it revs a little lazily.',
    priceCredits: 6400,
    massKg: 29,
    effects: {
      /*
       * The classic forged-piston trade, and the reason a forged bottom end is not simply
       * an upgrade: forgings are stronger and heavier, so the engine takes fractionally
       * longer to pick up and is fractionally harder to stall. On a naturally aspirated
       * street car that is a straight loss.
       */
      scale: { engineInertia: 1.12 },
      delta: { redlineRpm: 200, maxRpm: 300 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_engine_internals_forged',
  },
  {
    id: 'part_engine_internals_race_forged',
    slot: 'engine_internals',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Race Forged Internals',
    displayName: 'Race Forged Internals',
    description: 'Light and strong at once. Hates being lugged about below two thousand.',
    priceCredits: 17500,
    massKg: 24,
    effects: {
      // Lighter than stock this time — the money buys back the mass the T3 spent.
      scale: { engineInertia: 0.86, engineBraking: 1.1, idleDraw: 1.18 },
      /*
       * And here is what it costs, which the description has always claimed and the
       * numbers did not: race clearances are slack when cold and the bottom end will not
       * tolerate being lugged, so it has to idle 180 rpm higher and drinks accordingly at
       * every set of traffic lights. A part with nothing but gains is the "best build"
       * §7A forbids, and this one was exactly that until the catalogue test said so.
       */
      delta: { redlineRpm: 700, maxRpm: 800, idleRpm: 180 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_engine_internals_race_forged',
  },
  {
    id: 'part_engine_internals_billet',
    slot: 'engine_internals',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Billet Internals',
    displayName: 'Billet Internals',
    description: 'Machined from solid. Revs like nothing else and idles like a race car.',
    priceCredits: 52000,
    massKg: 21.5,
    effects: {
      scale: { engineInertia: 0.68, engineBraking: 1.22 },
      /*
       * An engine this light on its feet has almost nothing to carry it through a clumsy
       * launch — the flywheel effect that forgives a badly-timed clutch is precisely the
       * mass that has just been machined away. Raising the idle is the workaround a real
       * build uses, and it costs fuel every second the car is stationary.
       */
      delta: { redlineRpm: 1200, maxRpm: 1400, idleRpm: 320 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_engine_internals_billet',
  },

  // -------------------------------------------------------------------------
  // Nitrous
  // -------------------------------------------------------------------------
  {
    id: 'part_nitrous_small',
    slot: 'nitrous',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Wet Shot',
    displayName: 'Small Nitrous System',
    description: 'Six seconds of somebody else pushing. Refill it at any shop.',
    priceCredits: 2600,
    massKg: 9,
    effects: {
      replace: {
        nitrous: {
          durationSeconds: 6,
          torqueGainNm: 90,
          heatKw: 22,
          minRpm: 2800,
          extraDrawMjPerSecond: 0.09,
        },
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'nitrous', profile: 'wet_shot', gain: 0.8, pitchScale: 1, brightnessHz: 9000 },
    iconAssetId: 'ui_part_nitrous_small',
  },
  {
    id: 'part_nitrous_large',
    slot: 'nitrous',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: 'Direct Port',
    displayName: 'Large Nitrous System',
    description: 'Ten seconds, and enough heat that the next lap is slower than the last.',
    priceCredits: 7400,
    massKg: 14,
    effects: {
      replace: {
        nitrous: {
          durationSeconds: 10,
          torqueGainNm: 160,
          heatKw: 46,
          minRpm: 3200,
          extraDrawMjPerSecond: 0.16,
        },
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      requires: [{ slot: 'engine_internals', minTier: 3 }],
    },
    sprite: null,
    audio: { family: 'nitrous', profile: 'direct_port', gain: 1, pitchScale: 0.96, brightnessHz: 9000 },
    iconAssetId: 'ui_part_nitrous_large',
  },
  {
    id: 'part_nitrous_race',
    slot: 'nitrous',
    category: 'performance',
    tier: 5,
    labels: ['I', 'A'],
    identity: 'Competition Shot',
    displayName: 'Competition Nitrous System',
    description: 'Fourteen seconds you will spend in about four. Bring a spare engine.',
    priceCredits: 21000,
    massKg: 18,
    effects: {
      replace: {
        nitrous: {
          durationSeconds: 14,
          torqueGainNm: 240,
          heatKw: 78,
          /*
           * The highest arming speed in the catalogue. A shot this size below three and a
           * half thousand is not acceleration, it is a connecting rod through the block —
           * so the system simply refuses, and the refusal is the safety rail that lets the
           * number be this large at all.
           */
          minRpm: 3600,
          extraDrawMjPerSecond: 0.24,
        },
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      requires: [
        { slot: 'engine_internals', minTier: 4 },
        { slot: 'fuel_system', minTier: 4 },
      ],
    },
    sprite: null,
    audio: { family: 'nitrous', profile: 'competition', gain: 1.2, pitchScale: 0.92, brightnessHz: 9000 },
    iconAssetId: 'ui_part_nitrous_race',
  },
]);
