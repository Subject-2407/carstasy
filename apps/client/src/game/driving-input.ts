/**
 * Remaps raw player `InputFrame` axes according to the chosen driving layout (Phaser-free).
 *
 * - **Pedals** (`W/S` gas/brake, `A/D` lane steer): classic racing layout.
 * - **Side-View** (`D/A` gas/brake matching car facing, `W/S` up/down lanes): 2D
 *   side-scroller layout. Pressing `D` drives right (gas when facing right, brake when
 *   facing left); pressing `A` drives left (gas when facing left, brake when facing
 *   right); `W` always moves up a lane and `S` always moves down a lane.
 */

import type { Facing, InputFrame } from '@carstasy/shared-types';
import type { DrivingLayout } from './player-settings.js';

export function remapDrivingInput(
  frame: InputFrame,
  facing: Facing,
  layout: DrivingLayout,
): InputFrame {
  if (layout === 'side_view') {
    const forward = frame.walk * facing;
    const throttle = forward > 0 ? forward : 0;
    const brake = forward < 0 ? -forward : 0;
    // `walkDepth` is -1 for W/Up and +1 for S/Down. Multiplying by `facing` cancels the
    // physics sim's own `steer * facing` so W always moves up-screen and S down-screen.
    const steer = frame.walkDepth * facing;
    return {
      ...frame,
      throttle,
      brake,
      steer,
    };
  }

  return frame;
}
