import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { scanFolder } from '../../src/tools/scan-folder.js'
import { findLargeFiles } from '../../src/tools/find-large-files.js'

const MB = 1024 * 1024
let tmp: string

function write(rel: string, bytes: number) {
  const p = path.join(tmp, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, Buffer.alloc(bytes, 1))
}

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmcp-scan-')))
  write('big/a.mov', 3 * MB)
  write('big/b.zip', 2 * MB)
  write('small/c.txt', 1024)
  write('nested/deep/d.iso', 4 * MB)
})

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('scanFolder', () => {
  it('lists folders and large files from a real tree', async () => {
    const r = await scanFolder({ path: tmp, min_size_mb: 1, depth: 2 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.root).toBe(tmp)
    expect(r.data.total_bytes).toBeGreaterThanOrEqual(9 * MB)
    const names = r.data.folders.map((f) => path.basename(f.path))
    expect(['nested', 'big']).toContain(names[0])
    expect(names).not.toContain('small')
    const sizes = r.data.folders.map((f) => f.bytes)
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a))
    const mov = r.data.files.find((f) => f.path.endsWith('a.mov'))
    const iso = r.data.files.find((f) => f.path.endsWith('d.iso'))
    expect(mov?.type).toBe('video')
    expect(iso?.type).toBe('disk-image')
    expect(mov?.kind).toBe('file')
    expect(r.data.files.some((f) => f.path.endsWith('c.txt'))).toBe(false)
  })

  it('denies relative paths', async () => {
    const r = await scanFolder({ path: 'Downloads' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('PATH_DENIED')
  })

  it('reports NOT_FOUND for a missing path', async () => {
    const r = await scanFolder({ path: tmp + '/missing' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('NOT_FOUND')
  })

  it('reports NOT_FOUND when the path is a file', async () => {
    const r = await scanFolder({ path: path.join(tmp, 'big/a.mov') })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('NOT_FOUND')
  })
})

describe('findLargeFiles', () => {
  it('returns the largest files first, respecting limit', async () => {
    const r = await findLargeFiles({ path: tmp, min_size_mb: 1, limit: 2 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.files).toHaveLength(2)
    expect(r.data.files[0]!.path.endsWith('d.iso')).toBe(true)
    expect(r.data.files[0]!.bytes).toBeGreaterThan(r.data.files[1]!.bytes)
    expect(r.data.files[0]!.type).toBe('disk-image')
    expect(() => new Date(r.data.files[0]!.modified).toISOString()).not.toThrow()
  })

  it('returns nothing when files are newer than older_than_days', async () => {
    const r = await findLargeFiles({ path: tmp, min_size_mb: 1, older_than_days: 1 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data.files).toEqual([])
  })

  it('denies relative paths and reports NOT_FOUND', async () => {
    const a = await findLargeFiles({ path: 'Downloads' })
    expect(!a.ok && a.code).toBe('PATH_DENIED')
    const b = await findLargeFiles({ path: tmp + '/missing' })
    expect(!b.ok && b.code).toBe('NOT_FOUND')
  })
})
