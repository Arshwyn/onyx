// Pure helpers behind the exercise picker: a prepared search index, alias-aware
// ranked filtering with the muscle-group, equipment and "My exercises" filters,
// the chip options, and the "recent" list. No network access and no React here,
// so the whole thing is unit-testable (and fast enough to run on every keystroke
// for ~700 rows). Every field the master-list migration adds is optional, so
// the same code works on the pre-migration list.
import type { Exercise, WorkoutLog } from '../types';
import { foldDiacritics, normalizeExerciseName } from './exercise3d/catalogIndex';
import { isCustomExerciseId } from './exerciseIds';

/** Rows drawn before "Show more". */
export const PICKER_PAGE_SIZE = 60;
/** Size of the recent list. */
export const RECENT_COUNT = 4;

/** Lower is better. */
export type MatchRank = 'exact' | 'prefix' | 'word' | 'substring' | 'words' | 'alias';
const RANK_ORDER: Record<MatchRank, number> = { exact: 0, prefix: 1, word: 2, substring: 3, words: 4, alias: 5 };

export interface IndexedExercise {
  exercise: Exercise;
  name: string; // normalised
  aliases: { text: string; norm: string }[];
  muscle: string | null;
  equipment: string | null;
  custom: boolean;
}

export interface PickerFilters {
  query?: string;
  /** Single muscle group (case-insensitive), or null for any. */
  muscle?: string | null;
  /** Any of these equipment values (case-insensitive); empty means any. */
  equipment?: readonly string[];
  /** Only the user's own (custom) exercises. */
  mine?: boolean;
}

export interface PickerResult {
  exercise: Exercise;
  rank: MatchRank | null; // null when there is no query
  /** The alias text that matched, when the match came through an alias. */
  via: string | null;
}

/** Muscle group shown and filtered on: the library field, else a real category. */
export const muscleOf = (e: Exercise): string | null => {
  if (e.muscle_group) return e.muscle_group;
  return e.category && e.category !== 'Custom' ? e.category : null;
};

export const buildIndex = (exercises: readonly Exercise[]): IndexedExercise[] =>
  exercises.map((exercise) => ({
    exercise,
    name: normalizeExerciseName(exercise.name),
    aliases: (exercise.aliases ?? [])
      .map((text) => ({ text, norm: normalizeExerciseName(text) }))
      .filter((a) => a.norm),
    muscle: muscleOf(exercise),
    equipment: exercise.equipment || null,
    custom: isCustomExerciseId(exercise.id),
  }));

const sameText = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();

const rankField = (field: string, q: string): MatchRank | null => {
  if (field === q) return 'exact';
  if (field.startsWith(q)) return 'prefix';
  if (field.split(' ').some((w) => w.startsWith(q))) return 'word';
  if (field.includes(q)) return 'substring';
  return null;
};

const rankEntry = (entry: IndexedExercise, q: string, tokens: string[]): { rank: MatchRank; via: string | null } | null => {
  const byName = rankField(entry.name, q);
  if (byName) return { rank: byName, via: null };
  // Every word of a multi-word query somewhere in the name ("incline bench").
  if (tokens.length > 1 && tokens.every((t) => entry.name.includes(t))) return { rank: 'words', via: null };
  for (const a of entry.aliases) {
    if (rankField(a.norm, q)) return { rank: 'alias', via: a.text };
  }
  return null;
};

/**
 * Filter, then rank: exact name > name prefix > word prefix > substring >
 * all-words > alias, ties alphabetical. With no query the filtered list comes
 * back A to Z. A query that is all punctuation counts as no query.
 */
export const filterExercises = (index: readonly IndexedExercise[], filters: PickerFilters): PickerResult[] => {
  const q = normalizeExerciseName(filters.query ?? '');
  const tokens = q.split(' ').filter(Boolean);
  const equipment = filters.equipment ?? [];
  const out: PickerResult[] = [];
  for (const entry of index) {
    if (filters.mine && !entry.custom) continue;
    if (filters.muscle && !sameText(entry.muscle, filters.muscle)) continue;
    if (equipment.length > 0 && !equipment.some((eq) => sameText(entry.equipment, eq))) continue;
    if (!q) {
      out.push({ exercise: entry.exercise, rank: null, via: null });
      continue;
    }
    const hit = rankEntry(entry, q, tokens);
    if (hit) out.push({ exercise: entry.exercise, rank: hit.rank, via: hit.via });
  }
  out.sort((a, b) => {
    const ra = a.rank ? RANK_ORDER[a.rank] : 0;
    const rb = b.rank ? RANK_ORDER[b.rank] : 0;
    return ra - rb || a.exercise.name.localeCompare(b.exercise.name);
  });
  return out;
};

/**
 * True when the typed name is already used: its normalised form equals the
 * normalised name or alias of any exercise, or the name of a custom exercise
 * that was merged into a library one. Case, punctuation and spacing do not
 * matter; a query with nothing left after normalising is never taken.
 */
export const nameTaken = (
  query: string,
  exercises: readonly Exercise[],
  mergedNames: Iterable<string> = [],
): boolean => {
  const q = normalizeExerciseName(query);
  if (!q) return false;
  for (const e of exercises) {
    if (normalizeExerciseName(e.name) === q) return true;
    if ((e.aliases ?? []).some((a) => normalizeExerciseName(a) === q)) return true;
  }
  for (const name of mergedNames) if (normalizeExerciseName(name) === q) return true;
  return false;
};

/**
 * Where the query matches in a displayed name, as [start, end) offsets into the
 * raw name, or null. Search compares normalised text (lower case, punctuation
 * dropped, spaces collapsed), so the highlight does the same and maps the match
 * back to raw offsets: "t bar" marks all of "T-Bar" in "T-Bar Row". A query
 * with nothing left after normalising matches nothing.
 */
export const highlightRange = (name: string, query: string): [number, number] | null => {
  const q = normalizeExerciseName(query);
  if (!q) return null;
  // Normalised name built one character at a time, remembering where each
  // normalised character came from in the raw name.
  let norm = '';
  const origin: number[] = [];
  for (let i = 0; i < name.length; i++) {
    // A lone combining mark folds to nothing and so never splits a word.
    for (const c of foldDiacritics(name[i].toLowerCase())) {
      if (/[a-z0-9]/.test(c)) {
        norm += c;
        origin.push(i);
      } else if (norm && !norm.endsWith(' ')) {
        norm += ' ';
        origin.push(i);
      }
    }
  }
  const at = norm.indexOf(q);
  if (at < 0) return null;
  let end = origin[at + q.length - 1] + 1;
  // Keep the accents of a decomposed name with their letter.
  while (end < name.length && /\p{M}/u.test(name[end])) end++;
  return [origin[at], end];
};

export interface FacetOption {
  value: string;
  count: number;
}

const facet = (values: (string | null)[]): FacetOption[] => {
  const counts = new Map<string, { value: string; count: number }>();
  for (const v of values) {
    if (!v) continue;
    const key = v.toLowerCase();
    const cur = counts.get(key);
    if (cur) cur.count++;
    else counts.set(key, { value: v, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
};

/**
 * Chip options present in the data, most common first. Empty when no exercise
 * carries the field (before the master-list migration), which hides the row.
 */
export const facetOptions = (index: readonly IndexedExercise[]): { muscles: FacetOption[]; equipment: FacetOption[] } => ({
  muscles: facet(index.map((e) => e.muscle)),
  equipment: facet(index.map((e) => e.equipment)),
});

// --- Recent -----------------------------------------------------------------

const logExerciseId = (l: Pick<WorkoutLog, 'exercise_id' | 'exerciseId'>): string | null => {
  const id = l.exercise_id ?? l.exerciseId;
  return id == null || id === '' ? null : String(id);
};

const numericId = (id: string | number | undefined): number | null => {
  const n = typeof id === 'number' ? id : Number(id);
  return Number.isFinite(n) ? n : null;
};

/**
 * Distinct exercise ids from logs, newest first (date, then the larger row id
 * for the same day). `resolve` maps a logged id to the id shown in the list, or
 * null to skip it: that is how a merged custom id becomes its library exercise
 * (so a merged exercise appears once) and how a deleted one drops out.
 * Returns at most `limit` ids.
 */
export const recentExerciseIds = (
  logs: readonly Pick<WorkoutLog, 'id' | 'date' | 'exercise_id' | 'exerciseId'>[],
  limit: number,
  resolve: (id: string) => string | null = (id) => id,
): string[] => {
  const ordered = [...logs].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    const na = numericId(a.id);
    const nb = numericId(b.id);
    return na !== null && nb !== null ? nb - na : 0;
  });
  const seen = new Set<string>();
  const out: string[] = [];
  for (const log of ordered) {
    const raw = logExerciseId(log);
    if (!raw) continue;
    const id = resolve(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
};

/**
 * The recent list: ids in order, mapped to exercises that still exist (an
 * unknown or deleted id is skipped, not shown), at most RECENT_COUNT.
 */
export const recentExercises = (ids: readonly string[], exercises: readonly Exercise[], count = RECENT_COUNT): Exercise[] => {
  const byId = new Map(exercises.map((e) => [String(e.id), e]));
  const out: Exercise[] = [];
  for (const id of ids) {
    const e = byId.get(id);
    if (e && !out.includes(e)) out.push(e);
    if (out.length >= count) break;
  }
  return out;
};
