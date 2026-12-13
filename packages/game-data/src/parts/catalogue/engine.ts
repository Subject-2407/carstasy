/**
 * The engines themselves.
 *
 * Grouped alone because an engine is the only part in the catalogue that hands over
 * the car's entire torque curve. Everything else in the powertrain — intake, exhaust,
 * headers, tune, boost — argues with that curve at the margins; this slot decides what
 * there is to argue with. It is also why the block is *replaced* rather than scaled: a
 * 5.0 V8 shares nothing with the 2.5 four it displaces, not its inertia, not its
 * redline, not the shape of its delivery, and a multiplier that pretended otherwise
 * would be describing an engine nobody ever built.
 *
 * ## The trade-off axis
 *
 * Displacement. Every litre buys torque at every engine speed and charges for it in
 * four currencies the rest of the car then has to find: mass over the nose, height in
 * the centre of gravity, fuel, and revs. The 2.0 is one end of that axis — it gives up
 * torque everywhere the 2.5 still runs and gets back nineteen kilograms, six hundred
 * more revs and a bottom end worth boosting. The V8 is the other, and buying one means
 * rebuilding the clutch and the fuel system before it will run at all.
 *
 * None of these is a straight upgrade on the one below it. The 2.0 is genuinely
 * *slower* than stock until something is forcing air through it, and the V6
 * out-launches the V8 on this front-drive chassis despite making two hundred newton
 * metres less, because the V8 sits behind the axle line and takes weight off the
 * driven wheels doing it (§7A).
 *
 * ## Curves
 *
 * Every curve starts below its own idle speed, for the reason the stock car's does:
 * the sampler holds its endpoints, so a curve beginning at idle turns the whole
 * cranking and stalling range into an extrapolated flat line. Peak power is quoted
 * above each curve and is a consequence of the points rather than a second figure that
 * can drift away from them.
 *
 * ## Audio
 *
 * An engine speaks through the `engine` family only; the exhaust behind it is a
 * different slot and a different family. `brightnessHz` combines across parts by
 * *minimum*, so an engine can only ever darken its own family and never brighten it.
 * The four-cylinders therefore declare a corner above the family default — they are
 * not the restrictive element in the path, and saying so keeps the number honest
 * rather than decorative.
 */

import type { PartDefinition } from '@carstasy/shared-types';

// ---------------------------------------------------------------------------
// Torque curves
// ---------------------------------------------------------------------------

/**
 * The 2.0 four, wide-open throttle, N*m.
 *
 * Flatter and lower than the 2.5 it replaces, everywhere the 2.5 still runs: 165 N*m
 * at 2000 rpm against the factory engine's 199, and a peak of 196 against 255. What it
 * buys is the *length* of the range rather than the height of the curve — the 2.5 is
 * finished at 6800 and this is still pulling at 7400 — plus a plateau from 3500 to
 * 4800 that a compressor can lean on without the bottom end complaining.
 *
 * Peak power is about 113 kW (152 hp) near 6100 rpm. That is thirty-six horsepower
 * *down* on the car it came out of, and it is the honest number.
 */
const TORQUE_CURVE_2_0 = [
  { rpm: 700, torqueNm: 108 },
  { rpm: 800, torqueNm: 118 },
  { rpm: 1200, torqueNm: 140 },
  { rpm: 1600, torqueNm: 155 },
  { rpm: 2000, torqueNm: 165 },
  { rpm: 2500, torqueNm: 174 },
  { rpm: 3000, torqueNm: 182 },
  { rpm: 3500, torqueNm: 190 },
  { rpm: 4000, torqueNm: 195 },
  { rpm: 4400, torqueNm: 196 },
  { rpm: 4800, torqueNm: 194 },
  { rpm: 5400, torqueNm: 189 },
  { rpm: 6000, torqueNm: 180 },
  { rpm: 6500, torqueNm: 165 },
  { rpm: 7000, torqueNm: 148 },
  { rpm: 7400, torqueNm: 128 },
] as const;

/**
 * The 3.5 V6, wide-open throttle, N*m.
 *
 * The point of the V6 is that it beats the factory four *everywhere*, not somewhere:
 * 292 N*m at 1200 rpm is more than the 2.5 makes at its peak, so third gear does work
 * that used to need second and the car stops having to be driven on the limiter to be
 * quick. The shape is broad and almost eventless, which is what makes it the easy
 * engine and, for anyone who liked chasing the redline, the boring one.
 *
 * Peak power is about 221 kW (296 hp) near 6600 rpm.
 */
const TORQUE_CURVE_3_5 = [
  { rpm: 600, torqueNm: 232 },
  { rpm: 900, torqueNm: 268 },
  { rpm: 1200, torqueNm: 292 },
  { rpm: 1600, torqueNm: 312 },
  { rpm: 2000, torqueNm: 325 },
  { rpm: 2500, torqueNm: 337 },
  { rpm: 3000, torqueNm: 345 },
  { rpm: 3500, torqueNm: 351 },
  { rpm: 4000, torqueNm: 356 },
  { rpm: 4600, torqueNm: 358 },
  { rpm: 5200, torqueNm: 352 },
  { rpm: 5800, torqueNm: 341 },
  { rpm: 6300, torqueNm: 329 },
  { rpm: 6600, torqueNm: 320 },
  { rpm: 6900, torqueNm: 305 },
] as const;

/**
 * The 5.0 V8, wide-open throttle, N*m.
 *
 * 460 N*m at 1200 rpm — eighty percent more than the factory engine's peak, at a speed
 * the car spends most of its life at — rising to 538 by 4000 and falling away steadily.
 * The character is entirely in the middle: there is no top end worth chasing, the
 * limiter arrives 400 revs earlier than the 2.5's, and short-shifting costs nothing
 * because the next gear lands somewhere the curve is still enormous.
 *
 * The number to notice is 538 N*m against a factory clutch rated for 380. This engine
 * cannot be bolted to a stock driveline and asked to behave, which is why it carries
 * requirements rather than a warning in its description.
 *
 * Peak power is about 310 kW (416 hp) near 6100 rpm.
 */
const TORQUE_CURVE_5_0 = [
  { rpm: 500, torqueNm: 330 },
  { rpm: 650, torqueNm: 402 },
  { rpm: 900, torqueNm: 438 },
  { rpm: 1200, torqueNm: 460 },
  { rpm: 1600, torqueNm: 481 },
  { rpm: 2000, torqueNm: 496 },
  { rpm: 2500, torqueNm: 512 },
  { rpm: 3000, torqueNm: 524 },
  { rpm: 3500, torqueNm: 532 },
  { rpm: 4000, torqueNm: 538 },
  { rpm: 4500, torqueNm: 536 },
  { rpm: 5000, torqueNm: 526 },
  { rpm: 5500, torqueNm: 511 },
  { rpm: 6000, torqueNm: 492 },
  { rpm: 6200, torqueNm: 478 },
  { rpm: 6400, torqueNm: 458 },
] as const;

// ---------------------------------------------------------------------------
// Engines
// ---------------------------------------------------------------------------

export const ENGINE_PARTS: readonly PartDefinition[] = Object.freeze([
  {
    id: 'part_engine_stock',
    slot: 'engine',
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: '2.5L I4',
    displayName: 'Factory 2.5L Four',
    description: 'Torque wherever you actually drive, and nothing spare above six thousand.',
    priceCredits: 0,
    /*
     * The baseline every other engine here is quoted against: a transverse aluminium
     * 2.5 four, dressed, with its flywheel and clutch cover.
     */
    massKg: 148,
    // The model's own `engine` and `powertrain` blocks already are this engine.
    effects: {},
    /*
     * Petrol only, rather than the `['petrol', 'diesel']` an exhaust or a clutch
     * carries. Those are parts that bolt to whatever happens to be burning the fuel;
     * an engine *is* the thing burning it, and this one burns petrol.
     */
    compatibility: { fuelTypes: ['petrol'] },
    sprite: null,
    // The reference the other three colour against: no gain, no bias, no filtering.
    audio: {
      family: 'engine',
      profile: 'i4_smooth',
      bankId: 'i4_25',
      gain: 1,
      pitchScale: 1,
      brightnessHz: 5200,
    },
    iconAssetId: 'ui_part_engine_stock',
  },

  {
    id: 'part_engine_2_0_turbo_four',
    slot: 'engine',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: '2.0L I4',
    displayName: 'Lightweight 2.0L Four',
    description:
      'Nineteen kilos lighter and six hundred revs longer than the 2.5, and slower than it in every gear until something is forcing air through it.',
    priceCredits: 4200,
    /*
     * Most of the nineteen kilograms comes off the casting rather than off the
     * ancillaries, which is why the swap moves the centre of gravity as well as the
     * total.
     */
    massKg: 129,
    effects: {
      replace: {
        engine: {
          // Small displacement, so it idles higher to stay smooth.
          idleRpm: 800,
          redlineRpm: 7400,
          maxRpm: 7700,
          /*
           * Higher than the 2.5's 350 despite being the smaller engine, and that is the
           * point: a light rotating assembly carries far less stored energy through a
           * clumsy clutch release, so this one dies where the factory engine shrugged.
           * With the inertia below it is the least forgiving thing here to launch.
           */
          stallRpm: 420,
          inertiaKgM2: 0.26,
          torqueCurve: TORQUE_CURVE_2_0,
          // Less swept volume to pump against on a closed throttle.
          engineBrakingNmPer1000Rpm: 18,
          throttleResponseSeconds: 0.065,
          idleGovernorTorqueNm: 34,
        },
        /*
         * Still naturally aspirated. The turbo this engine exists to carry is a part in
         * the `forced_induction` slot, and setting an aspiration here would describe an
         * engine claiming boost it has no compressor to make.
         */
        powertrain: {
          fuelType: 'petrol',
          layout: 'inline',
          cylinderCount: 4,
          displacementLitres: 2.0,
          aspiration: 'naturally_aspirated',
        },
      },
      scale: {
        /*
         * Half a litre less to throttle, so the light-load figure improves and the
         * cruising range with it. This is the only thing the 2.0 does better than stock
         * with nothing bolted to it.
         */
        efficiency: 1.06,
        /*
         * And the cost of that same small casting: less metal and less coolant to soak
         * heat into. It comes up to temperature quickly and heat-soaks quickly, and a
         * boosted 2.0 held flat out finds this number long before the V6 does.
         */
        engineHeatCapacity: 0.85,
      },
      delta: {
        centreOfGravityHeightM: -0.012,
        /*
         * Nineteen kilograms off the nose of a front-drive car is nineteen kilograms
         * off the driven axle. It turns in better and launches worse, and on this
         * chassis the second half is the half that shows up on a stopwatch.
         */
        drivenAxleWeightFraction: -0.015,
      },
    },
    compatibility: { fuelTypes: ['petrol'] },
    sprite: null,
    /*
     * Brighter and a shade quieter: less mass around the combustion, and more of the
     * noise arriving as valvetrain rather than as block. The corner sits above the
     * family default because the minimum rule means an engine can only darken, and a
     * bare four is not what filters this car.
     */
    audio: {
      family: 'engine',
      profile: 'i4_eager',
      bankId: 'i4_20',
      gain: 0.94,
      pitchScale: 1.08,
      brightnessHz: 6000,
    },
    iconAssetId: 'ui_part_engine_2_0_turbo_four',
  },

  {
    id: 'part_engine_3_5_v6',
    slot: 'engine',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: '3.5L V6',
    displayName: '3.5L V6 Swap',
    description:
      'Fifty-five kilos of extra nose that pays for itself in torque at every engine speed, and empties the tank a fifth faster doing it.',
    priceCredits: 18500,
    // Two more cylinders, a second head, and a second bank of everything bolted to it.
    massKg: 203,
    effects: {
      replace: {
        engine: {
          idleRpm: 680,
          redlineRpm: 6900,
          maxRpm: 7200,
          stallRpm: 330,
          // A heavier crank and two more rods: hard to stall, slow to blip.
          inertiaKgM2: 0.46,
          torqueCurve: TORQUE_CURVE_3_5,
          // Forty percent more swept volume pumping against a closed throttle.
          engineBrakingNmPer1000Rpm: 31,
          /*
           * Slower than the factory four's 0.08. A longer tract and a plenum sized for
           * 3.5 litres take real time to fill, and this is where the V6 feels lazy next
           * to a small four however much torque it is making.
           */
          throttleResponseSeconds: 0.095,
          idleGovernorTorqueNm: 62,
        },
        powertrain: {
          fuelType: 'petrol',
          layout: 'v',
          cylinderCount: 6,
          displacementLitres: 3.5,
          aspiration: 'naturally_aspirated',
        },
      },
      scale: {
        // Forty percent more displacement, drinking through the same 60-litre tank.
        efficiency: 0.84,
        idleDraw: 1.4,
        // More block and more coolant: slow to warm, and correspondingly slow to cook.
        engineHeatCapacity: 1.4,
        /*
         * The offsetting half of that. A V6 fills a bay laid out for a four and the
         * radiator behind it sees less air for it, so the engine holds heat longer
         * *and* sheds it more slowly — a worse pairing than either alone.
         */
        engineCooling: 0.92,
      },
      delta: {
        // Two banks of cylinders sit wider and taller than one.
        centreOfGravityHeightM: 0.035,
        /*
         * Still transverse, still ahead of the axle line, and now heavier, so more of
         * the car's weight sits on the driven wheels than before. Genuinely useful off
         * a front-drive launch, and the reason a nose-heavy V6 saloon torque-steers.
         */
        drivenAxleWeightFraction: 0.018,
      },
    },
    compatibility: {
      fuelTypes: ['petrol'],
      // Physically will not go into a compact's bay.
      sizeClasses: ['sedan', 'suv', 'truck'],
      /*
       * 296 hp asked of injectors and a pump sized for 185 leans out at the top of
       * every gear. The clutch is deliberately left alone: peak torque is 358 N*m
       * against the factory 380 N*m rating, so it holds — with 22 N*m of margin and
       * nothing spare for a tune on top.
       */
      requires: [{ slot: 'fuel_system', minTier: 2 }],
    },
    sprite: null,
    // Broader and lower than a four, with two more cylinders' worth of overlap in it.
    audio: {
      family: 'engine',
      profile: 'v6_broad',
      bankId: 'v6_35',
      gain: 1.14,
      pitchScale: 0.93,
      brightnessHz: 4800,
    },
    iconAssetId: 'ui_part_engine_3_5_v6',
  },

  {
    id: 'part_engine_5_0_v8',
    slot: 'engine',
    category: 'performance',
    tier: 5,
    labels: ['I', 'A'],
    identity: '5.0L V8',
    displayName: '5.0L V8 Swap',
    description:
      'A wall of mid-range no four will ever reach, mounted high enough and far enough back to take weight off the driven wheels, and thirsty enough to empty a tank in an evening.',
    priceCredits: 46000,
    /*
     * 110 kg over the factory four, and mounted longitudinally because nothing this
     * long goes across the bay — which is the whole reason it ends up behind the front
     * axle line rather than over it.
     */
    massKg: 258,
    effects: {
      replace: {
        engine: {
          idleRpm: 620,
          /*
           * Four hundred revs *below* the 2.5's limiter. There is nothing above 6200 on
           * this curve worth having, and an engine that sent the player chasing a
           * redline for power it was not making would be lying about its own character.
           */
          redlineRpm: 6400,
          maxRpm: 6650,
          stallRpm: 290,
          // Heavy crank, heavy flywheel, eight rods. Very nearly impossible to stall.
          inertiaKgM2: 0.62,
          torqueCurve: TORQUE_CURVE_5_0,
          engineBrakingNmPer1000Rpm: 44,
          /*
           * The slowest throttle in the catalogue. Five litres of plenum and 0.62 kg*m^2
           * of rotating assembly do not change speed quickly, so the perfect-shift
           * window has to be aimed at rather than caught — a different skill from the
           * one the light 2.0 demands, not a lesser one.
           */
          throttleResponseSeconds: 0.11,
          idleGovernorTorqueNm: 88,
        },
        powertrain: {
          fuelType: 'petrol',
          layout: 'v',
          cylinderCount: 8,
          displacementLitres: 5.0,
          aspiration: 'naturally_aspirated',
        },
      },
      scale: {
        /*
         * Twice the displacement pumping air for the same cruising work. With the idle
         * draw below, the tank that was good for a long evening now needs planning
         * around — the intended price of the torque, and the reason a V8 is a poor
         * choice for anything that is not a short, decisive event.
         */
        efficiency: 0.72,
        idleDraw: 2.2,
        engineHeatCapacity: 1.8,
        // A radiator sized to reject the waste heat of 138 kW, handed 310 kW.
        engineCooling: 0.82,
      },
      delta: {
        // The tallest and widest lump that will go under the bonnet at all.
        centreOfGravityHeightM: 0.06,
        /*
         * The sting, and the reason this is not simply the best engine here. Mounted
         * longitudinally it sits *behind* the front axle line, so 258 kg of engine
         * takes weight off the driven wheels at the exact moment 538 N*m is asking them
         * for everything. The V6 launches this chassis better on a hundred and eighty
         * newton metres less (§7A).
         */
        drivenAxleWeightFraction: -0.04,
      },
    },
    compatibility: {
      fuelTypes: ['petrol'],
      sizeClasses: ['sedan', 'suv', 'truck'],
      /*
       * Both of these are load-bearing rather than decorative. 538 N*m against a 380
       * N*m factory clutch slips on every upshift and cooks itself doing it, and the
       * standard pump cannot keep eight injectors fed much past half throttle. The
       * engine is affordable a long time before the driveline that can take it is.
       */
      requires: [
        { slot: 'fuel_system', minTier: 3 },
        { slot: 'clutch', minTier: 3 },
      ],
    },
    sprite: null,
    /*
     * Loud, low and dark. The family is pitched a fifth below where the four put it,
     * and there is enough metal around this engine to swallow everything above 3.4 kHz
     * — the only one here that filters its own family rather than leaving that entirely
     * to the exhaust behind it.
     */
    audio: {
      family: 'engine',
      profile: 'v8_deep',
      bankId: 'v8_50',
      gain: 1.38,
      pitchScale: 0.8,
      brightnessHz: 3400,
    },
    iconAssetId: 'ui_part_engine_5_0_v8',
  },
]);
