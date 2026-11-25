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

type Run = NonNullable<Parameters<typeof lastUsedDates>[2]>['run'] & {}
type Res = Awaited<ReturnType<Run>>

const dateFor = (path: string) => `2026-01-02 03:04:${String(path.length % 60).padStart(2, '0')} +0000`
const res = (stdout: string, timedOut = false): Res => ({ stdout, stderr: '', exitCode: 0, timedOut })

/** Fake mdls: NUL-joined values, no final NUL. A missing path reproduces mdls's failure mode. */
function fakeMdls(opts: { missing?: string; hang?: string } = {}) {
  const calls: string[][] = []
  const run: Run = async (_cmd, args) => {
    const ps = args.slice(3)
    calls.push(ps)
    if (opts.hang && ps.length === 1 && ps[0] === opts.hang) return res('', true)
    const out: string[] = []
    for (const p of ps) {
      if (p === opts.missing) return res(out.join('\0') + `${p}: could not find ${p}.\n`)
      out.push(p.endsWith('.nodate') ? '(null)' : dateFor(p))
    }
    return res(out.join('\0'))
  }
  return { run, calls }
}
const expected = (p: string) => (p.endsWith('.nodate') ? null : new Date(dateFor(p).replace(' ', 'T').replace(' +0000', 'Z')))

describe('lastUsedDates (injected runner)', () => {
  it('maps values by position, including (null)', async () => {
    const f = fakeMdls()
    const paths = ['/a/x', '/a/yy.nodate', '/a/zzz']
    const r = await lastUsedDates(paths, 5000, { run: f.run })
    expect(r.dates).toEqual(paths.map(expected))
    expect(r.partial).toBe(false)
    expect(f.calls).toHaveLength(1)
  })

  it('splits 250 paths into batches of 200 and 50, in order', async () => {
    const f = fakeMdls()
    const paths = Array.from({ length: 250 }, (_, i) => `/p/${i}`)
    const r = await lastUsedDates(paths, 5000, { run: f.run })
    expect(f.calls.map((c) => c.length)).toEqual([200, 50])
    expect(r.dates).toEqual(paths.map(expected))
    expect(r.partial).toBe(false)
  })

  it('recovers a batch with a vanished path one call per path, and only that batch', async () => {
    const f = fakeMdls({ missing: '/p/230' })
    const paths = Array.from({ length: 250 }, (_, i) => `/p/${i}`)
    const r = await lastUsedDates(paths, 5000, { run: f.run })
    expect(r.dates).toEqual(paths.map((p) => (p === '/p/230' ? null : expected(p))))
    expect(r.partial).toBe(false)
    // batch 1 (clean), batch 2 (fails), then 50 single-path calls
    expect(f.calls.map((c) => c.length)).toEqual([200, 50, ...Array(50).fill(1)])
  })

  it('stops after a timeout: nulls, partial, fewer calls than paths', async () => {
    const f = fakeMdls({ missing: '/p/5', hang: '/p/10' }) // /p/10 hangs only when asked on its own
    const paths = Array.from({ length: 50 }, (_, i) => `/p/${i}`)
    const r = await lastUsedDates(paths, 5000, { run: f.run })
    expect(r.partial).toBe(true)
    expect(r.dates).toHaveLength(50)
    expect(r.dates.slice(0, 5)).toEqual(paths.slice(0, 5).map(expected))
    expect(r.dates[5]).toBeNull()
    expect(r.dates.slice(6, 10)).toEqual(paths.slice(6, 10).map(expected))
    expect(r.dates.slice(10).every((d) => d === null)).toBe(true)
    expect(f.calls.length).toBeLessThan(paths.length)
  })

  it('does not call mdls once the budget is spent', async () => {
    const f = fakeMdls()
    const r = await lastUsedDates(['/a', '/b'], 0, { run: f.run })
    expect(f.calls).toHaveLength(0)
    expect(r).toEqual({ dates: [null, null], partial: true })
  })
})

describe('lastUsedDates (real mdls)', () => {
  it('returns one Date-or-null per path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdls-'))
    const f = join(dir, 'a.txt')
    writeFileSync(f, 'x')
    const paths = [f, join(dir, 'missing')]
    const r = await lastUsedDates(paths, 10_000)
    expect(r.dates).toHaveLength(paths.length)
    for (const d of r.dates) expect(d === null || d instanceof Date).toBe(true)
  })
  it('handles an empty list', async () => {
    expect(await lastUsedDates([], 1000)).toEqual({ dates: [], partial: false })
  })
})
