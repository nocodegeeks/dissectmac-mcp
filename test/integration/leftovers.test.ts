import { describe, expect, it } from 'vitest'
import { findAppLeftovers } from '../../src/tools/find-app-leftovers.js'

describe('findAppLeftovers', () => {
  it('runs for Safari on this Mac', async () => {
    const r = await findAppLeftovers({ app: 'Safari' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Array.isArray(r.data.leftovers)).toBe(true)
    expect(r.data.leftovers.every((l) => !l.path.endsWith('Safari.app'))).toBe(true)
  }, 120_000)
})
