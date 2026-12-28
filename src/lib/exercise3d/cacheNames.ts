// Service worker cache names for the 3D Exercise Guide data. Shared by vite.config.ts
// (which creates the caches) and formCache.ts (which clears them), so the two
// cannot drift apart.

/** Clips, rigs, skins and equipment the user actually viewed. */
export const FORM_DATA_CACHE = 'exercise-3d-data'
/** The hosted data index (stale-while-revalidate). */
export const FORM_INDEX_CACHE = 'exercise-3d-index'
/** Cache used before the hosted set existed; deleted on clear. */
export const LEGACY_FORM_DATA_CACHE = 'exercise-3d-v1'

export const FORM_DATA_MAX_ENTRIES = 400
export const FORM_DATA_MAX_AGE_SECONDS = 60 * 24 * 60 * 60
