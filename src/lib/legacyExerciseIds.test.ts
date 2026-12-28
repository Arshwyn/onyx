import { describe, it, expect } from 'vitest';
import { LEGACY_EXERCISE_IDS, isLegacyExerciseId, isMigratedList, remapLegacyIds } from './legacyExerciseIds';

describe('legacy exercise ids', () => {
  it('maps ex_1..ex_15 to distinct lib_ ids', () => {
    const keys = Object.keys(LEGACY_EXERCISE_IDS).sort();
    expect(keys).toEqual(Array.from({ length: 15 }, (_, i) => `ex_${i + 1}`).sort());
    const targets = Object.values(LEGACY_EXERCISE_IDS);
    expect(new Set(targets).size).toBe(15);
    expect(targets.every((t) => t.startsWith('lib_'))).toBe(true);
  });

  it('recognises retired ids by prefix', () => {
    expect(isLegacyExerciseId('ex_7')).toBe(true);
    expect(isLegacyExerciseId('lib_pull-ups')).toBe(false);
    expect(isLegacyExerciseId(12)).toBe(false);
  });

  it('calls a list migrated only with lib_ rows and no ex_ row', () => {
    expect(isMigratedList([{ id: 'lib_a' }, { id: 'lib_b' }])).toBe(true);
    expect(isMigratedList([{ id: 'lib_a' }, { id: 'ex_1' }])).toBe(false);
    expect(isMigratedList([])).toBe(false);
    expect(isMigratedList([{ id: 'ex_1' }])).toBe(false);
  });

  it('remaps exact ids at any depth and leaves everything else alone', () => {
    const routine = { name: 'ex_1 day', exercises: [{ id: 'ex_1', sets: 3 }, 'ex_7', 12, { id: 'lib_x' }, { id: 'ex_99' }] };
    expect(remapLegacyIds(routine)).toEqual({
      name: 'ex_1 day',
      exercises: [{ id: 'lib_barbell-squat', sets: 3 }, 'lib_pull-ups', 12, { id: 'lib_x' }, { id: 'ex_99' }],
    });
    expect(remapLegacyIds(['ex_15', null, undefined])).toEqual(['lib_cable-rope-face-pulls', null, undefined]);
  });

  it('returns the same object when nothing changes and does not mutate its input', () => {
    const clean = { a: ['x', { id: 'lib_y' }] };
    expect(remapLegacyIds(clean)).toBe(clean);
    const dirty = ['ex_2'];
    remapLegacyIds(dirty);
    expect(dirty).toEqual(['ex_2']);
    expect(remapLegacyIds('toString')).toBe('toString');
  });
});
