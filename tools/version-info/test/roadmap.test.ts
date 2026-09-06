import { describe, expect, it } from 'vitest';
import { parseRoadmapPhases } from '../src/roadmap.js';

const FIXTURE = `
# Phase 0 — Foundation

| ID | Track | Task | Deliverable |
|---|---|---|---|
| P0-T1 | 🗄 | Monorepo scaffold | done |
| P0-T2 | 🗄 | CLAUDE.md | done |

# Phase 2A — Area Model & Procedural Fill *(SRS §6.1)*

| ID | Track | Task | Deliverable |
|---|---|---|---|
| P2A-T1 | ⚙ | Area type | ... |

# Phase 9 — Scaling *(SRS §55 Phase 9)*

| ID | Track | Task | Deliverable |
|---|---|---|---|
| P9-T3b | 🌐 | Seamless area handoff | ... |

# Phase 10 — Content Expansion *(ongoing)*

| ID | Track | Task |
|---|---|---|
| P10-T1 | 🎨 | Tokyo region |
`;

describe('parseRoadmapPhases', () => {
  it('groups task ids under the phase heading that precedes them, in order', () => {
    const phases = parseRoadmapPhases(FIXTURE);
    expect(phases.map((phase) => phase.phase)).toEqual(['0', '2A', '9', '10']);
    expect(phases[0]?.taskIds).toEqual(['P0-T1', 'P0-T2']);
    expect(phases[1]?.taskIds).toEqual(['P2A-T1']);
  });

  it('matches a task id with a trailing letter, e.g. P9-T3b', () => {
    const phases = parseRoadmapPhases(FIXTURE);
    const p9 = phases.find((phase) => phase.phase === '9');
    expect(p9?.taskIds).toEqual(['P9-T3b']);
  });

  it('ignores the header row and the separator row', () => {
    const phases = parseRoadmapPhases(FIXTURE);
    for (const phase of phases) {
      for (const id of phase.taskIds) {
        expect(id).not.toBe('ID');
        expect(id).not.toMatch(/^-+$/);
      }
    }
  });

  it('produces no phases and no tasks for text with neither', () => {
    expect(parseRoadmapPhases('just some prose, no headings or tables')).toEqual([]);
  });
});
