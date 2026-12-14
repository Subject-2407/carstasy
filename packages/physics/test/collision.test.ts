import { describe, expect, it } from 'vitest';
import { Facing } from '@carstasy/shared-types';
import { LANE_SPACING_M, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import {
  CONTACT_SPEED_THRESHOLD_MS,
  ImpactSide,
  MAX_SEVERITY_SPEED_MS,
  aabbsOverlap,
  avatarCollisionBody,
  bodyAabb,
  impactSeverity,
  impactSide,
  overlapDepthM,
  resolveGroundPlaneCollision,
  resolveStaticCollision,
  resolveVehicleCollision,
  spinFromImpact,
  vehicleCollisionBody,
} from '../src/collision.js';
import type { CollisionBody } from '../src/collision.js';

const model = VEHICLE_SEDAN_001;

const car = (overrides: Partial<CollisionBody> = {}): CollisionBody => ({
  positionM: 0,
  altitudeM: 0,
  velocityMs: 0,
  massKg: model.chassis.massKg,
  bodyLengthM: model.chassis.bodyLengthM,
  bodyHeightM: model.chassis.bodyHeightM,
  facing: Facing.Right,
  ...overrides,
});

describe('bodyAabb', () => {
  it('centres the box on the position and extends upward from the ground', () => {
    // The origin is ground contact, so the body is above it, not around it.
    const box = bodyAabb(car({ positionM: 10 }));
    expect(box.x).toBeCloseTo(10 - model.chassis.bodyLengthM / 2, 9);
    expect(box.y).toBeCloseTo(-model.chassis.bodyHeightM, 9);
    expect(box.height).toBe(model.chassis.bodyHeightM);
  });
});

describe('overlap', () => {
  it('detects two cars in the same place', () => {
    expect(aabbsOverlap(bodyAabb(car()), bodyAabb(car({ positionM: 1 })))).toBe(true);
  });

  it('reports no overlap once they are clear', () => {
    const apart = car({ positionM: model.chassis.bodyLengthM + 1 });
    expect(overlapDepthM(bodyAabb(car()), bodyAabb(apart))).toBe(0);
  });

  it('measures penetration along x', () => {
    const depth = overlapDepthM(bodyAabb(car()), bodyAabb(car({ positionM: 4 })));
    expect(depth).toBeCloseTo(model.chassis.bodyLengthM - 4, 6);
  });

  it('does not collide with a car at a different height', () => {
    /*
     * The y test is a gate: a car on an overpass must not collide with one below it.
     * Without it, side-view collision would be purely one-dimensional and every
     * vertical arrangement of the world would break.
     */
    const above = car({ altitudeM: -10 });
    expect(aabbsOverlap(bodyAabb(car()), bodyAabb(above))).toBe(false);
    expect(overlapDepthM(bodyAabb(car()), bodyAabb(above))).toBe(0);
  });

  it('does collide with a car at a slightly different height', () => {
    const slightly = car({ altitudeM: -0.5 });
    expect(aabbsOverlap(bodyAabb(car()), bodyAabb(slightly))).toBe(true);
  });
});

describe('impactSeverity', () => {
  it('scales with energy rather than speed', () => {
    /*
     * Kinetic energy goes as the square of speed. A linear mapping makes a 20 km/h
     * scrape and a 60 km/h crash feel like the same event three times over, when the
     * second carries nine times the energy.
     */
    const slow = impactSeverity(10);
    const fast = impactSeverity(20);
    expect(fast / slow).toBeCloseTo(4, 6);
  });

  it('is zero at rest and one at the top of the scale', () => {
    expect(impactSeverity(0)).toBe(0);
    expect(impactSeverity(MAX_SEVERITY_SPEED_MS)).toBeCloseTo(1, 9);
  });

  it('clamps rather than exceeding one', () => {
    expect(impactSeverity(500)).toBe(1);
  });

  it('ignores the sign of the closing speed', () => {
    expect(impactSeverity(-15)).toBeCloseTo(impactSeverity(15), 9);
  });
});

describe('impactSide', () => {
  it('is relative to facing, not to world direction', () => {
    // A left-facing car hit from world-left is hit in the *front*.
    expect(impactSide(car({ facing: Facing.Right }), 10)).toBe(ImpactSide.Front);
    expect(impactSide(car({ facing: Facing.Right }), -10)).toBe(ImpactSide.Rear);
    expect(impactSide(car({ facing: Facing.Left }), -10)).toBe(ImpactSide.Front);
    expect(impactSide(car({ facing: Facing.Left }), 10)).toBe(ImpactSide.Rear);
  });
});

describe('spinFromImpact', () => {
  it('does not spin the car for a shove', () => {
    expect(spinFromImpact(0.1, 1, ImpactSide.Front)).toBe(0);
  });

  it('spins harder for a bigger hit', () => {
    expect(spinFromImpact(0.9, 1, ImpactSide.Front)).toBeGreaterThan(
      spinFromImpact(0.5, 1, ImpactSide.Front),
    );
  });

  it('spins harder when hit by something heavier', () => {
    expect(spinFromImpact(0.8, 2, ImpactSide.Front)).toBeGreaterThan(
      spinFromImpact(0.8, 0.5, ImpactSide.Front),
    );
  });

  it('caps the mass advantage, so a truck does not spin a car indefinitely', () => {
    expect(spinFromImpact(0.8, 10, ImpactSide.Front)).toBe(
      spinFromImpact(0.8, 2, ImpactSide.Front),
    );
  });

  it('rotates the opposite way for a rear impact', () => {
    expect(spinFromImpact(0.8, 1, ImpactSide.Rear)).toBeCloseTo(
      -spinFromImpact(0.8, 1, ImpactSide.Front),
      9,
    );
  });

  it('is deterministic, because a spin resolved differently on each machine is the most visible desync there is', () => {
    expect(spinFromImpact(0.63, 1.4, ImpactSide.Front)).toBe(
      spinFromImpact(0.63, 1.4, ImpactSide.Front),
    );
  });
});

describe('lateral separation gates every vehicle collision', () => {
  /*
   * The gate the module header always claimed and never had. `bodyAabb` uses *altitude*
   * for its y axis, which separates an overpass from the road beneath it but says
   * nothing about two cars side by side — so without this, every car in the region
   * collided with every other one at the same x whatever lane it was in. It went
   * unnoticed only because there has never been more than one car in the world.
   */
  const overlappingInX = { positionM: 0.5, velocityMs: 0 };

  it('lets two cars in neighbouring lanes pass each other', () => {
    const result = resolveVehicleCollision(
      car({ velocityMs: 20, lateralM: 0 }),
      car({ ...overlappingInX, lateralM: LANE_SPACING_M }),
    );
    expect(result.collided).toBe(false);
  });

  it('still collides two cars sharing a lane', () => {
    const result = resolveVehicleCollision(
      car({ velocityMs: 20, lateralM: LANE_SPACING_M }),
      car({ ...overlappingInX, lateralM: LANE_SPACING_M }),
    );
    expect(result.collided).toBe(true);
  });

  it('collides when encroaching into an adjacent lane', () => {
    const encroachingLow = car({ velocityMs: 20, lateralM: 0.55 });
    const encroachingHigh = car({ velocityMs: 20, lateralM: LANE_SPACING_M - 0.55 });
    expect(
      resolveVehicleCollision(encroachingLow, car({ ...overlappingInX, lateralM: 0 })).collided,
    ).toBe(true);
    expect(
      resolveVehicleCollision(
        encroachingHigh,
        car({ ...overlappingInX, lateralM: LANE_SPACING_M }),
      ).collided,
    ).toBe(true);
  });

  it('defaults to the same lane when no depth is supplied', () => {
    // Phase 1 callers and the single-lane test strip pass no lateral at all; they must
    // keep colliding exactly as they did.
    const result = resolveVehicleCollision(car({ velocityMs: 20 }), car(overlappingInX));
    expect(result.collided).toBe(true);
  });
});

describe('resolveVehicleCollision', () => {
  it('does nothing when the cars are apart', () => {
    const result = resolveVehicleCollision(car({ velocityMs: 20 }), car({ positionM: 50 }));
    expect(result.collided).toBe(false);
    expect(result.velocityA).toBe(20);
    expect(result.separationA).toBe(0);
  });

  it('conserves momentum', () => {
    // The property that makes a collision a collision rather than an effect.
    const a = car({ positionM: 0, velocityMs: 20, massKg: 1500 });
    const b = car({ positionM: 3, velocityMs: 5, massKg: 1200 });
    const before = a.massKg * a.velocityMs + b.massKg * b.velocityMs;

    const result = resolveVehicleCollision(a, b);
    const after = a.massKg * result.velocityA + b.massKg * result.velocityB;
    expect(after).toBeCloseTo(before, 6);
  });

  it('slows the faster car and speeds up the slower one', () => {
    const a = car({ positionM: 0, velocityMs: 20 });
    const b = car({ positionM: 3, velocityMs: 5 });
    const result = resolveVehicleCollision(a, b);
    expect(result.velocityA).toBeLessThan(20);
    expect(result.velocityB).toBeGreaterThan(5);
  });

  it('moves the lighter car more', () => {
    const light = car({ positionM: 0, velocityMs: 15, massKg: 900 });
    const heavy = car({ positionM: 3, velocityMs: 0, massKg: 3000 });
    const result = resolveVehicleCollision(light, heavy);
    const lightChange = Math.abs(result.velocityA - light.velocityMs);
    const heavyChange = Math.abs(result.velocityB - heavy.velocityMs);
    expect(lightChange).toBeGreaterThan(heavyChange);
    // And the positional correction is split the same way.
    expect(Math.abs(result.separationA)).toBeGreaterThan(Math.abs(result.separationB));
  });

  it('separates overlapping cars as well as changing their velocities', () => {
    /*
     * Velocity alone leaves the two overlapping for several ticks, and they visibly
     * intersect before the impulse pushes them apart.
     */
    const a = car({ positionM: 0, velocityMs: 10 });
    const b = car({ positionM: 2, velocityMs: 0 });
    const result = resolveVehicleCollision(a, b);
    const depth = overlapDepthM(bodyAabb(a), bodyAabb(b));
    expect(Math.abs(result.separationA) + Math.abs(result.separationB)).toBeCloseTo(depth, 6);
    // Pushed apart, not together.
    expect(result.separationA).toBeLessThan(0);
    expect(result.separationB).toBeGreaterThan(0);
  });

  it('separates resting cars without giving them an impulse', () => {
    // Otherwise two cars leaning together trade tiny impulses forever and jitter.
    const a = car({ positionM: 0, velocityMs: 0 });
    const b = car({ positionM: 4, velocityMs: 0 });
    const result = resolveVehicleCollision(a, b);
    expect(result.collided).toBe(true);
    expect(result.velocityA).toBe(0);
    expect(result.velocityB).toBe(0);
    expect(result.impactA).toBeNull();
    expect(Math.abs(result.separationA)).toBeGreaterThan(0);
  });

  it('ignores a contact below the nudge threshold', () => {
    const a = car({ positionM: 0, velocityMs: CONTACT_SPEED_THRESHOLD_MS * 0.5 });
    const b = car({ positionM: 4, velocityMs: 0 });
    expect(resolveVehicleCollision(a, b).impactA).toBeNull();
  });

  it('does not separate cars that are moving apart', () => {
    // They are overlapping, but the impulse would pull them back together.
    const a = car({ positionM: 0, velocityMs: -10 });
    const b = car({ positionM: 4, velocityMs: 10 });
    const result = resolveVehicleCollision(a, b);
    expect(result.impactA).toBeNull();
    expect(result.velocityA).toBe(-10);
  });

  it('reports the impact from each car’s own point of view', () => {
    // A rear-end shunt is a front impact for the car behind and a rear one for the
    // car in front, and each needs its own report.
    const behind = car({ positionM: 0, velocityMs: 25, facing: Facing.Right });
    const ahead = car({ positionM: 4, velocityMs: 5, facing: Facing.Right });
    const result = resolveVehicleCollision(behind, ahead);
    expect(result.impactA?.side).toBe(ImpactSide.Front);
    expect(result.impactB?.side).toBe(ImpactSide.Rear);
    expect(result.impactA?.closingSpeedMs).toBeCloseTo(20, 6);
  });

  it('spins the two cars in opposite directions', () => {
    const behind = car({ positionM: 0, velocityMs: 30 });
    const ahead = car({ positionM: 4, velocityMs: 0 });
    const result = resolveVehicleCollision(behind, ahead);
    expect(Math.sign(result.impactA?.spinTurns ?? 0)).toBe(
      -Math.sign(result.impactB?.spinTurns ?? 0),
    );
  });

  it('is mostly inelastic, so a touch is not a bounce', () => {
    /*
     * Cars are not billiard balls: a road-speed impact is mostly plastic and the
     * crumpling absorbs the energy. High restitution turns every contact into comedy.
     */
    const a = car({ positionM: 0, velocityMs: 10 });
    const b = car({ positionM: 4, velocityMs: 0 });
    const result = resolveVehicleCollision(a, b);
    // A perfectly elastic equal-mass hit would swap the velocities entirely.
    expect(result.velocityA).toBeGreaterThan(2);
  });

  it('never produces negative zero', () => {
    const a = car({ positionM: 0, velocityMs: 5 });
    const b = car({ positionM: 4, velocityMs: -5 });
    const result = resolveVehicleCollision(a, b);
    expect(Object.is(result.velocityA, -0)).toBe(false);
    expect(Object.is(result.velocityB, -0)).toBe(false);
  });

  it('handles two cars at exactly the same position without dividing by zero', () => {
    const result = resolveVehicleCollision(
      car({ positionM: 0, velocityMs: 5 }),
      car({ positionM: 0, velocityMs: -5 }),
    );
    expect(Number.isFinite(result.velocityA)).toBe(true);
    expect(Number.isFinite(result.separationA)).toBe(true);
  });

  it('is deterministic', () => {
    const run = () =>
      resolveVehicleCollision(
        car({ positionM: 0.5, velocityMs: 17.3, massKg: 1520 }),
        car({ positionM: 3.75, velocityMs: 4.1, massKg: 1810 }),
      );
    expect(run()).toEqual(run());
  });
});

describe('resolveStaticCollision', () => {
  const wall = { x: 10, y: -5, width: 2, height: 5 };

  it('does nothing when clear of the wall', () => {
    const result = resolveStaticCollision(car({ positionM: 0, velocityMs: 20 }), wall);
    expect(result.collided).toBe(false);
    expect(result.velocityMs).toBe(20);
  });

  it('bounces the car back off the wall', () => {
    const result = resolveStaticCollision(car({ positionM: 8.5, velocityMs: 20 }), wall);
    expect(result.collided).toBe(true);
    expect(result.velocityMs).toBeLessThan(0);
    // And loses most of the speed, because a wall is not a trampoline.
    expect(Math.abs(result.velocityMs)).toBeLessThan(10);
  });

  it('pushes the car out the way it came in', () => {
    const fromLeft = resolveStaticCollision(car({ positionM: 8.5, velocityMs: 10 }), wall);
    expect(fromLeft.separationM).toBeLessThan(0);

    const fromRight = resolveStaticCollision(car({ positionM: 13.5, velocityMs: -10 }), wall);
    expect(fromRight.separationM).toBeGreaterThan(0);
  });

  it('does not bounce a car that is already leaving', () => {
    const result = resolveStaticCollision(car({ positionM: 8.5, velocityMs: -10 }), wall);
    expect(result.collided).toBe(true);
    expect(result.impact).toBeNull();
    expect(result.velocityMs).toBe(-10);
  });

  it('takes the whole correction itself, since the wall cannot move', () => {
    const result = resolveStaticCollision(car({ positionM: 9, velocityMs: 5 }), wall);
    const depth = overlapDepthM(bodyAabb(car({ positionM: 9 })), wall);
    expect(Math.abs(result.separationM)).toBeCloseTo(depth, 6);
  });

  it('ignores a wall the car passes under', () => {
    const overhead = { x: 10, y: -12, width: 2, height: 5 };
    expect(resolveStaticCollision(car({ positionM: 10 }), overhead).collided).toBe(false);
  });

  it('reports which end hit the wall', () => {
    expect(
      resolveStaticCollision(car({ positionM: 8.5, velocityMs: 20, facing: Facing.Right }), wall)
        .impact?.side,
    ).toBe(ImpactSide.Front);
    expect(
      resolveStaticCollision(car({ positionM: 8.5, velocityMs: 20, facing: Facing.Left }), wall)
        .impact?.side,
    ).toBe(ImpactSide.Rear);
  });

  it('is deterministic', () => {
    const run = () => resolveStaticCollision(car({ positionM: 8.77, velocityMs: 23.4 }), wall);
    expect(run()).toEqual(run());
  });
});

describe('resolveGroundPlaneCollision (avatar vs vehicle)', () => {
  const parked = vehicleCollisionBody(
    { positionM: 10, lateralM: 0, altitudeM: 0, velocityMs: 0, facing: Facing.Right },
    model.chassis,
    { pedestrian: true },
  );

  it('blocks an avatar walking horizontally into a car bumper and stops forward velocity', () => {
    const bumperLeft = 10 - model.chassis.bodyLengthM / 2;
    const avatar = avatarCollisionBody({
      positionM: bumperLeft - 0.22,
      lateralM: 0,
      altitudeM: 0,
      velocityMs: 1.5,
      facing: Facing.Right,
    });

    const result = resolveGroundPlaneCollision(avatar, parked);
    expect(result.collided).toBe(true);
    expect(result.separationX).toBeLessThan(0);
    expect(result.separationLateral).toBe(0);
    expect(result.velocityMs).toBe(0);
  });

  it('pushes an avatar out along lateralM when walking into the upper/far side of a car', () => {
    const avatar = avatarCollisionBody({
      positionM: 10,
      lateralM: -0.18,
      altitudeM: 0,
      velocityMs: 1.2,
      facing: Facing.Right,
    });

    const result = resolveGroundPlaneCollision(avatar, parked);
    expect(result.collided).toBe(true);
    expect(result.separationX).toBe(0);
    expect(result.separationLateral).toBeLessThan(0);
    expect(avatar.lateralM! + result.separationLateral).toBeCloseTo(-0.25, 6);
    // Sliding along the side preserves longitudinal walking speed.
    expect(result.velocityMs).toBe(1.2);
  });

  it('keeps near/down-side clearance tight against the tyre contact line', () => {
    // 0.20 m (~13 px) below the tyre line clears the car's near side cleanly.
    const justBelow = avatarCollisionBody({
      positionM: 10,
      lateralM: 0.2,
      altitudeM: 0,
      velocityMs: 0,
      facing: Facing.Right,
    });
    expect(resolveGroundPlaneCollision(justBelow, parked).collided).toBe(false);

    // Stepping right onto the tyre line from below pushes back down tightly.
    const touchingNear = avatarCollisionBody({
      positionM: 10,
      lateralM: 0.1,
      altitudeM: 0,
      velocityMs: 0,
      facing: Facing.Right,
    });
    const pushed = resolveGroundPlaneCollision(touchingNear, parked);
    expect(pushed.collided).toBe(true);
    expect(pushed.separationLateral).toBeGreaterThan(0);
    expect(touchingNear.lateralM! + pushed.separationLateral).toBeCloseTo(0.16, 6);
  });

  it('allows an avatar to walk past a car in an adjacent lane or on the pavement', () => {
    const avatar = avatarCollisionBody({
      positionM: 10,
      lateralM: -LANE_SPACING_M,
      altitudeM: 0,
      velocityMs: 1.5,
      facing: Facing.Right,
    });

    const result = resolveGroundPlaneCollision(avatar, parked);
    expect(result.collided).toBe(false);
    expect(result.separationX).toBe(0);
    expect(result.separationLateral).toBe(0);
  });

  it('does not collide when separated vertically in altitude', () => {
    const avatar = avatarCollisionBody({
      positionM: 10,
      lateralM: 0,
      altitudeM: 5,
      velocityMs: 1.5,
      facing: Facing.Right,
    });
    expect(resolveGroundPlaneCollision(avatar, parked).collided).toBe(false);
  });
});

describe('side-to-side vehicle collisions', () => {
  it('separates laterally without teleporting horizontally and imparts lateral knockback', () => {
    const a = car({ positionM: 10, lateralM: 0, velocityMs: 25, lateralVelocityMs: 3.5, facing: Facing.Right });
    const b = car({ positionM: 10.2, lateralM: 0.55, velocityMs: 18, lateralVelocityMs: 0, facing: Facing.Right });

    const res = resolveVehicleCollision(a, b);
    expect(res.collided).toBe(true);
    expect(res.isSideCollision).toBe(true);
    // Zero horizontal teleport!
    expect(res.separationA).toBe(0);
    expect(res.separationB).toBe(0);
    // Separated purely along lateralM.
    expect(res.separationLateralA).toBeLessThan(0);
    expect(res.separationLateralB).toBeGreaterThan(0);
    // Lateral shove bounces A back and shoves B away (resisted by B's straight-line tyre tracking).
    expect(res.lateralVelocityA).toBeLessThan(3.5);
    expect(res.lateralVelocityB).toBeGreaterThan(0.3);
    // Scrape friction slows the faster car and nudges the slower one.
    expect(res.velocityA).toBeLessThan(25);
    expect(res.velocityB).toBeGreaterThan(18);
    // Facing right: B is at larger lateralM (near/right side of A), A is on far/left side of B.
    expect(res.impactA?.side).toBe(ImpactSide.Right);
    expect(res.impactB?.side).toBe(ImpactSide.Left);
    expect(res.impactA?.severity ?? 0).toBeGreaterThan(0.1);
  });

  it('flips left/right impact side accurately when a vehicle faces left', () => {
    const a = car({ positionM: 10, lateralM: 0, velocityMs: -20, lateralVelocityMs: 3.0, facing: Facing.Left });
    const b = car({ positionM: 10, lateralM: 0.55, velocityMs: -20, lateralVelocityMs: 0, facing: Facing.Left });

    const res = resolveVehicleCollision(a, b);
    expect(res.isSideCollision).toBe(true);
    // Facing left: near side (+lateralM) is the vehicle's LEFT flank; far side (-lateralM) is RIGHT.
    expect(res.impactA?.side).toBe(ImpactSide.Left);
    expect(res.impactB?.side).toBe(ImpactSide.Right);
  });

  it('accounts for vehicle weight and planted-tyre grip so an idle car is not easily pushed sideways', () => {
    const moving = car({ positionM: 10, lateralM: 0, velocityMs: 18, lateralVelocityMs: 2.2, massKg: 1500 });
    const parked = car({ positionM: 10, lateralM: 0.55, velocityMs: 0, lateralVelocityMs: 0, massKg: 1500 });

    const vsParked = resolveVehicleCollision(moving, parked);
    expect(vsParked.isSideCollision).toBe(true);
    // Parked car stays anchored on its planted tyres; moving car takes the separation and stays gentle in severity.
    expect(vsParked.separationLateralB).toBe(0);
    expect(vsParked.separationLateralA).toBeLessThan(0);
    expect(vsParked.lateralVelocityB).toBe(0);
    expect(vsParked.velocityB).toBe(0);
    expect(vsParked.impactA?.severity ?? 0).toBeLessThan(0.2);

    // Heavier moving vehicle shoves a lighter straight-tracking vehicle much harder than the reverse.
    const heavy = car({ positionM: 10, lateralM: 0, velocityMs: 20, lateralVelocityMs: 3.5, massKg: 3500 });
    const light = car({ positionM: 10, lateralM: 0.55, velocityMs: 20, lateralVelocityMs: 0, massKg: 1100 });
    const heavyHitsLight = resolveVehicleCollision(heavy, light);
    expect(heavyHitsLight.lateralVelocityB).toBeGreaterThan(1.0);
    expect(heavyHitsLight.lateralVelocityB).toBeLessThanOrEqual(2.6);
    expect(Math.abs(heavyHitsLight.separationLateralB)).toBeGreaterThan(
      Math.abs(heavyHitsLight.separationLateralA) * 1.8,
    );
    expect(heavyHitsLight.impactB?.severity ?? 0).toBeGreaterThan(heavyHitsLight.impactA?.severity ?? 0);

    // At equal mass, the car pulling harder with more drive traction & speed wins the side shove.
    const strong = car({
      positionM: 10,
      lateralM: 0,
      velocityMs: 35,
      lateralVelocityMs: 2.5,
      tractionForceN: 8000,
      massKg: 1500,
    });
    const weak = car({
      positionM: 10,
      lateralM: 0.55,
      velocityMs: 12,
      lateralVelocityMs: -2.5,
      tractionForceN: 0,
      massKg: 1500,
    });
    const powerBattle = resolveVehicleCollision(strong, weak);
    expect(Math.abs(powerBattle.separationLateralB)).toBeGreaterThan(
      Math.abs(powerBattle.separationLateralA),
    );
    expect(powerBattle.lateralVelocityB).toBeGreaterThan(Math.abs(powerBattle.lateralVelocityA));

    // Better tyre/surface grip, lower CG, and aero downforce help hold the lane against a bald/tall rival.
    const planted = car({
      positionM: 10,
      lateralM: 0,
      velocityMs: 35,
      lateralVelocityMs: 2.0,
      gripCoefficient: 1.4,
      cgHeightM: 0.42,
      aeroDownforceN: 3500,
      massKg: 1500,
    });
    const slippery = car({
      positionM: 10,
      lateralM: 0.55,
      velocityMs: 35,
      lateralVelocityMs: -2.0,
      gripCoefficient: 0.45,
      cgHeightM: 0.72,
      aeroDownforceN: 0,
      massKg: 1500,
    });
    const gripBattle = resolveVehicleCollision(planted, slippery);
    expect(Math.abs(gripBattle.separationLateralB)).toBeGreaterThan(
      Math.abs(gripBattle.separationLateralA) * 2.5,
    );
    expect(gripBattle.lateralVelocityA).toBeGreaterThan(0);
    expect(gripBattle.lateralVelocityB).toBeGreaterThan(gripBattle.lateralVelocityA);
  });
});
