import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ExecResult } from '../../src/lib/exec.js'
import { dedupeNested, trashPaths, JXA_TRASH } from '../../src/lib/trash.js'
import { moveToTrash, type MoveToTrashInput } from '../../src/tools/move-to-trash.js'

// No test in this file runs the real osascript. Every call goes to a fake runner that
// records argv and simulates the Trash by renaming into a temp folder.

interface Call {
  cmd: string
  args: string[]
}

/** Fake osascript: argv after `-l JavaScript -e <script>` are the paths; trashes by rename. */
function fakeTrash(trashDir: string, opts: { fail?: (p: string) => string | null; noop?: boolean; exit?: number } = {}) {
  const calls: Call[] = []
  let n = 0
  const run = async (cmd: string, args: string[]): Promise<ExecResult> => {
    calls.push({ cmd, args })
    const lines = args.slice(4).map((p, i) => {
      const err = opts.fail?.(p) ?? null
      if (err) return `ERR\t${i}\t${p}\t${err}`
      if (!opts.noop) fs.renameSync(p, path.join(trashDir, `${n++}-${path.basename(p)}`))
      return `OK\t${i}\t${p}`
    })
    return { stdout: lines.join('\n') + '\n', stderr: '', exitCode: opts.exit ?? 0, timedOut: false }
  }
  return { run, calls }
}

let dir: string
let trashDir: string
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmtrash-')))
  trashDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmfaketrash-')))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(trashDir, { recursive: true, force: true })
})

function file(name: string, body = 'x'): string {
  const p = path.join(dir, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, body)
  return p
}

describe('dedupeNested', () => {
  it('drops duplicates and paths whose ancestor is listed', () => {
    expect(dedupeNested(['/x/y', '/x', '/x/y', '/z'])).toEqual(['/x', '/z'])
  })
  it('does not treat a shared name prefix as an ancestor', () => {
    expect(dedupeNested(['/x', '/xy'])).toEqual(['/x', '/xy'])
  })
})

describe('trashPaths', () => {
  it('sends one osascript per batch with the paths as argv after the JXA script', async () => {
    const a = file('a.txt')
    const b = file('b "q"\\.txt')
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths([a, b], 5000, { run })
    expect(r).toEqual({ moved: [a, b], failed: [] })
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('/usr/bin/osascript')
    expect(calls[0].args).toEqual(['-l', 'JavaScript', '-e', JXA_TRASH, a, b])
    expect(JXA_TRASH).toContain('trashItemAtURL')
    expect(JXA_TRASH).not.toContain('Finder')
  })

  it('passes a path with spaces, quotes and non-ASCII to osascript byte for byte', async () => {
    const p = file('my "odd" it\'s Ünïcødé 日本 file.txt')
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths([p], 5000, { run })
    expect(r).toEqual({ moved: [p], failed: [] })
    expect(calls).toHaveLength(1)
    const sent = calls[0].args.slice(4)
    expect(sent).toHaveLength(1)
    expect(Buffer.from(sent[0], 'utf8').equals(Buffer.from(p, 'utf8'))).toBe(true)
    expect(sent[0]).toContain('"odd"')
    expect(sent[0]).toContain("it's")
  })

  it('splits more than 50 paths into batches of at most 50', async () => {
    const many = Array.from({ length: 51 }, (_, i) => file(`f${i}`))
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths(many, 5000, { run })
    expect(r.moved).toHaveLength(51)
    expect(calls.map((c) => c.args.length - 4)).toEqual([50, 1])
  })

  it('attributes a per-item failure with its message as reason', async () => {
    const a = file('a.txt')
    const b = file('b.txt')
    const { run, calls } = fakeTrash(trashDir, { fail: (p) => (p === b ? 'You don’t have permission' : null) })
    const r = await trashPaths([a, b], 5000, { run })
    expect(r.moved).toEqual([a])
    expect(r.failed).toEqual([{ path: b, reason: 'You don’t have permission' }])
    expect(calls).toHaveLength(1)
    expect(fs.existsSync(b)).toBe(true)
  })

  it('reports a path that is still there after osascript claimed success', async () => {
    const a = file('a.txt')
    const { run } = fakeTrash(trashDir, { noop: true })
    const r = await trashPaths([a], 5000, { run })
    expect(r.moved).toEqual([])
    expect(r.failed[0].path).toBe(a)
  })

  it('trashes a symlink itself, never its target', async () => {
    const target = file('thesis/thesis.txt', 'precious')
    const link = path.join(dir, 'shortcut')
    fs.symlinkSync(target, link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths([link], 5000, { run })
    expect(r).toEqual({ moved: [link], failed: [] })
    expect(fs.existsSync(target)).toBe(true)
    expect(calls[0].args.slice(4)).toEqual([link])
    expect(calls.flatMap((c) => c.args).join('\n')).not.toContain(target)
  })

  it('trashes a dangling symlink as the link', async () => {
    const link = path.join(dir, 'dangling')
    fs.symlinkSync(path.join(dir, 'gone'), link)
    const { run } = fakeTrash(trashDir)
    const r = await trashPaths([link], 5000, { run })
    expect(r.moved).toEqual([link])
  })
})

describe('moveToTrash', () => {
  it('rejects 0 or more than 50 paths before doing anything', async () => {
    const { run, calls } = fakeTrash(trashDir)
    expect((await moveToTrash({ paths: [] }, { run })).ok).toBe(false)
    const many = Array.from({ length: 51 }, (_, i) => file(`f${i}`))
    const r = await moveToTrash({ paths: many, confirm: true }, { run })
    expect(r.ok === false && r.code).toBe('EXEC_FAILED')
    expect(calls).toHaveLength(0)
    expect(many.every((p) => fs.existsSync(p))).toBe(true)
  })

  it('returns NEEDS_CONFIRM with a preview and moves nothing without confirm', async () => {
    const tmpFile = file('big.bin', 'y'.repeat(10_000))
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [tmpFile] }, { run })
    expect(r.ok).toBe(false)
    if (r.ok || r.code !== 'NEEDS_CONFIRM') throw new Error('expected NEEDS_CONFIRM')
    expect(r.preview.would_move[0].path).toBe(tmpFile)
    expect(r.preview.would_move[0].bytes).toBeGreaterThan(0)
    expect(r.preview.total_bytes).toBe(r.preview.would_move[0].bytes)
    expect(r.hint).toBe('Show the user this list and call again with confirm: true')
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(tmpFile)).toBe(true)
  })

  it('aborts the whole call with PATH_DENIED and touches nothing', async () => {
    const valid = file('keep.txt')
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: ['/System/foo', valid, 'relative/x'], confirm: true }, { run })
    expect(r.ok === false && r.code).toBe('PATH_DENIED')
    if (r.ok) return
    expect(r.message).toContain('/System/foo')
    expect(r.message).toContain('relative/x')
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(valid)).toBe(true)
  })

  it('returns NOT_FOUND for a missing path and touches nothing', async () => {
    const valid = file('keep.txt')
    const missing = '~/nonexistent-' + Math.random().toString(36).slice(2)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [valid, missing], confirm: true }, { run })
    expect(r.ok === false && r.code).toBe('NOT_FOUND')
    if (r.ok) return
    expect(r.message).toContain(missing.slice(2))
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(valid)).toBe(true)
  })

  it('denies a symlink whose target is protected even though the link is allowed', async () => {
    const link = path.join(dir, 'to-system')
    fs.symlinkSync('/System/Library', link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [link], confirm: true }, { run })
    expect(r.ok === false && r.code).toBe('PATH_DENIED')
    expect(calls).toHaveLength(0)
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it('moves the symlink, not the file it points at', async () => {
    const target = file('thesis.txt', 'precious')
    const link = path.join(dir, 'shortcut')
    fs.symlinkSync(target, link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [link], confirm: true }, { run })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.moved).toEqual([link])
    expect(fs.existsSync(target)).toBe(true)
    expect(calls.flatMap((c) => c.args).join('\n')).not.toContain(target)
  })

  it('dedupes nested paths and sums reclaimed bytes of what moved', async () => {
    const inner = file('folder/inner.bin', 'z'.repeat(20_000))
    const folder = path.dirname(inner)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [inner, folder, folder], confirm: true }, { run })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.moved).toEqual([folder])
    expect(r.data.failed).toEqual([])
    expect(r.data.reclaimed_bytes).toBeGreaterThanOrEqual(20_000)
    expect(calls).toHaveLength(1)
    expect(calls[0].args.slice(4)).toEqual([folder])
  })

  it('treats only boolean true as confirm', async () => {
    const tmpFile = file('keep.txt')
    const { run, calls } = fakeTrash(trashDir)
    for (const confirm of ['true', 1, 'false', {}]) {
      const r = await moveToTrash({ paths: [tmpFile], confirm } as unknown as MoveToTrashInput, { run })
      expect(r.ok === false && r.code).toBe('NEEDS_CONFIRM')
    }
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(tmpFile)).toBe(true)
  })

  it('refuses a link that sits inside a .git folder even when its target is allowed', async () => {
    const target = file('file.txt')
    const link = path.join(dir, 'repo', '.git', 'lnk')
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(target, link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [link], confirm: true }, { run })
    expect(r.ok === false && r.code).toBe('PATH_DENIED')
    expect(calls).toHaveLength(0)
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it('refuses an allowed link whose target is in the keychain folder', async () => {
    const home = path.join(dir, 'fakehome', 'user')
    const secret = path.join(home, 'Library', 'Keychains', 'x')
    fs.mkdirSync(path.dirname(secret), { recursive: true })
    fs.writeFileSync(secret, 'secret')
    const link = path.join(dir, 'ok', 'lnk')
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(secret, link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await moveToTrash({ paths: [link], confirm: true }, { run, home })
    expect(r.ok === false && r.code).toBe('PATH_DENIED')
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(secret)).toBe(true)
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it('does not call osascript when under 2 s of budget is left', async () => {
    const tmpFile = file('keep.txt')
    const { run, calls } = fakeTrash(trashDir)
    const prev = process.env.DISSECTMAC_MCP_TIMEOUT_MS
    process.env.DISSECTMAC_MCP_TIMEOUT_MS = '1500'
    try {
      const r = await moveToTrash({ paths: [tmpFile], confirm: true }, { run })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.partial).toBe(true)
      expect(r.data.moved).toEqual([])
      expect(r.data.failed).toEqual([{ path: tmpFile, reason: 'time budget exhausted before trashing' }])
      expect(calls).toHaveLength(0)
    } finally {
      if (prev === undefined) delete process.env.DISSECTMAC_MCP_TIMEOUT_MS
      else process.env.DISSECTMAC_MCP_TIMEOUT_MS = prev
    }
  })
})
