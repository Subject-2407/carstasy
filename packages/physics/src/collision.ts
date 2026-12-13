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

import { AVATAR_HEIGHT_M } from '@carstasy/game-data';
import { Facing } from '@carstasy/shared-types';
import type { Aabb } from '@carstasy/shared-types';
import { normalizeZero } from '@carstasy/utilities';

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

/** Where an impact landed, relative to the way the vehicle faces. */
export const ImpactSide = {
  Front: 'front',
  Rear: 'rear',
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
    altitudeM: number;
    velocityMs: number;
    facing: Facing;
  },
  chassis: {
    massKg: number;
    bodyLengthM: number;
    bodyHeightM: number;
  },
  options: { pedestrian?: boolean } = {},
): CollisionBody {
  return {
    positionM: state.positionM,
    lateralM: state.lateralM ?? 0,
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
  /** New velocity for body A, m/s. */
  velocityA: number;
  /** New velocity for body B, m/s. */
  velocityB: number;
  /** Positional correction for A, metres. Add to its position. */
  separationA: number;
  separationB: number;
  /** `null` when the contact was too gentle to count as an impact. */
  impactA: ImpactReport | null;
  impactB: ImpactReport | null;
}

/**
 * Resolve a collision between two vehicles.
 *
 * Momentum-conserving impulse along x, then a positional correction split by inverse
 * mass so the heavier body barely moves. Solving position as well as velocity matters:
 * velocity alone leaves the two overlapping for several ticks, and they visibly
 * intersect before the impulse pushes them apart.
 */
export function resolveVehicleCollision(
  a: CollisionBody,
  b: CollisionBody,
  restitution = VEHICLE_RESTITUTION,
): VehicleCollisionResult {
  const boxA = bodyAabb(a);
  const boxB = bodyAabb(b);
  // Depth first: two cars in different lanes pass each other, they do not crash.
  const depth = lateralsOverlap(a, b) ? overlapDepthM(boxA, boxB) : 0;

  const unchanged: VehicleCollisionResult = {
    collided: false,
    velocityA: a.velocityMs,
    velocityB: b.velocityMs,
    separationA: 0,
    separationB: 0,
    impactA: null,
    impactB: null,
  };

  if (depth <= 0) return unchanged;

  // Direction from A to B. At identical positions, fall back to a stable choice rather
  // than dividing by zero or picking arbitrarily.
  const direction = b.positionM > a.positionM ? 1 : b.positionM < a.positionM ? -1 : 1;

  // Closing speed along that direction. Positive means they are approaching.
  const relativeVelocity = (a.velocityMs - b.velocityMs) * direction;

  const inverseMassA = a.massKg > 0 ? 1 / a.massKg : 0;
  const inverseMassB = b.massKg > 0 ? 1 / b.massKg : 0;
  const inverseMassSum = inverseMassA + inverseMassB;
  if (inverseMassSum === 0) return unchanged;

  // Positional correction happens whether or not there is an impulse, so resting
  // bodies are pushed out of each other rather than sinking together.
  const separationA = -direction * depth * (inverseMassA / inverseMassSum);
  const separationB = direction * depth * (inverseMassB / inverseMassSum);

  if (relativeVelocity <= CONTACT_SPEED_THRESHOLD_MS) {
    // Touching, but not an impact. Separate them and leave the velocities alone: any
    // impulse here would have the two jittering against each other indefinitely.
    return {
      collided: true,
      velocityA: a.velocityMs,
      velocityB: b.velocityMs,
      separationA,
      separationB,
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
    velocityA: normalizeZero(a.velocityMs + impulse * inverseMassA * direction),
    velocityB: normalizeZero(b.velocityMs - impulse * inverseMassB * direction),
    separationA,
    separationB,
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
