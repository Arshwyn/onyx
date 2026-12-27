// Generates src/lib/exercise3d/catalog.generated.json from the catalog.json of
// a local checkout of the talktofit-3d-exercises library.
//
// Usage:
//   node tools/generate-exercise-catalog.mjs <library-checkout> [--sql <file>] [--check]
//
// The checkout must be at the commit pinned in tools/exercise-library.json.
// Hand-written synonyms and renamed-id redirects live in
// src/lib/exercise3d/exercise-overrides.json. --check regenerates in memory and
// exits non-zero when the committed file differs (use it after changing the pin).
// Local files only: no network access, no credentials.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCatalog, renderSeedSql, serializeCatalog, sha256 } from './exercise-catalog-lib.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outFile = join(root, 'src', 'lib', 'exercise3d', 'catalog.generated.json')
const overridesFile = join(root, 'src', 'lib', 'exercise3d', 'exercise-overrides.json')
const pin = JSON.parse(readFileSync(join(root, 'tools', 'exercise-library.json'), 'utf8'))

const args = process.argv.slice(2)
const check = args.includes('--check')
const sqlIdx = args.indexOf('--sql')
const sqlFile = sqlIdx >= 0 ? args[sqlIdx + 1] : null
const libDir = args.find((a, i) => !a.startsWith('--') && (sqlIdx < 0 || i !== sqlIdx + 1))
if (!libDir || (sqlIdx >= 0 && !sqlFile)) {
  console.error('Usage: node tools/generate-exercise-catalog.mjs <library-checkout> [--sql <file>] [--check]')
  process.exit(1)
}

const lib = resolve(libDir)
const head = execFileSync('git', ['-C', lib, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
if (head !== pin.commit) {
  console.error(`Checkout is at ${head}, expected the pinned commit ${pin.commit}.`)
  process.exit(1)
}

const catalogText = readFileSync(join(lib, 'data', 'catalog.json'), 'utf8')
const overrides = JSON.parse(readFileSync(overridesFile, 'utf8'))
const catalog = buildCatalog(JSON.parse(catalogText), {
  commit: pin.commit,
  catalogSha256: sha256(catalogText),
  overrides,
})
const text = serializeCatalog(catalog)

if (check) {
  if (readFileSync(outFile, 'utf8') !== text) {
    console.error('catalog.generated.json is stale: rerun without --check and commit the result.')
    process.exit(1)
  }
  console.log('catalog.generated.json is up to date.')
} else {
  writeFileSync(outFile, text)
  console.log(`Wrote ${catalog.exercises.length} exercises (${text.length} bytes) to ${outFile}`)
}
if (sqlFile) {
  writeFileSync(resolve(sqlFile), renderSeedSql(catalog, overrides))
  console.log(`Wrote seed SQL to ${resolve(sqlFile)}`)
}
