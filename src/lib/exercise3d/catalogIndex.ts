// Name-to-id lookup built from the generated library catalog plus the
// hand-written overrides. Pure functions only: the catalog itself is loaded
// lazily by catalogMap.ts so it never enters the main chunk.

export interface GeneratedExercise {
  id: string
  name: string
  group: string
  equipment: string
  aliases: string[]
  muscles: [string, number][]
  mistakes: { id: string; region: string; label: string }[]
}

export interface GeneratedCatalog {
  source: { repo: string; commit: string; catalogSha256: string; count: number }
  exercises: GeneratedExercise[]
}

export interface ExerciseOverrides {
  /** Normalised extra names, each pointing at a library id. */
  synonyms: Record<string, string>
  /** Renamed or removed library id -> its current id. */
  redirects: Record<string, string>
}

export interface CatalogIndex {
  byId: Map<string, GeneratedExercise>
  byName: Map<string, string>
  redirects: Record<string, string>
}

/** Splits letters from their accents (NFD) and drops the accents. */
export function foldDiacritics(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '')
}

/** Lowercase, drop accents, punctuation and dashes, collapse whitespace, trim. */
export function normalizeExerciseName(name: string): string {
  return foldDiacritics(name.toLowerCase())
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Follows renamed ids to the current one (bounded, so a cycle cannot hang). */
export function followRedirects(id: string, redirects: Record<string, string>): string {
  let current = id
  for (let i = 0; i < 8 && redirects[current] !== undefined; i++) current = redirects[current]
  return current
}

/**
 * Precedence: overrides synonyms, then exact catalog names, then generated
 * aliases. Every target goes through the redirects, and a name whose target
 * is not in the catalog is dropped.
 */
export function buildIndex(catalog: GeneratedCatalog, overrides: ExerciseOverrides): CatalogIndex {
  const byId = new Map(catalog.exercises.map((e) => [e.id, e]))
  const byName = new Map<string, string>()
  const add = (name: string, id: string, replace: boolean) => {
    const target = followRedirects(id, overrides.redirects)
    if (!byId.has(target)) return
    const key = normalizeExerciseName(name)
    if (key && (replace || !byName.has(key))) byName.set(key, target)
  }
  for (const e of catalog.exercises) add(e.name, e.id, false)
  for (const e of catalog.exercises) for (const a of e.aliases) add(a, e.id, false)
  for (const [syn, id] of Object.entries(overrides.synonyms)) add(syn, id, true)
  return { byId, byName, redirects: overrides.redirects }
}

export function lookupName(index: CatalogIndex, name: string): string | null {
  return index.byName.get(normalizeExerciseName(name)) ?? null
}
