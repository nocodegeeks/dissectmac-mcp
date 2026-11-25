import { describe, expect, it } from 'vitest'
import { storageOverview } from '../../src/tools/storage-overview.js'

describe('storageOverview', () => {
  it('reports disk and buckets on this Mac', async () => {
    const r = await storageOverview()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.disk?.total_bytes).toBeGreaterThan(0)
    for (const b of r.data.buckets) {
      expect(['safe', 'caution']).toContain(b.tier)
      expect(b.human === null).toBe(b.bytes === null)
    }
    if (r.data.buckets.some((b) => b.bytes === null) || r.data.disk === null) expect(r.partial).toBe(true)
  }, 90_000)
})
