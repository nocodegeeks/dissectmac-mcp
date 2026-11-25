import { describe, it, expect } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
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
  it('drops entries forged by a newline in a filename', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'du-'))
    const forged = '/Users/x/Downloads/evil'
    const fakeName = 'a\n123\t' + forged.replaceAll('/', '_')
    const sub = join(dir, 'sub')
    mkdirSync(sub)
    const odd = join(sub, fakeName)
    mkdirSync(odd)
    writeFileSync(join(odd, 'f'), Buffer.alloc(8 * 1024))
    const r = await runDu(dir, 2, 10_000)
    const paths = r.entries.map((e) => e.path)
    expect(paths).not.toContain(forged)
    expect(paths).not.toContain(forged.replaceAll('/', '_'))
    expect(paths).toContain(sub)
    expect(paths).toContain(dir)
    expect(r.skipped).toBeGreaterThanOrEqual(1)
  })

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
