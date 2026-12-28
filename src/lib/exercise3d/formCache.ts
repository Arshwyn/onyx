import { FORM_DATA_CACHE, FORM_INDEX_CACHE, LEGACY_FORM_DATA_CACHE } from './cacheNames'

/**
 * Deletes the cached Exercise Guide files (and the cached index) so storage is freed.
 * Guides viewed later are fetched again. The player code cache is left alone.
 * Returns how many caches were removed; 0 when the Cache API is unavailable.
 */
export async function clearFormCache(): Promise<number> {
  if (typeof caches === 'undefined') return 0
  let removed = 0
  for (const name of [FORM_DATA_CACHE, FORM_INDEX_CACHE, LEGACY_FORM_DATA_CACHE]) {
    if (await caches.delete(name)) removed += 1
  }
  return removed
}
