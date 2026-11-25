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

describe('lastUsedDates', () => {
  it('returns one entry per path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdls-'))
    const f = join(dir, 'a.txt')
    writeFileSync(f, 'x')
    const r = await lastUsedDates([f, join(dir, 'missing')], 10_000)
    expect(r).toHaveLength(2)
  })
  it('handles an empty list', async () => {
    expect(await lastUsedDates([], 1000)).toEqual([])
  })
})
