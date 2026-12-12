import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import {
  advanceThrottle,
  analysePowerBand,
  canStartEngine,
  computeEngineTorque,
  computePowerW,
  hasStalled,
  integrateEngineRpm,
  sampleWideOpenTorque,
  starterRpm,
} from '../src/engine.js';

const engine = VEHICLE_SEDAN_001.engine;
const DT = FIXED_TIMESTEP_SECONDS;

/** Run a free-revving engine (clutch open, neutral) for a while. */
function revFreely(
  startRpm: number,
  pedal: number,
  seconds: number,
): { rpm: number; throttle: number; limiterCycles: number } {
  let rpm = startRpm;
  let throttle = pedal === 0 ? 0 : 0;
  let latched = false;
  let limiterCycles = 0;

  for (let i = 0; i < Math.round(seconds / DT); i++) {
    throttle = advanceThrottle(throttle, pedal, engine, DT);
    const terms = computeEngineTorque(engine, {
      rpm,
      throttle,
      engineRunning: true,
      revLimiterLatched: latched,
    });
    if (terms.revLimiterLatched && !latched) limiterCycles++;
    latched = terms.revLimiterLatched;
    rpm = integrateEngineRpm(rpm, terms.netTorqueNm, engine.inertiaKgM2, DT, engine);
  }
  return { rpm, throttle, limiterCycles };
}

describe('sampleWideOpenTorque', () => {
  it('reproduces the authored curve at its points', () => {
    expect(sampleWideOpenTorque(engine, 5000)).toBe(250);
    expect(sampleWideOpenTorque(engine, 2000)).toBe(208);
    expect(sampleWideOpenTorque(engine, 6600)).toBe(219);
    expect(sampleWideOpenTorque(engine, 6800)).toBe(194);
  });

  it('interpolates between points', () => {
    // Midway between 4200/246 and 4600/249.
    expect(sampleWideOpenTorque(engine, 4400)).toBeCloseTo(247.5, 6);
  });

  it('holds the endpoints rather than inventing power', () => {
    const first = engine.torqueCurve[0]!;
    const last = engine.torqueCurve[engine.torqueCurve.length - 1]!;
    expect(sampleWideOpenTorque(engine, 0)).toBe(first.torqueNm);
    expect(sampleWideOpenTorque(engine, 99999)).toBe(last.torqueNm);
  });

  it('delivers the broad-NA shape that was specified', () => {
    // ~83% of peak already available at 2000 rpm is what makes the long-stroke 2.5L tractable.
    const peak = sampleWideOpenTorque(engine, 5000);
    expect(sampleWideOpenTorque(engine, 2000) / peak).toBeCloseTo(0.832, 2);
  });
});

describe('analysePowerBand', () => {
  it('finds the peaks and the band the vehicle data claims', () => {
    const band = analysePowerBand(engine);
    expect(band.peakTorqueRpm).toBe(5000);
    expect(band.peakTorqueNm).toBe(250);
    // Peak power lands at 6600 rpm (~151.4 kW / 203 hp), well above peak torque.
    expect(band.peakPowerRpm).toBe(6600);
    expect(band.peakPowerW).toBeGreaterThan(148_000);
    expect(band.peakPowerW).toBeLessThan(155_000);
  });

  it('reports a 90%-of-peak band spanning the mid-to-upper rev range', () => {
    const band = analysePowerBand(engine, 0.9);
    expect(band.bandStartRpm).toBeLessThanOrEqual(3000);
    expect(band.bandEndRpm).toBeGreaterThanOrEqual(6400);
  });

  it('puts peak power above peak torque, as a real engine does', () => {
    const band = analysePowerBand(engine);
    expect(band.peakPowerRpm).toBeGreaterThan(band.peakTorqueRpm);
  });
});

describe('computePowerW', () => {
  it('scales linearly with throttle', () => {
    expect(computePowerW(engine, 4000, 0.5)).toBeCloseTo(computePowerW(engine, 4000, 1) / 2, 6);
  });

  it('is zero at zero rpm', () => {
    expect(computePowerW(engine, 0)).toBe(0);
  });
});

describe('idle governor', () => {
  it('holds idle at close to the specified speed with no driver input', () => {
    const { rpm } = revFreely(engine.idleRpm, 0, 5);
    expect(rpm).toBeGreaterThan(engine.idleRpm - 30);
    expect(rpm).toBeLessThan(engine.idleRpm + 40);
  });

  it('recovers idle from well below it', () => {
    // This is the mechanism that makes a fumbled clutch survivable.
    const { rpm } = revFreely(500, 0, 5);
    expect(rpm).toBeGreaterThan(engine.idleRpm - 30);
  });

  it('settles to the same idle from above and below', () => {
    const fromBelow = revFreely(500, 0, 8).rpm;
    const fromAbove = revFreely(3000, 0, 8).rpm;
    expect(Math.abs(fromBelow - fromAbove)).toBeLessThan(5);
  });

  it('hands control to the driver as soon as there is throttle', () => {
    const withThrottle = computeEngineTorque(engine, {
      rpm: 600,
      throttle: 1,
      engineRunning: true,
      revLimiterLatched: false,
    });
    expect(withThrottle.idleGovernorNm).toBe(0);

    const coasting = computeEngineTorque(engine, {
      rpm: 600,
      throttle: 0,
      engineRunning: true,
      revLimiterLatched: false,
    });
    expect(coasting.idleGovernorNm).toBeGreaterThan(0);
  });

  it('has limited authority, so a dumped clutch can still kill the engine', () => {
    // The governor must not be able to out-torque the driveline, or nothing stalls.
    const terms = computeEngineTorque(engine, {
      rpm: 450,
      throttle: 0,
      engineRunning: true,
      revLimiterLatched: false,
    });
    expect(terms.idleGovernorNm).toBeLessThanOrEqual(engine.idleGovernorTorqueNm);
    // Far below what the clutch can transmit, so the driveline always wins.
    expect(terms.idleGovernorNm).toBeLessThan(
      VEHICLE_SEDAN_001.transmission.clutchTorqueCapacityNm / 4,
    );
  });
});

describe('engine braking', () => {
  it('retards a closed throttle and scales with rpm', () => {
    const low = computeEngineTorque(engine, {
      rpm: 2000,
      throttle: 0,
      engineRunning: true,
      revLimiterLatched: false,
    });
    const high = computeEngineTorque(engine, {
      rpm: 5000,
      throttle: 0,
      engineRunning: true,
      revLimiterLatched: false,
    });
    expect(low.engineBrakingNm).toBeLessThan(0);
    expect(high.engineBrakingNm).toBeLessThan(low.engineBrakingNm);
  });

  it('fades out as the throttle opens, so trailing throttle blends smoothly', () => {
    const closed = computeEngineTorque(engine, {
      rpm: 3000,
      throttle: 0,
      engineRunning: true,
      revLimiterLatched: false,
    });
    const part = computeEngineTorque(engine, {
      rpm: 3000,
      throttle: 0.5,
      engineRunning: true,
      revLimiterLatched: false,
    });
    const open = computeEngineTorque(engine, {
      rpm: 3000,
      throttle: 1,
      engineRunning: true,
      revLimiterLatched: false,
    });
    expect(part.engineBrakingNm).toBeCloseTo(closed.engineBrakingNm / 2, 6);
    expect(open.engineBrakingNm).toBe(0);
  });

  it('brings a free-revving engine back down to idle when released', () => {
    let rpm = 6000;
    let throttle = 1;
    for (let i = 0; i < 60 * 6; i++) {
      throttle = advanceThrottle(throttle, 0, engine, DT);
      const terms = computeEngineTorque(engine, {
        rpm,
        throttle,
        engineRunning: true,
        revLimiterLatched: false,
      });
      rpm = integrateEngineRpm(rpm, terms.netTorqueNm, engine.inertiaKgM2, DT, engine);
    }
    expect(rpm).toBeLessThan(engine.idleRpm + 40);
  });
});

describe('rev limiter', () => {
  it('stops a free-revving engine at the redline, not the hard ceiling', () => {
    const { rpm } = revFreely(engine.idleRpm, 1, 4);
    // A reactive fuel cut necessarily overshoots by up to one tick of acceleration
    // before it engages, which is what a real limiter does too.
    expect(rpm).toBeLessThan(engine.redlineRpm + 150);
    expect(rpm).toBeLessThan(engine.maxRpm);
    expect(rpm).toBeGreaterThan(engine.redlineRpm - 400);
  });

  it('cuts fuel while latched', () => {
    const terms = computeEngineTorque(engine, {
      rpm: engine.redlineRpm + 10,
      throttle: 1,
      engineRunning: true,
      revLimiterLatched: true,
    });
    expect(terms.driveTorqueNm).toBe(0);
  });

  it('holds the cut below the redline, so it stutters instead of buzzing', () => {
    // With no hysteresis the limiter would toggle every tick at exactly the redline.
    const stillLatched = computeEngineTorque(engine, {
      rpm: engine.redlineRpm - 100,
      throttle: 1,
      engineRunning: true,
      revLimiterLatched: true,
    });
    expect(stillLatched.revLimiterLatched).toBe(true);

    const released = computeEngineTorque(engine, {
      rpm: engine.redlineRpm - 400,
      throttle: 1,
      engineRunning: true,
      revLimiterLatched: true,
    });
    expect(released.revLimiterLatched).toBe(false);
  });

  it('cycles a handful of times rather than every tick when held on the limiter', () => {
    const { limiterCycles } = revFreely(engine.idleRpm, 1, 4);
    expect(limiterCycles).toBeGreaterThan(0);
    // 4 seconds at 60 Hz is 240 ticks; a chattering limiter would latch ~120 times.
    expect(limiterCycles).toBeLessThan(40);
  });

  it('never exceeds the hard ceiling even with absurd torque', () => {
    expect(integrateEngineRpm(6900, 100_000, 0.01, DT, engine)).toBe(engine.maxRpm);
  });
});

describe('throttle response', () => {
  it('reaches full throttle in about the specified time', () => {
    let throttle = 0;
    let ticks = 0;
    while (throttle < 1 && ticks < 600) {
      throttle = advanceThrottle(throttle, 1, engine, DT);
      ticks++;
    }
    expect(ticks * DT).toBeCloseTo(engine.throttleResponseSeconds, 2);
  });

  it('is symmetric on release', () => {
    let throttle = 1;
    let ticks = 0;
    while (throttle > 0 && ticks < 600) {
      throttle = advanceThrottle(throttle, 0, engine, DT);
      ticks++;
    }
    expect(ticks * DT).toBeCloseTo(engine.throttleResponseSeconds, 2);
  });

  it('clamps the pedal to 0..1', () => {
    expect(advanceThrottle(0.5, 5, engine, 10)).toBe(1);
    expect(advanceThrottle(0.5, -5, engine, 10)).toBe(0);
  });
});

describe('stalling and starting', () => {
  it('stalls only once below the stall speed', () => {
    expect(hasStalled(engine, engine.stallRpm + 1, true)).toBe(false);
    expect(hasStalled(engine, engine.stallRpm - 1, true)).toBe(true);
  });

  it('does not re-stall an already stopped engine', () => {
    expect(hasStalled(engine, 0, false)).toBe(false);
  });

  it('only allows the starter with the driveline disconnected', () => {
    // Otherwise cranking would launch the car forward.
    expect(canStartEngine(false, 0, 1)).toBe(true);
    expect(canStartEngine(false, 1, 0)).toBe(true);
    expect(canStartEngine(false, 1, 1)).toBe(false);
    expect(canStartEngine(true, 0, 0)).toBe(false);
  });

  it('cranks below idle and lets the governor finish the job', () => {
    const cranked = starterRpm(engine);
    expect(cranked).toBeLessThan(engine.idleRpm);
    expect(cranked).toBeGreaterThan(engine.stallRpm);

    let rpm = cranked;
    for (let i = 0; i < 180; i++) {
      const terms = computeEngineTorque(engine, {
        rpm,
        throttle: 0,
        engineRunning: true,
        revLimiterLatched: false,
      });
      rpm = integrateEngineRpm(rpm, terms.netTorqueNm, engine.inertiaKgM2, DT, engine);
    }
    expect(rpm).toBeGreaterThan(engine.idleRpm - 30);
  });

  it('makes a dead engine a drag on the driveline, not a free wheel', () => {
    // A stalled car in gear should slow down, not coast.
    const terms = computeEngineTorque(engine, {
      rpm: 2000,
      throttle: 1,
      engineRunning: false,
      revLimiterLatched: false,
    });
    expect(terms.driveTorqueNm).toBe(0);
    expect(terms.netTorqueNm).toBeLessThan(0);
  });
});

describe('determinism', () => {
  it('produces identical results for identical inputs', () => {
    const a = revFreely(1234.5, 0.63, 3);
    const b = revFreely(1234.5, 0.63, 3);
    expect(a.rpm).toBe(b.rpm);
    expect(a.throttle).toBe(b.throttle);
  });
});
