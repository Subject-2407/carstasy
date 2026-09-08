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
import { PART_CATALOGUE, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { defaultingInterview } from '../src/interview.js';
import { interviewVehicle, renderVehicleModule } from '../src/vehicle.js';
import { interviewPart, renderPartEntry } from '../src/part.js';
import { renderPromptPack, vehiclePromptPack } from '../src/prompts.js';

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

  it('covers the body, every fitted-able part and five engine layers', () => {
    expect(prompts.filter((p) => p.assetId.endsWith('_body_right'))).toHaveLength(1);
    expect(prompts.filter((p) => p.kind === 'audio')).toHaveLength(5);
    expect(prompts.filter((p) => p.kind === 'sprite').length).toBeGreaterThan(20);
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
    const { sprite } = VEHICLE_SEDAN_001;
    for (const prompt of prompts) {
      if (prompt.kind !== 'sprite') continue;
      expect(prompt.prompt, prompt.assetId).toContain(`${sprite.canvasWidth} x ${sprite.canvasHeight}`);
      expect(prompt.prompt, prompt.assetId).toContain(`(${sprite.origin.x}, ${sprite.origin.y})`);
    }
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
