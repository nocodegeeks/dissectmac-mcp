import { describe, expect, it } from 'vitest'
import { diskUsage, localSnapshotCount, parseDf } from '../../src/lib/disk.js'

const HEADER = 'Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\n'

describe('parseDf', () => {
  it('reads the root volume in 1024-byte blocks; used is total minus free (APFS snapshot Used ignored)', () => {
    const d = parseDf(HEADER + '/dev/disk3s1s1 971350180 11000000 500000000 3% 0 0 0% /\n')
    expect(d).toEqual({
      mount: '/',
      total_bytes: 971350180 * 1024,
      used_bytes: (971350180 - 500000000) * 1024,
      free_bytes: 500000000 * 1024,
    })
  })

  it('tolerates extra whitespace and picks the line mounted at /', () => {
    const d = parseDf(
      HEADER +
        '/dev/disk3s6   971350180   20   500000000  1%  0  0  0%   /System/Volumes/VM\n' +
        '/dev/disk3s1s1    971350180    11000000    500000000   3%   0   0   0%   /\n',
    )
    expect(d.mount).toBe('/')
    expect(d.used_bytes).toBe((971350180 - 500000000) * 1024)
  })

  it('throws on unparseable output', () => {
    expect(() => parseDf('garbage')).toThrow()
  })
})

describe('diskUsage and localSnapshotCount (real commands)', () => {
  it('reads this Mac', async () => {
    const d = await diskUsage(10_000)
    expect(d?.total_bytes).toBeGreaterThan(0)
    expect(d!.used_bytes + d!.free_bytes).toBe(d!.total_bytes)
    const n = await localSnapshotCount(10_000)
    expect(n === null || n >= 0).toBe(true)
  })
})
