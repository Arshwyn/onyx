// Pure helpers for the master exercise list: building the visible list from the
// two tables, searching it, and working out which custom exercises can be merged
// into library exercises. No network access here; dataManager.ts does the I/O.
import type { Exercise, Routine, WorkoutLog } from '../types';
import { normalizeExerciseName } from './exercise3d/catalogIndex';
import { isCustomExerciseId, isGlobalExerciseId } from './exerciseIds';

export { normalizeExerciseName };

/** Fields kept in the offline cache and the in-memory list (keeps it small). */
export const slimExercise = (e: Exercise): Exercise => {
  const out: Exercise = { id: e.id, name: e.name };
  if (e.category != null) out.category = e.category;
  if (e.mechanic != null) out.mechanic = e.mechanic;
  if (e.user_id != null) out.user_id = e.user_id;
  if (e.library_id != null) out.library_id = e.library_id;
  if (e.muscle_group != null) out.muscle_group = e.muscle_group;
  if (e.equipment != null) out.equipment = e.equipment;
  if (e.aliases && e.aliases.length > 0) out.aliases = e.aliases;
  return out;
};

/**
 * At most one global row per library_id (an ex_* row wins over a lib_* row, then
 * the first seen), so a library exercise never shows twice. Rows without a
 * library_id are untouched, which is also the whole story before the migration.
 */
export const dedupeByLibraryId = (globals: Exercise[]): Exercise[] => {
  const winner = new Map<string, Exercise>();
  for (const g of globals) {
    if (!g.library_id) continue;
    const current = winner.get(g.library_id);
    if (!current || (isLegacyId(g.id) && !isLegacyId(current.id))) winner.set(g.library_id, g);
  }
  return globals.filter((g) => !g.library_id || winner.get(g.library_id) === g);
};

const isLegacyId = (id: string | number) => String(id).startsWith('ex_');

/** Custom exercises that were merged into a library exercise are hidden. */
export const visibleCustoms = (customs: Exercise[]): Exercise[] => customs.filter((c) => !c.library_id);

/** The list every screen uses: library and defaults first-class, merged customs hidden. */
export const buildExerciseList = (globals: Exercise[], customs: Exercise[]): Exercise[] =>
  [...dedupeByLibraryId(globals), ...visibleCustoms(customs)]
    .map(slimExercise)
    .sort((a, b) => a.name.localeCompare(b.name));

// --- Search -----------------------------------------------------------------

/**
 * Ranked text search for the pickers: exact name, name prefix, word prefix,
 * substring, then alias match; ties alphabetical. Not a replacement for the
 * full picker, just enough to find an exercise among ~700.
 */
export const searchExercises = (exercises: Exercise[], query: string, limit = 8): Exercise[] => {
  const q = normalizeExerciseName(query);
  if (!q) return [];
  const scored: { e: Exercise; rank: number }[] = [];
  for (const e of exercises) {
    const name = normalizeExerciseName(e.name);
    let rank = -1;
    if (name === q) rank = 0;
    else if (name.startsWith(q)) rank = 1;
    else if (name.split(' ').some((w) => w.startsWith(q))) rank = 2;
    else if (name.includes(q)) rank = 3;
    else if (e.aliases?.some((a) => a.includes(q))) rank = 4;
    if (rank >= 0) scored.push({ e, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, limit).map((s) => s.e);
};

// --- Merge proposals --------------------------------------------------------

export interface MergeProposal {
  custom: Exercise;
  target: Exercise;
  via: 'name' | 'alias';
}

/**
 * Proposed merges: a custom exercise whose normalised name equals the normalised
 * name or an alias of EXACTLY ONE library exercise (a global row with a
 * library_id). Zero or several candidates stay separate: no fuzzy matching.
 */
export const proposeMerges = (exercises: Exercise[]): MergeProposal[] => {
  const keyed = new Map<string, Map<string, { target: Exercise; via: 'name' | 'alias' }>>();
  const add = (key: string, target: Exercise, via: 'name' | 'alias') => {
    if (!key) return;
    let bucket = keyed.get(key);
    if (!bucket) keyed.set(key, (bucket = new Map()));
    const id = String(target.id);
    if (!bucket.has(id) || via === 'name') bucket.set(id, { target, via });
  };
  for (const g of exercises) {
    if (!isGlobalExerciseId(g.id) || !g.library_id) continue;
    add(normalizeExerciseName(g.name), g, 'name');
    for (const a of g.aliases ?? []) add(normalizeExerciseName(a), g, 'alias');
  }
  const out: MergeProposal[] = [];
  for (const c of exercises) {
    if (!isCustomExerciseId(c.id) || c.library_id) continue;
    const bucket = keyed.get(normalizeExerciseName(c.name));
    if (!bucket || bucket.size !== 1) continue;
    const [{ target, via }] = [...bucket.values()];
    out.push({ custom: c, target, via });
  }
  return out.sort((a, b) => a.custom.name.localeCompare(b.custom.name));
};

// --- Dry-run preview (mirrors merge_custom_exercise) ------------------------

/** The id an entry of routines.exercises refers to (object, string or number). */
export const routineEntryId = (entry: Routine['exercises'][number]): string =>
  String(typeof entry === 'object' && entry !== null ? entry.id : entry);

export interface MergePreview {
  logs: number;
  routines: number;
  skippedLogs: number;
  skippedRoutines: number;
}

/**
 * What merging would change for one pair, using the same rules as the database
 * function: logs on a date where the library exercise is already logged and
 * routines that already hold the library exercise are left alone.
 */
export const previewMerge = (
  customId: string | number,
  targetId: string | number,
  logs: Pick<WorkoutLog, 'date' | 'exercise_id'>[],
  routines: Pick<Routine, 'exercises'>[],
): MergePreview => {
  const cid = String(customId);
  const tid = String(targetId);
  const targetDates = new Set(logs.filter((l) => l.exercise_id === tid).map((l) => l.date));
  const own = logs.filter((l) => l.exercise_id === cid);
  const skippedLogs = own.filter((l) => targetDates.has(l.date)).length;
  let moved = 0;
  let skippedRoutines = 0;
  for (const r of routines) {
    const ids = (r.exercises ?? []).map(routineEntryId);
    if (!ids.includes(cid)) continue;
    if (ids.includes(tid)) skippedRoutines++;
    else moved++;
  }
  return { logs: own.length - skippedLogs, routines: moved, skippedLogs, skippedRoutines };
};
