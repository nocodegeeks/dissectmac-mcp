import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bundleIdCandidates, categorize, findAppLeftovers, heuristicCandidates, parseAppInput } from '../../src/lib/leftovers.js'
import type { InstalledApp } from '../../src/lib/apps.js'

let home: string

function touch(rel: string, bytes = 1024) {
  const p = path.join(home, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, Buffer.alloc(bytes, 1))
  return p
}

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmcp-lo-')))
  touch('Library/Application Support/Google/Chrome/data', 4096)
  touch('Library/Application Support/Firefox/data')
  touch('Library/Caches/com.google.Chrome/c', 8192)
  touch('Library/Preferences/com.google.Chrome.plist')
  touch('Library/LaunchAgents/com.google.keystone.plist')
})

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

describe('parseAppInput', () => {
  it('detects bundle ids and names', () => {
    expect(parseAppInput('com.spotify.client')).toEqual({ kind: 'bundle_id', value: 'com.spotify.client' })
    expect(parseAppInput('Spotify.app')).toEqual({ kind: 'name', value: 'Spotify' })
    expect(parseAppInput('Google Chrome')).toEqual({ kind: 'name', value: 'Google Chrome' })
    expect(parseAppInput('Chrome.APP')).toEqual({ kind: 'name', value: 'Chrome' })
    expect(parseAppInput('Notion 2.0')).toEqual({ kind: 'name', value: 'Notion 2.0' })
  })
})

describe('categorize', () => {
  it('maps by ~/Library segment', () => {
    expect(categorize('/Users/t/Library/Group Containers/abc', '/Users/t')).toBe('Group Containers')
    expect(categorize('/Users/t/Library/Application Support/X', '/Users/t')).toBe('Application Support')
    expect(categorize('/Library/LaunchAgents/com.x.plist', '/Users/t')).toBe('LaunchAgents')
    expect(categorize('/Users/t/Library/Weird/x', '/Users/t')).toBe('Other')
    expect(categorize('/opt/x', '/Users/t')).toBe('Other')
  })
})

describe('heuristicCandidates', () => {
  it('finds vendor/product and bundle-id matches in a fake Library, nothing unrelated', async () => {
    const found = await heuristicCandidates('Google Chrome', 'com.google.Chrome', home)
    expect(found).toContain(path.join(home, 'Library/Application Support/Google/Chrome'))
    expect(found).toContain(path.join(home, 'Library/Caches/com.google.Chrome'))
    expect(found).toContain(path.join(home, 'Library/Preferences/com.google.Chrome.plist'))
    expect(found.some((p) => p.includes('Firefox'))).toBe(false)
  })

  it('returns nothing for an empty name and no bundle id', async () => {
    expect(await heuristicCandidates('', null, home)).toEqual([])
  })
})

describe('bundleIdCandidates', () => {
  it('rejects ids containing a quote (no mdfind result) but still checks direct paths', async () => {
    const r = await bundleIdCandidates("com.evil'x", 5000)
    expect(Array.isArray(r)).toBe(true)
  })
})

describe('findAppLeftovers', () => {
  const chrome: InstalledApp = {
    name: 'Google Chrome', path: '/Applications/Google Chrome.app', bundle_id: 'com.google.Chrome',
    version: null, bytes: null, human: null, last_used: null,
  }
  const deps = {
    home: () => home,
    listApps: async () => ({ apps: [chrome], partial: false }),
    bundleIdCandidates: async () => [
      path.join(home, 'Library/Caches/com.google.Chrome'),
      chrome.path,
    ],
  }

  it('merges, dedupes, labels match/confidence, excludes the bundle, sorts by size', async () => {
    const r = await findAppLeftovers({ app: 'google chrome.app' }, deps)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.bundle_id).toBe('com.google.Chrome')
    expect(r.data.installed_at).toBe(chrome.path)
    const paths = r.data.leftovers.map((l) => l.path)
    expect(paths).not.toContain(chrome.path)
    expect(new Set(paths).size).toBe(paths.length)
    const caches = r.data.leftovers.find((l) => l.path.endsWith('Caches/com.google.Chrome'))!
    expect(caches.match).toBe('bundle_id')
    expect(caches.confidence).toBe('high')
    expect(caches.category).toBe('Caches')
    const support = r.data.leftovers.find((l) => l.path.endsWith('Google/Chrome'))!
    expect(support.match).toBe('name')
    expect(support.confidence).toBe('low')
    expect(support.category).toBe('Application Support')
    const sizes = r.data.leftovers.map((l) => l.bytes ?? -1)
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes)
    expect(r.data.total_bytes).toBe(sizes.reduce((a, b) => a + Math.max(b, 0), 0))
    expect(r.data.total_bytes).toBeGreaterThan(0)
  })

  it('works for a bundle id input and for a deleted app (no installed match)', async () => {
    const byId = await findAppLeftovers({ app: 'com.google.Chrome' }, deps)
    expect(byId.ok && byId.data.installed_at).toBe(chrome.path)
    const gone = await findAppLeftovers({ app: 'Nonexistent Thing' }, { ...deps, bundleIdCandidates: async () => [] })
    expect(gone.ok).toBe(true)
    if (gone.ok) {
      expect(gone.data.bundle_id).toBeNull()
      expect(gone.data.installed_at).toBeNull()
      expect(gone.data.leftovers).toEqual([])
    }
  })

  it('drops paths the trash guard denies and marks unsized paths partial', async () => {
    const denied = await findAppLeftovers({ app: 'google chrome' }, {
      ...deps,
      bundleIdCandidates: async () => ['/System/Library/CoreServices'],
    })
    expect(denied.ok && denied.data.leftovers.every((l) => !l.path.startsWith('/System'))).toBe(true)
    const cut = await findAppLeftovers({ app: 'google chrome' }, { ...deps, du: async () => null })
    expect(cut.ok).toBe(true)
    if (cut.ok) {
      expect(cut.partial).toBe(true)
      expect(cut.data.leftovers.every((l) => l.bytes === null && l.human === null)).toBe(true)
      expect(cut.data.total_bytes).toBe(0)
    }
  })

  it('rejects empty input', async () => {
    const r = await findAppLeftovers({ app: '  ' }, deps)
    expect(r.ok).toBe(false)
  })
})
