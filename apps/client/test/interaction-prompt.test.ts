import { describe, expect, it } from 'vitest';
import {
  VEHICLE_DRIVING_SPEED_MS,
  VEHICLE_EXIT_PROMPT_DRIVE_S,
  VEHICLE_EXIT_PROMPT_IDLE_S,
  VEHICLE_STOP_SETTLE_S,
  VehiclePromptTracker,
  engineStartPrompt,
  exitPrompt,
  promptText,
} from '../src/ui/interaction-prompt-logic.js';

describe('VehiclePromptTracker', () => {
  it('shows the exit prompt immediately upon getting in and fades it after idling', () => {
    const tracker = new VehiclePromptTracker();
    expect(tracker.update(true, 0, 0.016)).toBe(true);
    expect(tracker.update(true, 0, VEHICLE_EXIT_PROMPT_IDLE_S - 0.5)).toBe(true);
    expect(tracker.update(true, 0, 0.6)).toBe(false);
  });

  it('hides the exit prompt once driving for a short while', () => {
    const tracker = new VehiclePromptTracker();
    expect(tracker.update(true, 0, 0.016)).toBe(true);
    // Driving continuously past the threshold hides it well before the idle timeout.
    expect(tracker.update(true, VEHICLE_DRIVING_SPEED_MS + 2, VEHICLE_EXIT_PROMPT_DRIVE_S * 0.5)).toBe(true);
    expect(tracker.update(true, VEHICLE_DRIVING_SPEED_MS + 2, VEHICLE_EXIT_PROMPT_DRIVE_S * 0.6)).toBe(false);
    // Stays hidden while driving continues.
    expect(tracker.update(true, 20, 5)).toBe(false);
  });

  it('re-shows the exit prompt briefly when coming back to a stop after driving', () => {
    const tracker = new VehiclePromptTracker();
    tracker.update(true, 0, 0.016);
    tracker.update(true, 10, VEHICLE_EXIT_PROMPT_DRIVE_S + 0.1);
    expect(tracker.update(true, 10, 1)).toBe(false);

    // Coming to a stop settles briefly, then shows the exit prompt again.
    expect(tracker.update(true, 0, VEHICLE_STOP_SETTLE_S * 0.5)).toBe(false);
    expect(tracker.update(true, 0, VEHICLE_STOP_SETTLE_S * 0.6)).toBe(true);

    // And fades back out if the player stays parked.
    expect(tracker.update(true, 0, VEHICLE_EXIT_PROMPT_IDLE_S + 0.1)).toBe(false);
  });

  it('does not flash the exit prompt during a brief stop to reverse', () => {
    const tracker = new VehiclePromptTracker();
    tracker.update(true, 0, 0.016);
    tracker.update(true, 10, VEHICLE_EXIT_PROMPT_DRIVE_S + 0.1);
    expect(tracker.update(true, 10, 0.5)).toBe(false);

    // Pause briefly at 0 m/s (e.g. shifting into Reverse), then pull away backwards.
    expect(tracker.update(true, 0, 0.8)).toBe(false);
    expect(tracker.update(true, -3, 0.5)).toBe(false);
  });

  it('resets when the player exits the car', () => {
    const tracker = new VehiclePromptTracker();
    tracker.update(true, 0, 0.016);
    tracker.update(true, 10, VEHICLE_EXIT_PROMPT_DRIVE_S + 0.1);
    expect(tracker.update(false, 0, 0.016)).toBe(false);
    expect(tracker.update(true, 0, 0.016)).toBe(true);
  });
});

describe('promptText', () => {
  it('formats binding, action, and subject', () => {
    expect(promptText(exitPrompt('F', 'CAR'))).toBe('[F] GET OUT CAR');
  });

  it('guides manual drivers to shift to neutral or hold clutch when stalled in gear', () => {
    expect(promptText(engineStartPrompt('G', 1, 'manual', true))).toBe(
      '[G] START ENGINE - SHIFT TO N OR HOLD SHIFT',
    );
    expect(promptText(engineStartPrompt('G', 0, 'manual', true))).toBe('[G] START ENGINE (HOLD)');
    expect(promptText(engineStartPrompt('G', 1, 'auto', true))).toBe('[G] START ENGINE');
    expect(promptText(engineStartPrompt('G', 1, 'manual', false))).toBe('[G] START ENGINE');
  });
});
