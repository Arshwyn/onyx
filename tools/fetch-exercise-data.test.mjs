// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  PRUNE_DELAY_MS,
  TarReader,
  buildDataIndex,
  clipIds,
  extractArchive,
  installArchive,
  mapArchivePath,
  pruneOthers,
  serializeManifest,
  verifyDir,
  writeIndex,
} from './exercise-data-lib.mjs'
import { archiveUrl, loadPinAndManifest, run } from './fetch-exercise-data.mjs'

// Dot files are never served.
const served = (folder) => readdirSync(folder).filter((n) => !n.startsWith('.')).sort()
const sha = (buf) => createHash('sha256').update(buf).digest('hex')

function tarHeader(name, size, type = '0', prefix = '') {
  const h = Buffer.alloc(512)
  h.write(name, 0)
  h.write('0000644\0', 100)
  h.write('0000000\0', 108)
  h.write('0000000\0', 116)
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  h.write('00000000000\0', 136)
  h.write('        ', 148)
  h.write(type, 156)
  h.write('ustar\0' + '00', 257)
  h.write(prefix, 345)
  let sum = 0
  for (const b of h) sum += b
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return h
}

const padTo = (buf) => Buffer.concat([buf, Buffer.alloc((512 - (buf.length % 512)) % 512)])

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`
  let len = body.length + 1
  while (String(len).length + body.length !== len) len = String(len).length + body.length
  return `${len}${body}`
}

/** Builds a tar like GitHub does: a global pax header, then entries under a top folder. */
function makeTar(files, { longNames = false } = {}) {
  const parts = []
  const globalBody = Buffer.from(paxRecord('comment', 'c'.repeat(40)))
  parts.push(tarHeader('pax_global_header', globalBody.length, 'g'), padTo(globalBody))
  parts.push(tarHeader('top-abc/', 0, '5'))
  for (const [path, content] of Object.entries(files)) {
    const data = Buffer.from(content)
    const full = `top-abc/${path}`
    if (longNames) {
      const pax = Buffer.from(paxRecord('path', full))
      parts.push(tarHeader('top-abc/PaxHeader', pax.length, 'x'), padTo(pax))
      parts.push(tarHeader('short', data.length), padTo(data))
    } else {
      parts.push(tarHeader(full, data.length), padTo(data))
    }
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

function manifestFor(files, commit = 'a'.repeat(40)) {
  const entries = {}
  for (const [path, content] of Object.entries(files)) entries[path] = [Buffer.byteLength(content), sha(content)]
  return { source: { repo: 'https://github.com/example/lib', commit }, count: Object.keys(entries).length, bytes: 0, files: entries }
}

const FILES = {
  'clips/squat-male.bin': 'male clip bytes',
  'clips/squat-female.bin': 'female clip bytes',
  'clips/lonely-male.bin': 'only one sex',
  'rigs/body.bin': 'rig',
  'skins/male.jpg': 'skin',
  'equipment/bar.json': '{}',
  'LICENSE-talktofit-3d-exercises.txt': 'MIT text',
}
// Archive paths: data/ prefix for the folders, bare LICENSE for the licence.
const ARCHIVE_FILES = {
  'data/clips/squat-male.bin': FILES['clips/squat-male.bin'],
  'data/clips/squat-female.bin': FILES['clips/squat-female.bin'],
  'data/clips/lonely-male.bin': FILES['clips/lonely-male.bin'],
  'data/rigs/body.bin': FILES['rigs/body.bin'],
  'data/skins/male.jpg': FILES['skins/male.jpg'],
  'data/equipment/bar.json': FILES['equipment/bar.json'],
  'data/catalog.json': '{"not":"needed"}',
  'web/src/app.ts': 'ignored',
  LICENSE: FILES['LICENSE-talktofit-3d-exercises.txt'],
}

async function* chunks(buf, size) {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size)
}

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'onyx-fetch-test-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('TarReader', () => {
  for (const longNames of [false, true]) {
    for (const size of [1, 7, 512, 100000]) {
      it(`reads every file (chunks of ${size}, pax paths ${longNames})`, () => {
        const got = {}
        const reader = new TarReader(({ path }) => {
          const bufs = []
          return { write: (b) => bufs.push(Buffer.from(b)), end: () => (got[path] = Buffer.concat(bufs).toString()) }
        })
        const tar = makeTar({ 'a/b.txt': 'hello', 'c.txt': 'x'.repeat(1500), 'empty.txt': '' }, { longNames })
        for (let i = 0; i < tar.length; i += size) reader.push(tar.subarray(i, i + size))
        reader.end()
        expect(got).toEqual({ 'top-abc/a/b.txt': 'hello', 'top-abc/c.txt': 'x'.repeat(1500), 'top-abc/empty.txt': '' })
      })
    }
  }

  it('rejects a truncated archive', () => {
    const tar = makeTar({ 'a.txt': 'hello' })
    const reader = new TarReader(() => null)
    reader.push(tar.subarray(0, 700))
    expect(() => reader.end()).toThrow(/ended early/)
  })
})

describe('TarReader integrity', () => {
  const read = (tar) => {
    const reader = new TarReader(() => null)
    reader.push(tar)
    reader.end()
  }

  it('rejects a header whose checksum does not match', () => {
    const tar = makeTar({ 'a.txt': 'hello' })
    tar.write('b', tar.indexOf('top-abc/a.txt'))
    expect(() => read(tar)).toThrow(/header checksum/)
  })

  it('accepts a global header with a comment and rejects one that changes entries', () => {
    const body = Buffer.from(paxRecord('path', 'elsewhere'))
    const tar = Buffer.concat([tarHeader('pax_global_header', body.length, 'g'), padTo(body), Buffer.alloc(1024)])
    expect(() => read(tar)).toThrow(/global pax header/)
  })

  it('checks a file size against the manifest before writing it', async () => {
    const files = { 'data/rigs/body.bin': 'rig but much longer' }
    const manifest = manifestFor({ 'rigs/body.bin': 'rig' })
    const out = join(dir, 'staging')
    await expect(extractArchive(chunks(makeTar(files), 4096), { manifest, outDir: out })).rejects.toThrow(/Size mismatch: rigs\/body.bin/)
    expect(existsSync(join(out, 'rigs', 'body.bin'))).toBe(false)
  })
})

describe('mapArchivePath', () => {
  it('keeps the data folders and the licence, drops the rest', () => {
    expect(mapArchivePath('top/data/clips/a.bin')).toBe('clips/a.bin')
    expect(mapArchivePath('top/data/equipment/gym3d-LICENSE.txt')).toBe('equipment/gym3d-LICENSE.txt')
    expect(mapArchivePath('top/LICENSE')).toBe('LICENSE-talktofit-3d-exercises.txt')
    expect(mapArchivePath('top/data/catalog.json')).toBeNull()
    expect(mapArchivePath('top/web/src/x.ts')).toBeNull()
    expect(mapArchivePath('top/data/other/a.bin')).toBeNull()
  })

  it('refuses a needed path that escapes the folder', () => {
    expect(() => mapArchivePath('top/data/clips/../../x')).toThrow(/Unsafe/)
    expect(() => mapArchivePath('top/data/clips//x')).toThrow(/Unsafe/)
  })
})

describe('index and manifest', () => {
  it('lists only ids that have both sexes', () => {
    const m = manifestFor(FILES)
    expect(clipIds(m.files)).toEqual(['squat'])
    expect(buildDataIndex(m)).toMatchObject({ version: 1, base: 'aaaaaaaaaaaa', ids: ['squat'], files: 7 })
  })

  it('serialises sorted and round-trips', () => {
    const m = manifestFor({ 'b.bin': '2', 'a.bin': '1' })
    const text = serializeManifest(m.source, m.files)
    expect(Object.keys(JSON.parse(text).files)).toEqual(['a.bin', 'b.bin'])
    expect(JSON.parse(text).count).toBe(2)
    expect(serializeManifest(m.source, m.files)).toBe(text)
  })
})

describe('installArchive', () => {
  const manifest = manifestFor(FILES)
  const tar = makeTar(ARCHIVE_FILES)

  it('installs verified files, then writes the index last', async () => {
    const out = join(dir, 'vol')
    await installArchive(chunks(tar, 3000), { manifest, outRoot: out })
    expect(readFileSync(join(out, 'aaaaaaaaaaaa', 'clips', 'squat-male.bin'), 'utf8')).toBe('male clip bytes')
    expect(existsSync(join(out, 'aaaaaaaaaaaa', 'catalog.json'))).toBe(false)
    expect(readFileSync(join(out, 'aaaaaaaaaaaa', 'LICENSE-talktofit-3d-exercises.txt'), 'utf8')).toBe('MIT text')
    expect(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).ids).toEqual(['squat'])
    expect(served(out)).toEqual(['aaaaaaaaaaaa', 'index.json'])
    expect(verifyDir(join(out, 'aaaaaaaaaaaa'), manifest)).toEqual([])
  })

  it('fails on a checksum mismatch and leaves nothing served', async () => {
    const out = join(dir, 'vol')
    const bad = makeTar({ ...ARCHIVE_FILES, 'data/rigs/body.bin': 'RIG' })
    await expect(installArchive(chunks(bad, 4096), { manifest, outRoot: out })).rejects.toThrow(/Checksum mismatch: rigs\/body.bin/)
    expect(readdirSync(out)).toEqual([])
  })

  it('keeps the previous index when a later install fails', async () => {
    const out = join(dir, 'vol')
    await installArchive(chunks(tar, 4096), { manifest, outRoot: out })
    const before = readFileSync(join(out, 'index.json'), 'utf8')
    const second = manifestFor(FILES, 'b'.repeat(40))
    const bad = makeTar({ ...ARCHIVE_FILES, 'data/skins/male.jpg': 'changed' })
    await expect(installArchive(chunks(bad, 4096), { manifest: second, outRoot: out })).rejects.toThrow()
    expect(readFileSync(join(out, 'index.json'), 'utf8')).toBe(before)
    expect(served(out)).toEqual(['aaaaaaaaaaaa', 'index.json'])
  })

  it('reinstalls the same version by swapping folders', async () => {
    const out = join(dir, 'vol')
    await installArchive(chunks(tar, 4096), { manifest, outRoot: out })
    const clip = join(out, 'aaaaaaaaaaaa', 'clips', 'squat-male.bin')
    writeFileSync(clip, 'damaged')
    await installArchive(chunks(tar, 4096), { manifest, outRoot: out })
    expect(readFileSync(clip, 'utf8')).toBe('male clip bytes')
    expect(readdirSync(out).filter((n) => n.startsWith('.old-') || n.startsWith('.staging-'))).toEqual([])
  })

  it('fails when a manifest file is missing from the archive', async () => {
    const partial = { ...ARCHIVE_FILES }
    delete partial['data/skins/male.jpg']
    await expect(installArchive(chunks(makeTar(partial), 4096), { manifest, outRoot: join(dir, 'v') })).rejects.toThrow(/missing from the archive/)
  })

  it('fails on a file the manifest does not list', async () => {
    const extra = makeTar({ ...ARCHIVE_FILES, 'data/clips/new-male.bin': 'x' })
    await expect(installArchive(chunks(extra, 4096), { manifest, outRoot: join(dir, 'v') })).rejects.toThrow(/not in manifest/)
  })

  it('collects hashes without writing when building a manifest', async () => {
    const seen = await extractArchive(chunks(tar, 4096), { manifest: null, collectOnly: true })
    expect(seen['clips/squat-male.bin']).toEqual([15, sha('male clip bytes')])
    expect(Object.keys(seen)).toHaveLength(7)
  })
})

describe('verifyDir and prune', () => {
  const manifest = manifestFor(FILES)

  it('reports missing, resized and altered files', async () => {
    const out = join(dir, 'vol')
    await installArchive(chunks(makeTar(ARCHIVE_FILES), 4096), { manifest, outRoot: out })
    const v = join(out, 'aaaaaaaaaaaa')
    rmSync(join(v, 'skins', 'male.jpg'))
    writeFileSync(join(v, 'rigs', 'body.bin'), 'RIG')
    writeFileSync(join(v, 'equipment', 'bar.json'), 'xx')
    writeFileSync(join(v, 'clips', 'squat-male.bin'), 'male clip BYTES')
    const problems = verifyDir(v, manifest)
    expect(problems).toEqual(
      expect.arrayContaining([
        'missing: skins/male.jpg',
        'checksum differs: rigs/body.bin',
        'checksum differs: equipment/bar.json',
        'checksum differs: clips/squat-male.bin',
      ]),
    )
    expect(verifyDir(v, manifest, { quick: true })).toEqual(['missing: skins/male.jpg'])
  })

  const DAY = 24 * 60 * 60 * 1000
  const index = (commit) => ({ version: 1, commit: commit.repeat(40), base: commit.repeat(12), ids: [] })
  const version = (name) => mkdirSync(join(dir, name.repeat(12)))

  it('prunes long-retired versions and staging leftovers only', () => {
    for (const d of ['a', 'b', 'c']) version(d)
    for (const d of ['.staging-cccccccccccc', '.old-cccccccccccc', 'unrelated']) mkdirSync(join(dir, d))
    writeIndex(dir, index('a'), { now: 0 })
    writeIndex(dir, index('b'), { now: DAY })
    writeIndex(dir, index('c'), { now: 2 * DAY })
    const removed = pruneOthers(dir, 'c'.repeat(12), { now: 2 * DAY + PRUNE_DELAY_MS })
    expect(removed.sort()).toEqual(['.old-cccccccccccc', '.staging-cccccccccccc', 'aaaaaaaaaaaa'])
    // b was the version the previous index named, so it stays however old.
    expect(readdirSync(dir).filter((n) => !n.startsWith('.')).sort()).toEqual(['bbbbbbbbbbbb', 'cccccccccccc', 'index.json', 'unrelated'])
  })

  it('keeps versions that stopped being active recently', () => {
    for (const d of ['a', 'b', 'c']) version(d)
    writeIndex(dir, index('a'), { now: 0 })
    writeIndex(dir, index('b'), { now: DAY })
    writeIndex(dir, index('c'), { now: 2 * DAY })
    expect(pruneOthers(dir, 'c'.repeat(12), { now: 3 * DAY })).toEqual([])
  })

  it('starts the delay at the first prune for a folder with no record', () => {
    for (const d of ['a', 'b']) version(d)
    writeFileSync(join(dir, 'index.json'), '{}')
    expect(pruneOthers(dir, 'b'.repeat(12), { now: DAY })).toEqual([])
    expect(pruneOthers(dir, 'b'.repeat(12), { now: DAY + PRUNE_DELAY_MS })).toEqual(['aaaaaaaaaaaa'])
  })
})

describe('run (CLI)', () => {
  const quiet = { log: () => {} }

  function toolsFixture() {
    const tools = join(dir, 'tools')
    mkdirSync(tools)
    const manifest = manifestFor(FILES)
    writeFileSync(join(tools, 'exercise-library.json'), JSON.stringify({ repo: 'https://github.com/example/lib', commit: manifest.source.commit }))
    writeFileSync(join(tools, 'exercise-data.manifest.json'), serializeManifest(manifest.source, manifest.files))
    const archive = join(dir, 'lib.tar.gz')
    writeFileSync(archive, gzipSync(makeTar(ARCHIVE_FILES)))
    return { tools, archive, out: join(dir, 'vol') }
  }

  it('installs from a local archive, checks it, and is idempotent', async () => {
    const { tools, archive, out } = toolsFixture()
    expect(await run(['--out', out, '--archive', archive], { ...quiet, dir: tools })).toBe(0)
    expect(await run(['--out', out, '--check'], { ...quiet, dir: tools })).toBe(0)
    // A second run must not need the archive: it verifies and refreshes the index.
    expect(await run(['--out', out, '--archive', join(dir, 'gone.tar.gz')], { ...quiet, dir: tools })).toBe(0)
    writeFileSync(join(out, 'aaaaaaaaaaaa', 'rigs', 'body.bin'), 'RIG')
    expect(await run(['--out', out, '--check'], { ...quiet, dir: tools })).toBe(1)
    expect(await run(['--out', out, '--archive', archive], { ...quiet, dir: tools })).toBe(0)
    expect(await run(['--out', out, '--check'], { ...quiet, dir: tools })).toBe(0)
  })

  it('check fails on an empty volume', async () => {
    const { tools, out } = toolsFixture()
    expect(await run(['--out', out, '--check'], { ...quiet, dir: tools })).toBe(1)
  })

  it('refuses a manifest for another commit and non-https URLs', async () => {
    const { tools, out } = toolsFixture()
    writeFileSync(join(tools, 'exercise-library.json'), JSON.stringify({ repo: 'https://github.com/example/lib', commit: 'c'.repeat(40) }))
    await expect(run(['--out', out], { ...quiet, dir: tools })).rejects.toThrow(/different commit/)
    writeFileSync(join(tools, 'exercise-library.json'), JSON.stringify({ repo: 'https://github.com/example/lib', commit: 'a'.repeat(40) }))
    await expect(run(['--out', out, '--archive', 'http://example.com/x.tgz'], { ...quiet, dir: tools })).rejects.toThrow(/https/)
  })

  it('builds the archive URL from the pin and rejects odd repos', () => {
    expect(archiveUrl({ repo: 'https://github.com/o/r', commit: 'abc' })).toBe('https://codeload.github.com/o/r/tar.gz/abc')
    expect(() => archiveUrl({ repo: 'https://evil.example/o/r', commit: 'abc' })).toThrow()
  })
})

describe('committed manifest', () => {
  it('matches the pinned commit and library layout', () => {
    const { pin, manifest } = loadPinAndManifest()
    expect(manifest.source.commit).toBe(pin.commit)
    expect(manifest.source.repo).toBe(pin.repo)
    expect(Object.keys(manifest.files)).toHaveLength(manifest.count)
    expect(manifest.bytes).toBe(Object.values(manifest.files).reduce((s, [n]) => s + n, 0))
    for (const [path, [size, hash]] of Object.entries(manifest.files)) {
      expect(path).toMatch(/^(clips|equipment|rigs|skins)\/[A-Za-z0-9._-]+$|^LICENSE-talktofit-3d-exercises\.txt$/)
      expect(size).toBeGreaterThanOrEqual(0)
      expect(hash).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('has a clip pair for every catalog exercise', () => {
    const { manifest } = loadPinAndManifest()
    const catalog = JSON.parse(readFileSync(new URL('../src/lib/exercise3d/catalog.generated.json', import.meta.url), 'utf8'))
    expect(catalog.source.commit).toBe(manifest.source.commit)
    expect(clipIds(manifest.files)).toEqual(catalog.exercises.map((e) => e.id).sort())
  })

  it('agrees with the bundled v1 files', () => {
    const { manifest } = loadPinAndManifest()
    for (const rel of ['clips/barbell-bench-press-male.bin', 'rigs/body-grip-male.bin', 'skins/male.jpg']) {
      const file = new URL(`../public/exercise-3d/v1/${rel}`, import.meta.url)
      expect(manifest.files[rel][1]).toBe(sha(readFileSync(file)))
    }
  })
})
