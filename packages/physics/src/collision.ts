/**
 * Collision detection and impulse response (P1-T6).
 *
 * Side-view collisions are longitudinal: two cars on the same stretch of road meet
 * along x. So overlap is tested as a full AABB — a car on an overpass or in another
 * lane must not collide with one below or beside it — while the *impulse* is solved in
 * one dimension along x, which is where all the momentum is.
 *
 * Everything here is deterministic and server-authoritative. Damage results are
 * explicitly the server's to decide, so this returns the
 * severity and the impact direction rather than applying damage: the client predicts
 * the bounce so the car does not visibly pass through anything, and the server decides
 * what it cost.
 */

import { AVATAR_HEIGHT_M, GRAVITY_MS2 } from '@carstasy/game-data';
import { Facing } from '@carstasy/shared-types';
import type { Aabb } from '@carstasy/shared-types';
import { normalizeZero } from '@carstasy/utilities';
import { computeAeroDownforceN } from './tyre.js';

/**
 * How much of the closing speed is returned rather than absorbed.
 *
 * Cars are not billiard balls: a road-speed impact between two of them is mostly
 * plastic, and crumpling is what absorbs the energy. A high restitution here makes
 * every touch a bounce, which reads as comedy rather than as a crash.
 */
export const VEHICLE_RESTITUTION = 0.18;

/** Walls, barriers and buildings give back a little more than a car does. */
export const STATIC_RESTITUTION = 0.3;

/**
 * Closing speed below which a contact is treated as a nudge, m/s.
 *
 * Without it, two cars resting against each other exchange tiny impulses forever and
 * jitter against one another.
 */
export const CONTACT_SPEED_THRESHOLD_MS = 0.25;

/** Closing speed at which an impact counts as maximum severity, m/s (~108 km/h). */
export const MAX_SEVERITY_SPEED_MS = 30;

/** Restitution for vehicle-to-vehicle side collisions (movie-style lateral shove). */
export const SIDE_COLLISION_RESTITUTION = 0.36;

/** Lateral closing speed below which side contact is treated as a gentle nudge, m/s. */
export const SIDE_CONTACT_SPEED_THRESHOLD_MS = 0.2;

/** Lateral closing speed corresponding to maximum side-impact severity, m/s. */
export const MAX_SIDE_SEVERITY_SPEED_MS = 7.5;

/** Longitudinal relative speed above which side contact scrapes metal even at low lateral speed, m/s. */
export const SIDE_SCRAPE_SPEED_MIN_MS = 3.0;

/** Metal-on-metal longitudinal friction factor during a vehicle side collision. */
const SIDE_SCRAPE_FRICTION_COEFF = 0.08;

/** Where an impact landed, relative to the way the vehicle faces. */
export const ImpactSide = {
  Front: 'front',
  Rear: 'rear',
  Left: 'left',
  Right: 'right',
} as const;
export type ImpactSide = (typeof ImpactSide)[keyof typeof ImpactSide];

/**
 * How much of the depth axis a vehicle occupies, metres.
 *
 * Deliberately narrower than a real car against a lane spacing of 1.25 m, because the
 * spacing is a *drawn* depth rather than a real road width — a literal 1.8 m body would
 * have cars in adjacent lanes permanently in contact. At this width two cars sharing a
 * lane collide, two on neighbouring centrelines clear each other, and a car straddling
 * the line can hit traffic in both. That last case is the point: since a vehicle may now
 * sit anywhere across the carriageway, "same lane" is no longer a thing to compare, and
 * an overlap test is what replaces it.
 *
 * The window is narrow and worth writing down, because it was missed once. Two bodies
 * overlap when their centres are closer than one extent (`lateralsOverlap` halves it per
 * body and adds the two back together), so with lanes 1.25 m apart:
 *
 *   straddling the line puts a car 0.625 m from each lane's centre, so the extent must
 *   be **greater than 0.625** for it to reach either;
 *   two cars on neighbouring centrelines are 1.25 m apart, so it must be **at most
 *   1.25** for them to clear.
 *
 * Set to `0.62 m` for tighter side-by-side clearance (just under the 0.625 m lane midpoint).
 */
export const VEHICLE_LATERAL_EXTENT_M = 0.62;

/**
 * Tight ground-contact depth extents of a vehicle against an on-foot avatar, metres.
 *
 * Vehicle-to-vehicle lane collisions still use `VEHICLE_LATERAL_EXTENT_M` so
 * lane-straddling rules stay intact. For a pedestrian walking around a car, both sides
 * are much tighter around the tyre contact line: ~10 px clearance on the near/down side
 * (`0.08 + 0.08 = 0.16 m`) and ~16 px on the far/up side (`0.17 + 0.08 = 0.25 m`).
 */
export const VEHICLE_PEDESTRIAN_LATERAL_FAR_EXTENT_M = 0.17;
export const VEHICLE_PEDESTRIAN_LATERAL_NEAR_EXTENT_M = 0.08;

/** Horizontal width of a standing avatar along x, metres. */
export const AVATAR_BODY_WIDTH_M = 0.55;

/**
 * Depth footprint of a standing avatar across the street, metres.
 *
 * Tight (`±0.08 m`, ~5 px each side) so an avatar's feet can walk right up to a car's
 * near-side tyre line (~10 px total clearance) without clipping through the vehicle.
 */
export const AVATAR_LATERAL_EXTENT_M = 0.16;

/** Nominal mass of a standing avatar, kg. */
export const AVATAR_MASS_KG = 75;

/** The minimum a collidable thing must tell the solver about itself. */
export interface CollisionBody {
  /** World position of the ground-contact centreline, metres. */ 
  positionM: number;
  /**
   * Position across the depth of the scene, metres. Optional, defaulting to zero, so a
   * single-lane test strip and the Phase 1 callers need not supply one.
   */
  lateralM?: number;
  /** Depth footprint. Defaults to `VEHICLE_LATERAL_EXTENT_M`. */
  lateralExtentM?: number;
  /** Optional asymmetric depth extent away from the camera (`-lateralM`). Defaults to half `lateralExtentM`. */
  lateralFarExtentM?: number;
  /** Optional asymmetric depth extent toward the camera (`+lateralM`). Defaults to half `lateralExtentM`. */
  lateralNearExtentM?: number;
  altitudeM: number;
  velocityMs: number;
  /** Lateral velocity across the depth axis, m/s. Optional, defaulting to zero. */
  lateralVelocityMs?: number;
  /** Active longitudinal drive traction force, N. Optional, used for moving side-shove authority. */
  tractionForceN?: number;
  /** Live tyre-surface grip coefficient (includes compound, wear, suspension, temp, surface). */
  gripCoefficient?: number;
  /** Centre-of-gravity height above ground, metres. Lower CG resists lateral shove better. */
  cgHeightM?: number;
  /** Effective aerodynamic downforce pressing tyres into the road at current speed, N. */
  aeroDownforceN?: number;
  massKg: number;
  bodyLengthM: number;
  bodyHeightM: number;
  facing: Facing;
}

function lateralRange(body: CollisionBody): { min: number; max: number } {
  const center = body.lateralM ?? 0;
  const half = (body.lateralExtentM ?? VEHICLE_LATERAL_EXTENT_M) / 2;
  return {
    min: center - (body.lateralFarExtentM ?? half),
    max: center + (body.lateralNearExtentM ?? half),
  };
}

/**
 * How deeply two bodies overlap across the depth axis (lateralM), metres.
 * Zero when they are separated in depth.
 */
export function lateralOverlapDepthM(a: CollisionBody, b: CollisionBody): number {
  const rangeA = lateralRange(a);
  const rangeB = lateralRange(b);
  const overlap = Math.min(rangeA.max, rangeB.max) - Math.max(rangeA.min, rangeB.min);
  return overlap > 0 ? overlap : 0;
}

/**
 * Whether two bodies are close enough across the road to touch at all.
 *
 * The gate the header always claimed existed and never had: the box test uses
 * *altitude* for its y axis, which separates an overpass from the road beneath it but
 * says nothing about two cars side by side. Without this, every vehicle in the region
 * collides with every other one at the same x regardless of which lane it is in.
 */
export function lateralsOverlap(a: CollisionBody, b: CollisionBody): boolean {
  return lateralOverlapDepthM(a, b) > 0;
}

/** Build a canonical `CollisionBody` for a vehicle. Pass `pedestrian: true` for tight on-foot clearance. */
export function vehicleCollisionBody(
  state: {
    positionM: number;
    lateralM?: number;
    lateralVelocityMs?: number;
    tractionForceN?: number;
    gripCoefficient?: number;
    altitudeM: number;
    velocityMs: number;
    facing: Facing;
  },
  chassis: {
    massKg: number;
    bodyLengthM: number;
    bodyHeightM: number;
    cgHeightM?: number;
    liftCoefficient?: number;
    dragAreaM2?: number;
  },
  options: { pedestrian?: boolean } = {},
): CollisionBody {
  const aeroDownforceN =
    chassis.liftCoefficient !== undefined && chassis.liftCoefficient !== 0
      ? computeAeroDownforceN(
          {
            liftCoefficient: chassis.liftCoefficient,
            dragAreaM2: chassis.dragAreaM2 ?? 0.7,
          },
          state.velocityMs,
        )
      : 0;
  return {
    positionM: state.positionM,
    lateralM: state.lateralM ?? 0,
    lateralVelocityMs: state.lateralVelocityMs ?? 0,
    ...(state.tractionForceN !== undefined ? { tractionForceN: state.tractionForceN } : {}),
    ...(state.gripCoefficient !== undefined ? { gripCoefficient: state.gripCoefficient } : {}),
    ...(chassis.cgHeightM !== undefined ? { cgHeightM: chassis.cgHeightM } : {}),
    ...(aeroDownforceN > 0 ? { aeroDownforceN } : {}),
    lateralExtentM: VEHICLE_LATERAL_EXTENT_M,
    ...(options.pedestrian === true
      ? {
          lateralFarExtentM: VEHICLE_PEDESTRIAN_LATERAL_FAR_EXTENT_M,
          lateralNearExtentM: VEHICLE_PEDESTRIAN_LATERAL_NEAR_EXTENT_M,
        }
      : {}),
    altitudeM: state.altitudeM,
    velocityMs: state.velocityMs,
    massKg: chassis.massKg,
    bodyLengthM: chassis.bodyLengthM,
    bodyHeightM: chassis.bodyHeightM,
    facing: state.facing,
  };
}

/** Build a canonical `CollisionBody` for a standing avatar. */
export function avatarCollisionBody(avatar: {
  positionM: number;
  lateralM: number;
  altitudeM: number;
  velocityMs: number;
  facing: Facing;
}): CollisionBody {
  return {
    positionM: avatar.positionM,
    lateralM: avatar.lateralM,
    lateralExtentM: AVATAR_LATERAL_EXTENT_M,
    altitudeM: avatar.altitudeM,
    velocityMs: avatar.velocityMs,
    massKg: AVATAR_MASS_KG,
    bodyLengthM: AVATAR_BODY_WIDTH_M,
    bodyHeightM: AVATAR_HEIGHT_M,
    facing: avatar.facing,
  };
}

/** Axis-aligned box for a body, in world metres. */
export function bodyAabb(body: CollisionBody): Aabb {
  return {
    x: body.positionM - body.bodyLengthM / 2,
    // The origin is at ground contact, so the box extends *upward*.
    y: body.altitudeM - body.bodyHeightM,
    width: body.bodyLengthM,
    height: body.bodyHeightM,
  };
}

export function aabbsOverlap(a: Aabb, b: Aabb): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * How deeply two boxes overlap along x, metres. Zero when they do not overlap at all.
 *
 * The y test is a gate, not a resolution axis: vertical separation means no collision,
 * but a collision that does happen is resolved entirely along x.
 */
export function overlapDepthM(a: Aabb, b: Aabb): number {
  if (!aabbsOverlap(a, b)) return 0;
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
}

export interface ImpactReport {
  /** Closing speed at the moment of contact, m/s. Always positive. */
  closingSpeedMs: number
  /** `0..1`, from closing speed. What the server scales damage from. */
  severity: number
  /** Which end of the vehicle was hit, relative to its facing. */
  side: ImpactSide
  /** Rotation to hand to the direction state machine, in turns. */
  spinTurns: number
}

/**
 * Severity of an impact, `0..1`.
 *
 * Scales with the square of closing speed, because kinetic energy does. A linear
 * mapping makes a 20 km/h scrape and a 60 km/h crash feel like the same event three
 * times over, when the second is nine times the energy.
 */
export function impactSeverity(closingSpeedMs: number): number {
  const normalised = Math.min(1, Math.abs(closingSpeedMs) / MAX_SEVERITY_SPEED_MS);
  return normalised * normalised;
}

/** Which end took the hit, from where the other body was and which way this one faces. */
export function impactSide(body: CollisionBody, otherPositionM: number): ImpactSide {
  const otherIsAhead = (otherPositionM - body.positionM) * body.facing > 0;
  return otherIsAhead ? ImpactSide.Front : ImpactSide.Rear;
}

/**
 * Which flank took a side impact, relative to the vehicle's own left/right frame.
 *
 * Facing right (`+1`): larger `lateralM` (near/camera side) is the vehicle's right flank.
 * Facing left (`-1`): larger `lateralM` (near/camera side) is the vehicle's left flank.
 */
export function impactLateralSide(body: CollisionBody, otherLateralM: number): ImpactSide {
  const otherIsRight = (otherLateralM - (body.lateralM ?? 0)) * body.facing > 0;
  return otherIsRight ? ImpactSide.Right : ImpactSide.Left;
}

/**
 * Rotation imparted by an impact, in turns.
 *
 * A function of severity and of how much heavier the other party is, so being rear-
 * ended by something large spins the car and clipping a bollard does not. Deterministic
 * — no random component — because the server re-simulates this and has to agree
 *, and because a spin that resolves differently on each machine
 * is the most visible desync there is.
 */
export function spinFromImpact(
  severity: number,
  massRatio: number,
  side: ImpactSide,
): number {
  // Below this an impact shoves the car; it does not turn it round.
  if (severity < 0.25) return 0;
  const magnitude = (severity - 0.25) * 1.6 * Math.min(2, massRatio);
  // A rear impact rotates the car the other way from a front one.
  return normalizeZero(side === ImpactSide.Front ? magnitude : -magnitude);
}

export interface VehicleCollisionResult {
  /** Whether the bodies were touching at all. */
  collided: boolean;
  /** True when the contact resolved along the lateral (side-to-side) axis rather than front/rear. */
  isSideCollision: boolean;
  /** New longitudinal velocity for body A, m/s. */
  velocityA: number;
  /** New longitudinal velocity for body B, m/s. */
  velocityB: number;
  /** New lateral velocity for body A after a side impulse, m/s. */
  lateralVelocityA: number;
  /** New lateral velocity for body B after a side impulse, m/s. */
  lateralVelocityB: number;
  /** Longitudinal positional correction for A, metres. Add to its `positionM`. */
  separationA: number;
  /** Longitudinal positional correction for B, metres. Add to its `positionM`. */
  separationB: number;
  /** Lateral positional correction for A, metres. Add to its `lateralM`. */
  separationLateralA: number;
  /** Lateral positional correction for B, metres. Add to its `lateralM`. */
  separationLateralB: number;
  /** `null` when the contact was too gentle to count as an impact. */
  impactA: ImpactReport | null;
  impactB: ImpactReport | null;
}

/**
 * Resolve a collision between two vehicles on the 2D ground plane (`positionM`, `lateralM`).
 *
 * - **Longitudinal (front/rear)** collisions solve a momentum-conserving impulse and
 *   inverse-mass positional separation along `x`.
 * - **Lateral (side-to-side)** collisions separate along `lateralM` (preventing horizontal
 *   teleportation), impart a lateral shove/bounce impulse, apply metal-on-metal scrape
 *   friction along `x`, and report `ImpactSide.Left` / `ImpactSide.Right` per vehicle.
 */
export function resolveVehicleCollision(
  a: CollisionBody,
  b: CollisionBody,
  restitution = VEHICLE_RESTITUTION,
): VehicleCollisionResult {
  const boxA = bodyAabb(a);
  const boxB = bodyAabb(b);
  const latVelA = a.lateralVelocityMs ?? 0;
  const latVelB = b.lateralVelocityMs ?? 0;

  const overlapX = overlapDepthM(boxA, boxB);
  const overlapLat = overlapX > 0 ? lateralOverlapDepthM(a, b) : 0;

  const unchanged: VehicleCollisionResult = {
    collided: false,
    isSideCollision: false,
    velocityA: a.velocityMs,
    velocityB: b.velocityMs,
    lateralVelocityA: latVelA,
    lateralVelocityB: latVelB,
    separationA: 0,
    separationB: 0,
    separationLateralA: 0,
    separationLateralB: 0,
    impactA: null,
    impactB: null,
  };

  if (overlapX <= 0 || overlapLat <= 0) return unchanged;

  const inverseMassA = a.massKg > 0 ? 1 / a.massKg : 0;
  const inverseMassB = b.massKg > 0 ? 1 / b.massKg : 0;
  const inverseMassSum = inverseMassA + inverseMassB;
  if (inverseMassSum === 0) return unchanged;

  const latA = a.lateralM ?? 0;
  const latB = b.lateralM ?? 0;
  const combinedHalfLat =
    ((a.lateralExtentM ?? VEHICLE_LATERAL_EXTENT_M) +
      (b.lateralExtentM ?? VEHICLE_LATERAL_EXTENT_M)) /
    2;
  const isSideCollision =
    overlapLat < overlapX &&
    Math.abs(latB - latA) > 0.05 &&
    overlapLat < combinedHalfLat * 0.75;

  if (isSideCollision) {
    const latDir = latB >= latA ? 1 : -1;
    const latClosing = (latVelA - latVelB) * latDir;
    const scrapeSpeed = Math.abs(a.velocityMs - b.velocityMs);

    // Effective lateral resistance combines every physical factor on the ground plane:
    // 1) Planted normal load = kerb mass + aerodynamic downforce at speed (N / g),
    // 2) Live tyre-surface lateral grip (`gripCoefficient`: compound, wear, suspension, surface),
    // 3) CG stability (lower centre of gravity resists lateral roll/shove better),
    // 4) Planted-tyre static anchor for stationary/idle cars, or directional speed stability
    //    + active drive traction force for moving cars.
    const gripFactorOf = (body: CollisionBody): number =>
      Math.max(0.25, Math.min(1.8, body.gripCoefficient ?? 1));
    const cgStabilityOf = (body: CollisionBody): number => {
      if (body.cgHeightM === undefined) return 1;
      return 1 + Math.max(-0.12, Math.min(0.14, (0.55 - body.cgHeightM) * 0.45));
    };
    const effectivePlantedMass = (body: CollisionBody): number =>
      body.massKg + Math.max(0, body.aeroDownforceN ?? 0) / GRAVITY_MS2;

    const lateralResistanceFactor = (body: CollisionBody): number => {
      const absV = Math.abs(body.velocityMs);
      const grip = gripFactorOf(body);
      const cg = cgStabilityOf(body);
      if (absV < 0.8) return 10 * grip * cg;
      const slowGrip = Math.max(0, 1 - absV / 8);
      const speedStability = Math.min(0.35, absV / 40);
      const powerAuthority = Math.min(0.4, Math.abs(body.tractionForceN ?? 0) / 12000);
      // A car tracking straight down its lane has rolling tyre cornering stiffness
      // resisting sideways displacement (heavier than a car already sliding, lighter than parked).
      const trackingBoost = Math.abs(body.lateralVelocityMs ?? 0) < 0.35 ? 1.55 : 1.0;
      return (1 + slowGrip * slowGrip * 9 + speedStability + powerAuthority) * grip * cg * trackingBoost;
    };
    const effMassA = effectivePlantedMass(a) * lateralResistanceFactor(a);
    const effMassB = effectivePlantedMass(b) * lateralResistanceFactor(b);
    const invEffMassA = effMassA > 0 ? 1 / effMassA : 0;
    const invEffMassB = effMassB > 0 ? 1 / effMassB : 0;
    const invEffMassSum = invEffMassA + invEffMassB;

    // Static lateral tyre friction threshold scales with live tyre/surface grip:
    // dry sticky tyres stay firmly planted while ice/bald tyres break away easily.
    const lateralBreakawayMs = (body: CollisionBody): number => {
      const speedFraction = Math.min(1, Math.abs(body.velocityMs) / 8);
      return (3.0 - speedFraction * 2.45) * gripFactorOf(body);
    };

    const aParked = Math.abs(a.velocityMs) < 0.8;
    const bParked = Math.abs(b.velocityMs) < 0.8;
    const bothMoving = !aParked && !bParked;
    const aAnchored = aParked && !bParked && latClosing * (b.massKg / Math.max(1, a.massKg)) < lateralBreakawayMs(a);
    const bAnchored = bParked && !aParked && latClosing * (a.massKg / Math.max(1, b.massKg)) < lateralBreakawayMs(b);

    const sepShareA = aAnchored ? 0 : bAnchored ? 1 : invEffMassA / invEffMassSum;
    const sepShareB = aAnchored ? 1 : bAnchored ? 0 : invEffMassB / invEffMassSum;
    const separationLateralA = -latDir * overlapLat * sepShareA;
    const separationLateralB = latDir * overlapLat * sepShareB;

    const applyLateralGripResistance = (
      currentLatVel: number,
      rawDeltaLatVel: number,
      body: CollisionBody,
    ): number => {
      const breakawayMs = lateralBreakawayMs(body);
      const mag = Math.abs(rawDeltaLatVel);
      if (mag <= breakawayMs) return normalizeZero(currentLatVel);
      return normalizeZero(currentLatVel + Math.sign(rawDeltaLatVel) * (mag - breakawayMs));
    };

    let nextLatVelA = latVelA;
    let nextLatVelB = latVelB;
    if (latClosing > SIDE_CONTACT_SPEED_THRESHOLD_MS) {
      // Moving side-to-side slams are mostly plastic metal-on-metal shoves (low bounce).
      // Solve the exact impulse first so closing velocity is always fully resolved, then
      // damp the post-impact lateral slide by rolling tyre scrub so cars shove heavily
      // rather than launching like pinballs across multiple lanes.
      const sideRestitution = bothMoving ? 0.08 : SIDE_COLLISION_RESTITUTION;
      const latImpulse = (-(1 + sideRestitution) * latClosing) / invEffMassSum;
      const rawDeltaA = latImpulse * invEffMassA * latDir;
      const rawDeltaB = -latImpulse * invEffMassB * latDir;
      if (bothMoving) {
        const tyreScrubDamping = 0.58;
        const maxSlideMs = 2.6;
        // Rolling tyre cornering-stiffness threshold resists gentle rubs on a car
        // tracking straight in its lane, so pushing it sideways takes real shove force.
        const applyRollingTrackingResistance = (
          initialLatVel: number,
          rawPostLatVel: number,
          body: CollisionBody,
        ): number => {
          const damped = rawPostLatVel * tyreScrubDamping;
          if (Math.abs(initialLatVel) >= 0.35) {
            return normalizeZero(Math.max(-maxSlideMs, Math.min(maxSlideMs, damped)));
          }
          const trackThreshold = 0.65 * gripFactorOf(body);
          const mag = Math.abs(damped);
          if (mag <= trackThreshold) return 0;
          const reduced = Math.sign(damped) * (mag - trackThreshold * 0.65);
          return normalizeZero(Math.max(-maxSlideMs, Math.min(maxSlideMs, reduced)));
        };
        nextLatVelA = applyRollingTrackingResistance(latVelA, latVelA + rawDeltaA, a);
        nextLatVelB = applyRollingTrackingResistance(latVelB, latVelB + rawDeltaB, b);
      } else {
        // One car is parked: the moving striker rebounds while the parked target resists via grip.
        nextLatVelA = aParked
          ? applyLateralGripResistance(latVelA, rawDeltaA, a)
          : normalizeZero(latVelA + rawDeltaA);
        nextLatVelB = bParked
          ? applyLateralGripResistance(latVelB, rawDeltaB, b)
          : normalizeZero(latVelB + rawDeltaB);
      }
    } else if (scrapeSpeed > SIDE_SCRAPE_SPEED_MIN_MS) {
      // High-speed scrape deflects moving cars away from each other proportional to effective mass.
      const deflect = Math.min(1.0, 0.25 + scrapeSpeed * 0.025);
      const deflectImpulse = -deflect / invEffMassSum;
      nextLatVelA = aAnchored
        ? latVelA
        : bothMoving
          ? normalizeZero(latVelA + deflectImpulse * invEffMassA * latDir)
          : applyLateralGripResistance(latVelA, deflectImpulse * invEffMassA * latDir, a);
      nextLatVelB = bAnchored
        ? latVelB
        : bothMoving
          ? normalizeZero(latVelB - deflectImpulse * invEffMassB * latDir)
          : applyLateralGripResistance(latVelB, -deflectImpulse * invEffMassB * latDir, b);
    }

    // Metal-on-metal longitudinal scrape friction pulls both speeds slightly together
    // without dragging a parked/stationary car down the road on a light side rub.
    let nextVelA = a.velocityMs;
    let nextVelB = b.velocityMs;
    if (scrapeSpeed > 0.1) {
      const scrapeFactor = Math.min(
        0.12,
        SIDE_SCRAPE_FRICTION_COEFF * (0.3 + Math.min(1, Math.max(0, latClosing) / 5)),
      );
      const dragImpulse = (-(a.velocityMs - b.velocityMs) * scrapeFactor) / inverseMassSum;
      nextVelA = aAnchored ? a.velocityMs : normalizeZero(a.velocityMs + dragImpulse * inverseMassA);
      nextVelB = bAnchored ? b.velocityMs : normalizeZero(b.velocityMs - dragImpulse * inverseMassB);
    }

    if (
      latClosing <= SIDE_CONTACT_SPEED_THRESHOLD_MS &&
      scrapeSpeed <= SIDE_SCRAPE_SPEED_MIN_MS
    ) {
      return {
        collided: true,
        isSideCollision: true,
        velocityA: nextVelA,
        velocityB: nextVelB,
        lateralVelocityA: nextLatVelA,
        lateralVelocityB: nextLatVelB,
        separationA: 0,
        separationB: 0,
        separationLateralA,
        separationLateralB,
        impactA: null,
        impactB: null,
      };
    }

    const posLatClosing = Math.max(0, latClosing);
    const latNorm = Math.min(1, posLatClosing / MAX_SIDE_SEVERITY_SPEED_MS);
    const scrapeNorm =
      scrapeSpeed > SIDE_SCRAPE_SPEED_MIN_MS
        ? Math.min(1, (scrapeSpeed - SIDE_SCRAPE_SPEED_MIN_MS) / MAX_SEVERITY_SPEED_MS)
        : 0;
    // Calibrated so low-speed rubs produce light scuffs (~0.04-0.12) rather than wrecking panels.
    const severity = Math.min(
      1,
      latNorm * latNorm * 0.72 + scrapeNorm * scrapeNorm * 0.18 + latNorm * scrapeNorm * 0.22,
    );
    const dmgMassA = bothMoving ? effMassA : a.massKg;
    const dmgMassB = bothMoving ? effMassB : b.massKg;
    const severityA = Math.min(
      1,
      severity * Math.min(1.45, Math.max(0.55, dmgMassB / Math.max(1, dmgMassA))),
    );
    const severityB = Math.min(
      1,
      severity * Math.min(1.45, Math.max(0.55, dmgMassA / Math.max(1, dmgMassB))),
    );
    const closingSpeedMs = Math.hypot(posLatClosing, scrapeSpeed);
    const sideA = impactLateralSide(a, latB);
    const sideB = impactLateralSide(b, latA);

    return {
      collided: true,
      isSideCollision: true,
      velocityA: nextVelA,
      velocityB: nextVelB,
      lateralVelocityA: nextLatVelA,
      lateralVelocityB: nextLatVelB,
      separationA: 0,
      separationB: 0,
      separationLateralA,
      separationLateralB,
      impactA: {
        closingSpeedMs,
        severity: severityA,
        side: sideA,
        spinTurns: 0,
      },
      impactB: {
        closingSpeedMs,
        severity: severityB,
        side: sideB,
        spinTurns: 0,
      },
    };
  }

  // Direction from A to B along x. At identical positions, fall back to a stable choice
  // rather than dividing by zero or picking arbitrarily.
  const direction = b.positionM > a.positionM ? 1 : b.positionM < a.positionM ? -1 : 1;

  // Closing speed along that direction. Positive means they are approaching.
  const relativeVelocity = (a.velocityMs - b.velocityMs) * direction;

  // Positional correction happens whether or not there is an impulse, so resting
  // bodies are pushed out of each other rather than sinking together.
  const separationA = -direction * overlapX * (inverseMassA / inverseMassSum);
  const separationB = direction * overlapX * (inverseMassB / inverseMassSum);

  if (relativeVelocity <= CONTACT_SPEED_THRESHOLD_MS) {
    // Touching, but not an impact. Separate them and leave the velocities alone: any
    // impulse here would have the two jittering against each other indefinitely.
    return {
      collided: true,
      isSideCollision: false,
      velocityA: a.velocityMs,
      velocityB: b.velocityMs,
      lateralVelocityA: latVelA,
      lateralVelocityB: latVelB,
      separationA,
      separationB,
      separationLateralA: 0,
      separationLateralB: 0,
      impactA: null,
      impactB: null,
    };
  }

  const impulse = (-(1 + restitution) * relativeVelocity) / inverseMassSum;

  const severity = impactSeverity(relativeVelocity);
  const sideA = impactSide(a, b.positionM);
  const sideB = impactSide(b, a.positionM);

  return {
    collided: true,
    isSideCollision: false,
    velocityA: normalizeZero(a.velocityMs + impulse * inverseMassA * direction),
    velocityB: normalizeZero(b.velocityMs - impulse * inverseMassB * direction),
    lateralVelocityA: latVelA,
    lateralVelocityB: latVelB,
    separationA,
    separationB,
    separationLateralA: 0,
    separationLateralB: 0,
    impactA: {
      closingSpeedMs: relativeVelocity,
      severity,
      side: sideA,
      spinTurns: spinFromImpact(severity, b.massKg / Math.max(1, a.massKg), sideA),
    },
    impactB: {
      closingSpeedMs: relativeVelocity,
      severity,
      side: sideB,
      spinTurns: spinFromImpact(severity, a.massKg / Math.max(1, b.massKg), sideB),
    },
  };
}

export interface StaticCollisionResult {
  collided: boolean;
  velocityMs: number;
  separationM: number;
  impact: ImpactReport | null;
}

/**
 * Resolve a collision with immovable geometry: a wall, barrier or building.
 *
 * Treated as infinite mass, so all of the correction lands on the vehicle. The wall's
 * `Aabb` is world geometry rather than a `CollisionBody` because it has no velocity or
 * facing to speak of, and giving it fake ones invites someone to use them.
 */
export function resolveStaticCollision(
  body: CollisionBody,
  wall: Aabb,
  restitution = STATIC_RESTITUTION,
): StaticCollisionResult {
  const box = bodyAabb(body);
  const depth = overlapDepthM(box, wall);

  if (depth <= 0) {
    return { collided: false, velocityMs: body.velocityMs, separationM: 0, impact: null };
  }

  const wallCentre = wall.x + wall.width / 2;
  // Push the vehicle out the way it came in.
  const direction = body.positionM < wallCentre ? -1 : 1;
  const separationM = direction * depth;

  // Only the component moving into the wall counts.
  const closingSpeed = -body.velocityMs * direction;
  if (closingSpeed <= CONTACT_SPEED_THRESHOLD_MS) {
    return { collided: true, velocityMs: body.velocityMs, separationM, impact: null };
  }

  const severity = impactSeverity(closingSpeed);
  const side = impactSide(body, wallCentre);

  return {
    collided: true,
    velocityMs: normalizeZero(-body.velocityMs * restitution),
    separationM,
    impact: {
      closingSpeedMs: closingSpeed,
      severity,
      side,
      // A wall is effectively infinitely heavy, so the mass ratio is capped rather
      // than infinite.
      spinTurns: spinFromImpact(severity, 2, side),
    },
  };
}

export interface GroundPlaneCollisionResult {
  /** Whether the mover overlapped the obstacle in x, altitude, and lateral depth. */
  collided: boolean;
  /** Positional correction along x to apply to the mover, metres. */
  separationX: number;
  /** Positional correction along lateralM to apply to the mover, metres. */
  separationLateral: number;
  /** Updated longitudinal velocity for the mover, m/s. */
  velocityMs: number;
}

/**
 * Resolve a solid 2D ground-plane collision between a nimble mover (such as an on-foot
 * avatar) and a heavier obstacle (such as a vehicle or prop).
 *
 * Uses minimum-translation-vector separation across `(positionM, lateralM)` gated by
 * vertical altitude overlap: walking into a car's bumper stops the avatar along x, while
 * walking into its side pushes them out along `lateralM` so they slide cleanly past
 * instead of snapping to the bumper.
 */
export function resolveGroundPlaneCollision(
  mover: CollisionBody,
  obstacle: CollisionBody,
): GroundPlaneCollisionResult {
  const overlapX = overlapDepthM(bodyAabb(mover), bodyAabb(obstacle));
  const overlapLat = overlapX > 0 ? lateralOverlapDepthM(mover, obstacle) : 0;

  if (overlapX <= 0 || overlapLat <= 0) {
    return {
      collided: false,
      separationX: 0,
      separationLateral: 0,
      velocityMs: mover.velocityMs,
    };
  }

  const rangeMover = lateralRange(mover);
  const rangeObstacle = lateralRange(obstacle);
  const pushUp = rangeObstacle.min - rangeMover.max;
  const pushDown = rangeObstacle.max - rangeMover.min;
  const separationLateral = Math.abs(pushUp) < Math.abs(pushDown) ? pushUp : pushDown;

  if (overlapX < Math.abs(separationLateral)) {
    const dirX = mover.positionM < obstacle.positionM ? -1 : 1;
    const movingIntoObstacle = (mover.velocityMs - obstacle.velocityMs) * dirX < 0;
    return {
      collided: true,
      separationX: dirX * overlapX,
      separationLateral: 0,
      velocityMs: movingIntoObstacle ? normalizeZero(obstacle.velocityMs) : mover.velocityMs,
    };
  }

  return {
    collided: true,
    separationX: 0,
    separationLateral,
    velocityMs: mover.velocityMs,
  };
}
