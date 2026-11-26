import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkScanPath, checkTrashPath, resolveUserPath } from '../../src/lib/path-guard.js'

const HOME = '/Users/tester'

const SCAN_ALLOW = [
  '~',
  '~/Downloads',
  '/Applications',
  '/Users/Shared/x',
  '/Library/Caches',
  '/Library/Logs',
  '/Volumes/Backup/Movies',
]
const SCAN_DENY = ['/', '/System', '/usr/local', '/etc', '/Users/other', '/Users/Sharedx', '/Volumes',
  '/Volumes/Macintosh HD/System/Library/nope',
  '/Volumes/Macintosh HD/private/var/root/x']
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
  '/private/var/folders/xx',
  '/Volumes/Macintosh HD/System/Library/nope',
  '/Volumes/Macintosh HD/Users/tester/Library/Keychains/nope',
  '/Volumes/Macintosh HD/private/var/root/x',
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
    expect(resolveUserPath(p, HOME)).toBeNull()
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

describe('checkTrashPath personal-data denies', () => {
  it.each([
    '~/Library/Calendars',
    '~/Library/Calendars/Calendar Cache',
    '~/Library/Application Support/AddressBook',
    '~/Library/Application Support/AddressBook/Sources/x.abcddb',
    '~/Library/Group Containers/group.com.apple.notes',
    '~/Library/Group Containers/group.com.apple.notes/NoteStore.sqlite',
    '~/Library/Safari',
    '~/Library/Safari/History.db',
    '~/Library/CloudStorage',
    '~/Library/CloudStorage/GoogleDrive-me@example.com/My Drive/file.pdf',
    '~/Library/CloudStorage/Dropbox/x',
  ])('denies %s', (p) => {
    const v = checkTrashPath(p, HOME)
    expect(v.allowed).toBe(false)
    expect(v.reason).toBeTruthy()
  })
  it('still allows ~/Library/Caches/com.foo', () => {
    expect(checkTrashPath('~/Library/Caches/com.foo', HOME).allowed).toBe(true)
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

const TMP = os.tmpdir()
const tmpReal = fs.realpathSync(TMP)
const underFolders = tmpReal.startsWith('/private/var/folders/')

describe('hardening', () => {
  it.skipIf(!underFolders)('allows scan inside os.tmpdir() but not trash of the temp roots', () => {
    const f = path.join(TMP, `pg-${process.pid}.txt`)
    fs.writeFileSync(f, 'x')
    try {
      expect(checkScanPath(f, HOME).allowed).toBe(true)
      expect(checkTrashPath(f, HOME).allowed).toBe(true)
    } finally {
      fs.rmSync(f, { force: true })
    }
    expect(checkTrashPath(TMP, HOME).allowed).toBe(false)
    expect(checkTrashPath(path.dirname(tmpReal), HOME).allowed).toBe(false)
    expect(checkScanPath('/private/var/folders/xx', HOME).allowed).toBe(false)
  })
  it('denies everything when home is /', () => {
    expect(checkTrashPath('/Library/Preferences', '/').allowed).toBe(false)
    expect(checkTrashPath('/opt/x', '/').allowed).toBe(false)
    expect(checkScanPath('/Applications', '/').allowed).toBe(false)
  })
  it('keeps a trailing space in the filename', () => {
    const v = checkScanPath('~/Downloads/report ', HOME)
    expect(v.resolved).toBe('/Users/tester/Downloads/report ')
  })
  it('resolves a missing leaf under a symlinked dir to the symlink target', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pg-')))
    try {
      fs.symlinkSync('/usr', path.join(dir, 'link'))
      const v = checkScanPath(path.join(dir, 'link', 'nope', 'x'), '/nonexistent-home-for-test')
      expect(v.resolved).toBe(path.join(fs.realpathSync('/usr'), 'nope', 'x'))
      expect(v.allowed).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  it('expands ~ against the home argument, not process.env.HOME', () => {
    expect(resolveUserPath('~/x', '/Users/fake')).toBe('/Users/fake/x')
  })
})

describe('direct-child protection (directories only)', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pg-home-')))
  fs.mkdirSync(path.join(home, 'Documents'))
  fs.mkdirSync(path.join(home, 'Library', 'Application Support'), { recursive: true })
  fs.writeFileSync(path.join(home, 'big.iso'), 'x')
  fs.writeFileSync(path.join(home, '.zshrc'), 'x')
  afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

  it('denies whole directories directly under home and ~/Library', () => {
    expect(checkTrashPath('~/Documents', home).allowed).toBe(false)
    expect(checkTrashPath('~/Library/Application Support', home).allowed).toBe(false)
  })
  it('allows regular files directly under home', () => {
    expect(checkTrashPath('~/big.iso', home).allowed).toBe(true)
    expect(checkTrashPath('~/.zshrc', home).allowed).toBe(true)
  })
  it('allows contents of those directories', () => {
    expect(checkTrashPath('~/Documents/old.pdf', home).allowed).toBe(true)
    expect(checkTrashPath('~/Library/Application Support/Foo', home).allowed).toBe(true)
  })
})
