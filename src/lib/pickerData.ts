// Data the exercise picker needs besides the exercise list: the recent list and
// the names of customs merged into library exercises. Loaded only when the
// picker opens (it lives in the picker's lazy chunk). Everything degrades to
// "less": no recents or no merge note, never an error.
import { getMergedCustoms, getRecentLogs } from '../dataManager';
import { RECENT_EXERCISE_IDS_CACHE_KEY } from './cacheKeys';
import type { Exercise } from '../types';
import { recentExerciseIds, recentExercises } from './exercisePicker';

const RECENT_CACHE_KEY = RECENT_EXERCISE_IDS_CACHE_KEY;
/** Candidate recents returned; the picker shows the first RECENT_COUNT that are not excluded. */
const CANDIDATES = 12;
const LOG_WINDOW = 60;

export interface PickerExtras {
  /** Up to CANDIDATES, newest first; the picker trims to RECENT_COUNT after its own filtering. */
  recents: Exercise[];
  /** library_id -> names of the customs merged into that library exercise. */
  mergedFrom: Map<string, string[]>;
}

const readIds = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_CACHE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
};

const writeIds = (ids: string[]): void => {
  try {
    localStorage.setItem(RECENT_CACHE_KEY, JSON.stringify(ids));
  } catch {
    // best effort, same as the other caches
  }
};

/**
 * Recents are the last distinct exercises the account logged, from the
 * `workout_logs` table (so a new device has them). A logged id that is a
 * merged custom resolves to its library exercise; an id with no exercise left
 * is skipped. When the request fails the last successful result is reused;
 * with none, the section is simply empty.
 */
export async function loadPickerExtras(exercises: readonly Exercise[]): Promise<PickerExtras> {
  const mergedFrom = new Map<string, string[]>();
  let logs: Awaited<ReturnType<typeof getRecentLogs>>;
  try {
    logs = await getRecentLogs(LOG_WINDOW);
  } catch {
    return { recents: recentExercises(readIds(), exercises, CANDIDATES), mergedFrom };
  }

  const merged = await getMergedCustoms();
  const customToLibrary = new Map<string, string>();
  for (const m of merged) {
    customToLibrary.set(m.id, m.library_id);
    mergedFrom.set(m.library_id, [...(mergedFrom.get(m.library_id) ?? []), m.name]);
  }
  const visible = new Set(exercises.map((e) => String(e.id)));
  const byLibrary = new Map<string, string>();
  for (const e of exercises) if (e.library_id) byLibrary.set(e.library_id, String(e.id));

  const ids = recentExerciseIds(logs, CANDIDATES, (raw) => {
    if (visible.has(raw)) return raw;
    const lib = customToLibrary.get(raw);
    return lib ? (byLibrary.get(lib) ?? null) : null;
  });
  writeIds(ids);
  return { recents: recentExercises(ids, exercises, CANDIDATES), mergedFrom };
}
