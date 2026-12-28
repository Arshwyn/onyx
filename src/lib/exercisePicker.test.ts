import { describe, it, expect } from 'vitest';
import type { Exercise } from '../types';
import {
  buildIndex,
  facetOptions,
  filterExercises,
  highlightRange,
  muscleOf,
  nameTaken,
  recentExerciseIds,
  recentExercises,
} from './exercisePicker';

const ex = (id: string, name: string, extra: Partial<Exercise> = {}): Exercise => ({ id, name, ...extra });

const LIST: Exercise[] = [
  ex('lib_a', 'Barbell Bench Press', { muscle_group: 'Chest', equipment: 'Barbell', aliases: ['bench', 'flat bench'] }),
  ex('lib_b', 'Incline Dumbbell Press', { muscle_group: 'Chest', equipment: 'Dumbbell', aliases: ['incline press'] }),
  ex('lib_c', 'Press', { muscle_group: 'Shoulders', equipment: 'Barbell' }),
  ex('lib_d', 'Overhead Press', { muscle_group: 'Shoulders', equipment: 'Barbell', aliases: ['ohp', 'military press'] }),
  ex('lib_e', 'Romanian Deadlift', { muscle_group: 'Hamstrings', equipment: 'Barbell', aliases: ['rdl'] }),
  ex('lib_f', 'Pressdown', { muscle_group: 'Triceps', equipment: 'Cable' }),
  ex('lib_g', 'Compress Thing', { muscle_group: 'Core', equipment: 'Band' }),
  ex('12', 'My Press Variation', {}),
  ex('13', 'Landmine Row', { category: 'Custom' }),
];
const index = buildIndex(LIST);
const names = (r: { exercise: Exercise }[]) => r.map((x) => x.exercise.name);

describe('filterExercises ranking', () => {
  it('orders exact > prefix > word prefix > substring > alias', () => {
    const list = [
      ex('1', 'Compress Thing'), // substring
      ex('2', 'Hip Press Machine'), // word prefix
      ex('3', 'Seated Row', { aliases: ['press-style row'] }), // alias only
      ex('4', 'Press Down'), // prefix
      ex('5', 'Press'), // exact
    ];
    const res = filterExercises(buildIndex(list), { query: 'press' });
    expect(names(res)).toEqual(['Press', 'Press Down', 'Hip Press Machine', 'Compress Thing', 'Seated Row']);
    expect(res.map((r) => r.rank)).toEqual(['exact', 'prefix', 'word', 'substring', 'alias']);
  });

  it('breaks ties alphabetically', () => {
    const res = filterExercises(buildIndex([ex('1', 'Press B'), ex('2', 'Press C'), ex('3', 'Press A')]), { query: 'pre' });
    expect(names(res)).toEqual(['Press A', 'Press B', 'Press C']);
  });

  it('matches an alias, reports it, and ranks it below name hits', () => {
    const res = filterExercises(index, { query: 'rdl' });
    expect(names(res)).toEqual(['Romanian Deadlift']);
    expect(res[0].rank).toBe('alias');
    expect(res[0].via).toBe('rdl');
  });

  it('prefers a name hit over an alias hit for the same exercise', () => {
    const res = filterExercises(index, { query: 'bench' });
    expect(res[0].exercise.name).toBe('Barbell Bench Press');
    expect(res[0].rank).toBe('word');
    expect(res[0].via).toBeNull();
  });

  it('is case, punctuation and hyphen insensitive', () => {
    const list = buildIndex([ex('1', 'Push-Up', { aliases: ['Press Up'] }), ex('2', 'Lat Pulldown')]);
    expect(names(filterExercises(list, { query: 'PUSH UP' }))).toEqual(['Push-Up']);
    expect(names(filterExercises(list, { query: 'lat pull-down' }))).toEqual(['Lat Pulldown']);
    expect(names(filterExercises(list, { query: '  lat   pulldown ' }))).toEqual(['Lat Pulldown']);
  });

  it('matches several words in any order within the name', () => {
    const res = filterExercises(index, { query: 'press dumbbell' });
    expect(names(res)).toEqual(['Incline Dumbbell Press']);
    expect(res[0].rank).toBe('words');
    const res2 = filterExercises(index, { query: 'incline press' });
    expect(res2[0].exercise.name).toBe('Incline Dumbbell Press');
  });

  it('returns the whole list A to Z for an empty or punctuation-only query', () => {
    const all = filterExercises(index, { query: '' });
    expect(all).toHaveLength(LIST.length);
    expect(names(all)).toEqual(names(all).slice().sort((a, b) => a.localeCompare(b)));
    expect(filterExercises(index, { query: ' -- ' })).toHaveLength(LIST.length);
    expect(all[0].rank).toBeNull();
  });

  it('returns nothing when nothing matches', () => {
    expect(filterExercises(index, { query: 'zzzz' })).toEqual([]);
  });
});

describe('filterExercises filters', () => {
  it('filters by one muscle group, case-insensitively', () => {
    expect(names(filterExercises(index, { muscle: 'chest' }))).toEqual(['Barbell Bench Press', 'Incline Dumbbell Press']);
  });

  it('filters by any of several equipment values', () => {
    const res = filterExercises(index, { equipment: ['Cable', 'band'] });
    expect(names(res)).toEqual(['Compress Thing', 'Pressdown']);
  });

  it('combines muscle, equipment and query', () => {
    const res = filterExercises(index, { query: 'press', muscle: 'Shoulders', equipment: ['Barbell'] });
    expect(names(res)).toEqual(['Press', 'Overhead Press']);
  });

  it('"My exercises" keeps only custom exercises', () => {
    expect(names(filterExercises(index, { mine: true }))).toEqual(['Landmine Row', 'My Press Variation']);
    expect(names(filterExercises(index, { mine: true, query: 'press' }))).toEqual(['My Press Variation']);
  });

  it('customs without muscle or equipment drop out when those filters are on', () => {
    expect(names(filterExercises(index, { muscle: 'Chest', mine: true }))).toEqual([]);
  });
});

describe('older lists without master-list fields', () => {
  const old = buildIndex([
    ex('ex_1', 'Bench Press', { category: 'Chest', mechanic: 'compound' }),
    ex('ex_2', 'Squat', { category: 'Legs' }),
    ex('9', 'Sled Push', { category: 'Custom' }),
  ]);

  it('still searches by name', () => {
    expect(names(filterExercises(old, { query: 'sq' }))).toEqual(['Squat']);
  });

  it('shows no equipment chips and falls back to category for muscle groups', () => {
    const facets = facetOptions(old);
    expect(facets.equipment).toEqual([]);
    expect(facets.muscles.map((m) => m.value).sort()).toEqual(['Chest', 'Legs']);
  });

  it('shows no chips at all when nothing carries the data', () => {
    const bare = buildIndex([ex('1', 'A'), ex('2', 'B', { category: 'Custom' })]);
    expect(facetOptions(bare)).toEqual({ muscles: [], equipment: [] });
  });

  it('muscleOf ignores the Custom category', () => {
    expect(muscleOf(ex('1', 'x', { category: 'Custom' }))).toBeNull();
    expect(muscleOf(ex('1', 'x', { category: 'Back', muscle_group: 'Lats' }))).toBe('Lats');
  });
});

describe('facetOptions', () => {
  it('lists values present, most common first, merging case variants', () => {
    const f = facetOptions(buildIndex([
      ex('1', 'a', { muscle_group: 'Chest', equipment: 'Barbell' }),
      ex('2', 'b', { muscle_group: 'Back', equipment: 'barbell' }),
      ex('3', 'c', { muscle_group: 'Back', equipment: 'Cable' }),
    ]));
    expect(f.muscles).toEqual([{ value: 'Back', count: 2 }, { value: 'Chest', count: 1 }]);
    expect(f.equipment).toEqual([{ value: 'Barbell', count: 2 }, { value: 'Cable', count: 1 }]);
  });
});

describe('filter speed', () => {
  it('filters and ranks 700 exercises well under 16 ms', () => {
    const big: Exercise[] = Array.from({ length: 700 }, (_, i) =>
      ex(`lib_${i}`, `Variation ${i % 97} Press ${i}`, {
        muscle_group: ['Chest', 'Back', 'Core'][i % 3],
        equipment: ['Barbell', 'Cable'][i % 2],
        aliases: [`alt ${i}`, `press alias ${i}`],
      }),
    );
    const idx = buildIndex(big);
    filterExercises(idx, { query: 'warm' }); // warm up the JIT
    const runs = 20;
    const start = performance.now();
    for (let i = 0; i < runs; i++) {
      filterExercises(idx, { query: 'press 6', muscle: i % 2 ? 'Chest' : null, equipment: ['Barbell'] });
      filterExercises(idx, { query: 'zzz' });
    }
    const perRun = (performance.now() - start) / (runs * 2);
    expect(perRun).toBeLessThan(16);
  });
});

describe('recentExerciseIds', () => {
  const log = (id: number, date: string, exercise_id: string) => ({ id, date, exercise_id });

  it('returns the last distinct exercises, newest first', () => {
    const logs = [
      log(1, '2026-12-01', 'a'),
      log(2, '2026-12-03', 'b'),
      log(3, '2026-12-03', 'a'),
      log(4, '2026-12-02', 'c'),
      log(5, '2026-12-02', 'c'),
    ];
    // a and b share the newest date; the later row (a) wins the tie.
    expect(recentExerciseIds(logs, 4)).toEqual(['a', 'b', 'c']);
  });

  it('stops at the limit', () => {
    const logs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => log(i, `2026-12-0${i + 1}`, id));
    expect(recentExerciseIds(logs, 4)).toEqual(['f', 'e', 'd', 'c']);
  });

  it('collapses a merged custom id and its library exercise into one entry', () => {
    const logs = [log(1, '2026-12-03', '41'), log(2, '2026-12-02', 'lib_x'), log(3, '2026-12-01', 'ex_2')];
    const resolve = (id: string) => (id === '41' ? 'lib_x' : id);
    expect(recentExerciseIds(logs, 4, resolve)).toEqual(['lib_x', 'ex_2']);
  });

  it('skips ids the resolver rejects and logs without an id', () => {
    const logs = [log(1, '2026-12-03', 'gone'), { id: 2, date: '2026-12-02' }, log(3, '2026-12-01', 'a')];
    expect(recentExerciseIds(logs, 4, (id) => (id === 'gone' ? null : id))).toEqual(['a']);
  });

  it('accepts the camelCase exerciseId field', () => {
    expect(recentExerciseIds([{ id: 1, date: '2026-12-01', exerciseId: 'a' }], 4)).toEqual(['a']);
  });

  it('is empty without logs', () => {
    expect(recentExerciseIds([], 4)).toEqual([]);
  });
});

describe('recentExercises', () => {
  it('keeps order, skips exercises no longer present and caps at four', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => ex(id, id.toUpperCase()));
    const out = recentExercises(['x', 'c', 'a', 'gone', 'e', 'b', 'd'], list);
    expect(out.map((e) => e.id)).toEqual(['c', 'a', 'e', 'b']);
  });

  it('matches numeric custom ids against stringified ids', () => {
    expect(recentExercises(['12'], [ex('12', 'Mine')]).map((e) => e.name)).toEqual(['Mine']);
  });
});

describe('nameTaken', () => {
  it('matches a name ignoring case, punctuation and spacing', () => {
    expect(nameTaken('barbell bench press', LIST)).toBe(true);
    expect(nameTaken('  BARBELL-bench   press! ', LIST)).toBe(true);
    expect(nameTaken('Romanian Deadlift', LIST)).toBe(true);
  });

  it('matches an alias', () => {
    expect(nameTaken('Flat Bench', LIST)).toBe(true);
    expect(nameTaken('OHP!', LIST)).toBe(true);
  });

  it('matches the name of a custom exercise merged into a library one', () => {
    expect(nameTaken('my bench', LIST)).toBe(false);
    expect(nameTaken('My  Bench!', LIST, ['My Bench'])).toBe(true);
  });

  it('ignores accents, so an accented name matches its plain spelling and nothing else', () => {
    const list = [ex('x', 'Développé Couché'), ex('y', 'D Velopp')];
    expect(nameTaken('developpe couche', list)).toBe(true);
    expect(nameTaken('DÉVELOPPÉ-COUCHÉ', list)).toBe(true);
    expect(nameTaken('Développé', [ex('y', 'D Velopp')])).toBe(false);
  });

  it('is false for a new name and for a query with only punctuation', () => {
    expect(nameTaken('Zercher Squat', LIST, ['My Bench'])).toBe(false);
    expect(nameTaken('', LIST)).toBe(false);
    expect(nameTaken('--', [ex('x', '!!')], ['??'])).toBe(false);
  });
});

describe('highlightRange', () => {
  const mark = (name: string, q: string) => {
    const r = highlightRange(name, q);
    return r ? name.slice(r[0], r[1]) : null;
  };

  it('matches across accents, precomposed or decomposed, keeping the whole letter', () => {
    expect(mark('Développé Couché', 'developpe')).toBe('Développé');
    expect(mark('Développé Couché', 'couché')).toBe('Couché');
    const decomposed = 'Développé Couché'.normalize('NFD');
    expect(mark(decomposed, 'developpe')).toBe('Développé'.normalize('NFD'));
    expect(mark(decomposed, 'couche')).toBe('Couché'.normalize('NFD'));
  });

  it('matches ignoring case', () => {
    expect(mark('Barbell Bench Press', 'BENCH')).toBe('Bench');
  });

  it('marks punctuation inside the match: "t bar" in "T-Bar Row"', () => {
    expect(mark('T-Bar Row', 't bar')).toBe('T-Bar');
    expect(mark('T-Bar Row', 'tbar')).toBeNull();
  });

  it('ignores punctuation and extra spaces in the query', () => {
    expect(mark('Pull-Up', 'pull   up')).toBe('Pull-Up');
    expect(mark('Pull-Up', 'pull-up')).toBe('Pull-Up');
    expect(mark('Bench Press', '  press!! ')).toBe('Press');
  });

  it('copes with doubled separators in the name', () => {
    expect(mark('Close - Grip Press', 'close grip')).toBe('Close - Grip');
  });

  it('returns null with no match or an all-punctuation query', () => {
    expect(highlightRange('Squat', 'deadlift')).toBeNull();
    expect(highlightRange('Squat', '-- ')).toBeNull();
    expect(highlightRange('Squat', '')).toBeNull();
  });
});
