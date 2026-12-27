// Ids of the shared master list: the original defaults (ex_*) and the library
// exercises added by the master-list migration (lib_*). Everything else is a
// user's custom exercise (numeric ids, stringified by the client).
export const isGlobalExerciseId = (id: string | number): boolean => {
  const s = String(id);
  return s.startsWith('ex_') || s.startsWith('lib_');
};

export const isCustomExerciseId = (id: string | number): boolean => !isGlobalExerciseId(id);
