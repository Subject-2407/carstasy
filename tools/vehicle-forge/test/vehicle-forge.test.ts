/**
 * The generator has to be deterministic and it has to emit things the rest of the build
 * already knows how to check.
 *
 * Two properties matter more than the details. **Same answers, same bytes** — otherwise
 * regenerating a vehicle produces a spurious diff and nobody trusts the tool. And **the
 * prompt pack's paths must be the paths the validator derives ids from** — otherwise a
 * person follows the brief exactly, drops the file where they were told, and the
 * validator says it does not exist.
 */

import { describe, expect, it } from 'vitest';
import {
  PART_CATALOGUE,
  VEHICLE_SEDAN_001,
  getVehicleSpriteContract,
} from '@carstasy/game-data';
import { defaultingInterview } from '../src/interview.js';
import { interviewVehicle, renderVehicleModule } from '../src/vehicle.js';
import { interviewPart, renderPartEntry } from '../src/part.js';
import { BODY_PANEL_SLOTS, renderPromptPack, vehiclePromptPack } from '../src/prompts.js';

describe('the vehicle interview', () => {
  it('produces byte-identical output for the same answers', async () => {
    const first = renderVehicleModule(await interviewVehicle(defaultingInterview()));
    const second = renderVehicleModule(await interviewVehicle(defaultingInterview()));
    expect(first).toBe(second);
  });

  it('emits a module that names every block the model type requires', async () => {
    const module = renderVehicleModule(await interviewVehicle(defaultingInterview()));
    for (const block of [
      'chassis',
      'engine',
      'transmission',
      'tyres',
      'perfectShift',
      'powertrain',
      'induction',
      'differential',
      'energy',
      'thermal',
      'sprite',
      'defaultSetup',
      'stockParts',
    ]) {
      expect(module, block).toContain(block);
    }
  });

  it('derives a torque curve that rises to a peak and falls away again', async () => {
    const module = renderVehicleModule(await interviewVehicle(defaultingInterview()));
    const match = module.match(/const TORQUE_CURVE = (\[.*?\]) as const;/s);
    expect(match).not.toBeNull();
    const curve = JSON.parse(match?.[1] ?? '[]') as { rpm: number; torqueNm: number }[];

    expect(curve.length).toBeGreaterThan(10);
    // Strictly increasing rpm: the sampler interpolates and would read a bad curve wrong.
    for (let i = 1; i < curve.length; i++) {
      expect((curve[i] as { rpm: number }).rpm).toBeGreaterThan((curve[i - 1] as { rpm: number }).rpm);
    }
    const peak = Math.max(...curve.map((point) => point.torqueNm));
    const last = curve[curve.length - 1] as { torqueNm: number };
    const first = curve[0] as { torqueNm: number };
    expect(peak).toBeGreaterThan(first.torqueNm);
    expect(last.torqueNm).toBeLessThan(peak);
  });
});

describe('the prompt pack', () => {
  const prompts = vehiclePromptPack(VEHICLE_SEDAN_001, 'source/references/ref.png');

  it('covers every body panel, every fitted-able part and five engine layers', () => {
    /*
     * One brief per panel and none for a whole car. A single `body_right` brief is what
     * the pack used to open with, and asking a generator for a finished car is what made
     * every fitted part a sticker laid over one.
     */
    for (const slot of BODY_PANEL_SLOTS) {
      const brief = prompts.filter((p) => p.assetId.endsWith(`_${slot}_stock`));
      expect(brief, slot).toHaveLength(1);
    }
    expect(prompts.filter((p) => p.assetId.includes('_body_right'))).toHaveLength(0);
    expect(prompts.filter((p) => p.kind === 'audio')).toHaveLength(5);
    expect(prompts.filter((p) => p.kind === 'sprite').length).toBeGreaterThan(20);
  });

  it('tells a panel brief to draw the whole car and keep one piece', () => {
    /*
     * The instruction the entire panel model depends on, and the one a generator has no
     * way to infer. Nine panels drawn separately each look fine and do not meet: they
     * disagree about the beltline, the character line and where the light is coming from.
     */
    const door = prompts.find((p) => p.assetId.endsWith('_door_stock'));
    expect(door).toBeDefined();
    expect(door?.prompt).toContain('draw the WHOLE car first');
    expect(door?.prompt).toContain('THIS PANEL COVERS');
  });

  it('puts every sprite on the path the validator derives its id from', () => {
    /*
     * The load-bearing assertion in this file. A brief that names the wrong path sends
     * somebody's finished artwork to a place nothing loads it from, and the failure looks
     * like "the generator is broken" rather than "the prompt was wrong".
     */
    for (const prompt of prompts) {
      if (prompt.kind !== 'sprite') continue;
      const parts = prompt.path.split('/');
      const file = (parts[parts.length - 1] as string).replace('.png', '');
      const slot = parts[parts.length - 2] as string;
      const expected =
        slot === 'base' ? `${VEHICLE_SEDAN_001.id}_${file}` : `${VEHICLE_SEDAN_001.id}_${slot}_${file}`;
      expect(prompt.assetId, prompt.path).toBe(expected);
    }
  });

  it('states the canvas and the origin in every sprite brief', () => {
    /*
     * The whole point of generating prompts instead of writing them: a brief that does
     * not name the canvas produces something beautiful that fails `assets:validate`.
     *
     * Wheels are checked against their own square canvas rather than the shared one.
     * They are the only part the runtime rotates, and a sprite rotates about its own
     * origin — so a wheel on the vehicle canvas would orbit the car rather than spin.
     * The exception is asserted here rather than skipped, because "the wheel is
     * different" quietly becoming "some briefs have no canvas" is exactly the drift
     * this test exists to stop.
     */
    const { sprite } = VEHICLE_SEDAN_001;
    const wheelCanvas = getVehicleSpriteContract(sprite.sizeClass).wheelCanvas;
    for (const prompt of prompts) {
      if (prompt.kind !== 'sprite') continue;
      if (prompt.assetId.includes('_wheel_')) {
        expect(prompt.prompt, prompt.assetId).toContain(`${wheelCanvas} x ${wheelCanvas}`);
        expect(prompt.prompt, prompt.assetId).toContain(
          `(${wheelCanvas / 2}, ${wheelCanvas / 2})`,
        );
        continue;
      }
      expect(prompt.prompt, prompt.assetId).toContain(
        `${sprite.canvasWidth} x ${sprite.canvasHeight}`,
      );
      expect(prompt.prompt, prompt.assetId).toContain(`(${sprite.origin.x}, ${sprite.origin.y})`);
    }
  });

  it('briefs the ground shadow, which is not a part and so has no slot', () => {
    /*
     * Easy to lose: the shadow is not in the catalogue, so a pack built by walking
     * parts would never ask for one and every generated car would float.
     */
    const shadow = prompts.find((prompt) => prompt.assetId.endsWith(`_shadow`));
    expect(shadow).toBeDefined();
    expect(shadow?.path).toContain(`sprites/base/shadow.png`);
  });

  it('tells a wheel brief that nothing on it may be one pixel wide', () => {
    /*
     * The rule that makes runtime rotation viable at all, and the one a generator has
     * no way to infer. Without it you get a beautiful rim with hairline spokes that
     * disintegrates the moment the car moves.
     */
    const wheel = prompts.find((prompt) => prompt.assetId.includes(`_wheel_`));
    expect(wheel).toBeDefined();
    expect(wheel?.prompt).toContain(`one pixel wide`);
    expect(wheel?.prompt).toMatch(/rotate/i);
  });

  it('renders to markdown that names every file it asks for', () => {
    const markdown = renderPromptPack('test', prompts);
    for (const prompt of prompts) expect(markdown).toContain(prompt.path);
  });
});

describe('the part interview', () => {
  it('produces an entry whose id follows the catalogue convention', async () => {
    const entry = renderPartEntry(await interviewPart(defaultingInterview()));
    expect(entry).toMatch(/id: 'part_[a-z0-9_]+'/);
    expect(entry).toContain("slot: 'engine'");
    expect(entry).toContain('iconAssetId:');
  });

  it('is deterministic', async () => {
    const first = renderPartEntry(await interviewPart(defaultingInterview()));
    const second = renderPartEntry(await interviewPart(defaultingInterview()));
    expect(first).toBe(second);
  });

  it('emits the same field set the catalogue already uses', async () => {
    const entry = renderPartEntry(await interviewPart(defaultingInterview()));
    const reference = PART_CATALOGUE[0];
    expect(reference).toBeDefined();
    for (const field of Object.keys(reference ?? {})) {
      // `tyreCompound` and `panelMaterial` are per-slot discriminators, not universal.
      if (field === 'tyreCompound' || field === 'panelMaterial') continue;
      expect(entry, field).toContain(`${field}:`);
    }
  });
});
