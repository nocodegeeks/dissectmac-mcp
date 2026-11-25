import { describe, expect, it } from 'vitest'
import { listApps } from '../../src/tools/list-apps.js'

describe('listApps', () => {
  it('lists this Mac\'s apps sorted by size', async () => {
    const r = await listApps()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.apps.length).toBeGreaterThan(0)
    expect(r.data.apps.some((a) => a.path.startsWith('/Applications/'))).toBe(true)
    let seenNull = false
    let prev = Infinity
    for (const a of r.data.apps) {
      expect(a.human === null).toBe(a.bytes === null)
      if (a.bytes === null) seenNull = true
      else {
        expect(seenNull).toBe(false)
        expect(a.bytes).toBeLessThanOrEqual(prev)
        prev = a.bytes
      }
    }
  }, 120_000)
})
