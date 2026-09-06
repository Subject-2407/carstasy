/**
 * Intersections and their traffic signals (SRS §7.3.8, §9.3 "connection to
 * intersections", "traffic rules").
 *
 * ## Why this is authored and not generated
 *
 * A junction is **semantics**, and generation may produce volume but never semantics
 * (CLAUDE.md invariant 15). It is a break in the road network, a node lanes turn
 * through, a set of crossings pedestrians are entitled to use, and a rule about who may
 * proceed — none of which a scatter of props can invent. So intersections live in the
 * area definition beside the roads and the paths, are baked into `area.json`, and the
 * generator only ever *reads* them, to keep a facade from being built across one.
 *
 * That also settles a question the content pass raised: a traffic signal used to be a
 * `PropScatter` like a bin, dropped every couple of hundred metres with nothing behind
 * it. A signal with no junction is a prop that lies. Signals are now a property of an
 * intersection and there is exactly one place either can come from.
 *
 * Authoring 64 km of them by hand is not the alternative to generating them — an area
 * source is code, and Hollywood writes its junctions with a loop the same way it
 * already writes its crossings. What matters is that the result is *data in the baked
 * package*, with stable ids, rather than something re-derived per chunk.
 *
 * ## Signals are a function of time, not a state machine
 *
 * Nothing here ticks. `signalAt` maps a clock reading to an aspect, and that is the
 * whole model:
 *
 * - it is **deterministic and shared**, so the client's prediction and the server's
 *   authority cannot drift (invariant 2) — there is no accumulated state to drift;
 * - a signal costs nothing when nobody is looking at it, which matters when an area
 *   has three hundred of them and four are on screen;
 * - and a chunk streaming back in shows the light the rest of the street is showing,
 *   rather than restarting its cycle from red.
 *
 * The same pattern the props' sway and glow already use (`prop-motion.ts`), for the
 * same reason. Note this module never reads a clock itself: the caller passes one in,
 * which is what keeps the function pure and what lets the server pass its own.
 *
 * ## One program, two streets
 *
 * `TrafficSignal.phases` describes the **boulevard's** aspect only. The cross street's
 * is *derived* (`crossAspectAt`) rather than authored, and that is a rule and not a
 * shortcut: two independently written programs at one junction is exactly how a green
 * light and a walk signal end up lit at the same time. A derived complement cannot
 * contradict itself.
 */

import {
  INTERSECTION_KERB_RETURN_M,
  SIGNAL_ALL_RED_SECONDS,
  SIGNAL_CROSS_AMBER_SECONDS,
  STOP_LINE_SETBACK_M,
} from '@carstasy/game-data';
import type {
  DriveSide,
  Facing,
  IntersectionArm,
  IntersectionId,
  NodeId,
  PedestrianPathId,
  RoadId,
  SignalApproach,
  SignalAspect,
  SignalId,
} from '@carstasy/shared-types';

/** One step of a signal's cycle. */
export interface SignalPhase {
  aspect: SignalAspect;
  /** How long it holds, seconds. Must be greater than zero. */
  seconds: number;
}

/** A signal head controlling one intersection. */
export interface TrafficSignal {
  id: SignalId;
  /**
   * Artwork for the head, unlit.
   *
   * The lenses and the countdown digits are *derived* from it at draw time the way
   * every other emissive companion is, so swapping the head for a different one is a
   * change of asset id and nothing else (invariant 10).
   */
  assetId: string;
  /**
   * The **boulevard's** aspect over one cycle, in order. The cross street's is derived.
   *
   * Ordinary order is green, amber, red; nothing here requires that, because a junction
   * on a slip road might legitimately rest on red.
   */
  phases: readonly SignalPhase[];
  /**
   * Seconds this signal is shifted into its own cycle.
   *
   * What stops a boulevard of identical junctions changing in unison, which reads as a
   * light show rather than as a street. A real corridor offsets its signals to make a
   * green wave; this is the same number, and P10-T7 can tune it into one.
   */
  offsetSeconds: number;
}

/**
 * A junction where a cross street meets the road.
 *
 * The cross street itself is **not a `Road`**. A road's lanes run along x, and this one
 * runs into the screen where there is no x to run along — so there is nothing for a
 * lane to be, and inventing one would put a navigable surface in the data that no
 * vehicle can ever occupy. What the junction does carry is everything a car on the
 * *boulevard* needs: where the mouth is, where to stop, and what the light says.
 */
export interface Intersection {
  id: IntersectionId;
  /** The road this junction interrupts. */
  roadId: RoadId;
  /** Centre of the mouth along that road, metres. */
  xM: number;
  /** How much of the boulevard the mouth spans, metres. */
  widthM: number;
  /**
   * Which sides the cross street runs off to. Both is a four-way, one is a T.
   *
   * Never empty — a junction with no arms is a stop line in the middle of nowhere.
   */
  arms: readonly IntersectionArm[];
  /** The junction node lanes turn through. */
  nodeId: NodeId;
  /** Absent on an unsignalised junction, which is most of them outside a city centre. */
  signal?: TrafficSignal;
  /** The crossings at this junction, authored as ordinary pedestrian paths. */
  crossingPathIds: readonly PedestrianPathId[];
}

// ---------------------------------------------------------------------------
// The artwork a junction needs
// ---------------------------------------------------------------------------

/**
 * The road kit every junction draws, whatever region it is in.
 *
 * Fixed ids rather than per-junction data, the same way `road_kerb_far_01` is: these
 * are infrastructure, not a choice an author makes. What *is* a choice — which signal
 * head a junction hangs — is `TrafficSignal.assetId`, and swapping that swaps the
 * lenses and the countdown with it.
 */
export const JUNCTION_TEXTURES = Object.freeze({
  /** The kerb up each side of an arm, tiled vertically and mirrored for the far side. */
  sideKerb: 'road_junction_side_kerb_01',
  /** The crossing over an arm: stripes seen end-on, compressed. Tiled horizontally. */
  armCrossing: 'road_crossing_zebra_cross_01',
  /** One lane deep, four pixels along the street. */
  stopLine: 'road_marking_stopline_01',
});

/**
 * The flat surface of a junction box, in the same material as the road around it.
 *
 * A junction is part of the street it is cut into, and that street changes material
 * along its length — so an arm's surface is *derived from the district's own lane
 * tile* rather than authored per junction or baked into a panel. `road_concrete_lane_02`
 * gives `road_concrete_junction_01`, and a stretch nobody has forged a junction surface
 * for falls back to its lane tile, which bands a little but is never missing.
 *
 * Flat rather than the lane tile itself because a lane tile carries the crown of a
 * lane: a light-dark-light gradient built to tile *along* the street. Run up an arm it
 * repeats every twenty pixels and the cross street reads as a ladder.
 */
export function junctionSurfaceAssetId(laneAssetId: string): string | null {
  const match = /^road_([a-z]+)_lane_\d+$/.exec(laneAssetId);
  return match === null ? null : `road_${match[1] as string}_junction_01`;
}

/** The countdown font, indexed by digit. */
export const SIGNAL_DIGIT_ASSET_IDS: readonly string[] = Object.freeze(
  Array.from({ length: 10 }, (_, digit) => `road_signal_digit_0${digit}`),
);

/**
 * The lit-lens overlay for one aspect of a signal head.
 *
 * Derived from the head's own id, the same shape `glowAssetId` uses for every other
 * emissive companion: the index moves to the end so `..._traffic_signal_01` becomes
 * `..._traffic_signal_lens_red_01`. Deriving it rather than authoring three more ids
 * per junction is what keeps a new signal head from needing a schema change — drop four
 * files in and point `assetId` at the first of them.
 */
export function signalLensAssetId(assetId: string, aspect: SignalAspect): string {
  const match = /^(.*)_(\d+)$/.exec(assetId);
  if (match === null) return `${assetId}_lens_${aspect}`;
  return `${match[1] as string}_lens_${aspect}_${match[2] as string}`;
}

/**
 * The spill a lit lens throws after dark, derived the same way the lens is.
 *
 * A second overlay rather than part of the first, because the two are on different
 * switches: the lens burns all day and the bloom only appears when the streetlights do.
 * A lamp haloed at noon looks like a rendering error; one with no halo at midnight
 * looks switched off.
 */
export function signalBloomAssetId(assetId: string, aspect: SignalAspect): string {
  const match = /^(.*)_(\d+)$/.exec(assetId);
  if (match === null) return `${assetId}_bloom_${aspect}`;
  return `${match[1] as string}_bloom_${aspect}_${match[2] as string}`;
}

/** Every asset one signal head can ever show. */
export function signalAssetIds(signal: TrafficSignal): readonly string[] {
  const aspects = ['red', 'amber', 'green'] as const;
  return [
    signal.assetId,
    ...aspects.map((aspect) => signalLensAssetId(signal.assetId, aspect)),
    ...aspects.map((aspect) => signalBloomAssetId(signal.assetId, aspect)),
    ...SIGNAL_DIGIT_ASSET_IDS,
  ];
}

/**
 * Every asset an area's junctions can draw, sorted.
 *
 * What a manifest needs. Returns nothing at all for an area with no junctions, so the
 * five areas that have none do not preload a junction kit they will never use.
 */
export function intersectionAssetIds(
  intersections: readonly Intersection[],
): readonly string[] {
  if (intersections.length === 0) return [];
  const ids = new Set<string>(Object.values(JUNCTION_TEXTURES));
  for (const intersection of intersections) {
    if (intersection.signal === undefined) continue;
    for (const id of signalAssetIds(intersection.signal)) ids.add(id);
  }
  return [...ids].sort();
}

/** Whether a junction has an arm on a given side. */
export function hasArm(intersection: Intersection, arm: IntersectionArm): boolean {
  return intersection.arms.includes(arm);
}

/** A junction with arms on both sides. */
export function isFourWay(intersection: Intersection): boolean {
  return hasArm(intersection, 'far') && hasArm(intersection, 'near');
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** A span along the road, metres. */
export interface Span {
  startM: number;
  endM: number;
}

/** The mouth itself: the stretch of kerb and pavement the cross street replaces. */
export function intersectionMouth(intersection: Intersection): Span {
  const half = intersection.widthM / 2;
  return { startM: intersection.xM - half, endM: intersection.xM + half };
}

/**
 * The mouth plus its kerb returns: everything a junction occupies.
 *
 * What the generator must leave alone. A facade built across this stands in the cross
 * street; a bin scattered into it stands in the road.
 */
export function intersectionClearance(intersection: Intersection): Span {
  const mouth = intersectionMouth(intersection);
  return {
    startM: mouth.startM - INTERSECTION_KERB_RETURN_M,
    endM: mouth.endM + INTERSECTION_KERB_RETURN_M,
  };
}

/**
 * Where a car travelling in `facing` must stop, metres.
 *
 * On the approach side of the mouth, set back far enough to leave the junction box
 * clear. `Facing.Right` (+1) approaches from the left and stops before the mouth
 * begins; the opposite direction stops after it ends. Never assumes a direction
 * (invariant 4).
 */
export function stopLineM(intersection: Intersection, facing: Facing): number {
  const mouth = intersectionMouth(intersection);
  return facing >= 0 ? mouth.startM - STOP_LINE_SETBACK_M : mouth.endM + STOP_LINE_SETBACK_M;
}

/** Whether a world x lies inside a junction's mouth. */
export function inMouth(intersection: Intersection, xM: number): boolean {
  const mouth = intersectionMouth(intersection);
  return xM >= mouth.startM && xM <= mouth.endM;
}

/** Whether a world x lies inside a junction's clearance. */
export function inClearance(intersection: Intersection, xM: number): boolean {
  const span = intersectionClearance(intersection);
  return xM >= span.startM && xM <= span.endM;
}

/**
 * The junctions whose clearance overlaps a span, in road order.
 *
 * Clearance rather than mouth, because a caller asking "what is in this chunk" wants
 * the junction whose kerb return reaches into it even when its centre does not.
 */
export function intersectionsInSpan(
  intersections: readonly Intersection[],
  startM: number,
  endM: number,
): readonly Intersection[] {
  return intersections
    .filter((intersection) => {
      const span = intersectionClearance(intersection);
      return span.endM >= startM && span.startM <= endM;
    })
    .sort((a, b) => a.xM - b.xM);
}

/**
 * The next junction a vehicle at `xM` travelling in `facing` will reach.
 *
 * The query P10-T7's traffic AI is built on: a car needs the junction ahead of it, not
 * the one it is standing in, so a junction whose stop line is already behind the
 * vehicle is skipped.
 */
export function nextIntersection(
  intersections: readonly Intersection[],
  xM: number,
  facing: Facing,
): Intersection | null {
  const ahead = intersections.filter((intersection) =>
    facing >= 0 ? stopLineM(intersection, facing) >= xM : stopLineM(intersection, facing) <= xM,
  );
  if (ahead.length === 0) return null;
  return ahead.reduce((nearest, intersection) =>
    Math.abs(intersection.xM - xM) < Math.abs(nearest.xM - xM) ? intersection : nearest,
  );
}

// ---------------------------------------------------------------------------
// The signal program
// ---------------------------------------------------------------------------

/** What a signal is showing, and for how much longer. */
export interface SignalReading {
  aspect: SignalAspect;
  /** Seconds until this aspect changes. */
  secondsRemaining: number;
  /** How long this phase runs in total, so a caller can work out how far through it is. */
  phaseSeconds: number;
  /** Index into `phases`. */
  phaseIndex: number;
}

/** How long one full cycle takes, seconds. */
export function signalCycleSeconds(signal: TrafficSignal): number {
  return signal.phases.reduce((total, phase) => total + phase.seconds, 0);
}

/**
 * What the boulevard's signal shows at a given moment.
 *
 * `seconds` is any clock both ends of the wire agree on — the client passes the
 * region's own, the server will pass the same. Negative values are handled, because a
 * clock offset can legitimately push a reading before zero and a modulo that returns
 * a negative index silently shows the wrong colour rather than failing.
 */
export function signalAt(signal: TrafficSignal, seconds: number): SignalReading {
  const cycle = signalCycleSeconds(signal);
  const fallback: SignalReading = {
    aspect: 'red',
    secondsRemaining: 0,
    phaseSeconds: 0,
    phaseIndex: 0,
  };
  // A signal with no phases, or phases of no length, is invalid data the validator
  // rejects — but a renderer that reaches one should show red, not divide by zero.
  if (cycle <= 0) return fallback;

  let t = (seconds + signal.offsetSeconds) % cycle;
  if (t < 0) t += cycle;

  let elapsed = 0;
  for (const [phaseIndex, phase] of signal.phases.entries()) {
    if (t < elapsed + phase.seconds) {
      return {
        aspect: phase.aspect,
        secondsRemaining: elapsed + phase.seconds - t,
        phaseSeconds: phase.seconds,
        phaseIndex,
      };
    }
    elapsed += phase.seconds;
  }
  return fallback;
}

/**
 * What the cross street's signal shows — derived, never authored.
 *
 * The rule: the cross street is red whenever the boulevard is not, and runs while the
 * boulevard is red, less an all-red clearance at each end and an amber of its own
 * before the boulevard's green returns. A boulevard red shorter than those together
 * never releases the cross street at all, which is the correct answer for a junction
 * whose red is only a pedestrian phase.
 */
export function crossAspectAt(signal: TrafficSignal, seconds: number): SignalAspect {
  const main = signalAt(signal, seconds);
  if (main.aspect !== 'red') return 'red';

  const intoRed = main.phaseSeconds - main.secondsRemaining;
  // The boulevard has only just stopped; the box is still emptying.
  if (intoRed < SIGNAL_ALL_RED_SECONDS) return 'red';
  // The boulevard is about to move again.
  if (main.secondsRemaining <= SIGNAL_ALL_RED_SECONDS) return 'red';
  if (main.secondsRemaining <= SIGNAL_ALL_RED_SECONDS + SIGNAL_CROSS_AMBER_SECONDS) return 'amber';
  return 'green';
}

// ---------------------------------------------------------------------------
// The four ways in
// ---------------------------------------------------------------------------

/** The approach a vehicle travelling along the boulevard is using. */
export function roadApproach(facing: Facing): SignalApproach {
  return facing >= 0 ? 'forward' : 'backward';
}

/** The approach a vehicle coming out of one of the arms is using. */
export function armApproach(arm: IntersectionArm): SignalApproach {
  return arm === 'far' ? 'far' : 'near';
}

/**
 * What one of the four approaches sees.
 *
 * The query the traffic AI will actually make: a vehicle knows which way it is going
 * and asks what *its* light says, rather than having to know that the boulevard runs
 * one program and the cross street runs its complement.
 *
 * Both boulevard approaches share an aspect and both arms share the other, which is an
 * ordinary two-phase junction and is what makes "one side red means the other side can
 * go" true. Answering per approach rather than per *phase* is what leaves room for a
 * junction that does not work that way — a protected turn, a staggered crossroads —
 * without every caller having to change.
 */
export function approachAspectAt(
  signal: TrafficSignal,
  approach: SignalApproach,
  seconds: number,
): SignalAspect {
  return approach === 'forward' || approach === 'backward'
    ? signalAt(signal, seconds).aspect
    : crossAspectAt(signal, seconds);
}

/**
 * The kerb a signal head serving an approach stands on.
 *
 * Traffic reads the head on **its own side of the road**, and which side that is
 * depends on the country: driving on the right, the kerb to your right is the near one
 * when you are travelling `+x` and the far one when you are travelling `-x`. Los
 * Angeles drives on the right, so the head a rightward driver reads is the one on the
 * near pavement — in front of the car, from the camera's point of view, which is a real
 * cost and the correct answer anyway.
 *
 * Region data rather than a constant (`Region.driveSide`), so a left-hand region puts
 * its heads on the other kerb with no code change at all.
 */
export function signalKerbFor(driveSide: DriveSide, facing: Facing): IntersectionArm {
  const rightHandSide: IntersectionArm = facing >= 0 ? 'near' : 'far';
  return driveSide === 'right' ? rightHandSide : rightHandSide === 'near' ? 'far' : 'near';
}

/**
 * Whether pedestrians may start crossing the boulevard.
 *
 * The same complement the cross street runs on, and deliberately the same function
 * rather than a second opinion about it: a crossing is safe exactly when the traffic
 * it spans is stopped.
 */
export function pedestrianMayCross(signal: TrafficSignal, seconds: number): boolean {
  return crossAspectAt(signal, seconds) === 'green';
}

/**
 * The number a countdown head displays, in whole seconds.
 *
 * Rounded **up**, so the display reaches zero at the instant the aspect changes rather
 * than a second before it — a light that shows 0 while still red is the one thing a
 * countdown must never do. Clamped to two digits, because the head has room for two.
 */
export function signalCountdown(reading: SignalReading): number {
  return Math.max(0, Math.min(99, Math.ceil(reading.secondsRemaining)));
}
