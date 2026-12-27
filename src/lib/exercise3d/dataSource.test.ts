import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FALLBACK_DATA_BASE,
  HOSTED_INDEX_URL,
  getDataRevision,
  hostedBaseFor,
  isHostedDataAvailable,
  loadHostedIndex,
  resetDataSource,
} from './dataSource'
import { canShowForm, ensureExerciseData, getDataBaseUrl, getLibraryExerciseId } from './catalogMap'

const INDEX = { version: 1, commit: 'a'.repeat(40), base: 'aaaaaaaaaaaa', ids: ['barbell-bench-press', 'dumbbell-curl'], files: 3, bytes: 9 }

function respond(body: unknown, status = 200) {
  return vi.fn().mockResolvedValue({ ok: status === 200, status, json: async () => body })
}

beforeEach(() => {
  resetDataSource()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('hosted index probe', () => {
  it('uses the baked folder for the five lifts until the index is read, and nothing else', () => {
    expect(getDataBaseUrl('barbell-squat')).toBe(FALLBACK_DATA_BASE)
    expect(getDataBaseUrl('dumbbell-curl')).toBeNull()
    expect(canShowForm('Squat')).toBe(true)
    expect(canShowForm('Plank')).toBe(false)
  })

  it('switches to the hosted folder for ids in the index, keeps v1 for the rest', async () => {
    const fetchMock = respond(INDEX)
    vi.stubGlobal('fetch', fetchMock)
    const before = getDataRevision()
    await loadHostedIndex()
    expect(fetchMock).toHaveBeenCalledWith(HOSTED_INDEX_URL)
    expect(isHostedDataAvailable()).toBe(true)
    expect(getDataRevision()).toBeGreaterThan(before)
    expect(hostedBaseFor('dumbbell-curl')).toBe('/exercise-3d/v2/aaaaaaaaaaaa')
    expect(getDataBaseUrl('dumbbell-curl')).toBe('/exercise-3d/v2/aaaaaaaaaaaa')
    expect(getDataBaseUrl('barbell-bench-press')).toBe('/exercise-3d/v2/aaaaaaaaaaaa')
    // A baked lift missing from the hosted index still falls back to v1.
    expect(getDataBaseUrl('barbell-squat')).toBe(FALLBACK_DATA_BASE)
    expect(getDataBaseUrl('not-in-either')).toBeNull()
  })

  it('stays on the baked set when the index is missing (volume not filled)', async () => {
    vi.stubGlobal('fetch', respond({}, 404))
    await loadHostedIndex()
    expect(isHostedDataAvailable()).toBe(false)
    expect(getDataBaseUrl('barbell-bench-press')).toBe(FALLBACK_DATA_BASE)
    expect(getDataBaseUrl('dumbbell-curl')).toBeNull()
  })

  it('ignores a network error or a malformed index', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await loadHostedIndex()
    expect(isHostedDataAvailable()).toBe(false)
    resetDataSource()
    for (const bad of [{ base: '../etc', ids: [] }, { base: 'aaaaaaaaaaaa', ids: [1] }, null, 'x']) {
      vi.stubGlobal('fetch', respond(bad))
      await loadHostedIndex()
      expect(isHostedDataAvailable()).toBe(false)
      resetDataSource()
    }
  })

  it('retries a failed probe only after a pause, and shares an in-flight probe', async () => {
    vi.useFakeTimers()
    const fetchMock = respond({}, 404)
    vi.stubGlobal('fetch', fetchMock)
    await Promise.all([loadHostedIndex(), loadHostedIndex()])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await loadHostedIndex()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(31_000)
    await loadHostedIndex()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not fetch again once the index is known', async () => {
    const fetchMock = respond(INDEX)
    vi.stubGlobal('fetch', fetchMock)
    await loadHostedIndex()
    await loadHostedIndex()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('ensureExerciseData', () => {
  it('loads the catalog only when the hosted set exists, then any library name can show a form', async () => {
    vi.stubGlobal('fetch', respond({}, 404))
    await ensureExerciseData()
    expect(getLibraryExerciseId('Dumbbell Curl')).toBeNull()

    resetDataSource()
    vi.stubGlobal('fetch', respond({ ...INDEX, ids: ['barbell-bench-press', 'barbell-curl'] }))
    await ensureExerciseData()
    const id = getLibraryExerciseId('Barbell Curl')
    expect(id).toBe('barbell-curl')
    expect(canShowForm('Barbell Curl')).toBe(true)
    expect(canShowForm('Barbell Curl Nonsense')).toBe(false)
  })
})
