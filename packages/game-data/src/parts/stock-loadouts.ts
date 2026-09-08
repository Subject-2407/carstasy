/**
 * What each vehicle leaves the factory with (Vehicle Feature Design §6).
 *
 * Every base vehicle starts on T1 parts. Those parts carry **no effects** — the
 * model's own spec blocks already describe the stock car, and a stock part that also
 * modified them would count the same component twice (see `part.ts`, "Mass is not an
 * effect"). What they carry is mass, identity, artwork and an item form, which is what
 * makes "take the factory bumper off and put it in the boot" possible at all.
 *
 * A loadout lists only the slots the car actually ships with something in. A stock
 * saloon has no spoiler, no underglow and no bottle of nitrous, so those slots are
 * simply absent — and fitting one later adds the whole of its mass, because there was
 * nothing there to take off.
 */

import { PartSlot } from '@carstasy/shared-types';
import type { FittedParts } from '@carstasy/shared-types';

/**
 * The Touya Seiran, as it leaves the showroom.
 *
 * Every required slot, and nothing more. The ids follow the `part_<slot>_stock`
 * convention, so this table is checkable against the catalogue rather than hopeful —
 * `validatePartCatalogue` fails the build if any of them is missing.
 */
export const SEDAN_001_STOCK_PARTS: FittedParts = Object.freeze({
  [PartSlot.Chassis]: 'part_chassis_stock',
  [PartSlot.FrontBumper]: 'part_front_bumper_stock',
  [PartSlot.RearBumper]: 'part_rear_bumper_stock',
  [PartSlot.Hood]: 'part_hood_stock',
  [PartSlot.Roof]: 'part_roof_stock',
  [PartSlot.Fender]: 'part_fender_stock',
  [PartSlot.Door]: 'part_door_stock',
  [PartSlot.Mirror]: 'part_mirror_stock',
  [PartSlot.Seat]: 'part_seat_stock',
  [PartSlot.Window]: 'part_window_stock',
  [PartSlot.Headlight]: 'part_headlight_stock',
  [PartSlot.Taillight]: 'part_taillight_stock',
  [PartSlot.InteriorGutting]: 'part_interior_gutting_stock',
  [PartSlot.Paint]: 'part_paint_stock',
  [PartSlot.Wheel]: 'part_wheel_stock',
  [PartSlot.Engine]: 'part_engine_stock',
  [PartSlot.Intake]: 'part_intake_stock',
  [PartSlot.Exhaust]: 'part_exhaust_stock',
  [PartSlot.Headers]: 'part_headers_stock',
  [PartSlot.Ecu]: 'part_ecu_stock',
  [PartSlot.FuelSystem]: 'part_fuel_system_stock',
  [PartSlot.EngineInternals]: 'part_engine_internals_stock',
  [PartSlot.Clutch]: 'part_clutch_stock',
  [PartSlot.Gearbox]: 'part_gearbox_stock',
  [PartSlot.Differential]: 'part_differential_stock',
  [PartSlot.Drivetrain]: 'part_drivetrain_fwd',
  [PartSlot.Suspension]: 'part_suspension_stock',
  [PartSlot.Brakes]: 'part_brakes_stock',
  [PartSlot.Tyre]: 'part_tyre_stock',
});
