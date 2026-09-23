/**
 * Compressors and the coolers that keep them honest (Vehicle Feature Design §26, §27).
 *
 * Grouped because they are one purchase in two halves. Nothing in the `intercooler`
 * slot does anything at all until something in the `forced_induction` slot is cramming
 * air through it, and nothing in `forced_induction` survives a second hard lap without
 * one — so authoring them apart would have meant two files that only make sense read
 * together.
 *
 * ## The trade-off axis
 *
 * **When the boost arrives**, not how much of it there is. `boostTorqueScale` in the
 * physics package is linear in manifold pressure, so peak torque is the least
 * interesting number on any of these parts; what a player actually buys is the shape of
 * the wait. `targetBoostBar` ramps a compressor in over the half of the rev range above
 * its own threshold, which puts full boost at 3300 rpm for the small turbo, 3900 for
 * the twins and 5400 for the large one — on an engine that stops at 6800. The large
 * turbo out-powers everything here but the twins and spends most of a gear making none
 * of it, and that is the entire reason it exists alongside the small one (§7A).
 *
 * The supercharger sits outside that axis rather than at one end of it: threshold zero,
 * spool measured in hundredths, and a belt that takes its cut from the crank whether
 * you are on the throttle or not. It is the only part here that is *worse* than nothing
 * while you are coasting.
 *
 * ## There is no `part_forced_induction_stock`
 *
 * A naturally aspirated car leaves this slot empty, which is not an oversight — the
 * factory fitted nothing here, so there is nothing to take off. `resolveMassKg` reads a
 * missing stock entry as zero, so bolting a turbo on adds the whole of its mass rather
 * than a difference against something. Twenty-four kilograms of turbo, manifold,
 * downpipe and charge piping is twenty-four kilograms on the car, and on a front-drive
 * saloon all of it lands ahead of the axle line.
 *
 * ## Why these parts replace only the induction block
 *
 * `PartReplacements` would allow a `forced_induction` part to hand over `powertrain` as
 * well, and it deliberately does not here. A replacement is a *whole* block, and a
 * turbocharger does not know the displacement, layout or cylinder count of the engine
 * it is bolted to — a twin-turbo kit that restated `PowertrainSpec` would be quietly
 * asserting a 2.5 litre four, and would turn a V8 into one the moment somebody fitted
 * both.
 *
 * The consequence is worth naming rather than leaving to be discovered.
 * `PowertrainSpec.aspiration` is what `composeEngineIdentity` reads to write
 * "Twin-Turbo" into a car's name, and what `checkPartFit` reads to decide whether an
 * intercooler is allowed on. Neither changes while these parts replace only
 * `induction`, so a turbocharged Seiran still calls itself a 2.5L I4 and still refuses
 * the intercoolers below. The fix belongs in `resolveVehicleBuild` — aspiration derived
 * from the resolved induction spec, once, in the same place the identity string already
 * is — and not in four copies of a powertrain block guessing at an engine they were
 * never told about.
 *
 * ## Why nothing here draws
 *
 * §26 asks for a sprite wherever a compressor visibly protrudes, and a blower through
 * the bonnet is the obvious case. There is still none, because a sprite is only half a
 * contract: `PartSpriteSpec.anchor` names an attachment point the *vehicle* has to
 * declare, and `vehicle_sedan_001` declares no `forced_induction` mount. Its bonnet is
 * flat and nothing comes through it. Artwork here would produce a part `checkPartFit`
 * refuses to fit to the only car in the game, which is a worse answer than a blower you
 * cannot see. A car built around one declares the mount, and gets the artwork with it.
 *
 * ## Audio
 *
 * All four compressors speak through the `turbo` family, which `AUDIO_FAMILY_DEFAULTS`
 * seeds at zero gain so that a car with an empty slot is silent rather than whistling
 * at nothing. These gains therefore describe what the family is worth once a part has
 * introduced it, rather than modifying a sound the vehicle already had the way an
 * exhaust does. `brightnessHz` still combines by minimum, so the numbers below can only
 * darken the family default of 9 kHz: a small compressor spinning fast keeps all of it,
 * and a large one whistling lower gives some back.
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const INDUCTION_PARTS: readonly PartDefinition[] = Object.freeze([
  // ---------------------------------------------------------------------------
  // Forced induction — the compressor, and the wait for it
  // ---------------------------------------------------------------------------

  {
    id: 'part_forced_induction_turbo_small',
    slot: 'forced_induction',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Turbo',
    displayName: 'Small-Frame Turbocharger',
    description:
      'Boost from two thousand revs and all of it by three and a half, which is where you actually drive — and it is the smallest amount of it anybody here is selling.',
    priceCredits: 8200,
    // Compressor, cast manifold, downpipe, oil feed, and the charge piping to join them.
    massKg: 24,
    effects: {
      replace: {
        induction: {
          /*
           * 0.65 bar is 1.65 atmospheres absolute, and 1.45x of torque out of it is
           * about 88% of that pressure ratio. The missing 12% is charge heating, which
           * is exactly what the intercoolers below are for. Every compressor in this
           * file is quoted the same way, so the four are comparable rather than each
           * balanced against its own story.
           */
          peakBoostBar: 0.65,
          spoolSeconds: 0.55,
          // A small wastegate on a small manifold: it dumps almost immediately.
          bleedSeconds: 0.22,
          /*
           * `targetBoostBar` ramps in over half the threshold again, so this is making
           * everything it has by 3300 rpm — the bottom of the engine's own 3200-5800
           * sweet spot. What comes out is the factory car with the good part arriving
           * earlier, which is why this is the one to learn boost on.
           */
          spoolThresholdRpm: 2200,
          peakTorqueScale: 1.45,
          peakHeatKw: 14,
          blowOff: true,
          // What this kit turns the engine into, which is what names the car and what
          // lets an intercooler on. See `InductionSpec.aspiration`.
          aspiration: 'turbocharger',
        },
      },
      scale: {
        /*
         * A turbine in the exhaust stream is a restriction the engine no longer has to
         * pump against on a closed throttle. The base car settled on 22 N*m per 1000 rpm
         * specifically so that lifting off is something a player can drive with, so
         * handing back a tenth of it is felt on every corner entry rather than being an
         * accounting note.
         */
        engineBraking: 0.91,
        // A charge pipe and a cooler of volume to pressurise before the plate means much.
        throttleResponseTime: 1.05,
        // More air needs more fuel, and a boosted tune runs rich to stay alive.
        efficiency: 0.96,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      /*
       * The fuel system, and only the fuel system. 255 N*m at 4200 rpm becomes 370, and
       * the factory clutch is rated for 380 — so it holds, with ten newton metres of
       * margin and nothing spare for a tune on top. That margin is why this is the cheap
       * turbo to *fit* as well as to buy, and why every other compressor here carries a
       * clutch requirement.
       */
      requires: [{ slot: 'fuel_system', minTier: 2 }],
    },
    sprite: null,
    // A small wheel spins fast: a thin whistle rather than a roar, and bright enough to
    // leave the family corner where it found it.
    audio: {
      family: 'turbo',
      profile: 'spool_quick',
      gain: 0.82,
      pitchScale: 1.18,
      brightnessHz: 9000,
    },
    iconAssetId: 'ui_part_forced_induction_turbo_small',
  },

  {
    id: 'part_forced_induction_turbo_large',
    slot: 'forced_induction',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: 'Big Turbo',
    displayName: 'Large-Frame Turbocharger',
    description:
      'Nothing at all below three and a half thousand and more than the front wheels want above it, with a second and a third of waiting every time you pick the wrong gear.',
    priceCredits: 19500,
    // A frame twice the size, and the manifold, downpipe and piping to match it.
    massKg: 34,
    effects: {
      replace: {
        induction: {
          peakBoostBar: 1.15,
          /*
           * The number this part is really sold on. A large wheel carries real
           * rotational inertia, and the exhaust energy to spin it only exists at high
           * load, so there is most of a second and a half of open throttle before there
           * is anything to show for it. Out of a slow corner the small frame above is
           * simply quicker, and no amount of peak torque changes that (§7A).
           */
          spoolSeconds: 1.35,
          bleedSeconds: 0.35,
          /*
           * With the ramp, full boost lands at 5400 rpm — fourteen hundred revs short of
           * the limiter. Short-shifting drops the engine straight back out of boost, so
           * this wants to be taken to the redline in every gear: a different skill from
           * the one the small frame asks for, not a harder version of it.
           */
          spoolThresholdRpm: 3600,
          peakTorqueScale: 1.85,
          // Nearly twice the charge mass, compressed harder, arriving hotter.
          peakHeatKw: 26,
          blowOff: true,
          // What this kit turns the engine into, which is what names the car and what
          // lets an intercooler on. See `InductionSpec.aspiration`.
          aspiration: 'turbocharger',
        },
      },
      scale: {
        // A large turbine is a large restriction: over-run braking all but disappears.
        engineBraking: 0.85,
        // A big plenum, long charge pipes, and no boost yet with which to fill them.
        throttleResponseTime: 1.18,
        efficiency: 0.92,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      /*
       * 472 N*m against a clutch rated for 380 and a bottom end that has never seen a
       * bar of boost. Both requirements are load-bearing rather than decorative: without
       * them the clutch slips on every upshift and cooks itself doing it, and the
       * pistons find out what detonation is. The turbo is affordable long before the
       * engine that can survive it is.
       */
      requires: [
        { slot: 'fuel_system', minTier: 3 },
        { slot: 'engine_internals', minTier: 3 },
        { slot: 'clutch', minTier: 3 },
      ],
    },
    sprite: null,
    // A bigger wheel turning more slowly: lower, louder, and the first thing here with
    // enough mass around it to filter its own family.
    audio: {
      family: 'turbo',
      profile: 'spool_lazy',
      gain: 1.05,
      pitchScale: 0.86,
      brightnessHz: 7000,
    },
    iconAssetId: 'ui_part_forced_induction_turbo_large',
  },

  {
    id: 'part_forced_induction_twin_turbo',
    slot: 'forced_induction',
    category: 'performance',
    tier: 5,
    labels: ['I', 'A'],
    identity: 'Twin Turbo',
    displayName: 'Twin-Turbo System',
    description:
      'Two small compressors doing the work of a large one, so the boost lands at twenty-six hundred and never leaves — on an engine that now has to be forged, fed and cooled before it will see a second lap.',
    priceCredits: 54000,
    /*
     * Two of everything, plus the crossover pipe and the second oil circuit to join
     * them. Forty-six kilograms is the heaviest thing in this file, and on a front-drive
     * car all of it sits ahead of the axle line.
     */
    massKg: 46,
    effects: {
      replace: {
        induction: {
          peakBoostBar: 1.35,
          /*
           * Half the exhaust gas each and half the wheel inertia each, so a pair of
           * small compressors reach a large one's pressure in well under a large one's
           * time. That is the whole reason to buy two, and it is what this part is
           * charging nearly three times the large frame's price for — a tenth more
           * torque, arriving a thousand revs earlier and half a second sooner.
           */
          spoolSeconds: 0.8,
          bleedSeconds: 0.3,
          // Full boost by 3900 rpm, and the engine's own torque peak is at 4200.
          spoolThresholdRpm: 2600,
          peakTorqueScale: 2.05,
          /*
           * The most heat in the catalogue, landing on a cooling system sized for 138 kW.
           * At a standstill the engine sheds 0.55 kW per kelvin of excess, so 34 kW of
           * charge heating alone is worth sixty degrees before any combustion waste is
           * counted. This build cannot sit in traffic after a pull and cannot be held
           * flat out indefinitely, which is precisely what stops "the most power" from
           * also being "the best" (§7A).
           */
          peakHeatKw: 34,
          blowOff: true,
          // What this kit turns the engine into, which is what names the car and what
          // lets an intercooler on. See `InductionSpec.aspiration`.
          aspiration: 'twin_turbo',
        },
      },
      scale: {
        engineBraking: 0.82,
        throttleResponseTime: 1.1,
        /*
         * The worst fuel figure in the file, and it applies at a cruise as much as flat
         * out: `applyEnergy` scales both efficiency figures together, so a car built to
         * make 380 hp drinks like one even when it is not making it. Sixty litres stops
         * being a long evening.
         */
        efficiency: 0.88,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      /*
       * 523 N*m — within fifteen of what the 5.0 V8 makes, out of half its displacement
       * and through a gearbox that was given six close ratios for 255. Nothing the
       * factory fitted survives it: the injectors run out of duty cycle well before the
       * top of the gear, the rods were never designed for that cylinder pressure, and
       * 380 N*m of clutch is not a discussion.
       */
      requires: [
        { slot: 'fuel_system', minTier: 4 },
        { slot: 'engine_internals', minTier: 4 },
        { slot: 'clutch', minTier: 3 },
      ],
    },
    sprite: null,
    // Two of them, very slightly out of phase with each other, which is what makes a
    // twin sound busy rather than simply loud.
    audio: {
      family: 'turbo',
      profile: 'spool_twin',
      gain: 1.22,
      pitchScale: 1.04,
      brightnessHz: 7800,
    },
    iconAssetId: 'ui_part_forced_induction_twin_turbo',
  },

  {
    id: 'part_forced_induction_supercharger',
    slot: 'forced_induction',
    category: 'performance',
    tier: 4,
    labels: ['S', 'I', 'A'],
    identity: 'Supercharged',
    displayName: 'Roots Supercharger',
    description:
      'Boost the instant you ask for it at any engine speed, paid for with a belt that is dragging on the crank whether you are asking or not.',
    priceCredits: 21000,
    // Rotor pack, snout, drive pulley, bracket, and the throttle body ahead of it.
    massKg: 38,
    effects: {
      replace: {
        induction: {
          peakBoostBar: 0.8,
          /*
           * Belt-driven, so there is no exhaust energy to wait for and nothing to spin
           * up: `targetBoostBar` has full authority from just above zero rpm and
           * `advanceBoost` covers the whole range in three ticks. A supercharged car has
           * the torque curve it is going to have, everywhere, all of the time — which
           * makes it the easiest thing here to drive and the least interesting to
           * master.
           */
          spoolSeconds: 0.05,
          bleedSeconds: 0.05,
          spoolThresholdRpm: 0,
          peakTorqueScale: 1.6,
          /*
           * More heat than the large turbo, for two thirds of its boost. A roots blower
           * compresses inefficiently and puts the difference straight into the charge,
           * and unlike a turbo it is doing so at every engine speed rather than only
           * where the compressor is awake.
           */
          peakHeatKw: 30,
          // No turbine, no wastegate, nothing to vent. A belt drive does not flutter.
          blowOff: false,
          // What this kit turns the engine into, which is what names the car and what
          // lets an intercooler on. See `InductionSpec.aspiration`.
          aspiration: 'supercharger',
        },
      },
      scale: {
        /*
         * The parasitic cost, and the reason this is a real alternative rather than a
         * turbo without the wait. A blower is geared off the crank and takes its cut
         * before the flywheel; the only always-on multiplicative loss the resolver
         * offers is `drivetrainEfficiency`, so that is where it goes. 0.92 becomes 0.888
         * — three and a half percent of everything, at every engine speed, on the
         * overrun and at a cruise as much as under load. It is the one part in this file
         * that makes the car slower while you are not using it.
         */
        drivetrainEfficiency: 0.965,
        /*
         * The other half of that belt. The engine now has a rotor pack geared to it, so
         * it gains and sheds revs more slowly: harder to blip on a downshift, and
         * correspondingly harder to stall on a launch.
         */
        engineInertia: 1.06,
        // Over-run drag the turbos hand back: the blower is still being driven.
        engineBraking: 1.05,
        /*
         * The blower sits on the manifold with almost no volume between it and the
         * valves, so the throttle is *sharper* than the factory car's rather than
         * softer. The only response figure in this file below 1, and the thing a
         * supercharged car is genuinely bought for.
         */
        throttleResponseTime: 0.97,
        efficiency: 0.9,
        // Turning at idle, and drinking at idle in order to keep turning.
        idleDraw: 1.12,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      // 408 N*m past a 380 N*m clutch, and making it from idle rather than from 3600.
      requires: [
        { slot: 'fuel_system', minTier: 3 },
        { slot: 'engine_internals', minTier: 3 },
        { slot: 'clutch', minTier: 3 },
      ],
    },
    /*
     * The only part in this module you can see. A roots blower stands proud of the rocker
     * cover and comes through the bonnet, which is why the sedan declares a
     * `forced_induction` mount at all — a turbo lives under the bonnet and has nothing to
     * draw, and the slot's sprite layer sits just above the bonnet's so the scoop reads as
     * coming through it rather than sitting on it.
     */
    sprite: {
      variant: 'supercharger',
      anchor: 'forced_induction',
      tintable: false,
      emissive: false,
      coversStock: false,
    },
    /*
     * A whine locked rigidly to engine speed, which is what makes a blower legible from
     * outside the car: it rises and falls with the tachometer instead of chasing it the
     * way a turbo does.
     */
    audio: {
      family: 'turbo',
      profile: 'blower_whine',
      gain: 1.15,
      pitchScale: 1.28,
      brightnessHz: 8600,
    },
    iconAssetId: 'ui_part_forced_induction_supercharger',
  },

  // ---------------------------------------------------------------------------
  // Intercoolers — what makes the fourth pull as good as the first
  // ---------------------------------------------------------------------------

  {
    id: 'part_intercooler_street',
    slot: 'intercooler',
    category: 'performance',
    tier: 3,
    labels: ['I'],
    identity: 'Intercooled',
    displayName: 'Street Intercooler',
    description:
      'A core in the front arch that stops the boost cooking itself on a long pull, at the price of another armful of pipe for the turbo to fill first.',
    priceCredits: 2900,
    // Bar-and-plate core, two charge pipes, and the couplers between them.
    massKg: 9.5,
    effects: {
      scale: {
        /*
         * The model carries no charge temperature of its own, so the honest place for an
         * intercooler is the engine's heat balance: less of the compressor's work
         * arrives as coolant load. Seven percent is small and is meant to be — this is
         * the cooler that keeps a street car out of trouble, not the one that makes a
         * race car possible.
         */
        engineCooling: 1.07,
      },
      delta: {
        /*
         * The cost every intercooler has and none of them advertises. A core and two
         * pipes is volume between the compressor and the valves, and all of it has to be
         * pressurised before the driver feels anything, so spool gets longer. On the
         * large frame this turns 1.35 seconds into 1.40.
         */
        boostSpoolSeconds: 0.05,
        // Fed through the bumper opening, so a little of the front is now blanked off.
        dragAreaM2: 0.005,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      /*
       * Meaningless on an engine with nothing forcing air through it: there is no charge
       * to cool. The shop declines to show this to a naturally aspirated car rather than
       * selling it something that would do nothing.
       */
      aspirations: ['turbocharger', 'twin_turbo', 'supercharger'],
    },
    sprite: null,
    // Buried behind a bumper, and it makes no sound of its own.
    audio: null,
    iconAssetId: 'ui_part_intercooler_street',
  },

  {
    id: 'part_intercooler_race',
    slot: 'intercooler',
    category: 'performance',
    tier: 4,
    labels: ['I'],
    identity: 'Front-Mount',
    displayName: 'Front-Mount Race Intercooler',
    description:
      'A core the width of the car that stops a big turbo heat-soaking at all, hung in front of the radiator whose air it is now taking and the crash beam it is now standing ahead of.',
    priceCredits: 12500,
    // Twice the street core, and four metres of charge pipe to reach it from the arch.
    massKg: 17,
    effects: {
      scale: {
        /*
         * Eighteen percent, rather than the thirty a core this size ought to be worth,
         * and the difference *is* the downside. It sits directly ahead of the radiator
         * and takes the coldest air in the car before the coolant sees any of it, so
         * what the engine gains on charge temperature it partly gives back on its own.
         * On the small frame that makes this close to a wash; on the twins, where charge
         * heating is 34 kW, it is the part that lets the build finish a race.
         */
        engineCooling: 1.18,
        /*
         * Seventeen kilograms of aluminium bolted ahead of the crash structure, in the
         * first few inches of the car that anything meets. It deforms instead of the
         * beam behind it, and it is not a beam.
         */
        toughness: 0.94,
      },
      delta: {
        /*
         * A core the full width of the opening, and pipes long enough to reach it from a
         * transverse engine. Five percent more drag is real top speed, given up by a car
         * that has just spent everything buying power.
         */
        dragAreaM2: 0.038,
        /*
         * And the volume that comes with the width: 0.12 s on top of whatever the
         * compressor already asks for, which on the large frame turns an already long
         * wait into 1.47 seconds of it. A player who wants the boost sooner buys the
         * street core and accepts the heat; there is no version of this that is simply
         * better (§7A).
         */
        boostSpoolSeconds: 0.12,
      },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      aspirations: ['turbocharger', 'twin_turbo', 'supercharger'],
    },
    sprite: null,
    audio: null,
    iconAssetId: 'ui_part_intercooler_race',
  },
]);
