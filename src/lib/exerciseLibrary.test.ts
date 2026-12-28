import { describe, it, expect } from 'vitest';
import {
  buildExerciseList,
  dedupeByLibraryId,
  previewMerge,
  proposeMerges,
  searchExercises,
  slimExercise,
} from './exerciseLibrary';
import { isCustomExerciseId, isGlobalExerciseId } from './exerciseIds';
import type { Exercise } from '../types';
import catalog from './exercise3d/catalog.generated.json';

// Fixtures only: ids and names are made up, shaped like the real tables.
const globals: Exercise[] = [
  { id: 'ex_1', name: 'Bench Press', category: 'Chest', mechanic: 'compound', library_id: 'barbell-bench-press', aliases: ['barbell bench press'], equipment: 'Barbell', muscle_group: 'Chest' },
  { id: 'ex_2', name: 'Mystery Move', category: 'Other' },
  { id: 'lib_lat-pulldown', name: 'Lat Pulldown', category: 'Back', mechanic: 'compound', library_id: 'lat-pulldown', aliases: ['lat pull down'] },
  { id: 'lib_push-up', name: 'Push-Up', category: 'Chest', library_id: 'push-up', aliases: ['push up', 'pushup'] },
  { id: 'lib_dumbbell-curl', name: 'Dumbbell Curl', category: 'Biceps', library_id: 'dumbbell-curl' },
  { id: 'lib_hammer-curl', name: 'Hammer Curl', category: 'Biceps', library_id: 'hammer-curl', aliases: ['curl'] },
  { id: 'lib_ez-curl', name: 'EZ Bar Curl', category: 'Biceps', library_id: 'ez-bar-curl', aliases: ['curl'] },
];

describe('exercise id helpers', () => {
  it('treats lib_ ids (and the not yet retired ex_ ids) as global and everything else as custom', () => {
    expect(isGlobalExerciseId('ex_3')).toBe(true);
    expect(isGlobalExerciseId('lib_push-up')).toBe(true);
    expect(isCustomExerciseId('42')).toBe(true);
    expect(isCustomExerciseId(7)).toBe(true);
    expect(isCustomExerciseId('lib_x')).toBe(false);
  });
});

describe('buildExerciseList', () => {
  it('without the migrations (no library fields) returns the rows as they were, sorted by name', () => {
    const old: Exercise[] = [{ id: 'ex_1', name: 'Squat' }, { id: 'ex_2', name: 'Bench Press' }];
    const customs: Exercise[] = [{ id: '5', name: 'Curl', user_id: 'u1' }];
    expect(buildExerciseList(old, customs).map((e) => e.name)).toEqual(['Bench Press', 'Curl', 'Squat']);
    expect(buildExerciseList(old, customs).find((e) => e.id === '5')).toEqual({ id: '5', name: 'Curl', user_id: 'u1' });
  });

  it('keeps every global row id and adds the library rows', () => {
    const list = buildExerciseList(globals, []);
    expect(list).toHaveLength(globals.length);
    expect(list.map((e) => e.id).sort()).toEqual(globals.map((e) => e.id).sort());
  });

  it('hides custom exercises that were merged into a library exercise', () => {
    const customs: Exercise[] = [
      { id: '1', name: 'Barbell Bench Press', library_id: 'barbell-bench-press' },
      { id: '2', name: 'My Own Move' },
    ];
    const names = buildExerciseList(globals, customs).map((e) => e.name);
    expect(names).not.toContain('Barbell Bench Press');
    expect(names).toContain('My Own Move');
  });

  it('shows a library exercise once (the first row seen), whatever the id prefix', () => {
    const dup: Exercise[] = [
      { id: 'lib_barbell-bench-press', name: 'Barbell Bench Press', library_id: 'barbell-bench-press' },
      { id: 'lib_bench-copy', name: 'Bench Copy', library_id: 'barbell-bench-press' },
      { id: 'lib_other', name: 'Other' },
    ];
    expect(dedupeByLibraryId(dup).map((e) => e.id)).toEqual(['lib_barbell-bench-press', 'lib_other']);
    expect(dedupeByLibraryId([...dup].reverse()).map((e) => e.id)).toEqual(['lib_other', 'lib_bench-copy']);
  });

  it('slims rows to the fields the app reads and drops empty ones', () => {
    const slim = slimExercise({ id: 'lib_x', name: 'X', category: 'A', mechanic: null, library_id: 'x', muscle_group: null, equipment: 'Band', aliases: [], extra: 1 } as Exercise);
    expect(slim).toEqual({ id: 'lib_x', name: 'X', category: 'A', library_id: 'x', equipment: 'Band' });
  });

  it('keeps a 700-row cache payload well under 300 kB', () => {
    const many: Exercise[] = Array.from({ length: 695 }, (_, i) => ({
      id: `lib_exercise-number-${i}`, name: `Dumbbell Exercise Number ${i}`, category: 'Shoulders', mechanic: 'compound',
      library_id: `exercise-number-${i}`, equipment: 'Dumbbell', muscle_group: 'Shoulders', aliases: [`exercise number ${i}x`],
    }));
    expect(JSON.stringify(buildExerciseList(many, [])).length).toBeLessThan(300_000);
  });

  it('old logs and routines under ex_* ids still resolve to a name', () => {
    const list = buildExerciseList(globals, []);
    const nameOf = (id: string) => list.find((e) => String(e.id) === id)?.name;
    expect(nameOf('ex_1')).toBe('Bench Press');
    expect(nameOf('ex_2')).toBe('Mystery Move');
  });
});

describe('searchExercises', () => {
  const list = buildExerciseList(globals, []);

  it('ranks exact, then prefix, then word prefix, then substring, then alias', () => {
    const l: Exercise[] = [
      { id: '1', name: 'Incline Press' }, { id: '2', name: 'Press' }, { id: '3', name: 'Pressdown' },
      { id: '4', name: 'Overhead Press' }, { id: '5', name: 'Compress Thing' }, { id: '6', name: 'Other', aliases: ['press up'] },
    ];
    expect(searchExercises(l, 'press').map((e) => e.name)).toEqual(['Press', 'Pressdown', 'Incline Press', 'Overhead Press', 'Compress Thing', 'Other']);
  });

  it('finds by alias and ignores punctuation and case', () => {
    expect(searchExercises(list, 'LAT PULL-DOWN').map((e) => e.name)).toEqual(['Lat Pulldown']);
    expect(searchExercises(list, 'pushup')[0].name).toBe('Push-Up');
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchExercises(list, '  ')).toEqual([]);
    expect(searchExercises(list, 'curl', 2)).toHaveLength(2);
  });

  it('filters 700 rows in well under a frame', () => {
    const many: Exercise[] = Array.from({ length: 700 }, (_, i) => ({ id: `lib_${i}`, name: `Exercise ${i} Variation`, aliases: [`alt ${i}`] }));
    const start = performance.now();
    searchExercises(many, 'variation 69');
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe('proposeMerges', () => {
  it('proposes an exact normalised-name match to a single library exercise', () => {
    const customs: Exercise[] = [{ id: '10', name: 'push up' }, { id: '11', name: 'Lat Pull Down' }, { id: '12', name: 'PushUp' }];
    const out = proposeMerges([...globals, ...customs]);
    expect(out.map((p) => [p.custom.id, p.target.id, p.via])).toEqual([
      ['11', 'lib_lat-pulldown', 'alias'],
      ['10', 'lib_push-up', 'name'],
      ['12', 'lib_push-up', 'alias'],
    ]);
  });

  it('matches the library name of a back-filled ex_* row through its aliases', () => {
    const out = proposeMerges([...globals, { id: '14', name: 'Barbell Bench Press' }]);
    expect(out).toHaveLength(1);
    expect(out[0].target.id).toBe('ex_1');
    expect(out[0].via).toBe('alias');
  });

  it('prefers reporting a name match over an alias match for the same exercise', () => {
    const out = proposeMerges([...globals, { id: '13', name: 'Push-Up' }]);
    expect(out[0].via).toBe('name');
  });

  it('leaves ambiguous names (two library exercises) and unknown names separate', () => {
    // "curl" is an alias of both Hammer Curl and EZ Bar Curl.
    const out = proposeMerges([...globals, { id: '20', name: 'Curl' }, { id: '21', name: 'Totally Unique Move' }]);
    expect(out).toEqual([]);
  });

  it('never proposes a custom that is already merged, or an exercise without a library id', () => {
    const out = proposeMerges([
      ...globals,
      { id: '30', name: 'Push Up', library_id: 'push-up' },
      { id: '31', name: 'Mystery Move' },
    ]);
    expect(out).toEqual([]);
  });

  it('does not propose merging global rows', () => {
    expect(proposeMerges(globals)).toEqual([]);
  });
});

describe('previewMerge', () => {
  const logs = [
    { date: '2026-01-01', exercise_id: '10' },
    { date: '2026-01-03', exercise_id: '10' },
    { date: '2026-01-03', exercise_id: 'ex_1' },
    { date: '2026-01-05', exercise_id: 'ex_1' },
    { date: '2026-01-06', exercise_id: '99' },
  ];
  const routines = [
    { exercises: [{ id: 10, sets: 3 }, { id: 'ex_2' }] },
    { exercises: ['10', 'ex_1'] },
    { exercises: [20, 'ex_2'] },
    { exercises: [] as never[] },
  ];

  it('moves every log, even on dates the library exercise is logged, and keeps routines that already hold it', () => {
    expect(previewMerge('10', 'ex_1', logs, routines)).toEqual({ logs: 2, routines: 1, skippedRoutines: 1 });
  });

  it('is empty when the custom exercise has no history', () => {
    expect(previewMerge('55', 'ex_1', logs, routines)).toEqual({ logs: 0, routines: 0, skippedRoutines: 0 });
  });
});

describe('proposeMerges with the generated library aliases', () => {
  // The migration seeds these aliases on the library rows, so Review matches proposes them.
  const lib: Exercise[] = catalog.exercises.map((e) => ({
    id: `lib_${e.id}`,
    name: e.name,
    category: e.group,
    library_id: e.id,
    aliases: e.aliases,
  }));

  it('proposes near-miss custom names against one library exercise', () => {
    const customs: Exercise[] = [
      { id: '101', name: 'Deadbug', category: 'Core' },
      { id: '102', name: 'Dumbbell Lateral Raises', category: 'Shoulders' },
      { id: '103', name: 'Hip Thrusts Barbell', category: 'Glutes' },
      { id: '104', name: 'Plank', category: 'Core' },
    ];
    const out = proposeMerges([...lib, ...customs]);
    const byCustom = Object.fromEntries(out.map((p) => [p.custom.name, [p.target.library_id, p.via]]));
    expect(byCustom['Deadbug']).toEqual(['dead-bug', 'alias']);
    expect(byCustom['Dumbbell Lateral Raises']).toEqual(['dumbbell-lateral-raise', 'alias']);
    expect(byCustom['Hip Thrusts Barbell']).toEqual(['barbell-hip-thrust', 'alias']);
    expect(byCustom['Plank']).toBeUndefined();
  });
});
