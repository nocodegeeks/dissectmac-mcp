import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkScanPath, checkTrashPath, resolveUserPath } from '../../src/lib/path-guard.js'

const HOME = '/Users/tester'

beforeEach(() => {
  vi.stubEnv('HOME', HOME)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const SCAN_ALLOW = [
  '~',
  '~/Downloads',
  '/Applications',
  '/Users/Shared/x',
  '/Library/Caches',
  '/Library/Logs',
  '/Volumes/Backup/Movies',
  '/private/var/folders/ab/T',
]
const SCAN_DENY = ['/', '/System', '/usr/local', '/etc', '/Users/other', '/Users/Sharedx', '/Volumes']
const TRASH_ALLOW = [
  '~/Downloads/big.mov',
  '~/Library/Caches/com.foo',
  '/Applications/Foo.app',
  '/Volumes/Backup/old',
]
const TRASH_DENY_EXTRA = [
  '~',
  '~/Library',
  '~/Library/Keychains/login.keychain-db',
  '~/Library/Mail/x',
  '~/Library/Messages/x',
  '~/Library/Photos/x',
  '~/Pictures/Photos Library.photoslibrary',
  '~/Library/Mobile Documents',
  '/System/Applications/Safari.app',
  '~/code/repo/.git/objects',
  '/Library/Apple/x',
  '/private/etc/hosts',
  '/Applications',
  '/Volumes/Backup',
]

describe('checkScanPath', () => {
  it.each(SCAN_ALLOW)('allows %s', (p) => {
    expect(checkScanPath(p, HOME).allowed).toBe(true)
  })
  it.each(SCAN_DENY)('denies %s', (p) => {
    const v = checkScanPath(p, HOME)
    expect(v.allowed).toBe(false)
    expect(v.reason).toBeTruthy()
  })
  it.each(['Downloads', './x', '../x'])('rejects relative %s without using cwd', (p) => {
    const v = checkScanPath(p, HOME)
    expect(v.allowed).toBe(false)
    expect(v.reason).toContain('absolute or ~/')
    expect(resolveUserPath(p)).toBeNull()
  })
  it('normalises .. so it cannot escape an allowed root', () => {
    expect(checkScanPath('~/Downloads/../../other', HOME).allowed).toBe(false)
  })
  it('denies a symlink that points outside the allow list and reports the real path', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pg-')))
    try {
      const link = path.join(dir, 'link')
      fs.symlinkSync('/usr', link)
      const v = checkScanPath(link, '/nonexistent-home-for-test')
      expect(v.allowed).toBe(false)
      expect(v.resolved).toBe(fs.realpathSync('/usr'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('checkTrashPath', () => {
  it.each(TRASH_ALLOW)('allows %s', (p) => {
    expect(checkTrashPath(p, HOME).allowed).toBe(true)
  })
  it.each([...SCAN_DENY, ...TRASH_DENY_EXTRA])('denies %s', (p) => {
    const v = checkTrashPath(p, HOME)
    expect(v.allowed).toBe(false)
    expect(v.reason).toBeTruthy()
  })
  it('denies relative input', () => {
    expect(checkTrashPath('Downloads', HOME).reason).toContain('absolute or ~/')
  })
  it('denies protected paths regardless of letter case', () => {
    expect(checkTrashPath('~/library/keychains/x', HOME).allowed).toBe(false)
  })
})
