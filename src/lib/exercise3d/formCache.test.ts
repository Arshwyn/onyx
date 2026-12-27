import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearFormCache } from './formCache'
import {
  FORM_DATA_CACHE,
  FORM_DATA_MAX_AGE_SECONDS,
  FORM_DATA_MAX_ENTRIES,
  FORM_INDEX_CACHE,
  LEGACY_FORM_DATA_CACHE,
} from './cacheNames'

afterEach(() => vi.unstubAllGlobals())

describe('clearFormCache', () => {
  it('deletes the form data, index and legacy caches through the Cache API', async () => {
    const store = new Set([FORM_DATA_CACHE, FORM_INDEX_CACHE, LEGACY_FORM_DATA_CACHE, 'exercise-3d-code'])
    vi.stubGlobal('caches', { delete: vi.fn(async (name: string) => store.delete(name)) })
    expect(await clearFormCache()).toBe(3)
    // The player code cache is left alone.
    expect([...store]).toEqual(['exercise-3d-code'])
  })

  it('counts only caches that existed', async () => {
    vi.stubGlobal('caches', { delete: vi.fn(async (name: string) => name === FORM_DATA_CACHE) })
    expect(await clearFormCache()).toBe(1)
  })

  it('does nothing where the Cache API is missing', async () => {
    vi.stubGlobal('caches', undefined)
    expect(await clearFormCache()).toBe(0)
  })
})

describe('cache bounds', () => {
  it('keeps the documented caps', () => {
    expect(FORM_DATA_MAX_ENTRIES).toBe(400)
    expect(FORM_DATA_MAX_AGE_SECONDS).toBe(60 * 86400)
  })
})
