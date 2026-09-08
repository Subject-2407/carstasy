/**
 * Suspension, brakes, tyres and wheels (Vehicle Feature Design §15, §16, §34).
 *
 * The four slots between the chassis and the road. Grouped because they are the only
 * parts whose value depends on *where you are driving*: a set of slicks is the best and
 * the worst tyre in the catalogue depending on whether it has rained, and a coilover
 * that transforms a smooth boulevard skates across a broken one.
 *
 * ## The trade-off axis
 *
 * Specialisation. Everywhere else in the catalogue a higher tier is a wider envelope
 * bought with heat, mass or manners. Here a higher tier is usually a *narrower* one:
 * more grip in a smaller window, more stopping power that needs heat in it first, less
 * unsprung mass in a rim that a kerb will destroy. That is what §7A's "no best build"
 * rule looks like when it is written as data rather than as a principle.
 *
 * ## Tyres are compounds, not tiers
 *
 * Tyres carry a tier because everything in the catalogue does, but the tier is nearly
 * meaningless for them and the compound is everything. A T3 wet tyre beats a T5 slick
 * comprehensively in the rain and loses to it comprehensively in the dry, and neither
 * result is a balance problem. The mechanism is `scale.tyreWindow`, which widens or
 * narrows the temperature band the tyre works in (`thermal.ts`): a road tyre is
 * forgiving from cold, a slick is dangerous until it is hot, and the player discovers
 * that on their first lap rather than reading it on a stat bar.
 *
 * ## Why no brake sprites below T3
 *
 * A disc is a couple of pixels behind a rim at sixteen pixels to the metre. Below a
 * genuinely oversized rotor there is nothing to see, so only the big-brake and
 * carbon-ceramic packages draw — and the rest of the story is told by the caliper,
 * which is its own cosmetic slot.
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const RUNNING_GEAR_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Suspension
  // -------------------------------------------------------------------------
  {
    id: 'part_suspension_stock',
    slot: 'suspension',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Factory Suspension',
    displayName: 'Factory Suspension',
    description: 'Soft, long-travel and completely unbothered by a bad road surface.',
    priceCredits: 0,
    massKg: 44,
    /*
     * The one thing a T1 part may declare. Ride height is not a stat the factory
     * suspension *changes* — it is the range within which the car may be set at all, and
     * that range is a property of the springs bolted to it (Vehicle Feature Design §14).
     * Declaring it here rather than assuming a default is what makes the garage slider's
     * bounds come from hardware instead of from a UI constant.
     */
    effects: { setupLimits: { rideHeightM: { min: 0.12, max: 0.16 } } },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_suspension_stock',
  },
  {
    id: 'part_suspension_street',
    slot: 'suspension',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Street Springs',
    displayName: 'Street Suspension',
    description: 'A little lower and a little firmer. Still a car you would drive to work.',
    priceCredits: 1400,
    massKg: 41,
    effects: {
      setupLimits: { rideHeightM: { min: 0.1, max: 0.15 } },
      scale: { tyreGrip: 1.02 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_suspension_street',
  },
  {
    id: 'part_suspension_sport',
    slot: 'suspension',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Sport Suspension',
    displayName: 'Sport Suspension',
    description: 'Keeps the tyres flat. Finds every ridge in the road while it does it.',
    priceCredits: 4600,
    massKg: 38,
    effects: {
      setupLimits: { rideHeightM: { min: 0.08, max: 0.14 } },
      scale: { tyreGrip: 1.05, tyrePeakSlip: 0.96 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_suspension_sport',
  },
  {
    id: 'part_suspension_coilover',
    slot: 'suspension',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Coilovers',
    displayName: 'Adjustable Coilovers',
    description: 'Enormous body control on a smooth surface, and it skates on a rough one.',
    priceCredits: 12000,
    massKg: 35,
    effects: {
      setupLimits: { rideHeightM: { min: 0.06, max: 0.14 } },
      scale: {
        tyreGrip: 1.09,
        /*
         * A stiff car reaches its limit more abruptly. Narrowing the peak slip ratio is
         * how that is expressed: there is more grip, and less warning before it goes —
         * so a coilover car is faster in the hands of someone who can feel the edge and
         * slower in the hands of someone who cannot (§7A).
         */
        tyrePeakSlip: 0.86,
      },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_suspension_coilover',
  },
  {
    id: 'part_suspension_race',
    slot: 'suspension',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Race Suspension',
    displayName: 'Race Suspension',
    description: 'Built for a surface that does not exist outside a circuit. Sits on the floor.',
    priceCredits: 29000,
    massKg: 31,
    effects: {
      setupLimits: { rideHeightM: { min: 0.05, max: 0.11 } },
      scale: { tyreGrip: 1.13, tyrePeakSlip: 0.76, toughness: 0.94 },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_suspension_race',
  },

  // -------------------------------------------------------------------------
  // Brakes
  // -------------------------------------------------------------------------
  {
    id: 'part_brakes_stock',
    slot: 'brakes',
    category: 'hybrid',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Factory Brakes',
    displayName: 'Factory Brakes',
    description: 'Sized so grip stops the car, not the pedal. Fades after six hard stops.',
    priceCredits: 0,
    massKg: 30,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: { family: 'brake', profile: 'organic_pad', gain: 0.5, pitchScale: 1, brightnessHz: 6000 },
    iconAssetId: 'ui_part_brakes_stock',
  },
  {
    id: 'part_brakes_sport_pads',
    slot: 'brakes',
    category: 'hybrid',
    tier: 2,
    labels: ['I', 'A'],
    identity: 'Sport Pads',
    displayName: 'Sport Brake Pads',
    description: 'The cheapest real brake upgrade there is. Dusty, and they squeal cold.',
    priceCredits: 480,
    massKg: 30,
    effects: { scale: { brakeTorque: 1.08, brakeFadeThreshold: 1.2 } },
    compatibility: {},
    sprite: null,
    audio: { family: 'brake', profile: 'sport_pad', gain: 0.8, pitchScale: 1.1, brightnessHz: 8000 },
    iconAssetId: 'ui_part_brakes_sport_pads',
  },
  {
    id: 'part_brakes_slotted_discs',
    slot: 'brakes',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I', 'A'],
    identity: 'Slotted Discs',
    displayName: 'Slotted Discs',
    description: 'Cuts through the gas layer under a hot pad. Wears the pads out doing it.',
    priceCredits: 2600,
    massKg: 29,
    effects: {
      /*
       * The slots are cut *out* of the disc, which is the part everybody forgets: there is
       * less iron in a slotted rotor than a plain one, so it sheds gas and heat better and
       * holds less of it. On a long descent that is a real disadvantage, and without it
       * this would have been a T3 with nothing but gains — which the catalogue test
       * correctly refused to let ship (§7A).
       */
      scale: {
        brakeTorque: 1.16,
        brakeFadeThreshold: 1.35,
        brakeCooling: 1.15,
        brakeHeatCapacity: 0.92,
      },
    },
    compatibility: {},
    sprite: { variant: 'slotted', anchor: 'brakes', tintable: false, emissive: false, coversStock: false },
    audio: { family: 'brake', profile: 'slotted', gain: 0.9, pitchScale: 1.14, brightnessHz: 8500 },
    iconAssetId: 'ui_part_brakes_slotted_discs',
  },
  {
    id: 'part_brakes_big_brake',
    slot: 'brakes',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I', 'A'],
    identity: 'Big Brake Kit',
    displayName: 'Big Brake Kit',
    description: 'Six pistons and a disc the size of the wheel. Heavy, unsprung, and it stops.',
    priceCredits: 9400,
    massKg: 37,
    effects: {
      scale: {
        brakeTorque: 1.35,
        handbrakeTorque: 1.15,
        brakeFadeThreshold: 1.6,
        brakeHeatCapacity: 1.7,
        brakeCooling: 1.3,
        /*
         * Seven kilograms of it is unsprung and rotating, which the wheel has to
         * accelerate and stop along with everything else. The best brakes in a straight
         * line are not automatically the best brakes on a circuit.
         */
        wheelInertia: 1.12,
      },
    },
    compatibility: {},
    sprite: { variant: 'big_brake', anchor: 'brakes', tintable: false, emissive: false, coversStock: false },
    audio: { family: 'brake', profile: 'big_brake', gain: 1, pitchScale: 1.05, brightnessHz: 7000 },
    iconAssetId: 'ui_part_brakes_big_brake',
  },
  {
    id: 'part_brakes_carbon_ceramic',
    slot: 'brakes',
    category: 'hybrid',
    tier: 5,
    labels: ['S', 'I', 'A'],
    identity: 'Carbon-Ceramic Brakes',
    displayName: 'Carbon-Ceramic Brakes',
    description: 'Will not fade whatever you do. Barely works until there is heat in it.',
    priceCredits: 38000,
    massKg: 21,
    effects: {
      scale: {
        /*
         * The clearest §7A case in the whole catalogue. Enormous fade resistance and a
         * huge heat capacity, and a peak torque scale barely above the factory brakes —
         * because carbon-ceramic discs are not *stronger* than steel, they are steel that
         * never gives up. On a cold street car they are worse than the T2 pads and cost
         * eighty times as much; on the fourth lap of a circuit nothing touches them.
         */
        /*
         * *Below* stock, and that is the whole part. A carbon-ceramic disc at street
         * temperature genuinely bites less than hot cast iron — it wants heat in it before
         * it works at all — so on a cold road this is a worse brake than the T2 pads that
         * cost eighty times less. What the money buys is the line below it: a fade
         * threshold three times as high, which nothing else in the catalogue approaches.
         *
         * Expressed as a torque scale rather than as a new "cold" term in the thermal
         * model, because it is the same statement in one number: the brake is weaker until
         * something has heated it, and the sim already models what heats it.
         */
        brakeTorque: 0.94,
        brakeFadeThreshold: 3.2,
        brakeHeatCapacity: 2.6,
        brakeCooling: 1.1,
        // Nine kilograms lighter than stock, and all of it unsprung.
        wheelInertia: 0.9,
      },
    },
    compatibility: {},
    sprite: { variant: 'carbon_ceramic', anchor: 'brakes', tintable: false, emissive: false, coversStock: false },
    audio: { family: 'brake', profile: 'carbon', gain: 0.7, pitchScale: 1.3, brightnessHz: 9000 },
    iconAssetId: 'ui_part_brakes_carbon_ceramic',
  },

  // -------------------------------------------------------------------------
  // Tyres
  // -------------------------------------------------------------------------
  {
    id: 'part_tyre_stock',
    slot: 'tyre',
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Economy Tyres',
    displayName: 'Economy Tyres',
    description: 'Hard, quiet and long-lasting. Grips from cold and never grips very much.',
    priceCredits: 0,
    massKg: 36,
    effects: {},
    compatibility: {},
    tyreCompound: 'economy',
    sprite: null,
    audio: { family: 'tyre', profile: 'economy', gain: 0.6, pitchScale: 1, brightnessHz: 5200 },
    iconAssetId: 'ui_part_tyre_stock',
  },
  {
    id: 'part_tyre_street',
    slot: 'tyre',
    category: 'performance',
    tier: 2,
    labels: ['I', 'A'],
    identity: 'Street Tyres',
    displayName: 'Street Tyres',
    description: 'What a good road car comes on. Wet, dry, cold, hot — all of it, adequately.',
    priceCredits: 900,
    massKg: 37,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.2,
          peakFrictionCoefficient: 1.16,
          peakSlipRatio: 0.13,
          postPeakFalloffSharpness: 0.55,
          rollingResistanceCoefficient: 0.0125,
        },
      },
      scale: { tyreWindow: 1.0 },
    },
    compatibility: {},
    tyreCompound: 'street',
    sprite: null,
    audio: { family: 'tyre', profile: 'street', gain: 0.7, pitchScale: 1.02, brightnessHz: 5600 },
    iconAssetId: 'ui_part_tyre_street',
  },
  {
    id: 'part_tyre_sport',
    slot: 'tyre',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Sport Tyres',
    displayName: 'Sport Tyres',
    description: 'Soft enough to matter, hard enough to drive home on. The all-round answer.',
    priceCredits: 2100,
    massKg: 38,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.25,
          peakFrictionCoefficient: 1.3,
          peakSlipRatio: 0.14,
          postPeakFalloffSharpness: 0.68,
          rollingResistanceCoefficient: 0.0139,
        },
      },
      scale: { tyreWindow: 0.85 },
    },
    compatibility: {},
    tyreCompound: 'sport',
    sprite: null,
    audio: { family: 'tyre', profile: 'sport', gain: 0.8, pitchScale: 1.06, brightnessHz: 6200 },
    iconAssetId: 'ui_part_tyre_sport',
  },
  {
    id: 'part_tyre_semi_slick',
    slot: 'tyre',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: 'Semi-Slick Tyres',
    displayName: 'Semi-Slick Tyres',
    description: 'Four grooves and an excuse. Needs a lap of heat and hates standing water.',
    priceCredits: 5800,
    massKg: 38,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.3,
          peakFrictionCoefficient: 1.46,
          peakSlipRatio: 0.15,
          postPeakFalloffSharpness: 0.85,
          rollingResistanceCoefficient: 0.0155,
        },
      },
      scale: { tyreWindow: 0.6 },
    },
    compatibility: {},
    tyreCompound: 'semi_slick',
    sprite: null,
    audio: { family: 'tyre', profile: 'semi_slick', gain: 0.95, pitchScale: 1.12, brightnessHz: 7000 },
    iconAssetId: 'ui_part_tyre_semi_slick',
  },
  {
    id: 'part_tyre_racing_slick',
    slot: 'tyre',
    category: 'performance',
    tier: 5,
    labels: ['I', 'A'],
    identity: 'Racing Slicks',
    displayName: 'Racing Slicks',
    description: 'Unbeatable hot and dry. Genuinely dangerous cold, and useless in the wet.',
    priceCredits: 14000,
    massKg: 37,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.3,
          peakFrictionCoefficient: 1.68,
          peakSlipRatio: 0.16,
          /*
           * The sharpest falloff in the catalogue. A slick past its peak does not slide,
           * it lets go — which is the other half of why it is not simply the best tyre.
           */
          postPeakFalloffSharpness: 1.05,
          rollingResistanceCoefficient: 0.0168,
        },
      },
      /*
       * A third of a road tyre's window. On a 20 °C morning a cold slick is down near the
       * grip floor and the car is genuinely frightening; three laps later nothing in the
       * game will stay with it. Tyre warmers exist as an item precisely because of this.
       */
      scale: { tyreWindow: 0.35 },
    },
    compatibility: {},
    tyreCompound: 'racing_slick',
    sprite: null,
    audio: { family: 'tyre', profile: 'slick', gain: 1.1, pitchScale: 1.2, brightnessHz: 7600 },
    iconAssetId: 'ui_part_tyre_racing_slick',
  },
  {
    id: 'part_tyre_wet',
    slot: 'tyre',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Wet Tyres',
    displayName: 'Wet Tyres',
    description: 'Cut to move water. In the dry they overheat and go off within a minute.',
    priceCredits: 3200,
    massKg: 38,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.25,
          /*
           * Lower peak grip than a sport tyre on dry asphalt, and far better on wet —
           * except the sim has one friction number, and wetness is a *surface* multiplier
           * applied on top of it (`resolveGrip`). So the wet tyre's advantage is written
           * where it belongs: an enormously wide temperature window, so it does not need
           * heat it will never get on a cold, soaking road, while a slick on the same road
           * is stone cold and near the floor.
           */
          peakFrictionCoefficient: 1.24,
          peakSlipRatio: 0.15,
          postPeakFalloffSharpness: 0.5,
          rollingResistanceCoefficient: 0.0152,
        },
      },
      scale: { tyreWindow: 1.25 },
    },
    compatibility: {},
    tyreCompound: 'wet',
    sprite: null,
    audio: { family: 'tyre', profile: 'wet', gain: 0.85, pitchScale: 0.96, brightnessHz: 4800 },
    iconAssetId: 'ui_part_tyre_wet',
  },
  {
    id: 'part_tyre_drift',
    slot: 'tyre',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Drift Tyres',
    displayName: 'Drift Tyres',
    description: 'Lets go early and then behaves perfectly. Slower everywhere, and the point.',
    priceCredits: 2400,
    massKg: 36,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.325,
          inertiaKgM2: 2.2,
          peakFrictionCoefficient: 1.1,
          // Breaks away early...
          peakSlipRatio: 0.1,
          // ...and then holds almost everything it had, which is what makes it catchable.
          postPeakFalloffSharpness: 0.28,
          rollingResistanceCoefficient: 0.0132,
        },
      },
      scale: { tyreWindow: 1.1 },
    },
    compatibility: {},
    tyreCompound: 'drift',
    sprite: null,
    audio: { family: 'tyre', profile: 'drift', gain: 1.25, pitchScale: 1.08, brightnessHz: 6600 },
    iconAssetId: 'ui_part_tyre_drift',
  },
  {
    id: 'part_tyre_off_road',
    slot: 'tyre',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Off-Road Tyres',
    displayName: 'Off-Road Tyres',
    description: 'Blocks that bite into loose ground. On tarmac they roar and roll badly.',
    priceCredits: 2800,
    massKg: 44,
    effects: {
      replace: {
        tyres: {
          radiusM: 0.34,
          inertiaKgM2: 2.7,
          peakFrictionCoefficient: 1.12,
          peakSlipRatio: 0.18,
          postPeakFalloffSharpness: 0.35,
          // Two thirds again the rolling drag of a road tyre. It costs real fuel.
          rollingResistanceCoefficient: 0.0205,
        },
      },
      scale: { tyreWindow: 1.35 },
    },
    compatibility: {},
    tyreCompound: 'off_road',
    sprite: null,
    audio: { family: 'tyre', profile: 'off_road', gain: 1.15, pitchScale: 0.88, brightnessHz: 4200 },
    iconAssetId: 'ui_part_tyre_off_road',
  },

  // -------------------------------------------------------------------------
  // Wheels
  // -------------------------------------------------------------------------
  {
    id: 'part_wheel_stock',
    slot: 'wheel',
    category: 'hybrid',
    tier: 1,
    labels: ['S', 'I'],
    identity: 'Steel Wheels',
    displayName: 'Steel Wheels',
    description: 'Heavy, cheap and effectively indestructible. A kerb bends them back.',
    priceCredits: 0,
    massKg: 48,
    effects: {},
    compatibility: { sizeClasses: ['compact', 'sedan', 'suv'] },
    sprite: { variant: 'steel', anchor: 'wheel', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_wheel_stock',
  },
  {
    id: 'part_wheel_alloy',
    slot: 'wheel',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I'],
    identity: 'Alloy Wheels',
    displayName: 'Cast Alloy Wheels',
    description: 'Eight kilograms off the corners, and it changes the car more than it should.',
    priceCredits: 1600,
    massKg: 40,
    effects: { scale: { wheelInertia: 0.9 } },
    compatibility: { sizeClasses: ['compact', 'sedan', 'suv'] },
    sprite: { variant: 'alloy', anchor: 'wheel', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_wheel_alloy',
  },
  {
    id: 'part_wheel_lightweight_alloy',
    slot: 'wheel',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I'],
    identity: 'Lightweight Alloys',
    displayName: 'Lightweight Alloy Wheels',
    description: 'Flow-formed and noticeably quicker to spin up. Also noticeably more fragile.',
    priceCredits: 4200,
    massKg: 34,
    effects: { scale: { wheelInertia: 0.8, toughness: 0.97 } },
    compatibility: { sizeClasses: ['compact', 'sedan', 'suv'] },
    sprite: { variant: 'lightweight', anchor: 'wheel', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_wheel_lightweight_alloy',
  },
  {
    id: 'part_wheel_forged',
    slot: 'wheel',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I'],
    identity: 'Forged Wheels',
    displayName: 'Forged Wheels',
    description: 'Light and strong at the same time, which is what the money is actually for.',
    priceCredits: 11500,
    massKg: 29,
    effects: {
      /*
       * Light and strong, and still not free. A forged wheel is a bigger rim carrying a
       * lower-profile tyre, so there is less sidewall between the rim and whatever the
       * road throws at it — the wheel survives what would fold an alloy and the *car*
       * takes marginally more of the hit. Small, real, and enough that "the expensive
       * wheel" is a choice rather than a foregone conclusion (§7A).
       */
      scale: { wheelInertia: 0.7, toughness: 0.98 },
    },
    compatibility: { sizeClasses: ['compact', 'sedan', 'suv'] },
    sprite: { variant: 'forged', anchor: 'wheel', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_wheel_forged',
  },
  {
    id: 'part_wheel_magnesium',
    slot: 'wheel',
    category: 'hybrid',
    tier: 5,
    labels: ['S', 'I'],
    identity: 'Magnesium Wheels',
    displayName: 'Magnesium Wheels',
    description: 'Nothing spins up faster. One decent pothole and you are buying another.',
    priceCredits: 27000,
    massKg: 23,
    effects: {
      scale: {
        wheelInertia: 0.56,
        /*
         * The most fragile part in the catalogue. Magnesium is wonderful right up to the
         * moment it is not, and a T5 wheel that was simply lighter with no consequence
         * would be the mandatory upgrade §7A exists to forbid.
         */
        toughness: 0.88,
      },
    },
    compatibility: { sizeClasses: ['compact', 'sedan'] },
    sprite: { variant: 'magnesium', anchor: 'wheel', tintable: false, emissive: false, coversStock: true },
    audio: null,
    iconAssetId: 'ui_part_wheel_magnesium',
  },
]);
