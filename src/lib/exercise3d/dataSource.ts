// Where the 3D exercise files come from.
//
// Two sources, decided in this one module:
//  - hosted: the full set on a read-only volume, announced by
//    /exercise-3d/v2/index.json (written last by tools/fetch-exercise-data.mjs,
//    so it only exists once the folder it names is complete);
//  - fallback: the five-lift set baked into the image under /exercise-3d/v1.
// The probe fails quietly (volume not filled, offline without a cached index),
// and then the app behaves exactly as it did with the baked set alone.

/** Baked fallback folder (five lifts). */
export const FALLBACK_DATA_BASE = '/exercise-3d/v1'
/** Mount point of the hosted data volume. */
export const HOSTED_DATA_ROOT = '/exercise-3d/v2'
export const HOSTED_INDEX_URL = `${HOSTED_DATA_ROOT}/index.json`

interface HostedIndex {
  base: string
  ids: Set<string>
}

const RETRY_AFTER_MS = 30_000

let hosted: HostedIndex | null = null
let inflight: Promise<void> | null = null
let lastFailure = 0
let revision = 0
const listeners = new Set<() => void>()

function parseIndex(value: unknown): HostedIndex | null {
  if (!value || typeof value !== 'object') return null
  const { base, ids } = value as { base?: unknown; ids?: unknown }
  if (typeof base !== 'string' || !/^[0-9a-f]{12}$/.test(base)) return null
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return null
  return { base, ids: new Set(ids as string[]) }
}

/** Tells subscribers (and useSyncExternalStore) that the answers may have changed. */
export function notifyDataChange(): void {
  revision += 1
  listeners.forEach((fn) => fn())
}

export function subscribeDataChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getDataRevision(): number {
  return revision
}

/** Probes the hosted index once; never throws. A failed probe is retried after 30 s. */
export function loadHostedIndex(): Promise<void> {
  if (hosted) return Promise.resolve()
  if (inflight) return inflight
  if (Date.now() - lastFailure < RETRY_AFTER_MS && lastFailure !== 0) return Promise.resolve()
  inflight = (async () => {
    try {
      const res = await fetch(HOSTED_INDEX_URL)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const parsed = parseIndex(await res.json())
      if (!parsed) throw new Error('Unreadable index')
      hosted = parsed
      notifyDataChange()
    } catch {
      lastFailure = Date.now()
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** True once the hosted index has been read. */
export function isHostedDataAvailable(): boolean {
  return hosted !== null
}

export function hasHostedClip(libraryId: string): boolean {
  return hosted?.ids.has(libraryId) ?? false
}

/** Data folder for a library id from the hosted set, or null when it is not there. */
export function hostedBaseFor(libraryId: string): string | null {
  return hosted && hosted.ids.has(libraryId) ? `${HOSTED_DATA_ROOT}/${hosted.base}` : null
}

/** Test helper: forget what was probed. */
export function resetDataSource(): void {
  hosted = null
  inflight = null
  lastFailure = 0
}
