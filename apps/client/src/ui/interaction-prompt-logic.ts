/**
 * Pure interaction prompt content & visibility timing logic (Phaser-free).
 *
 * Kept separate from `interaction-prompt.ts` so the timing state machine and label
 * formatters can be unit-tested in Node without loading Phaser.
 */

import { NEUTRAL_GEAR, SeatRole, type GearIndex } from '@carstasy/shared-types';
import type { TransmissionMode } from '../game/player-settings.js';

/** How long `[F] GET OUT CAR` stays visible after boarding or coming to a stop, seconds. */
export const VEHICLE_EXIT_PROMPT_IDLE_S = 3.5;

/** Continuous driving time above `VEHICLE_DRIVING_SPEED_MS` before hiding the exit prompt. */
export const VEHICLE_EXIT_PROMPT_DRIVE_S = 1.0;

/** Speed threshold (m/s) considered actively driving (~5.4 km/h). */
export const VEHICLE_DRIVING_SPEED_MS = 1.5;

/** Speed threshold (m/s) considered come to a stop (~1.3 km/h). */
export const VEHICLE_STOPPED_SPEED_MS = 0.35;

/** How long the car must stay motionless after driving before re-showing the exit prompt. */
export const VEHICLE_STOP_SETTLE_S = 2.0;

export type InteractionKind = 'vehicle' | 'interior' | 'none';

export interface PromptContent {
  kind: InteractionKind;
  /** The key or button to press, already resolved from the player's own bindings. */
  binding: string;
  /** What pressing it does. */
  action: string;
  /** What it acts on. Empty for a prompt that needs no object. */
  subject?: string;
  /** Highlights the prompt (e.g. stalled engine) in the alert accent instead of UI accent. */
  urgent?: boolean;
}

/** The prompt for a boarding offer, or `null` when there is nothing to board. */
export function boardingPrompt(
  offer: { role: SeatRole } | null,
  binding: string,
): PromptContent | null {
  if (offer === null) return null;
  return {
    kind: 'vehicle',
    binding,
    action: 'GET IN',
    subject: offer.role === SeatRole.Driver ? 'DRIVER' : 'PASSENGER',
  };
}

/** The prompt for a door, or `null`. */
export function entrancePrompt(
  entrance: { building: { id: string } } | null,
  binding: string,
  label?: string,
): PromptContent | null {
  if (entrance === null) return null;
  const subject = label ?? entrance.building.id.replace(/^building_/, '').toUpperCase();
  return { kind: 'interior', binding, action: 'ENTER', subject };
}

/** The prompt for getting out of whatever the player is in. */
export function exitPrompt(binding: string, subject: string): PromptContent {
  return { kind: 'vehicle', binding, action: 'GET OUT', subject };
}

/**
 * The urgent prompt shown when the player is seated in a car whose engine is off/stalled.
 * Explains the manual neutral/clutch rule when relevant so new players are never stuck.
 */
export function engineStartPrompt(
  binding: string,
  gear: GearIndex,
  transmissionMode: TransmissionMode,
  canStall: boolean,
  engineMalfunctioned = false,
  exitBinding?: string,
): PromptContent {
  if (engineMalfunctioned) {
    return {
      kind: 'vehicle',
      binding: exitBinding ?? binding,
      action: exitBinding !== undefined ? 'GET OUT' : 'ENGINE DEAD',
      subject: exitBinding !== undefined ? '- ENGINE MALFUNCTIONED (REPAIR NEEDED)' : '- REPAIR NEEDED',
      urgent: true,
    };
  }
  if (transmissionMode === 'auto' || !canStall) {
    return { kind: 'vehicle', binding, action: 'START', subject: 'ENGINE', urgent: true };
  }
  const subject =
    gear === NEUTRAL_GEAR
      ? 'ENGINE (HOLD)'
      : 'ENGINE - SHIFT TO N OR HOLD SHIFT';
  return { kind: 'vehicle', binding, action: 'START', subject, urgent: true };
}

/** Render a prompt to its single line of text. */
export function promptText(content: PromptContent): string {
  const head = `[${content.binding}] ${content.action}`;
  return content.subject === undefined || content.subject.length === 0
    ? head
    : `${head} ${content.subject}`;
}

/**
 * Decides when the in-car exit prompt (`[F] GET OUT CAR`) should be shown.
 *
 * Showing it permanently while driving clutters the bottom of the screen. Instead:
 * - It appears briefly when the player gets in (up to `VEHICLE_EXIT_PROMPT_IDLE_S`).
 * - Once the player drives for `VEHICLE_EXIT_PROMPT_DRIVE_S`, it fades away for the drive.
 * - After coming back to a stop (`VEHICLE_STOP_SETTLE_S`), it reappears briefly so the
 *   player gets a quiet reminder when parking, then fades back out.
 */
export class VehiclePromptTracker {
  private riding = false;
  private visible = false;
  private hasDriven = false;
  private shownForS = 0;
  private drivingForS = 0;
  private stoppedForS = 0;

  update(riding: boolean, speedMs: number, deltaSeconds: number): boolean {
    if (!riding) {
      this.reset();
      return false;
    }

    if (!this.riding) {
      this.riding = true;
      this.visible = true;
      this.hasDriven = false;
      this.shownForS = 0;
      this.drivingForS = 0;
      this.stoppedForS = 0;
      return true;
    }

    const dt = Math.max(0, deltaSeconds);
    const absSpeed = Math.abs(speedMs);

    if (absSpeed >= VEHICLE_DRIVING_SPEED_MS) {
      this.stoppedForS = 0;
      this.drivingForS += dt;
      if (this.drivingForS >= VEHICLE_EXIT_PROMPT_DRIVE_S) {
        this.hasDriven = true;
        this.visible = false;
      }
    } else if (absSpeed <= VEHICLE_STOPPED_SPEED_MS) {
      this.drivingForS = 0;
      if (this.hasDriven) {
        this.stoppedForS += dt;
        if (this.stoppedForS >= VEHICLE_STOP_SETTLE_S) {
          this.hasDriven = false;
          this.stoppedForS = 0;
          this.shownForS = 0;
          this.visible = true;
        }
      }
    } else {
      this.drivingForS = 0;
      this.stoppedForS = 0;
    }

    if (this.visible) {
      this.shownForS += dt;
      if (this.shownForS >= VEHICLE_EXIT_PROMPT_IDLE_S) {
        this.visible = false;
      }
    }

    return this.visible;
  }

  reset(): void {
    this.riding = false;
    this.visible = false;
    this.hasDriven = false;
    this.shownForS = 0;
    this.drivingForS = 0;
    this.stoppedForS = 0;
  }
}
