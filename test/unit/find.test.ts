import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFindLargeFiles } from '../../src/lib/find.js'

describe('runFindLargeFiles', () => {
  it('returns only files above the threshold', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'find-'))
    const big = join(dir, 'big file.bin')
    writeFileSync(big, Buffer.alloc(2 * 1024 * 1024))
    writeFileSync(join(dir, 'small.bin'), Buffer.alloc(10 * 1024))
    const r = await runFindLargeFiles(dir, 1, 10_000)
    expect(r.paths).toEqual([big])
    expect(r.partial).toBe(false)
  })
})
