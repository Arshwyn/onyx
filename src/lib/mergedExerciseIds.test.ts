import { describe, it, expect, beforeEach } from 'vitest';
import { buildMergedIdMap, readMergedIdMap, remapMergedWrite, storeMergedIdMap } from './mergedExerciseIds';
import { MERGED_CUSTOM_IDS_CACHE_KEY } from './cacheKeys';

// Fixtures only: ids and names are made up, shaped like the real tables.
const globals = [{ id: 'lib_pull-ups', name: 'Pull Ups', library_id: 'pull-ups' }];
const MAP = { '41': 'lib_pull-ups', '42': 'lib_pull-ups' };

beforeEach(() => localStorage.clear());

describe('buildMergedIdMap', () => {
  it('maps only merged customs whose library exercise is in the list', () => {
    const customs = [
      { id: 41, name: 'Pullups', library_id: 'pull-up' },
      { id: 42, name: 'Chins', library_id: 'pull-ups' },
      { id: 43, name: 'Sled Push', library_id: null },
    ] as unknown as Parameters<typeof buildMergedIdMap>[1];
    expect(buildMergedIdMap(globals, customs)).toEqual({ '42': 'lib_pull-ups' });
  });
});

describe('stored map', () => {
  it('round-trips and reads as empty when missing or broken', () => {
    expect(readMergedIdMap()).toEqual({});
    storeMergedIdMap(MAP);
    expect(readMergedIdMap()).toEqual(MAP);
    localStorage.setItem(MERGED_CUSTOM_IDS_CACHE_KEY, '{nope');
    expect(readMergedIdMap()).toEqual({});
  });
});

describe('remapMergedWrite', () => {
  it('re-points a queued log', () => {
    expect(remapMergedWrite('addLog', ['2026-01-02', '41', [], 'u'], MAP)).toEqual(['2026-01-02', 'lib_pull-ups', [], 'u']);
  });

  it('re-points routine entries in every shape, keeping order and targets', () => {
    const payload = { name: 'A', exercises: [{ id: 41, sets: 3 }, 'other', 41] };
    const want = { name: 'A', exercises: [{ id: 'lib_pull-ups', sets: 3 }, 'other', 'lib_pull-ups'] };
    expect(remapMergedWrite('saveRoutineInsert', [payload], MAP)).toEqual([want]);
    expect(remapMergedWrite('saveRoutineUpdate', [7, payload], MAP)).toEqual([7, want]);
  });

  it('drops a hidden custom entry where the routine already holds the target', () => {
    const held = { exercises: [{ id: '41' }, { id: 'lib_pull-ups', sets: 4 }] };
    expect(remapMergedWrite('saveRoutineInsert', [held], MAP)).toEqual([{ exercises: [{ id: 'lib_pull-ups', sets: 4 }] }]);
    const two = { exercises: ['41', 'other', '42'] };
    expect(remapMergedWrite('saveRoutineUpdate', [7, two], MAP)).toEqual([7, { exercises: ['lib_pull-ups', 'other'] }]);
  });

  it('never touches other writes, such as deleting the custom exercise', () => {
    const args = ['41'];
    expect(remapMergedWrite('deleteCustomExercise', args, MAP)).toBe(args);
  });
});
