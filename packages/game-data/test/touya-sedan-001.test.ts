import { describe, expect, it } from 'vitest';
import { VEHICLE_SIZE_CLASSES } from '@carstasy/shared-types';
import { findCurveProblem, metresPerSecondToKph } from '@carstasy/utilities';
import { PIXELS_PER_METER, getVehicleSpriteContract } from '../src/constants.js';
import {
  classForTotalRating,
  computeBrakingG,
  computeLaunchAccelerationMs2,
  computePeakPowerW,
  computeTopSpeedMs,
  computeVehicleRatings,
} from '../src/ratings.js';
import { fitPart, resolveVehicleBuild } from '../src/vehicle-build.js';
import { getPart } from '../src/parts/index.js';
import { VEHICLE_MODELS, getVehicleModel, hasVehicleModel } from '../src/vehicles/index.js';
import { VEHICLE_SEDAN_001 as sedan } from '../src/vehicles/touya/sedan-001.js';

describe('vehicle registry', () => {
  it('resolves models by id and reports unknown ones loudly', () => {
    expect(getVehicleModel('vehicle_sedan_001')).toBe(sedan);
    expect(hasVehicleModel('vehicle_sedan_001')).toBe(true);
    expect(hasVehicleModel('vehicle_nope')).toBe(false);
    expect(() => getVehicleModel('vehicle_nope')).toThrow(/Unknown vehicle model/);
  });

  it('gives every model a unique id and a valid size class', () => {
    const ids = VEHICLE_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of VEHICLE_MODELS) {
      expect(VEHICLE_SIZE_CLASSES, model.id).toContain(model.sprite.sizeClass);
    }
  });
});

describe('sedan_001 torque curve', () => {
  it('is a well-formed ascending curve', () => {
    expect(
      findCurveProblem(
        sedan.engine.torqueCurve,
        (point) => point.rpm,
        (point) => point.torqueNm,
      ),
    ).toBeNull();
  });

  it('spans idle to redline, so no region is extrapolated', () => {
    const first = sedan.engine.torqueCurve[0]!;
    const last = sedan.engine.torqueCurve[sedan.engine.torqueCurve.length - 1]!;
    expect(first.rpm).toBeLessThanOrEqual(sedan.engine.idleRpm);
    expect(last.rpm).toBeGreaterThanOrEqual(sedan.engine.redlineRpm);
  });

  it('rises to a single interior peak, which is what makes a sweet spot', () => {
    const curve = sedan.engine.torqueCurve;
    let peakIndex = 0;
    curve.forEach((point, index) => {
      if (point.torqueNm > curve[peakIndex]!.torqueNm) peakIndex = index;
    });
    expect(peakIndex).toBeGreaterThan(0);
    expect(peakIndex).toBeLessThan(curve.length - 1);

    // Monotonic up to the peak and down after it: no lumpy double-hump.
    for (let i = 1; i <= peakIndex; i++) {
      expect(curve[i]!.torqueNm, `rising at ${curve[i]!.rpm}`).toBeGreaterThan(
        curve[i - 1]!.torqueNm,
      );
    }
    for (let i = peakIndex + 1; i < curve.length; i++) {
      expect(curve[i]!.torqueNm, `falling at ${curve[i]!.rpm}`).toBeLessThan(
        curve[i - 1]!.torqueNm,
      );
    }
  });
});

describe('sedan_001 engine limits', () => {
  it('orders stall < idle < redline < max', () => {
    const { stallRpm, idleRpm, redlineRpm, maxRpm } = sedan.engine;
    expect(stallRpm).toBeLessThan(idleRpm);
    expect(idleRpm).toBeLessThan(redlineRpm);
    expect(redlineRpm).toBeLessThan(maxRpm);
  });

  it('leaves the limiter headroom below the hard ceiling', () => {
    // The rev limiter must get there before the clamp does, or the clamp becomes
    // the limiter and the engine holds a flat note instead of stuttering.
    expect(sedan.engine.maxRpm - sedan.engine.redlineRpm).toBeGreaterThanOrEqual(200);
  });

  it('makes roughly the power a 2.5 litre A25A-FKS family sedan makes (~151 kW / 203 hp)', () => {
    const kw = computePeakPowerW(sedan.engine) / 1000;
    expect(kw).toBeGreaterThan(148);
    expect(kw).toBeLessThan(155);
  });
});

describe('sedan_001 gearbox', () => {
  it('has an 8-speed automatic with sequential mode in descending ratio order', () => {
    const ratios = sedan.transmission.forwardRatios;
    expect(sedan.transmission.type).toBe('automatic');
    expect(sedan.transmission.hasSequentialMode).toBe(true);
    expect(sedan.transmission.shiftDurationSeconds).toBeGreaterThan(0);
    expect(ratios).toHaveLength(8);
    for (let i = 1; i < ratios.length; i++) {
      expect(ratios[i]!, `gear ${i + 1}`).toBeLessThan(ratios[i - 1]!);
    }
  });

  it('lands every upshift inside the power band', () => {
    /*
     * This is the property that makes shifting feel like a skill rather than a
     * punishment: leaving the limiter must not drop the engine below its band.
     */
    const ratios = sedan.transmission.forwardRatios;
    const shiftFrom = sedan.engine.redlineRpm * sedan.carstasy.optimalRpmFraction;
    for (let i = 1; i < ratios.length; i++) {
      const landedRpm = (shiftFrom * ratios[i]!) / ratios[i - 1]!;
      expect(landedRpm, `${i} -> ${i + 1} lands at ${Math.round(landedRpm)}`).toBeGreaterThan(3200);
      expect(landedRpm, `${i} -> ${i + 1} lands at ${Math.round(landedRpm)}`).toBeLessThan(
        sedan.engine.redlineRpm,
      );
    }
  });

  it('gives first gear a usable but short reach', () => {
    const ratio = sedan.transmission.forwardRatios[0]! * sedan.transmission.finalDriveRatio;
    const speedMs = ((sedan.engine.redlineRpm * Math.PI) / 30 / ratio) * sedan.tyres.radiusM;
    const kph = metresPerSecondToKph(speedMs);
    expect(kph).toBeGreaterThan(40);
    expect(kph).toBeLessThan(75);
  });

  it('has a clutch that can hold peak engine torque', () => {
    // A clutch weaker than the engine would slip permanently and never lock.
    let peakTorque = 0;
    for (const point of sedan.engine.torqueCurve) {
      peakTorque = Math.max(peakTorque, point.torqueNm);
    }
    expect(sedan.transmission.clutchTorqueCapacityNm).toBeGreaterThan(peakTorque * 1.2);
  });
});

describe('sedan_001 performance envelope', () => {
  it('reaches its electronically governed top speed stock and exceeds it once tuned', () => {
    const stockTop = computeTopSpeedMs(sedan);
    expect(stockTop.limitedBy).toBe('limiter');
    expect(metresPerSecondToKph(stockTop.topSpeedMs)).toBeCloseTo(225, 4);

    const tuned = resolveVehicleBuild(
      sedan,
      fitPart(sedan.stockParts, getPart('part_ecu_street_tune')),
    );
    expect(tuned.model.engine.speedLimiterKph).toBeNull();
    const tunedTop = computeTopSpeedMs(tuned.model);
    expect(tunedTop.limitedBy).toBe('drag');
    expect(metresPerSecondToKph(tunedTop.topSpeedMs)).toBeGreaterThan(225);
  });

  it('declares accurate 2019 Camry LE homage metadata and electronics', () => {
    expect(sedan.modelYear).toBe(2019);
    expect(sedan.seats).toEqual({ driver: 1, passenger: 4 });
    expect(sedan.powertrain.valvetrain).toBe('DOHC 16V VVT-iE');
    expect(sedan.powertrain.compressionRatio).toBe(13.0);
    expect(sedan.powertrain.injectionType).toBe('direct_port');
    expect(sedan.tyres.size).toBe('215/55R17');
    expect(sedan.chassis.bodyWidthM).toBe(1.84);
    expect(sedan.suspensionLayout).toEqual({ front: 'MacPherson strut', rear: 'Multi-link' });
    expect(sedan.electronics).toEqual({ abs: true, tractionControl: true });
    expect(sedan.energy.peakEfficiency).toBe(0.4);
  });

  it('is traction limited off the line, as a front-wheel-drive car should be', () => {
    // This is what makes clutch and throttle control matter on a launch.
    const launch = computeLaunchAccelerationMs2(sedan);
    expect(launch.limitedBy).toBe('traction');
    expect(launch.accelerationMs2).toBeGreaterThan(3.5);
    expect(launch.accelerationMs2).toBeLessThan(7);
  });

  it('brakes within the grip available', () => {
    const g = computeBrakingG(sedan);
    expect(g).toBeGreaterThan(0.7);
    expect(g).toBeLessThanOrEqual(sedan.tyres.peakFrictionCoefficient);
  });
});

describe('computeVehicleRatings', () => {
  it('keeps every rating inside 0..100', () => {
    for (const model of VEHICLE_MODELS) {
      for (const [aspect, value] of Object.entries(model.ratings)) {
        expect(value, `${model.id}.${aspect}`).toBeGreaterThanOrEqual(0);
        expect(value, `${model.id}.${aspect}`).toBeLessThanOrEqual(100);
        expect(Number.isInteger(value), `${model.id}.${aspect}`).toBe(true);
      }
    }
  });

  it('leaves headroom above a C-class starter car', () => {
    // A launch vehicle reading 90/100 would leave nowhere for the roster to go.
    expect(sedan.ratings.total).toBeLessThan(55);
    expect(sedan.ratings.total).toBeGreaterThan(15);
  });

  it("assigns every model's class from its own total rating, never by hand", () => {
    // Retuning a car must move its class label along with its stats — a model
    // whose `vehicleClass` disagrees with its own `ratings.total` is the exact
    // silent drift this derivation exists to rule out.
    for (const model of VEHICLE_MODELS) {
      expect(model.vehicleClass, model.id).toBe(classForTotalRating(model.ratings.total));
    }
  });

  it('responds to the spec rather than being hand-written', () => {
    // This is what stops the garage screen from lying once performance upgrades
    // land in P5-T4: a fitted part must move the number it claims to move.
    const grippier = computeVehicleRatings({
      ...sedan,
      tyres: { ...sedan.tyres, peakFrictionCoefficient: sedan.tyres.peakFrictionCoefficient * 1.3 },
    });
    expect(grippier.acceleration).toBeGreaterThan(sedan.ratings.acceleration);

    const lighter = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, massKg: sedan.chassis.massKg / 2 },
    });
    expect(lighter.handling).toBeGreaterThan(sedan.ratings.handling);

    // Weight balance, CG height, and mid-engine polar inertia all improve handling.
    const balanced = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, frontWeightFraction: 0.5 },
    });
    expect(balanced.handling).toBeGreaterThan(sedan.ratings.handling);

    const lowerCg = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, centreOfGravityHeightM: 0.35 },
    });
    expect(lowerCg.handling).toBeGreaterThan(sedan.ratings.handling);

    const midEngine = computeVehicleRatings({
      ...sedan,
      powertrain: { placement: 'mid' },
    });
    const rearEngine = computeVehicleRatings({
      ...sedan,
      powertrain: { placement: 'rear' },
    });
    expect(midEngine.handling).toBeGreaterThan(sedan.ratings.handling);
    expect(midEngine.handling).toBeGreaterThan(rearEngine.handling);

    const winged = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, liftCoefficient: 1.0 },
    });
    expect(winged.handling).toBeGreaterThan(sedan.ratings.handling);
  });

  it('correctly leaves a traction-limited launch unchanged by mass alone', () => {
    /*
     * Not an oversight. Tyre friction scales with weight, so mass cancels out of the
     * traction limit entirely: mu * m * g * frac / (m + mu * m * h / L) has no m in
     * it. A lighter car launches harder only once it stops being traction limited,
     * which is why shedding weight alone does nothing for this car off the line and
     * grippier tyres do everything.
     */
    const half = computeLaunchAccelerationMs2({
      ...sedan,
      chassis: { ...sedan.chassis, massKg: sedan.chassis.massKg / 2 },
    });
    const full = computeLaunchAccelerationMs2(sedan);
    expect(half.limitedBy).toBe('traction');
    expect(half.accelerationMs2).toBeCloseTo(full.accelerationMs2, 9);
  });

  it('raises the braking rating when grip improves', () => {
    const grippier = computeVehicleRatings({
      ...sedan,
      tyres: { ...sedan.tyres, peakFrictionCoefficient: sedan.tyres.peakFrictionCoefficient * 1.2 },
    });
    expect(grippier.braking).toBeGreaterThan(sedan.ratings.braking);
  });

  it('correctly ignores extra brake torque once the brakes already exceed grip', () => {
    /*
     * Also not an oversight. This car's brakes are deliberately sized past what the
     * tyres can hold, which is how every road car is built and what makes the pedal a
     * skill input. Once that is true, deceleration is limited by the tyres, and fitting
     * bigger brakes cannot shorten a stop — only better tyres can.
     */
    const bigger = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, maxBrakeTorqueNm: sedan.chassis.maxBrakeTorqueNm * 1.5 },
    });
    expect(bigger.braking).toBe(sedan.ratings.braking);

    const weaker = computeVehicleRatings({
      ...sedan,
      chassis: { ...sedan.chassis, maxBrakeTorqueNm: sedan.chassis.maxBrakeTorqueNm * 0.5 },
    });
    expect(weaker.braking).toBeLessThan(sedan.ratings.braking);
  });
});

describe('sedan_001 sprite geometry', () => {
  const contract = getVehicleSpriteContract('sedan');

  it('uses the shared sedan canvas and origin', () => {
    expect(sedan.sprite.canvasWidth).toBe(contract.canvasWidth);
    expect(sedan.sprite.canvasHeight).toBe(contract.canvasHeight);
    expect(sedan.sprite.origin).toEqual({ x: contract.originX, y: contract.originY });
  });

  it('places every wheel centre and attachment point on a whole pixel inside the canvas', () => {
    const points = [...sedan.sprite.wheelCentres, ...Object.values(sedan.sprite.attachmentPoints)];
    for (const point of points) {
      expect(Number.isInteger(point.x)).toBe(true);
      expect(Number.isInteger(point.y)).toBe(true);
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThan(sedan.sprite.canvasWidth);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThan(sedan.sprite.canvasHeight);
    }
  });

  it('keeps wheels above the ground line', () => {
    for (const wheel of sedan.sprite.wheelCentres) {
      expect(wheel.y).toBeLessThanOrEqual(sedan.sprite.origin.y);
    }
  });

  it('spaces the wheel centres to match the declared wheelbase', () => {
    // The art and the physics must agree, or the wheels will not track the road.
    const front = sedan.sprite.wheelCentres[0]!;
    const rear = sedan.sprite.wheelCentres[1]!;
    const pixelSpacing = Math.abs(front.x - rear.x);
    const expected = sedan.chassis.wheelbaseM * PIXELS_PER_METER;
    // Three pixels at 32 px/m is under a tenth of a metre — the rounding the axle
    // positions pick up from being measured off a photograph, not a disagreement.
    expect(Math.abs(pixelSpacing - expected)).toBeLessThanOrEqual(3);
  });

  it('fits the declared body length on the canvas', () => {
    expect(sedan.chassis.bodyLengthM * PIXELS_PER_METER).toBeLessThanOrEqual(
      sedan.sprite.canvasWidth,
    );
  });
});

describe('classForTotalRating', () => {
  it('bands the 0-100 total rating into even fifths, S best', () => {
    expect(classForTotalRating(0)).toBe('D');
    expect(classForTotalRating(19)).toBe('D');
    expect(classForTotalRating(20)).toBe('C');
    expect(classForTotalRating(39)).toBe('C');
    expect(classForTotalRating(40)).toBe('B');
    expect(classForTotalRating(59)).toBe('B');
    expect(classForTotalRating(60)).toBe('A');
    expect(classForTotalRating(79)).toBe('A');
    expect(classForTotalRating(80)).toBe('S');
    expect(classForTotalRating(100)).toBe('S');
  });
});
