import { describe, it, expect } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDuOutput, runDu, duTotal } from '../../src/lib/du.js'

const fixture = readFileSync(new URL('../fixtures/du-depth2.txt', import.meta.url), 'utf8')

describe('parseDuOutput', () => {
  it('converts 1024-byte blocks to exact bytes', () => {
    const e = parseDuOutput(fixture).find((x) => x.path === '/x')
    expect(e?.bytes).toBe(12288)
  })

  it('keeps spaces, tabs and unicode in paths', () => {
    const paths = parseDuOutput(fixture).map((x) => x.path)
    expect(paths).toContain('/Users/t/Library/Application Support')
    expect(paths).toContain('/Users/t/odd\tname/file')
    expect(paths).toContain('/Users/t/Downloads/Ünïcode')
  })

  it('skips blank and malformed lines', () => {
    expect(parseDuOutput('\nnotadu line\n3\t/a\n')).toEqual([{ path: '/a', bytes: 3072 }])
  })
})

describe('runDu / duTotal', () => {
  it('runs the real du', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'du-'))
    writeFileSync(join(dir, 'f'), Buffer.alloc(100 * 1024))
    const r = await runDu(dir, 1, 10_000)
    expect(r.partial).toBe(false)
    expect(r.entries.some((e) => e.path === dir)).toBe(true)
    expect(await duTotal(dir, 10_000)).toBeGreaterThanOrEqual(100 * 1024)
  })

  it('duTotal returns null for a missing path', async () => {
    expect(await duTotal('/nonexistent-dissectmac-path', 5000)).toBeNull()
  })
})
