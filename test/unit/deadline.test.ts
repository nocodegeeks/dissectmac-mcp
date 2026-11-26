import { describe, expect, it } from 'vitest'
import { mapWithDeadline } from '../../src/lib/deadline.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('mapWithDeadline', () => {
  it('preserves input order even when items finish out of order', async () => {
    const items = [30, 5, 20, 1, 10]
    const { results, partial } = await mapWithDeadline(
      items,
      Date.now() + 5000,
      3,
      async (ms) => {
        await sleep(ms)
        return ms * 2
      },
      () => -1,
    )
    expect(results).toEqual([60, 10, 40, 2, 20])
    expect(partial).toBe(false)
  })

  it('never runs more than the concurrency limit at once', async () => {
    let active = 0
    let peak = 0
    await mapWithDeadline(
      Array.from({ length: 12 }, (_, i) => i),
      Date.now() + 5000,
      4,
      async (i) => {
        active++
        peak = Math.max(peak, active)
        await sleep(5 + (i % 3) * 5)
        active--
        return i
      },
      () => -1,
    )
    expect(peak).toBeLessThanOrEqual(4)
    expect(peak).toBeGreaterThan(1)
  })

  it('gives onCut to items still running at the deadline and to items after it', async () => {
    const started: number[] = []
    const t0 = Date.now()
    const { results, partial } = await mapWithDeadline(
      [0, 1, 2, 3],
      t0 + 50,
      1,
      async (i, remaining) => {
        started.push(i)
        expect(remaining).toBeGreaterThan(0)
        expect(remaining).toBeLessThanOrEqual(50)
        await sleep(i === 0 ? 5 : 500)
        return `done-${i}`
      },
      (i) => `cut-${i}`,
    )
    expect(results).toEqual(['done-0', 'cut-1', 'cut-2', 'cut-3'])
    expect(partial).toBe(true)
    expect(started).toEqual([0, 1]) // 2 and 3 start after the deadline and are never run
    expect(Date.now() - t0).toBeLessThan(400)
  })

  it('treats a thrown error as cut', async () => {
    const { results, partial } = await mapWithDeadline(
      ['a', 'b'],
      Date.now() + 1000,
      2,
      async (s) => {
        if (s === 'b') throw new Error('boom')
        return s.toUpperCase()
      },
      () => null,
    )
    expect(results).toEqual(['A', null])
    expect(partial).toBe(true)
  })

  it('returns an empty result for no items', async () => {
    expect(await mapWithDeadline([], Date.now() + 10, 4, async () => 1, () => 0)).toEqual({ results: [], partial: false })
  })
})
