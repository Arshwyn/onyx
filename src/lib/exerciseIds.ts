import { isLegacyExerciseId } from './legacyExerciseIds';

// Ids of the shared master list: the library exercises (lib_*) and, until every
// device has caught up with the migration that retired them, the old defaults
// (see legacyExerciseIds.ts). Everything else is a user's custom exercise
// (numeric ids, stringified by the client).
export const isGlobalExerciseId = (id: string | number): boolean =>
  String(id).startsWith('lib_') || isLegacyExerciseId(id);

export const isCustomExerciseId = (id: string | number): boolean => !isGlobalExerciseId(id);
