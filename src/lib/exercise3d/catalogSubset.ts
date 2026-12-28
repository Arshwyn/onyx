// Subset of the talktofit-3d-exercises catalog.json (commit bb23e63e) for the
// bundled lifts: mistakes (labels shown in the Exercise Guide) and working muscles.
// Regenerate together with the data files when the bundled list changes.

export interface CatalogMistake {
  id: string
  region: string
  label: string
}

export interface CatalogMuscle {
  name: string
  share: number
}

export interface CatalogEntry {
  id: string
  name: string
  mistakes: CatalogMistake[]
  muscles: CatalogMuscle[]
}

export const CATALOG_SUBSET: Record<string, CatalogEntry> = {
  'barbell-bench-press': {
    id: 'barbell-bench-press',
    name: 'Barbell Bench Press',
    mistakes: [{ id: 'flare', label: 'Elbows flare out', region: 'elbows' }, { id: 'half', label: 'Only half of the way down', region: 'chest' }, { id: 'hips', label: 'Hips come off the bench', region: 'hips' }],
    muscles: [{ name: 'Chest', share: 1 }, { name: 'Front Delts', share: 0.6 }, { name: 'Triceps', share: 0.6 }],
  },
  'barbell-squat': {
    id: 'barbell-squat',
    name: 'Barbell Squat',
    mistakes: [{ id: 'knees', label: 'Knees cave in', region: 'knees' }, { id: 'lean', label: 'Chest falls forward', region: 'torso' }, { id: 'half', label: 'Squat is too shallow', region: 'hips' }],
    muscles: [{ name: 'Quads', share: 1 }, { name: 'Glutes', share: 0.9 }, { name: 'Adductors', share: 0.5 }, { name: 'Lower Back', share: 0.4 }, { name: 'Hamstrings', share: 0.35 }],
  },
  'barbell-deadlift': {
    id: 'barbell-deadlift',
    name: 'Barbell Deadlift',
    mistakes: [{ id: 'back', label: 'Back rounds', region: 'back' }, { id: 'squat', label: 'Hips start too low', region: 'hips' }, { id: 'over', label: 'Leaning back at the top', region: 'back' }],
    muscles: [{ name: 'Glutes', share: 1 }, { name: 'Hamstrings', share: 0.9 }, { name: 'Lower Back', share: 0.75 }, { name: 'Quads', share: 0.6 }, { name: 'Upper Back', share: 0.45 }, { name: 'Traps', share: 0.4 }, { name: 'Forearms', share: 0.4 }],
  },
  'barbell-overhead-press': {
    id: 'barbell-overhead-press',
    name: 'Barbell Overhead Press',
    mistakes: [{ id: 'arch', label: 'Lower back arches', region: 'back' }, { id: 'half', label: 'Arms stop short', region: 'elbows' }, { id: 'front', label: 'Weight drifts forward', region: 'arms' }],
    muscles: [{ name: 'Front Delts', share: 1 }, { name: 'Side Delts', share: 0.7 }, { name: 'Triceps', share: 0.7 }, { name: 'Traps', share: 0.3 }],
  },
  'lat-pulldown': {
    id: 'lat-pulldown',
    name: 'Lat Pulldown',
    mistakes: [{ id: 'swing', label: 'Leaning far back', region: 'back' }, { id: 'half', label: 'Bar stops too high', region: 'elbows' }, { id: 'shrug', label: 'Shoulders creep up to the ears', region: 'shoulders' }],
    muscles: [{ name: 'Lats', share: 1 }, { name: 'Upper Back', share: 0.7 }, { name: 'Biceps', share: 0.6 }, { name: 'Rear Delts', share: 0.4 }, { name: 'Forearms', share: 0.4 }, { name: 'Traps', share: 0.3 }],
  },
}
