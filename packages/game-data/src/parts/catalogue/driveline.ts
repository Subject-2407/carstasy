/**
 * Clutch, gearbox, differential and drivetrain.
 *
 * Everything between the crank and the road. Grouped because they are one chain and
 * because upgrading any link of it changes what the others are worth: a race clutch on
 * factory ratios is a harsher car that is no faster, and a close-ratio box behind an
 * open differential simply spins its inside wheel more often.
 *
 * ## The trade-off axis
 *
 * Precision against forgiveness. Every part here can be made to transmit more torque,
 * change gear faster or put more of the axle's grip down, and every one of those buys
 * it by giving the driver a narrower margin for error. That matters more in Carstasy
 * than in most driving games, because the manual gearbox is the core skill mechanic
 *: a clutch is not a stat, it is the thing the player's left hand is doing.
 *
 * ## Why the mid-tier clutch is the interesting one
 *
 * A sport clutch *widens* the perfect-shift window and a race clutch narrows it. That
 * is not a mistake. A crisp, progressive clutch is genuinely easier to land a shift
 * with than the vague factory one; a triple-plate racing clutch is effectively a switch,
 * and a switch cannot be feathered. So the fastest clutch in the catalogue is the
 * hardest to be consistently fast with, and a player who has learned the car may
 * reasonably stop at T3 (§7A).
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const DRIVELINE_PARTS: readonly PartDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // Clutch
  // -------------------------------------------------------------------------
  {
    id: 'part_clutch_stock',
    slot: 'clutch',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Organic Clutch',
    displayName: 'Factory Clutch',
    description: 'Vague, forgiving and impossible to stall by accident. Gives up at 380 N·m.',
    priceCredits: 0,
    massKg: 11,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_clutch_stock',
  },
  {
    id: 'part_clutch_sport',
    slot: 'clutch',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Sport Clutch',
    displayName: 'Sport Clutch',
    description: 'A clearer bite point than the factory one. Easier to shift well, not just harder.',
    priceCredits: 1100,
    massKg: 11.5,
    effects: {
      scale: {
        clutchTorqueCapacity: 1.22,
        clutchEngagementTime: 0.9,
        // Crisper, not savage: the one upgrade that makes the core mechanic kinder.
        shiftWindow: 1.08,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_clutch_sport',
  },
  {
    id: 'part_clutch_performance',
    slot: 'clutch',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Performance Clutch',
    displayName: 'Performance Clutch',
    description: 'Holds a tuned engine and still lets you creep in traffic. The sensible ceiling.',
    priceCredits: 3400,
    massKg: 12.5,
    effects: { scale: { clutchTorqueCapacity: 1.6, clutchEngagementTime: 0.76, shiftWindow: 1.04 } },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_clutch_performance',
  },
  {
    id: 'part_clutch_twin_plate',
    slot: 'clutch',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Twin-Plate Clutch',
    displayName: 'Twin-Plate Clutch',
    description: 'Grabs in about a centimetre of pedal. Launching it well is a skill of its own.',
    priceCredits: 9200,
    massKg: 10,
    effects: {
      scale: {
        clutchTorqueCapacity: 2.3,
        clutchEngagementTime: 0.5,
        // Lighter than the organic unit, so the engine picks up faster with it.
        engineInertia: 0.94,
        shiftWindow: 0.94,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_clutch_twin_plate',
  },
  {
    id: 'part_clutch_race_triple',
    slot: 'clutch',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Triple-Plate Clutch',
    displayName: 'Race Triple-Plate Clutch',
    description: 'Effectively a switch. Nothing shifts faster and nothing punishes a miss harder.',
    priceCredits: 26000,
    massKg: 8.4,
    effects: {
      scale: {
        clutchTorqueCapacity: 3.2,
        clutchEngagementTime: 0.34,
        engineInertia: 0.88,
        /*
         * The narrowest window any single part imposes. A switch has no travel to
         * feather, and the mechanic that rewards feathering has correspondingly less to
         * measure — so the quickest clutch in the game is the one a player is least
         * likely to land a perfect shift with.
         */
        shiftWindow: 0.8,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_clutch_race_triple',
  },

  // -------------------------------------------------------------------------
  // Gearbox
  // -------------------------------------------------------------------------
  {
    id: 'part_gearbox_stock',
    slot: 'gearbox',
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Factory Gearbox',
    displayName: 'Factory Gearbox',
    description: 'The transmission the car left the showroom with.',
    priceCredits: 0,
    // Real Aisin UB80E 8-speed FWD automatic dry weight (~87 kg with torque converter & valve body).
    // Swapping to a 6-speed manual (~45 kg) sheds ~40 kg off the front axle.
    massKg: 87,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'transmission', profile: 'helical_quiet', gain: 0.6, pitchScale: 1, brightnessHz: 2800 },
    iconAssetId: 'ui_part_gearbox_stock',
  },
  {
    id: 'part_gearbox_sport',
    slot: 'gearbox',
    category: 'performance',
    tier: 2,
    labels: ['I', 'A'],
    identity: '6-Speed Sport',
    displayName: 'Sport Gearbox',
    description: 'Shorter first three for the traffic-light sprint, same long sixth for the motorway.',
    priceCredits: 4200,
    massKg: 46,
    effects: {
      replace: {
        transmission: {
          type: 'manual',
          // Bottom three shortened, top three untouched: it is a town gearbox.
          forwardRatios: [3.85, 2.34, 1.62, 1.18, 1.0, 0.9],
          reverseRatio: 3.4,
          finalDriveRatio: 4.06,
          clutchTorqueCapacityNm: 380,
          clutchEngagementSeconds: 0.35,
          drivetrainEfficiency: 0.92,
          drivelineInertiaKgM2: 1.15,
        },
      },
      setupLimits: { finalDriveTrim: { min: 0.85, max: 1.15 } },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'transmission', profile: 'helical_sport', gain: 0.72, pitchScale: 1.04, brightnessHz: 3400 },
    iconAssetId: 'ui_part_gearbox_sport',
  },
  {
    id: 'part_gearbox_close_ratio',
    slot: 'gearbox',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: '6-Speed Close-Ratio',
    displayName: 'Close-Ratio Gearbox',
    description: 'Never leaves the power band. Also never stops asking for another gear.',
    priceCredits: 8600,
    massKg: 45,
    effects: {
      replace: {
        transmission: {
          type: 'manual',
          /*
           * Tight steps all the way up and a sixth that is barely an overdrive. The car
           * accelerates harder everywhere and gives up genuine top speed doing it, which
           * is the whole point of a close-ratio box and the reason it is wrong for a
           * motorway car (§7A).
           */
          forwardRatios: [3.4, 2.32, 1.78, 1.42, 1.16, 0.98],
          reverseRatio: 3.2,
          finalDriveRatio: 4.2,
          clutchTorqueCapacityNm: 420,
          clutchEngagementSeconds: 0.3,
          drivetrainEfficiency: 0.93,
          drivelineInertiaKgM2: 1.05,
        },
      },
      setupLimits: { finalDriveTrim: { min: 0.8, max: 1.2 } },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'transmission', profile: 'close_ratio', gain: 0.85, pitchScale: 1.1, brightnessHz: 4600 },
    iconAssetId: 'ui_part_gearbox_close_ratio',
  },
  {
    id: 'part_gearbox_race',
    slot: 'gearbox',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: '6-Speed Race',
    displayName: 'Race Gearbox',
    description: 'Straight-cut gears. Two percent more of the engine reaches the road, and you hear all of it.',
    priceCredits: 19500,
    massKg: 41,
    effects: {
      replace: {
        transmission: {
          type: 'manual',
          forwardRatios: [3.15, 2.24, 1.75, 1.44, 1.22, 1.06],
          reverseRatio: 3.0,
          finalDriveRatio: 4.3,
          clutchTorqueCapacityNm: 520,
          clutchEngagementSeconds: 0.26,
          // Straight-cut gears push no thrust load, so less is wasted as heat.
          drivetrainEfficiency: 0.96,
          drivelineInertiaKgM2: 0.9,
        },
      },
      setupLimits: { finalDriveTrim: { min: 0.75, max: 1.25 } },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], requires: [{ slot: 'clutch', minTier: 3 }] },
    sprite: null,
    audio: {
      family: 'transmission',
      profile: 'straight_cut',
      // Straight-cut gears whine. That is not a flaw being modelled, it is the sound.
      gain: 1.5,
      pitchScale: 1.18,
      brightnessHz: 7200,
    },
    iconAssetId: 'ui_part_gearbox_race',
  },
  {
    id: 'part_gearbox_sequential',
    slot: 'gearbox',
    category: 'performance',
    tier: 5,
    labels: ['I', 'A'],
    identity: '6-Speed Sequential',
    displayName: 'Sequential Gearbox',
    description: 'Dog rings and no synchros. Shifts in a heartbeat and will not be hurried into first.',
    priceCredits: 48000,
    massKg: 38,
    effects: {
      replace: {
        transmission: {
          type: 'sequential',
          shiftDurationSeconds: 0.06,
          forwardRatios: [2.92, 2.12, 1.7, 1.42, 1.23, 1.1],
          reverseRatio: 2.8,
          finalDriveRatio: 4.36,
          clutchTorqueCapacityNm: 620,
          /*
           * A dog box does not slip, it engages. Nearly instant, and the reason a missed
           * shift in one is a crunch rather than a moment of vagueness.
           */
          clutchEngagementSeconds: 0.16,
          drivetrainEfficiency: 0.97,
          drivelineInertiaKgM2: 0.78,
        },
      },
      // No synchro to help the revs meet: the driver has to be exact.
      scale: { shiftWindow: 0.88 },
      setupLimits: { finalDriveTrim: { min: 0.75, max: 1.25 } },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], requires: [{ slot: 'clutch', minTier: 4 }] },
    sprite: null,
    audio: { family: 'transmission', profile: 'sequential', gain: 1.75, pitchScale: 1.26, brightnessHz: 8200 },
    iconAssetId: 'ui_part_gearbox_sequential',
  },

  // -------------------------------------------------------------------------
  // Differential
  // -------------------------------------------------------------------------
  {
    id: 'part_differential_stock',
    slot: 'differential',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'Open Differential',
    displayName: 'Open Differential',
    description: 'Sends the torque to whichever wheel wants it least. Every family car has one.',
    priceCredits: 0,
    massKg: 14,
    // The model's own `differential` block already is this open diff.
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_differential_stock',
  },
  {
    id: 'part_differential_street_lsd',
    slot: 'differential',
    category: 'performance',
    tier: 2,
    labels: ['I'],
    identity: 'Street LSD',
    displayName: 'Street LSD',
    description: 'A helical unit that quietly stops the inside wheel wasting your launch.',
    priceCredits: 2200,
    massKg: 16,
    effects: {
      replace: {
        differential: {
          type: 'street_lsd',
          tractionFraction: 0.93,
          slideStabilityScale: 1.02,
          lockRange: { min: 0, max: 0 },
        },
      },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_differential_street_lsd',
  },
  {
    id: 'part_differential_sport_lsd',
    slot: 'differential',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Sport LSD',
    displayName: 'Sport LSD',
    description: 'A plate unit with real preload. Launches hard and scrubs in tight turns.',
    priceCredits: 5600,
    massKg: 18,
    effects: {
      replace: {
        differential: {
          type: 'sport_lsd',
          tractionFraction: 0.965,
          slideStabilityScale: 1.06,
          lockRange: { min: 0, max: 0 },
        },
      },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_differential_sport_lsd',
  },
  {
    id: 'part_differential_race_lsd',
    slot: 'differential',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Race LSD',
    displayName: 'Race LSD',
    description: 'Everything the axle has, all the time. Stubborn at parking speed and heavy.',
    priceCredits: 13500,
    massKg: 22,
    effects: {
      replace: {
        differential: {
          type: 'race_lsd',
          tractionFraction: 1,
          // A locked axle slides together, which is what makes a slide catchable.
          slideStabilityScale: 1.12,
          lockRange: { min: 0, max: 0 },
        },
      },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_differential_race_lsd',
  },
  {
    id: 'part_differential_adjustable_lsd',
    slot: 'differential',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'Adjustable LSD',
    displayName: 'Adjustable LSD',
    description: 'One diff for drag, drift and circuit. Which one depends entirely on the slider.',
    priceCredits: 31000,
    massKg: 23,
    effects: {
      replace: {
        differential: {
          type: 'adjustable_lsd',
          tractionFraction: 1,
          slideStabilityScale: 1.18,
          /*
           * The one part whose value is a *setting* rather than a number. Wound in it
           * launches like the race unit; wound out it turns more willingly and lets the
           * back step out on purpose. Two players with this fitted can be at opposite
           * ends of it and both be right, which is §7A's success condition stated as data.
           */
          lockRange: { min: 0.2, max: 1 },
        },
      },
    },
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_differential_adjustable_lsd',
  },

  // -------------------------------------------------------------------------
  // Drivetrain
  // -------------------------------------------------------------------------
  {
    id: 'part_drivetrain_fwd',
    slot: 'drivetrain',
    category: 'performance',
    tier: 1,
    labels: ['I'],
    identity: 'FWD',
    displayName: 'Front-Wheel Drive',
    description: 'Light, cheap and it pulls itself straight. What the car was designed around.',
    priceCredits: 0,
    massKg: 0.5,
    effects: {},
    compatibility: {},
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_drivetrain_fwd',
  },
  {
    id: 'part_drivetrain_rwd',
    slot: 'drivetrain',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'RWD',
    displayName: 'Rear-Wheel Drive Conversion',
    description: 'A propshaft, a subframe and a new rear end. It launches on its haunches now.',
    priceCredits: 24000,
    massKg: 62,
    effects: {
      replace: { driveType: 'rwd' },
      /*
       * The conversion moves the mass that matters. `drivenAxleWeightFraction` is
       * measured at the driven axle, and the driven axle has just moved to the other end
       * of the car — so the fraction is restated against the rear, and the whole
       * load-transfer sign flips in `computeLaunchAccelerationMs2` because the drive type
       * is now data rather than an inference (see `ratings.ts`).
       */
      delta: { drivenAxleWeightFraction: -0.17, centreOfGravityHeightM: -0.01 },
    },
    compatibility: { sizeClasses: ['sedan', 'suv'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_drivetrain_rwd',
  },
  {
    id: 'part_drivetrain_awd',
    slot: 'drivetrain',
    category: 'performance',
    tier: 5,
    labels: ['I'],
    identity: 'AWD',
    displayName: 'All-Wheel Drive Conversion',
    description: 'Nothing launches like it. Heaviest, thirstiest and least willing to rotate.',
    priceCredits: 44000,
    massKg: 96,
    effects: {
      replace: { driveType: 'awd' },
      scale: {
        // A transfer case and a second diff to turn: real parasitic loss.
        drivetrainEfficiency: 0.94,
        efficiency: 0.93,
      },
      delta: { centreOfGravityHeightM: 0.015 },
    },
    compatibility: { sizeClasses: ['sedan', 'suv'] },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_drivetrain_awd',
  },
]);
