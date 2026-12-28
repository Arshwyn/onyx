// Pure helpers for tools/generate-exercise-catalog.mjs. No file or network
// access here, so the tests can exercise them with small fixtures.
import { createHash } from 'node:crypto'

/** Same rules as normalizeExerciseName in src/lib/exercise3d/catalogMap.ts (a test keeps them equal). */
export function normalizeName(name) {
  return String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

// Equipment is not in the library catalog, so it is derived from the name.
// First matching rule wins; anything else is bodyweight. A heuristic for
// filtering, not data from the library.
const EQUIPMENT_RULES = [
  ['Suspension', /\bsuspension\b/],
  ['Smith machine', /\bsmith\b/],
  ['EZ bar', /\bez\b/],
  ['Barbell', /\bbarbell\b/],
  ['Dumbbell', /\bdumbbell\b/],
  ['Kettlebell', /\bkettlebell\b/],
  ['Cable', /\bcable\b/],
  ['Band', /\bbands?\b|\bbanded\b/],
  ['Machine', /\bmachine\b|\blever\b|\bselectorized\b/],
  ['Medicine ball', /\bmedicine ball\b/],
  ['Stability ball', /\bstability ball\b|\bswiss ball\b/],
  ['Plate', /\bplate\b/],
  ['Towel', /\btowel\b/],
]

export function deriveEquipment(name) {
  const n = normalizeName(name)
  for (const [label, re] of EQUIPMENT_RULES) if (re.test(n)) return label
  return 'Bodyweight'
}

const GROUP_BY_MUSCLE = {
  Chest: 'Chest',
  Lats: 'Back',
  'Upper Back': 'Back',
  Traps: 'Back',
  'Lower Back': 'Back',
  'Front Delts': 'Shoulders',
  'Side Delts': 'Shoulders',
  'Rear Delts': 'Shoulders',
  Biceps: 'Biceps',
  Triceps: 'Triceps',
  Forearms: 'Forearms',
  Quads: 'Quads',
  Hamstrings: 'Hamstrings',
  Glutes: 'Glutes',
  Calves: 'Calves',
  Tibialis: 'Calves',
  Adductors: 'Hips',
  Abductors: 'Hips',
  'Hip Flexors': 'Hips',
  Core: 'Core',
  Obliques: 'Core',
  Neck: 'Neck',
}

/** Coarse group for the picker, from the first (primary) muscle. */
export function deriveGroup(muscles) {
  const primary = muscles[0]?.name
  return GROUP_BY_MUSCLE[primary] ?? 'Other'
}

/** compound when two or more muscles carry a share of at least 0.5, else isolation. */
export function deriveMechanic(muscles) {
  return muscles.filter((m) => m.share >= 0.5).length >= 2 ? 'compound' : 'isolation'
}

const SPELLING_PAIRS = [
  ['pulldown', 'pull down'],
  ['pushdown', 'push down'],
  ['pushup', 'push up'],
  ['pullup', 'pull up'],
  ['situp', 'sit up'],
  ['deadlift', 'dead lift'],
]

/** Spelling variants of the normalised name (joined or split compounds). */
export function autoAliases(name) {
  const n = normalizeName(name)
  const out = new Set()
  for (const [joined, split] of SPELLING_PAIRS) {
    if (n.includes(joined)) out.add(n.replace(joined, split))
    if (n.includes(split)) out.add(n.replace(split, joined))
  }
  out.delete(n)
  return [...out].sort()
}

/**
 * Throws when overrides refer to ids that do not exist, or when a redirect
 * source is still in the catalog (the redirect would never be used).
 */
export function validateOverrides(overrides, ids) {
  const known = new Set(ids)
  const problems = []
  for (const [syn, id] of Object.entries(overrides.synonyms ?? {})) {
    if (normalizeName(syn) !== syn) problems.push(`synonym "${syn}" is not normalised`)
    if (!known.has(id)) problems.push(`synonym "${syn}" targets unknown id ${id}`)
  }
  for (const [from, to] of Object.entries(overrides.redirects ?? {})) {
    if (known.has(from)) problems.push(`redirect source ${from} still exists in the catalog`)
    if (!known.has(to)) problems.push(`redirect ${from} targets unknown id ${to}`)
  }
  if (problems.length) throw new Error(`Invalid overrides:\n- ${problems.join('\n- ')}`)
}

/**
 * Synonym aliases of one library exercise: the override synonyms that target
 * its id, normalised, without its own name. Merged into the exercise's
 * `aliases` so a custom exercise with such a name is proposed for merging.
 */
export function synonymAliases(entry, overrides = {}) {
  const own = normalizeName(entry.name)
  return Object.entries(overrides.synonyms ?? {})
    .filter(([, id]) => id === entry.id)
    .map(([syn]) => normalizeName(syn))
    .filter((syn) => syn && syn !== own)
}

/** Generated aliases plus override synonyms, deduplicated and sorted. */
export function mergedAliases(entry, overrides = {}) {
  return [...new Set([...entry.aliases, ...synonymAliases(entry, overrides)])].sort()
}

/**
 * Builds the committed catalog from the library's catalog.json entries.
 * Deterministic: sorted by id, fixed key order, no timestamps.
 */
export function buildCatalog(raw, { commit, catalogSha256, overrides = {} }) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('catalog.json must be a non-empty array')
  const entries = raw
    .map((e) => ({
      id: e.id,
      name: e.name,
      group: deriveGroup(e.muscles),
      equipment: deriveEquipment(e.name),
      aliases: [],
      muscles: e.muscles.map((m) => [m.name, m.share]),
      mistakes: e.mistakes.map((m) => ({ id: m.id, region: m.region, label: m.label })),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const ids = new Set()
  const nameOwner = new Map()
  for (const e of entries) {
    if (ids.has(e.id)) throw new Error(`Duplicate library id ${e.id}`)
    ids.add(e.id)
    const n = normalizeName(e.name)
    if (nameOwner.has(n)) throw new Error(`Ids ${nameOwner.get(n)} and ${e.id} share the name "${n}"`)
    nameOwner.set(n, e.id)
  }
  validateOverrides(overrides, ids)

  // An alias is kept only when it is not another exercise's name and is
  // claimed by exactly one exercise: ambiguous names stay unmapped.
  const claims = new Map()
  for (const e of entries) {
    for (const a of autoAliases(e.name)) {
      if (!claims.has(a)) claims.set(a, new Set())
      claims.get(a).add(e.id)
    }
  }
  for (const e of entries) {
    e.aliases = autoAliases(e.name).filter((a) => !nameOwner.has(a) && claims.get(a).size === 1)
  }

  // Override synonyms become aliases of their target. One that is the name of
  // another exercise, or an alias of a different one, would make a name
  // resolve to two exercises, so it is rejected instead of silently dropped.
  const aliasOwner = new Map()
  for (const e of entries) for (const a of e.aliases) aliasOwner.set(a, e.id)
  const conflicts = []
  for (const e of entries) {
    for (const a of synonymAliases(e, overrides)) {
      if (nameOwner.has(a) && nameOwner.get(a) !== e.id) conflicts.push(`synonym "${a}" is the name of ${nameOwner.get(a)}, not ${e.id}`)
      else if (aliasOwner.has(a) && aliasOwner.get(a) !== e.id) conflicts.push(`synonym "${a}" for ${e.id} is already an alias of ${aliasOwner.get(a)}`)
    }
  }
  if (conflicts.length) throw new Error(`Conflicting synonyms:\n- ${conflicts.join('\n- ')}`)
  for (const e of entries) e.aliases = mergedAliases(e, overrides)

  return {
    source: { repo: 'talktofit-3d-exercises', commit, catalogSha256, count: entries.length },
    exercises: entries,
  }
}

/** One entry per line keeps diffs readable; output is stable for equal input. */
export function serializeCatalog(catalog) {
  const head = JSON.stringify(catalog.source)
  const rows = catalog.exercises.map((e) => '    ' + JSON.stringify(e)).join(',\n')
  return `{\n  "source": ${head},\n  "exercises": [\n${rows}\n  ]\n}\n`
}

const sqlStr = (s) => `'${String(s).replace(/'/g, "''")}'`

/**
 * Seed SQL for the master exercise list (used by a later migration). One
 * insert per library exercise under id lib_<library-id>; matching existing
 * rows is a reviewed step in the migration, not done here.
 */
export function renderSeedSql(catalog, overrides = {}, { target = 'public.global_exercises', onConflict = true } = {}) {
  const rows = catalog.exercises.map((e) => {
    const aliases = mergedAliases(e, overrides)
    const arr = aliases.length ? `array[${aliases.map(sqlStr).join(', ')}]::text[]` : 'null'
    const muscles = e.muscles.map(([name, share]) => ({ name, share }))
    return `  (${sqlStr('lib_' + e.id)}, ${sqlStr(e.name)}, ${sqlStr(e.group)}, ${sqlStr(deriveMechanic(muscles))}, ${sqlStr(e.id)}, ${sqlStr(e.equipment)}, ${sqlStr(e.group)}, ${arr})`
  })
  return [
    `-- Generated by tools/generate-exercise-catalog.mjs from library commit ${catalog.source.commit}.`,
    '-- Do not edit by hand: regenerate instead.',
    '-- Columns: id, name, category, mechanic, library_id, equipment, muscle_group, aliases.',
    `insert into ${target} (id, name, category, mechanic, library_id, equipment, muscle_group, aliases) values`,
    rows.join(',\n') + (onConflict ? '' : ';'),
    ...(onConflict ? ['on conflict (id) do nothing;'] : []),
    '',
  ].join('\n')
}

/**
 * Migration A (master exercise list): the static head and tail templates from
 * tools/sql around the generated seed rows, which are staged in a temporary
 * table. Pure string assembly, so the output is reproducible and a test can
 * compare it with the committed file.
 */
export function renderMasterListMigration(catalog, overrides, head, tail) {
  const seed = renderSeedSql(catalog, overrides, { target: '_master_seed', onConflict: false })
  return head + seed + tail
}
