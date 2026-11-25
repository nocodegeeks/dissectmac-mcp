import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BIG_WINS, probeBigWins } from '../../src/lib/big-wins.js'

const MB = 1024 * 1024
let home: string

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmcp-home-')))
  const dir = path.join(home, 'Library/Caches/Homebrew')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'blob'), Buffer.alloc(MB, 1))
})

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

describe('BIG_WINS', () => {
  it('contains the ported and new ids', () => {
    const ids = BIG_WINS.map((e) => e.id)
    for (const id of ['derived-data', 'npm-cache', 'trash', 'user-caches', 'ios-backups', 'docker-raw']) {
      expect(ids).toContain(id)
    }
  })

  it('has unique ids and relative subs', () => {
    const ids = BIG_WINS.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const e of BIG_WINS) expect(e.sub.startsWith('/')).toBe(false)
  })

  it('keeps ported entries first and flags the trash', () => {
    expect(BIG_WINS[0].id).toBe('derived-data')
    expect(BIG_WINS.find((e) => e.id === 'trash')?.isTrashAction).toBe(true)
    expect(BIG_WINS.slice(-4).map((e) => e.id)).toEqual(['user-caches', 'user-logs', 'ios-backups', 'docker-raw'])
  })
})

describe('probeBigWins', () => {
  it('measures only entries that exist', async () => {
    const probes = await probeBigWins(home, 30_000)
    // Library/Caches exists only as the parent of Homebrew, so user-caches probes too.
    expect(probes.map((p) => p.id)).toEqual(['brew-cache', 'user-caches'])
    expect(probes[0].path).toBe(path.join(home, 'Library/Caches/Homebrew'))
    expect(probes[0].bytes).toBeGreaterThanOrEqual(MB)
  })

  it('returns null bytes for probes that miss the shared deadline', async () => {
    const slow = () => new Promise<number | null>((r) => setTimeout(() => r(5), 200))
    const probes = await probeBigWins(home, 20, { du: slow })
    expect(probes.length).toBeGreaterThan(0)
    for (const p of probes) expect(p.bytes).toBeNull()
  })
})
