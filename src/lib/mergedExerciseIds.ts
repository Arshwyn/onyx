// Writes queued offline can still name a custom exercise that has since been
// merged into a library one and hidden. This maps those ids to the library
// exercise's id so the replay lands where the merge put the rest of the history.
// The map is rebuilt from the database on every successful exercise read, so an
// unmerge drops its entry; the stored copy only covers a failed refresh.
import type { Exercise, Routine } from '../types';
import { MERGED_CUSTOM_IDS_CACHE_KEY } from './cacheKeys';
import { dedupeByLibraryId, routineEntryId } from './exerciseLibrary';

/** Hidden merged custom id -> id of the library exercise it was merged into. */
export type MergedIdMap = Readonly<Record<string, string>>;

export const buildMergedIdMap = (globals: Exercise[], customs: Exercise[]): MergedIdMap => {
  const byLibrary = new Map<string, string>();
  for (const g of dedupeByLibraryId(globals)) if (g.library_id) byLibrary.set(g.library_id, String(g.id));
  const map: Record<string, string> = {};
  for (const c of customs) {
    const target = c.library_id ? byLibrary.get(c.library_id) : undefined;
    if (target) map[String(c.id)] = target;
  }
  return map;
};

export const storeMergedIdMap = (map: MergedIdMap): void => {
  try {
    localStorage.setItem(MERGED_CUSTOM_IDS_CACHE_KEY, JSON.stringify(map));
  } catch {
    // best effort, like every cache here
  }
};

export const readMergedIdMap = (): MergedIdMap => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MERGED_CUSTOM_IDS_CACHE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as MergedIdMap) : {};
  } catch {
    return {};
  }
};

const mapped = (map: MergedIdMap, id: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined;

type Entry = Routine['exercises'][number];

// Every id in the map is a merged, hidden custom exercise. Where the routine
// already holds the library exercise, its entry could not be seen or edited (and
// the next save would drop it), so it is dropped here rather than saved.
const repointEntries = (entries: Entry[], map: MergedIdMap): Entry[] => {
  let out = entries;
  for (const customId of new Set(entries.map(routineEntryId))) {
    const target = mapped(map, customId);
    if (!target) continue;
    if (out.some((e) => routineEntryId(e) === target)) {
      out = out.filter((e) => routineEntryId(e) !== customId);
      continue;
    }
    out = out.map((e) => {
      if (routineEntryId(e) !== customId) return e;
      return typeof e === 'object' && e !== null ? { ...e, id: target } : target;
    });
  }
  return out;
};

const repointPayload = (payload: unknown, map: MergedIdMap): unknown => {
  const exercises = (payload as { exercises?: unknown } | null)?.exercises;
  return Array.isArray(exercises)
    ? { ...(payload as object), exercises: repointEntries(exercises as Entry[], map) }
    : payload;
};

/**
 * The arguments of a queued write with merged custom ids replaced. Only writes
 * that record an exercise are touched: deleting a custom exercise, for one,
 * must keep naming the custom row.
 */
export const remapMergedWrite = (type: string, args: unknown[], map: MergedIdMap): unknown[] => {
  if (type === 'addLog') {
    // [date, exerciseId, sets, userId]
    const target = mapped(map, String(args[1]));
    return target ? [args[0], target, ...args.slice(2)] : args;
  }
  if (type === 'saveRoutineUpdate') return [args[0], repointPayload(args[1], map)]; // [id, payload]
  if (type === 'saveRoutineInsert') return [repointPayload(args[0], map)]; // [payload]
  return args;
};
