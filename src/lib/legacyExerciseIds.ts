// Compatibility for the retired built-in exercises (migration
// 202612290000_retire_default_exercises). The 15 defaults ex_1..ex_15 became
// library exercises (lib_<library-id>); this table is the only place that still
// knows the old ids. It exists for data a device may still hold from before the
// migration: cached routines and daily views, recent ids and writes queued
// offline. Once every device has synced against a migrated database it can be
// deleted together with its callers (dataManager.ts and exerciseIds.ts).
//
// Nothing is remapped while the database still has ex_* rows, so the app
// behaves as before until the migration is applied.

/** Old default id -> the library exercise that replaced it. */
export const LEGACY_EXERCISE_IDS: Readonly<Record<string, string>> = {
  ex_1: 'lib_barbell-squat',
  ex_2: 'lib_barbell-bench-press',
  ex_3: 'lib_barbell-deadlift',
  ex_4: 'lib_barbell-overhead-press',
  ex_5: 'lib_dumbbell-row-unilateral',
  ex_6: 'lib_dumbbell-alternating-forward-lunge',
  ex_7: 'lib_pull-ups',
  ex_8: 'lib_parallel-bar-dips',
  ex_9: 'lib_dumbbell-lateral-raise',
  ex_10: 'lib_dumbbell-curl',
  ex_11: 'lib_cable-rope-pushdown',
  ex_12: 'lib_machine-leg-press',
  ex_13: 'lib_seated-leg-curl',
  ex_14: 'lib_machine-seated-calf-raise',
  ex_15: 'lib_cable-rope-face-pulls',
};

export const isLegacyExerciseId = (id: string | number): boolean => String(id).startsWith('ex_');

/** True once the database holds library rows and no default row any more. */
export const isMigratedList = (globals: readonly { id: string | number }[]): boolean =>
  globals.some((g) => String(g.id).startsWith('lib_')) && !globals.some((g) => isLegacyExerciseId(g.id));

/**
 * Replaces every string that is exactly a retired id, at any depth, and returns
 * the same object when nothing changed (so callers can skip rewriting it).
 */
export const remapLegacyIds = <T>(value: T): T => {
  if (typeof value === 'string') {
    return (Object.prototype.hasOwnProperty.call(LEGACY_EXERCISE_IDS, value) ? LEGACY_EXERCISE_IDS[value] : value) as T;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const m = remapLegacyIds(v);
      if (m !== v) changed = true;
      return m;
    });
    return (changed ? out : value) as T;
  }
  if (value !== null && typeof value === 'object') {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const m = remapLegacyIds(v);
      if (m !== v) changed = true;
      out[k] = m;
    }
    return (changed ? out : value) as T;
  }
  return value;
};
