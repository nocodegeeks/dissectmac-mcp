import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ExecResult } from '../../src/lib/exec.js'
import { toAppleScriptList, dedupeNested, trashPaths } from '../../src/lib/trash.js'
import { moveToTrash } from '../../src/tools/move-to-trash.js'

// No test in this file talks to the real Finder. Every osascript call goes to a fake
// runner that records argv and simulates the Trash by renaming into a temp folder.

interface Call {
  cmd: string
  args: string[]
}

/** Unescapes the paths out of a `{POSIX file "…" as alias, …}` Finder script. */
function finderPaths(script: string): string[] {
  const out: string[] = []
  const re = /POSIX file "((?:[^"\\]|\\.)*)" as alias/g
  let m: RegExpExecArray | null
  while ((m = re.exec(script))) out.push(m[1].replace(/\\(["\\])/g, '$1'))
  return out
}

function fakeTrash(trashDir: string, opts: { failFinder?: (p: string) => string | null; noop?: boolean } = {}) {
  const calls: Call[] = []
  let n = 0
  const move = (p: string) => fs.renameSync(p, path.join(trashDir, `${n++}-${path.basename(p)}`))
  const run = async (cmd: string, args: string[]): Promise<ExecResult> => {
    calls.push({ cmd, args })
    if (args[0] === '-l') {
      // JXA symlink route: argv after the script are the paths.
      const lines = args.slice(4).map((p) => {
        if (!opts.noop) move(p)
        return 'OK'
      })
      return { stdout: lines.join('\n') + '\n', stderr: '', exitCode: 0, timedOut: false }
    }
    const paths = finderPaths(args[1])
    const errors = paths.map((p) => opts.failFinder?.(p) ?? null)
    const firstErr = errors.find((e) => e !== null)
    if (firstErr) return { stdout: '', stderr: `execution error: ${firstErr}`, exitCode: 1, timedOut: false }
    if (!opts.noop) paths.forEach(move)
    return { stdout: '', stderr: '', exitCode: 0, timedOut: false }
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

describe('toAppleScriptList', () => {
  it('escapes quotes and backslashes, keeps unicode', () => {
    expect(toAppleScriptList(['/Users/t/Downloads/Ünïcode "quoted".mov', '/a/b\\c'])).toBe(
      '{POSIX file "/Users/t/Downloads/Ünïcode \\"quoted\\".mov" as alias, POSIX file "/a/b\\\\c" as alias}',
    )
  })
})

describe('dedupeNested', () => {
  it('drops duplicates and paths whose ancestor is listed', () => {
    expect(dedupeNested(['/x/y', '/x', '/x/y', '/z'])).toEqual(['/x', '/z'])
  })
  it('does not treat a shared name prefix as an ancestor', () => {
    expect(dedupeNested(['/x', '/xy'])).toEqual(['/x', '/xy'])
  })
})

describe('trashPaths', () => {
  it('sends one Finder batch as a single -e argv element', async () => {
    const a = file('a.txt')
    const b = file('b "q".txt')
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths([a, b], 5000, { run })
    expect(r).toEqual({ moved: [a, b], failed: [] })
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('/usr/bin/osascript')
    expect(calls[0].args).toEqual(['-e', `tell application "Finder" to delete ${toAppleScriptList([a, b])}`])
  })

  it('retries singly after a batch error and attributes the failure', async () => {
    const a = file('a.txt')
    const b = file('b.txt')
    const { run, calls } = fakeTrash(trashDir, { failFinder: (p) => (p === b ? 'Finder got an error: locked (-10004)' : null) })
    const r = await trashPaths([a, b], 5000, { run })
    expect(r.moved).toEqual([a])
    expect(r.failed).toHaveLength(1)
    expect(r.failed[0].path).toBe(b)
    expect(r.failed[0].reason).toContain('locked (-10004)')
    expect(calls).toHaveLength(3)
    expect(fs.existsSync(b)).toBe(true)
  })

  it('reports a path that is still there after Finder claimed success', async () => {
    const a = file('a.txt')
    const { run } = fakeTrash(trashDir, { noop: true })
    const r = await trashPaths([a], 5000, { run })
    expect(r.moved).toEqual([])
    expect(r.failed[0].path).toBe(a)
  })

  it('trashes a symlink itself, never its target, and never through a Finder alias', async () => {
    const target = file('thesis/thesis.txt', 'precious')
    const link = path.join(dir, 'shortcut')
    fs.symlinkSync(target, link)
    const { run, calls } = fakeTrash(trashDir)
    const r = await trashPaths([link], 5000, { run })
    expect(r).toEqual({ moved: [link], failed: [] })
    expect(fs.existsSync(target)).toBe(true)
    const argv = calls.flatMap((c) => c.args).join('\n')
    expect(argv).toContain(link)
    expect(argv).not.toContain(target)
    expect(argv).not.toContain('as alias')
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
    expect(finderPaths(calls[0].args[1])).toEqual([folder])
  })
})
