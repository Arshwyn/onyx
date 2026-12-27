// Fills the exercise 3D data volume from the pinned talktofit-3d-exercises
// commit (tools/exercise-library.json), checking every file against the
// committed tools/exercise-data.manifest.json.
//
// Usage:
//   node tools/fetch-exercise-data.mjs --out <data-dir>            fetch and install
//   node tools/fetch-exercise-data.mjs --out <data-dir> --check    verify an installed folder
//   node tools/fetch-exercise-data.mjs --write-manifest            rebuild the manifest (maintainers)
// Options:
//   --archive <file-or-https-url>  read this tar.gz instead of the pinned GitHub archive
//   --quick                        with --check: compare sizes only
//   --prune                        after installing, delete other version folders
//
// Layout written: <data-dir>/<12-char commit>/{clips,equipment,rigs,skins,licence}
// and <data-dir>/index.json (written last, so a half-filled folder never serves).
// Node 22 or newer; no dependencies; needs outbound HTTPS to the archive host
// unless --archive points at a local file. No credentials are used.
import { createReadStream, existsSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createGunzip } from 'node:zlib'
import {
  buildDataIndex,
  extractArchive,
  installArchive,
  pruneOthers,
  serializeManifest,
  shortCommit,
  verifyDir,
  writeIndex,
} from './exercise-data-lib.mjs'

const toolsDir = dirname(fileURLToPath(import.meta.url))

export function archiveUrl(pin) {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/.exec(pin.repo)
  if (!m) throw new Error('Pinned repo must be a https://github.com/<owner>/<repo> URL')
  return `https://codeload.github.com/${m[1]}/tar.gz/${pin.commit}`
}

async function openArchive(location) {
  if (/^https:\/\//.test(location)) {
    const res = await fetch(location, { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`)
    return Readable.fromWeb(res.body).pipe(createGunzip())
  }
  if (/^[a-z]+:\/\//i.test(location)) throw new Error('Only https:// URLs or local files are accepted')
  return createReadStream(location).pipe(createGunzip())
}

function parseArgs(argv) {
  const opts = { out: null, archive: null, check: false, quick: false, prune: false, writeManifest: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--out') opts.out = argv[++i]
    else if (a === '--archive') opts.archive = argv[++i]
    else if (a === '--check') opts.check = true
    else if (a === '--quick') opts.quick = true
    else if (a === '--prune') opts.prune = true
    else if (a === '--write-manifest') opts.writeManifest = true
    else throw new Error(`Unknown argument: ${a}`)
  }
  return opts
}

export function loadPinAndManifest(dir = toolsDir) {
  const pin = JSON.parse(readFileSync(join(dir, 'exercise-library.json'), 'utf8'))
  const manifestFile = join(dir, 'exercise-data.manifest.json')
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : null
  return { pin, manifest, manifestFile }
}

function requireManifest(pin, manifest) {
  if (!manifest) throw new Error('tools/exercise-data.manifest.json is missing; run with --write-manifest first')
  if (manifest.source.commit !== pin.commit) {
    throw new Error('The manifest is for a different commit than tools/exercise-library.json; rebuild it with --write-manifest')
  }
}

export async function run(argv, { log = console.log, dir = toolsDir } = {}) {
  const opts = parseArgs(argv)
  const { pin, manifest, manifestFile } = loadPinAndManifest(dir)
  const location = opts.archive ?? archiveUrl(pin)

  if (opts.writeManifest) {
    const seen = await extractArchive(await openArchive(location), { manifest: null, collectOnly: true })
    const source = { repo: pin.repo, commit: pin.commit }
    writeFileSync(manifestFile, serializeManifest(source, seen))
    log(`Wrote ${manifestFile}: ${Object.keys(seen).length} files`)
    return 0
  }

  if (!opts.out) throw new Error('Missing --out <data-dir>')
  requireManifest(pin, manifest)
  const outRoot = resolve(opts.out)
  const version = shortCommit(manifest.source.commit)
  const versionDir = join(outRoot, version)

  if (opts.check) {
    const problems = verifyDir(versionDir, manifest, { quick: opts.quick })
    let indexOk = false
    try {
      const idx = JSON.parse(readFileSync(join(outRoot, 'index.json'), 'utf8'))
      indexOk = idx.commit === manifest.source.commit && idx.base === version
    } catch {
      // Reported below.
    }
    if (!indexOk) problems.push('index.json is missing or does not point at the pinned commit')
    if (problems.length) {
      log(`Check failed (${problems.length} problems), first: ${problems[0]}`)
      return 1
    }
    log(`OK: ${Object.keys(manifest.files).length} files verified in ${versionDir}`)
    return 0
  }

  const complete = existsSync(versionDir) && verifyDir(versionDir, manifest).length === 0
  if (complete) {
    writeIndex(outRoot, buildDataIndex(manifest))
    log(`Already installed and verified: ${versionDir}; index.json refreshed`)
  } else {
    if (existsSync(outRoot)) {
      const st = statfsSync(outRoot)
      const free = st.bavail * st.bsize
      const need = manifest.bytes + 64 * 1024 * 1024
      if (free < need) throw new Error(`Not enough free space in ${outRoot}: need about ${Math.ceil(need / 1e6)} MB`)
    }
    log(`Fetching ${location}`)
    await installArchive(await openArchive(location), { manifest, outRoot })
    log(`Installed ${Object.keys(manifest.files).length} files into ${versionDir}`)
  }
  if (opts.prune) log(`Pruned: ${pruneOthers(outRoot, version).join(', ') || 'nothing'}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`Error: ${err.message}`)
      process.exit(1)
    },
  )
}
