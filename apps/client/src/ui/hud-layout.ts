/**
 * The bottom HUD's fixed layout (P2A bugfix).
 *
 * Previously derived per area from the world's own pavement/lane depth (a removed
 * `hud-floor.ts` provider registry, fed by `WorldScene.hudFloorScreenY()`) so the
 * HUD's top edge met the near pavement exactly. That put an area's own geometry in
 * charge of the HUD's position — fragile by construction (an area authoring no
 * pedestrian paths at all, like the i10 freeway corridor, left it with nothing to
 * derive from — the crash that produced was the "HUD disappears" report) and
 * inconsistent on top of that (the bar's height changed area to area).
 *
 * The HUD is UI, not world geometry. It now occupies a fixed band at the bottom of
 * the screen, sized for its own worst-case content, the same in every area. The
 * trade-off is the other way round from before: in the ring's two widest roads
 * (dtla, i10 — six lanes), the outermost near lane sits partly behind the bar, since
 * a bar tall enough to read comfortably there covers more of the carriageway than in
 * a narrower area. Accepted deliberately rather than reworking the world's own
 * ground-row anchor to dodge it — that would move every area's sky and skyline on
 * screen, not just the road.
 */

import { NATIVE_HEIGHT } from '@carstasy/game-data';
import { LINE_ADVANCE } from './pixel-font-metrics.js';

/** The most lines any one HUD column ever asks for (the right column's tyre/steer
 * telemetry: STEER, TURN, SLIP, GRIP, TRACTION, SURFACE). */
const MAX_HUD_LINES = 6;

/** Clearance above the first line and below the last, native pixels. */
const HUD_MARGIN_PX = 4;

/** Fixed height of the bottom HUD bar, native pixels. */
export const HUD_HEIGHT_PX = MAX_HUD_LINES * LINE_ADVANCE + HUD_MARGIN_PX * 2;

/** Fixed screen row of the HUD bar's top edge, native pixels. */
export const HUD_TOP_PX = NATIVE_HEIGHT - HUD_HEIGHT_PX;
