import { describe, it, expect } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseMdlsRaw, lastUsedDates } from '../../src/lib/mdls.js'

describe('parseMdlsRaw', () => {
  it('parses a date and (null)', () => {
    const r = parseMdlsRaw(Buffer.from('2026-01-02 03:04:05 +0000\0(null)\0'), 2)
    expect(r).toEqual([new Date('2026-01-02T03:04:05Z'), null])
  })
  it('parses the fixture file', () => {
    const buf = readFileSync(new URL('../fixtures/mdls-multi.bin', import.meta.url))
    expect(parseMdlsRaw(buf, 2)[0]?.toISOString()).toBe('2026-01-02T03:04:05.000Z')
  })
  it('pads missing values with null', () => {
    expect(parseMdlsRaw(Buffer.from(''), 2)).toEqual([null, null])
  })
})

// Spotlight does not index files in temp dirs (mdls reports "could not find" for them),
// so real dates are asserted on installed apps and temp files serve as the null case.
const APP_A = '/Applications/Claude.app'
const APP_B = '/Applications/Safari.app'

describe('lastUsedDates', () => {
  it('survives a vanished path in the batch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdls-'))
    const gone = join(dir, 'missing')
    const r = await lastUsedDates([APP_A, gone, APP_B], 10_000)
    expect(r.partial).toBe(false)
    expect(r.dates).toHaveLength(3)
    expect(r.dates[1]).toBeNull()
    const [a] = (await lastUsedDates([APP_A], 10_000)).dates
    const [b] = (await lastUsedDates([APP_B], 10_000)).dates
    expect(a).toBeInstanceOf(Date)
    expect(r.dates[0]).toEqual(a)
    expect(r.dates[2]).toEqual(b)
  })
  it('keeps order across batches of 200 (250 paths)', async () => {
    const [a] = (await lastUsedDates([APP_A], 10_000)).dates
    const [b] = (await lastUsedDates([APP_B], 10_000)).dates
    const paths = Array.from({ length: 250 }, (_, i) => (i % 2 === 0 ? APP_A : APP_B))
    const r = await lastUsedDates(paths, 30_000)
    expect(r.partial).toBe(false)
    expect(r.dates).toHaveLength(250)
    expect(r.dates).toEqual(paths.map((_, i) => (i % 2 === 0 ? a : b)))
  })
  it('returns null for real temp files without a record', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdls-'))
    const f = join(dir, 'a.txt')
    writeFileSync(f, 'x')
    const r = await lastUsedDates([f], 10_000)
    expect(r.dates).toHaveLength(1)
    expect(r.partial).toBe(false)
  })
  it('handles an empty list', async () => {
    expect(await lastUsedDates([], 1000)).toEqual({ dates: [], partial: false })
  })
})
