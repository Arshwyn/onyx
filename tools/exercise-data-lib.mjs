// Helpers for tools/fetch-exercise-data.mjs: a small streaming tar reader, the
// archive-to-volume path mapping, manifest checks and the atomic install. No
// network access in here, so the tests drive it with tiny in-memory archives.
//
// Memory stays bounded: the archive is read in chunks and every file is written
// (and hashed) as it streams past, never held whole.
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const BLOCK = 512
const EMPTY = Buffer.alloc(0)

/** Directories of the library's `data/` folder that the app needs. */
export const DATA_DIRS = ['clips', 'equipment', 'rigs', 'skins']
export const LIBRARY_LICENCE = 'LICENSE-talktofit-3d-exercises.txt'

function octal(buf) {
  const text = buf.toString('latin1').replace(/\0.*$/s, '').trim()
  if (buf[0] & 0x80) throw new Error('Unsupported tar size encoding')
  return text ? parseInt(text, 8) : 0
}

function cstring(buf) {
  const end = buf.indexOf(0)
  return buf.toString('utf8', 0, end < 0 ? buf.length : end)
}

/** The header checksum: every byte summed, with the checksum field as spaces. */
function checksumOk(block) {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i]
  return sum === octal(block.subarray(148, 156))
}

function paxRecords(body) {
  const out = {}
  let pos = 0
  while (pos < body.length) {
    const space = body.indexOf(0x20, pos)
    if (space < 0) break
    const len = parseInt(body.toString('latin1', pos, space), 10)
    if (!Number.isFinite(len) || len <= 0) break
    const record = body.toString('utf8', space + 1, pos + len - 1)
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    pos += len
  }
  return out
}

/**
 * Push-style tar reader (ustar, pax and GNU long names, which is what GitHub
 * archives use). `onEntry({ path, size })` is called for every regular file and
 * returns a sink `{ write(buf), end() }` to receive its bytes, or null to skip.
 */
export class TarReader {
  constructor(onEntry) {
    this.onEntry = onEntry
    this.carry = EMPTY
    this.state = 'header'
    this.remaining = 0
    this.pad = 0
    this.sink = null
    this.meta = null
    this.metaChunks = []
    this.pending = {}
    this.done = false
    this.sawBlock = false
  }

  push(chunk) {
    let buf = this.carry.length ? Buffer.concat([this.carry, chunk]) : chunk
    this.carry = EMPTY
    let pos = 0
    while (pos < buf.length && !this.done) {
      if (this.state === 'header') {
        if (buf.length - pos < BLOCK) {
          this.carry = Buffer.from(buf.subarray(pos))
          return
        }
        this.header(buf.subarray(pos, pos + BLOCK))
        pos += BLOCK
        continue
      }
      const take = Math.min(this.remaining, buf.length - pos)
      const slice = buf.subarray(pos, pos + take)
      pos += take
      this.remaining -= take
      if (this.state === 'meta') this.metaChunks.push(Buffer.from(slice))
      else if (this.state === 'body') this.sink?.write(slice)
      if (this.remaining === 0) this.finishBody()
    }
  }

  header(block) {
    this.sawBlock = true
    if (block.every((b) => b === 0)) {
      this.done = true
      return
    }
    if (!checksumOk(block)) throw new Error('Bad tar header checksum')
    const type = String.fromCharCode(block[156] || 0x30)
    const size = this.pending.size !== undefined ? Number(this.pending.size) : octal(block.subarray(124, 136))
    if (!Number.isFinite(size) || size < 0) throw new Error('Bad tar entry size')
    const isUstar = block.toString('latin1', 257, 262) === 'ustar'
    const prefix = isUstar ? cstring(block.subarray(345, 500)) : ''
    const base = cstring(block.subarray(0, 100))
    this.pad = (BLOCK - (size % BLOCK)) % BLOCK
    if (type === 'x' || type === 'g' || type === 'L') {
      this.meta = type
      this.metaChunks = []
      this.state = 'meta'
      this.remaining = size
      if (size === 0) this.finishBody()
      return
    }
    const path = this.pending.path ?? (prefix ? `${prefix}/${base}` : base)
    this.pending = {}
    this.sink = null
    if (type === '0' || type === '\0' || type === '7') {
      this.sink = this.onEntry({ path, size })
    }
    this.state = 'body'
    this.remaining = size
    if (size === 0) this.finishBody()
  }

  finishBody() {
    if (this.state === 'skip') {
      this.state = 'header'
      return
    }
    if (this.state === 'meta') {
      const body = Buffer.concat(this.metaChunks)
      if (this.meta === 'x') this.pending = { ...this.pending, ...paxRecords(body) }
      else if (this.meta === 'L') this.pending = { ...this.pending, path: cstring(body) }
      else {
        // Git archives use it for a comment. Anything that would change the
        // entries is not supported, so it is refused rather than ignored.
        const changes = Object.keys(paxRecords(body)).filter((k) => k === 'path' || k === 'size' || k === 'linkpath')
        if (changes.length) throw new Error(`Unsupported global pax header: ${changes.join(', ')}`)
      }
      this.meta = null
    } else {
      this.sink?.end()
      this.sink = null
    }
    if (this.pad > 0) {
      this.state = 'skip'
      this.remaining = this.pad
      this.pad = 0
      return
    }
    this.state = 'header'
  }

  /** Call after the last chunk; throws if the archive was cut off. */
  end() {
    if (this.done) return
    if (this.state !== 'header' || this.carry.length || !this.sawBlock) throw new Error('Archive ended early')
  }
}

/** True for a path segment list that cannot escape the target folder. */
function safeSegments(segments) {
  return segments.every((s) => s !== '' && s !== '.' && s !== '..' && !s.includes('\\') && !s.includes('\0'))
}

/**
 * Maps a path inside the archive (first segment is the repository folder) to
 * its place in the data folder, or null when the app does not need the file.
 * Throws for a needed path that tries to escape the folder.
 */
export function mapArchivePath(archivePath) {
  const segments = archivePath.split('/')
  segments.shift()
  if (segments.length === 1 && segments[0] === 'LICENSE') return LIBRARY_LICENCE
  if (segments.length < 3 || segments[0] !== 'data' || !DATA_DIRS.includes(segments[1])) return null
  const rest = segments.slice(1)
  if (!safeSegments(rest)) throw new Error(`Unsafe path in archive: ${archivePath}`)
  return rest.join('/')
}

export function shortCommit(commit) {
  return commit.slice(0, 12)
}

/** Library ids that have both a male and a female clip in the manifest. */
export function clipIds(files) {
  const sexes = new Map()
  for (const path of Object.keys(files)) {
    const m = /^clips\/(.+)-(male|female)\.bin$/.exec(path)
    if (!m) continue
    if (!sexes.has(m[1])) sexes.set(m[1], new Set())
    sexes.get(m[1]).add(m[2])
  }
  return [...sexes].filter(([, s]) => s.size === 2).map(([id]) => id).sort()
}

/** The index the app probes: where the data folder is and which ids it has. */
export function buildDataIndex(manifest) {
  const sizes = Object.values(manifest.files)
  return {
    version: 1,
    commit: manifest.source.commit,
    base: shortCommit(manifest.source.commit),
    ids: clipIds(manifest.files),
    files: sizes.length,
    bytes: sizes.reduce((sum, [size]) => sum + size, 0),
  }
}

export function serializeManifest(source, files) {
  const sorted = {}
  for (const key of Object.keys(files).sort()) sorted[key] = files[key]
  const sizes = Object.values(sorted)
  const lines = Object.entries(sorted).map(([k, [size, sha]]) => `    ${JSON.stringify(k)}: [${size}, "${sha}"]`)
  return (
    `{\n  "source": ${JSON.stringify(source)},\n  "count": ${sizes.length},\n` +
    `  "bytes": ${sizes.reduce((s, [n]) => s + n, 0)},\n  "files": {\n${lines.join(',\n')}\n  }\n}\n`
  )
}

function mkdirp(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o755 })
}

/**
 * Streams a gzip-free tar `readable` (async iterable of Buffers) and, for each
 * needed file, hashes it and checks it against the manifest. With `outDir` the
 * file is also written there; without it the bytes are only hashed.
 * Returns the seen files as { path: [size, sha256] }.
 */
export async function extractArchive(readable, { manifest, outDir, collectOnly = false }) {
  const seen = {}
  const expected = manifest?.files
  const reader = new TarReader(({ path, size: declared }) => {
    const dest = mapArchivePath(path)
    if (!dest) return null
    if (seen[dest]) throw new Error(`Duplicate file in archive: ${dest}`)
    if (expected && !expected[dest]) throw new Error(`File not in manifest: ${dest}`)
    if (expected && !collectOnly && declared !== expected[dest][0]) throw new Error(`Size mismatch: ${dest}`)
    const hash = createHash('sha256')
    let size = 0
    let fd = null
    if (outDir) {
      const target = join(outDir, dest)
      mkdirp(dirname(target))
      fd = openSync(target, 'w', 0o644)
    }
    return {
      write(buf) {
        hash.update(buf)
        size += buf.length
        if (fd !== null) writeSync(fd, buf)
      },
      end() {
        if (fd !== null) closeSync(fd)
        const sha = hash.digest('hex')
        if (expected && !collectOnly) {
          const [wantSize, wantSha] = expected[dest]
          if (size !== wantSize || sha !== wantSha) throw new Error(`Checksum mismatch: ${dest}`)
        }
        seen[dest] = [size, sha]
      },
    }
  })
  for await (const chunk of readable) reader.push(chunk)
  reader.end()
  if (expected && !collectOnly) {
    const missing = Object.keys(expected).filter((p) => !seen[p])
    if (missing.length) throw new Error(`${missing.length} manifest files missing from the archive, first: ${missing[0]}`)
  }
  return seen
}

/** Hashes a file in small blocks (bounded memory). */
export function hashFile(path) {
  const fd = openSync(path, 'r')
  try {
    const hash = createHash('sha256')
    const buf = Buffer.allocUnsafe(1 << 20)
    let n
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n))
    return hash.digest('hex')
  } finally {
    closeSync(fd)
  }
}

/** Checks an installed version folder against the manifest. */
export function verifyDir(dir, manifest, { quick = false } = {}) {
  const problems = []
  for (const [path, [size, sha]] of Object.entries(manifest.files)) {
    const file = join(dir, path)
    let st
    try {
      st = statSync(file)
    } catch {
      problems.push(`missing: ${path}`)
      continue
    }
    if (st.size !== size) problems.push(`size differs: ${path}`)
    else if (!quick && hashFile(file) !== sha) problems.push(`checksum differs: ${path}`)
  }
  return problems
}

// When each version stopped being the active one, so a prune can leave folders
// alone while clients may still hold an index that names them. A dot file, so it
// is never served.
const RETIRED_FILE = '.retired.json'

/** How long a version folder is kept after it stops being the active one. */
export const PRUNE_DELAY_MS = 30 * 24 * 60 * 60 * 1000

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(outRoot, name, value) {
  const tmp = join(outRoot, `.${name.replace(/^\./, '')}.tmp`)
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o644 })
  renameSync(tmp, join(outRoot, name))
}

/** `previous`: the version active before this one; `since`: retirement times. */
function readRetired(outRoot) {
  const record = readJson(join(outRoot, RETIRED_FILE))
  return { previous: record?.previous ?? null, since: record?.since ?? {} }
}

/** Writes index.json through a temp file so it is never half written. */
export function writeIndex(outRoot, index, { now = Date.now() } = {}) {
  const previous = readJson(join(outRoot, 'index.json'))?.base
  const record = readRetired(outRoot)
  if (previous && previous !== index.base) {
    record.previous = previous
    record.since[previous] = now
  }
  delete record.since[index.base]
  // Recorded first: a failure in between only keeps a folder longer.
  writeJson(outRoot, RETIRED_FILE, record)
  writeJson(outRoot, 'index.json', index)
}

/**
 * Installs the archive into `<outRoot>/<short commit>/`: extract into a
 * staging folder, verify everything, rename it into place, and only then
 * write index.json. The volume therefore never serves a half-filled folder.
 */
export async function installArchive(readable, { manifest, outRoot }) {
  const version = shortCommit(manifest.source.commit)
  const staging = join(outRoot, `.staging-${version}`)
  const final = join(outRoot, version)
  mkdirp(outRoot)
  rmSync(staging, { recursive: true, force: true })
  mkdirp(staging)
  try {
    await extractArchive(readable, { manifest, outDir: staging })
  } catch (err) {
    rmSync(staging, { recursive: true, force: true })
    throw err
  }
  // Swap with two renames, so the version is only ever absent between them.
  const old = join(outRoot, `.old-${version}`)
  rmSync(old, { recursive: true, force: true })
  const replacing = existsSync(final)
  if (replacing) renameSync(final, old)
  try {
    renameSync(staging, final)
  } catch (err) {
    if (replacing) renameSync(old, final)
    throw err
  }
  rmSync(old, { recursive: true, force: true })
  writeIndex(outRoot, buildDataIndex(manifest))
  return final
}

/**
 * Removes left-over staging folders and the version folders that have been
 * retired for at least PRUNE_DELAY_MS. `keep` and the version that was active
 * just before it always stay.
 */
export function pruneOthers(outRoot, keep, { now = Date.now() } = {}) {
  const record = readRetired(outRoot)
  const removed = []
  for (const name of readdirSync(outRoot)) {
    if (name === keep || name === 'index.json') continue
    const full = join(outRoot, name)
    if (!statSync(full).isDirectory()) continue
    if (/^[0-9a-f]{12}$/.test(name)) {
      // A folder with no record (installed by an older tool) starts its delay now.
      record.since[name] ??= now
      if (name === record.previous || now - record.since[name] < PRUNE_DELAY_MS) continue
      delete record.since[name]
    } else if (!name.startsWith('.staging-') && !name.startsWith('.old-')) continue
    rmSync(full, { recursive: true, force: true })
    removed.push(name)
  }
  writeJson(outRoot, RETIRED_FILE, record)
  return removed
}

export function versionDirExists(outRoot, manifest) {
  return existsSync(join(outRoot, shortCommit(manifest.source.commit)))
}
