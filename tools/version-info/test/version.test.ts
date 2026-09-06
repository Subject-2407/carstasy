import { describe, expect, it } from 'vitest';
import type { PhaseTasks } from '../src/roadmap.js';
import { computeVersion } from '../src/version.js';

const phases = (): PhaseTasks[] => [
  { phase: '0', taskIds: ['P0-T1', 'P0-T2'] },
  { phase: '1', taskIds: ['P1-T1', 'P1-T2', 'P1-T3', 'P1-T4'] },
  { phase: '10', taskIds: ['P10-T1', 'P10-T2'] },
];

describe('computeVersion', () => {
  it('starts at v0.0.0 with nothing completed', () => {
    expect(computeVersion(phases(), new Set()).version).toBe('0.0.0-alpha');
  });

  it('advances patch as the current phase fills in', () => {
    const completed = new Set(['P0-T1', 'P0-T2', 'P1-T1']);
    // Phase 0 fully done -> minor 1; phase 1 is 1/4 -> patch 25.
    expect(computeVersion(phases(), completed).version).toBe('0.1.25-alpha');
  });

  it('advances minor once a phase is entirely done, resetting patch progress to the next phase', () => {
    const completed = new Set(['P0-T1', 'P0-T2']);
    expect(computeVersion(phases(), completed).version).toBe('0.1.0-alpha');
  });

  it('reaches 1.0.0 once every gating phase is complete, ignoring Phase 10', () => {
    const completed = new Set(['P0-T1', 'P0-T2', 'P1-T1', 'P1-T2', 'P1-T3', 'P1-T4']);
    const result = computeVersion(phases(), completed);
    expect(result.version).toBe('1.0.0');
    expect(result.currentPhase).toBeNull();
  });

  it('never reaches 1.0.0 from Phase 10 alone, since it is excluded from gating', () => {
    const completed = new Set(['P10-T1', 'P10-T2']);
    // Phases 0 and 1 are still open, so gating is unaffected by P10 being "done".
    expect(computeVersion(phases(), completed).version).toBe('0.0.0-alpha');
  });

  it('treats a phase with no declared tasks yet as trivially complete', () => {
    const withEmptyPhase: PhaseTasks[] = [
      { phase: '0', taskIds: [] },
      { phase: '1', taskIds: ['P1-T1', 'P1-T2'] },
    ];
    // Phase 0 has nothing to finish, so it counts immediately -> minor 1.
    expect(computeVersion(withEmptyPhase, new Set(['P1-T1'])).version).toBe('0.1.50-alpha');
  });

  it('reports the current phase label alongside the version', () => {
    const result = computeVersion(phases(), new Set(['P0-T1', 'P0-T2']));
    expect(result.currentPhase).toBe('1');
    expect(result.completedPhaseCount).toBe(1);
    // Gating excludes Phase 10, so the total is 2 (phases '0' and '1'), not 3.
    expect(result.totalPhaseCount).toBe(2);
  });
});
