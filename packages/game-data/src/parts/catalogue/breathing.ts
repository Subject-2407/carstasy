/**
 * Intake, exhaust and headers — how the engine breathes (Vehicle Feature Design §22-24).
 *
 * Grouped because they are one gas path with three price tags: air in, air out, and the
 * pipework that decides where in the rev range the two agree. They are also the cheapest
 * power on the car and the first thing anybody hears, which is why every one of them
 * carries an `audio` entry and only the exhausts carry a sprite.
 *
 * The trade-off running through all three is noise and drivability against flow. A
 * straight-through system finds real power at the top and drones at 100 km/h; a
 * long-primary header buys 6000 rpm and gives back 2000.
 *
 * ## Why the low-end loss is not in the torque curve
 *
 * A bolt-on may only scale the curve, never reshape it — `applyEngine` is explicit that
 * a part which moved the peak around would be inventing engine character no part
 * actually has. So the honest cost of a big-bore, long-runner gas path cannot be written
 * as a dip below 3000 rpm. It is written instead as the two things a driver feels at
 * those revs: a lazier throttle (`throttleResponseTime` above `1`) and less to lean on
 * when they lift (`engineBraking` below `1`). The base engine settled on 22 N*m per 1000
 * rpm specifically so that lifting off is something the player can drive with, so handing
 * some of it back is a real regression rather than an accounting one — and it is what
 * keeps a T2 shorty header a genuine choice against a T3 long-tube on a street car (§7A).
 *
 * ## Noise
 *
 * `brightnessHz` combines by minimum across fitted parts, so a part can only ever darken
 * its family and never brighten it — the most restrictive element in the path is what is
 * actually heard. Two things follow. The audible gap between a quiet car and a loud one
 * is carried by the *stock* silencer pulling the corner down to 1900 Hz, not by a race
 * system claiming 8600; and every header below declares a high corner, because a manifold
 * is not a silencer and long tubes behind the factory box must still sound like the
 * factory box.
 *
 * What the manifold does own is the character of the pulse train, and because the fold
 * visits `headers` after `exhaust` it is the header's `profile` token that names the
 * composed exhaust sound. That is the right way round: the manifold decides what the note
 * is, the silencer decides how much of it reaches you.
 */

import type { PartDefinition } from '@carstasy/shared-types';

export const BREATHING_PARTS: readonly PartDefinition[] = Object.freeze([
  // ---------------------------------------------------------------------------
  // Intake — air in
  // ---------------------------------------------------------------------------

  {
    id: 'part_intake_stock',
    slot: 'intake',
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Factory Airbox',
    displayName: 'Factory Airbox',
    description: 'A sealed box and a paper element. Quiet, restrictive, and free.',
    priceCredits: 0,
    massKg: 3.2,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'intake', profile: 'airbox', gain: 0.7, pitchScale: 1, brightnessHz: 2400 },
    iconAssetId: 'ui_part_intake_stock',
  },
  {
    id: 'part_intake_panel_filter',
    slot: 'intake',
    category: 'performance',
    tier: 2,
    labels: ['I', 'A'],
    identity: 'Panel Filter',
    displayName: 'High-Flow Panel Filter',
    description:
      'A freer element in the box the car already has: a little more air, a little more induction noise, and nothing else to think about.',
    priceCredits: 420,
    massKg: 3,
    effects: {
      scale: { engineTorque: 1.02, throttleResponseTime: 0.98 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: { family: 'intake', profile: 'panel', gain: 0.88, pitchScale: 1.01, brightnessHz: 3200 },
    iconAssetId: 'ui_part_intake_panel_filter',
  },
  {
    id: 'part_intake_cold_air',
    slot: 'intake',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Cold Air',
    displayName: 'Cold Air Intake',
    description:
      'Ducts cold air up from behind the bumper for real top end, using the opening the radiator wanted — it runs hotter in traffic and drinks a little more.',
    priceCredits: 2600,
    massKg: 2.4,
    effects: {
      scale: {
        engineTorque: 1.035,
        throttleResponseTime: 0.95,
        /*
         * The cost of the design rather than a tax on the tier. Feeding a filter cold air
         * means taking it from the front opening and then blanking off the rest of that
         * opening with a heat shield, so the bay's own heat cannot find its way back —
         * and that is precisely the air the radiator was using. It bites where the
         * thermal model is most sensitive, at low road speed, so this is a part that is
         * free on a clear road and noticeable in a queue.
         */
        engineCooling: 0.96,
        // No airbox resonator, and a freer tract the factory trim fuels slightly rich.
        efficiency: 0.98,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: {
      family: 'intake',
      profile: 'cold_air',
      gain: 1.15,
      pitchScale: 1.04,
      brightnessHz: 5200,
    },
    iconAssetId: 'ui_part_intake_cold_air',
  },
  {
    id: 'part_intake_velocity_stack',
    slot: 'intake',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: 'Velocity Stacks',
    displayName: 'Individual Throttle Bodies',
    description:
      'A throttle plate per cylinder under open trumpets: the sharpest pedal in the catalogue, an idle you drive around, and nothing at all between the weather and the inlet valves.',
    priceCredits: 11500,
    massKg: 1.9,
    effects: {
      scale: {
        engineTorque: 1.06,
        // Every butterfly sits at its own port, so the pedal moves air immediately.
        throttleResponseTime: 0.86,
        /*
         * The other half of that. With no single plate and no plenum there is almost no
         * manifold vacuum, so the engine pumps against nothing on the overrun: lifting
         * off stops settling the car, which is a real loss to anybody who has learned to
         * drive on the throttle, and the reason a stack setup is not simply the intake to
         * buy.
         */
        engineBraking: 0.85,
        // Unfiltered, poorly metered air has to be mapped conservatively to survive.
        efficiency: 0.93,
      },
      /*
       * Open stacks reverse-pulse into one another at low speed, so the idle has to be
       * held high enough to stay lit. Sixty rpm would be a rounding error; a hundred and
       * fifty is enough that creeping and clutch work in traffic are measurably harder.
       */
      delta: { idleRpm: 150 },
    },
    compatibility: {
      /*
       * Petrol only, unlike everything else in this module. A diesel is unthrottled by
       * construction — there is no plate for individual bodies to replace and no vacuum
       * signal to lose — so a stack setup on one is not a restriction, it is nonsense.
       */
      fuelTypes: ['petrol'],
      // Nothing stock-mapped will idle, let alone run, on unmetered air.
      requires: [{ slot: 'ecu', minTier: 3 }],
    },
    sprite: null,
    audio: {
      family: 'intake',
      profile: 'stacks',
      gain: 1.55,
      pitchScale: 1.1,
      brightnessHz: 8400,
    },
    iconAssetId: 'ui_part_intake_velocity_stack',
  },

  // ---------------------------------------------------------------------------
  // Exhaust — air out
  // ---------------------------------------------------------------------------
  //
  // The one breathing slot that draws. Its layer is 14, below the body at 20, so an
  // exhaust is composited *behind* the car and only what protrudes past the rear valance
  // is ever seen. `coversStock` is still true on all four: the body bakes its own 2 x 1
  // chrome tip in at the `exhaust` attachment point, and an aftermarket tip that did not
  // fully occupy those pixels would leave the factory one poking out from behind it.

  {
    id: 'part_exhaust_stock',
    slot: 'exhaust',
    /*
     * Performance, where every other part in this slot is hybrid: the factory system's
     * only visible form is the tip already painted into the body sprite, so it has no
     * layer of its own and nothing cosmetic to sell.
     */
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Factory Exhaust',
    displayName: 'Factory Exhaust',
    description:
      'Mild steel, two silencers and twenty-two kilos, tuned around a quiet neighbour rather than anything above 5000 rpm.',
    priceCredits: 0,
    massKg: 22,
    effects: {},
    /*
     * No size-class restriction, unlike the four below. This is the item
     * `stockPartFor('exhaust')` hands back for every vehicle, and it has no artwork that
     * would tie it to one canvas.
     */
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: {
      family: 'exhaust',
      profile: 'silenced',
      gain: 0.75,
      pitchScale: 1,
      brightnessHz: 1900,
    },
    iconAssetId: 'ui_part_exhaust_stock',
  },
  {
    id: 'part_exhaust_cat_back',
    slot: 'exhaust',
    category: 'hybrid',
    tier: 2,
    labels: ['S', 'I', 'A'],
    identity: 'Cat-Back',
    displayName: 'Cat-Back System',
    description:
      'Everything behind the catalyst in a wider bore: five kilos lighter, quicker to rev, and finally audible on a downshift.',
    priceCredits: 1600,
    massKg: 17.4,
    effects: {
      scale: { engineTorque: 1.025 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], sizeClasses: ['sedan'] },
    sprite: {
      variant: 'cat_back',
      anchor: 'exhaust',
      tintable: false,
      emissive: false,
      coversStock: true,
    },
    audio: {
      family: 'exhaust',
      profile: 'cat_back',
      gain: 1,
      pitchScale: 1.01,
      brightnessHz: 3400,
    },
    iconAssetId: 'ui_part_exhaust_cat_back',
  },
  {
    id: 'part_exhaust_sport',
    slot: 'exhaust',
    category: 'hybrid',
    tier: 3,
    labels: ['S', 'I', 'A'],
    identity: 'Sport Exhaust',
    displayName: 'Stainless Sport Exhaust',
    description:
      'A properly sized system that wakes the top end and takes some of the bottom with it — lifting off does less, and you will raise your voice in the cabin.',
    priceCredits: 4400,
    massKg: 13.6,
    effects: {
      scale: {
        engineTorque: 1.045,
        /*
         * Less restriction is less pumping work in both directions. A bigger bore hands
         * back some of the overrun retardation the base engine was deliberately given,
         * and that is the first place a player notices this is not a free upgrade.
         */
        engineBraking: 0.96,
        efficiency: 0.98,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], sizeClasses: ['sedan'] },
    sprite: {
      variant: 'sport',
      anchor: 'exhaust',
      tintable: false,
      emissive: false,
      coversStock: true,
    },
    audio: {
      family: 'exhaust',
      profile: 'sport',
      gain: 1.2,
      pitchScale: 1.03,
      brightnessHz: 5000,
    },
    iconAssetId: 'ui_part_exhaust_sport',
  },
  {
    id: 'part_exhaust_straight_through',
    slot: 'exhaust',
    category: 'hybrid',
    tier: 4,
    labels: ['S', 'I', 'A'],
    identity: 'Straight-Through',
    displayName: 'Straight-Through System',
    description:
      'No baffles anywhere: about as much as a pipe can give an engine, a hard drone at motorway speed, and a car you will regret commuting in.',
    priceCredits: 9800,
    massKg: 11.2,
    effects: {
      scale: {
        engineTorque: 1.07,
        engineBraking: 0.92,
        efficiency: 0.96,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], sizeClasses: ['sedan'] },
    sprite: {
      variant: 'straight_through',
      anchor: 'exhaust',
      tintable: false,
      emissive: false,
      coversStock: true,
    },
    audio: {
      family: 'exhaust',
      profile: 'straight_through',
      gain: 1.45,
      pitchScale: 1.05,
      brightnessHz: 7400,
    },
    iconAssetId: 'ui_part_exhaust_straight_through',
  },
  {
    id: 'part_exhaust_titanium',
    slot: 'exhaust',
    category: 'hybrid',
    tier: 5,
    labels: ['S', 'I', 'A'],
    identity: 'Titanium',
    displayName: 'Titanium Race System',
    description:
      'Fifteen kilos lighter than the factory system and five lighter than any steel race one, thin enough to fear a speed bump, and loud enough to be a decision rather than a purchase.',
    priceCredits: 34000,
    massKg: 6.4,
    /*
     * Flows no better than the straight-through below it — there is not much left to win
     * once the baffles are gone — so what the money buys is 4.8 kg off the back of the
     * car and a note nothing else makes. Everything it gives back it gives back harder
     * than T4 does, which is the whole of §7A's "a T5 is not a mandatory upgrade": a
     * street car is better off two tiers down and thirty thousand credits richer.
     */
    effects: {
      scale: {
        engineTorque: 1.075,
        engineBraking: 0.9,
        efficiency: 0.95,
        /*
         * Thin-wall titanium is where a race system's weight actually goes, and it is the
         * first thing under the car to be destroyed by a kerb or a badly judged ramp.
         * Small, because it is one component hanging off a monocoque — but real, and the
         * honest reason this is not simply the lightest good exhaust.
         */
        toughness: 0.98,
      },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'], sizeClasses: ['sedan'] },
    sprite: {
      variant: 'titanium',
      anchor: 'exhaust',
      tintable: false,
      emissive: false,
      coversStock: true,
    },
    audio: {
      family: 'exhaust',
      profile: 'titanium',
      gain: 1.6,
      pitchScale: 1.08,
      brightnessHz: 8600,
    },
    iconAssetId: 'ui_part_exhaust_titanium',
  },

  // ---------------------------------------------------------------------------
  // Headers — where the two agree
  // ---------------------------------------------------------------------------
  //
  // Primary length chooses a rev range rather than simply opening the path up, which is
  // why the module's trade-off is sharpest here: the T2 is the only header with no
  // downside at all, and every tier above it buys the top of the range with the bottom.

  {
    id: 'part_headers_stock',
    slot: 'headers',
    category: 'performance',
    tier: 1,
    labels: ['I', 'A'],
    identity: 'Cast Manifold',
    displayName: 'Cast Exhaust Manifold',
    description:
      'The cast-iron log the engine was built around: heavy, quietly restrictive, and effectively indestructible.',
    priceCredits: 0,
    massKg: 9.6,
    effects: {},
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    /*
     * 5200 Hz: high enough that the manifold is never the restriction on a road exhaust,
     * low enough that thick cast iron audibly takes the edge off a race one. A player who
     * buys a titanium system and leaves the factory log on it hears a duller version of
     * what they paid for, which is both true and a useful nudge.
     */
    audio: {
      family: 'exhaust',
      profile: 'cast_log',
      gain: 0.95,
      pitchScale: 0.99,
      brightnessHz: 5200,
    },
    iconAssetId: 'ui_part_headers_stock',
  },
  {
    id: 'part_headers_shorty',
    slot: 'headers',
    category: 'performance',
    tier: 2,
    labels: ['I', 'A'],
    identity: 'Shorty Headers',
    displayName: 'Shorty Headers',
    description:
      'Tubular primaries in the factory footprint. A small gain everywhere, two kilos off the front of the engine, and nothing given back.',
    priceCredits: 950,
    massKg: 7.2,
    effects: {
      scale: { engineTorque: 1.02 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: {
      family: 'exhaust',
      profile: 'shorty',
      gain: 1.03,
      pitchScale: 1.01,
      brightnessHz: 6800,
    },
    iconAssetId: 'ui_part_headers_shorty',
  },
  {
    id: 'part_headers_long_tube',
    slot: 'headers',
    category: 'performance',
    tier: 3,
    labels: ['I', 'A'],
    identity: 'Long-Tube',
    displayName: 'Long-Tube Headers',
    description:
      'Long primaries that move the best of the engine up past 4000 rpm and take the bottom end with them: a lumpier idle, a lazier throttle, and less to lean on when you lift.',
    priceCredits: 3800,
    massKg: 8.8,
    /*
     * The clearest case in the module of a downside that has to be written sideways.
     * What long primaries do is shift the scavenging resonance up the range, and
     * `applyEngine` will not let a bolt-on reshape the curve to say so. These three
     * numbers are that shift expressed as what the driver feels below 3000 rpm — and they
     * are why the shorty above stays the right header for a car that lives in traffic.
     */
    effects: {
      scale: {
        engineTorque: 1.05,
        // A longer path from valve to where the pulse helps: the pedal takes longer to do
        // anything low down, even though the engine ends up making more everywhere.
        throttleResponseTime: 1.06,
        engineBraking: 0.93,
      },
      // Reversion at idle. Enough to be lumpy, and to cost a little fuel standing still.
      delta: { idleRpm: 60 },
    },
    compatibility: { fuelTypes: ['petrol', 'diesel'] },
    sprite: null,
    audio: {
      family: 'exhaust',
      profile: 'long_tube',
      gain: 1.1,
      pitchScale: 1.03,
      brightnessHz: 7800,
    },
    iconAssetId: 'ui_part_headers_long_tube',
  },
  {
    id: 'part_headers_equal_length_race',
    slot: 'headers',
    category: 'performance',
    tier: 4,
    labels: ['I', 'A'],
    identity: 'Equal-Length',
    displayName: 'Equal-Length Race Headers',
    description:
      'Matched primaries for the cleanest pulse this engine can make — the heaviest header here, hot enough to cook the bay it loops through, and with nothing at all left below 3500 rpm.',
    priceCredits: 12500,
    massKg: 10.4,
    effects: {
      scale: {
        engineTorque: 1.075,
        throttleResponseTime: 1.09,
        engineBraking: 0.9,
        /*
         * Equal length means the near cylinders' primaries have to loop to catch the far
         * ones up, and all that extra unshielded pipe radiates into the engine bay.
         * Heavier *and* hotter than the T3, on top of giving more away at the bottom: the
         * extra 2.5% is a track number, and it is priced and penalised as one.
         */
        engineCooling: 0.95,
      },
      delta: { idleRpm: 100 },
    },
    compatibility: {
      fuelTypes: ['petrol', 'diesel'],
      /*
       * A manifold cannot flow through a silencer that will not pass it. Behind the
       * factory system this part is pure downside — heavier, lazier, hotter and inaudible
       * — so it is gated rather than sold to somebody who would only ever feel the cost.
       */
      requires: [{ slot: 'exhaust', minTier: 3 }],
    },
    sprite: null,
    audio: {
      family: 'exhaust',
      profile: 'equal_length',
      gain: 1.15,
      pitchScale: 1.05,
      brightnessHz: 9000,
    },
    iconAssetId: 'ui_part_headers_equal_length_race',
  },
]);
