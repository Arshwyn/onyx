// Copies a subset of the talktofit-3d-exercises dataset into
// public/exercise-3d/<version>/, resolving the shared rig, equipment and skin
// files each clip needs from the clip header.
//
// Usage:
//   node tools/copy-exercise-subset.mjs <path-to-library-checkout> [version] [id ...]
//
// With no ids the default five-lift list below is copied. Local files only:
// no network access, no credentials.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_IDS = [
  'barbell-bench-press',
  'barbell-squat',
  'barbell-deadlift',
  'barbell-overhead-press',
  'lat-pulldown',
]
const SEXES = ['male', 'female']

const [libDir, version = 'v1', ...rest] = process.argv.slice(2)
if (!libDir) {
  console.error('Usage: node tools/copy-exercise-subset.mjs <library-checkout> [version] [id ...]')
  process.exit(1)
}
const ids = rest.length ? rest : DEFAULT_IDS
const src = join(resolve(libDir), 'data')
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'exercise-3d', version)

/** A clip is "TTF1", a payload offset, then a JSON header (see player/asset.ts). */
function readHeader(file) {
  const bytes = readFileSync(file)
  if (bytes.readUInt32BE(0) !== 0x54544631) throw new Error(`Not a TTF1 clip: ${file}`)
  const start = bytes.readUInt32BE(4)
  return JSON.parse(bytes.subarray(8, start).toString('utf8'))
}

const files = new Set()
const add = (rel) => files.add(rel)

for (const id of ids) {
  for (const sex of SEXES) {
    const rel = `clips/${id}-${sex}.bin`
    add(rel)
    const h = readHeader(join(src, rel))
    add(`rigs/${h.rig}.bin`)
    add(`rigs/${h.rig}.json`)
    const gear = [
      h.prop,
      h.stationary,
      ...(h.pieces ?? []).map((p) => p[0]),
      ...(h.rigid ?? []),
    ].filter(Boolean)
    for (const name of gear) {
      add(`equipment/${name}.bin`)
      add(`equipment/${name}.json`)
    }
    add(`skins/${sex}.jpg`)
  }
}

let total = 0
for (const rel of [...files].sort()) {
  const from = join(src, rel)
  if (!existsSync(from)) throw new Error(`Missing in library: ${rel}`)
  const to = join(out, rel)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  total += readFileSync(from).length
}
for (const [from, to] of [
  [join(src, '..', 'LICENSE'), 'LICENSE-talktofit-3d-exercises.txt'],
  [join(src, 'equipment', 'gym3d-LICENSE.txt'), 'gym3d-LICENSE.txt'],
]) {
  if (existsSync(from)) copyFileSync(from, join(out, to))
}
console.log(`Copied ${files.size} files (${(total / 1e6).toFixed(1)} MB) to ${out}`)
