import fs from 'node:fs'
import { runCommand } from './exec.js'

export type Run = typeof runCommand

export interface TrashDeps {
  run?: Run
}

export interface TrashOutcome {
  moved: string[]
  failed: { path: string; reason: string }[]
}

const OSASCRIPT = '/usr/bin/osascript'
const BATCH = 50

/** Escapes a string for use inside an AppleScript string literal: only `\` and `"` need it. */
function asString(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

export function toAppleScriptList(paths: string[]): string {
  return '{' + paths.map((p) => `POSIX file ${asString(p)} as alias`).join(', ') + '}'
}

/** Drops exact duplicates and any path whose ancestor is also listed. Keeps first-seen order. */
export function dedupeNested(paths: string[]): string[] {
  const unique = [...new Set(paths)]
  return unique.filter((p) => !unique.some((q) => q !== p && (q === '/' || p.startsWith(q + '/'))))
}

/**
 * Symlinks go through NSFileManager (JXA), never Finder: `POSIX file "…" as alias`
 * resolves a leaf symlink, so Finder would trash the file the link points at
 * (verified on macOS 26). trashItemAtURL on a file URL moves the link itself.
 * Paths are passed as argv, so no escaping is involved.
 */
const JXA_TRASH = `function run(argv) {
  ObjC.import('Foundation')
  var fm = $.NSFileManager.defaultManager
  var out = []
  for (var i = 0; i < argv.length; i++) {
    var err = $()
    var ok = fm.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[i]), null, err)
    out.push(ok ? 'OK' : 'ERR ' + String(ObjC.unwrap(err.localizedDescription)).replace(/\\n/g, ' '))
  }
  return out.join('\\n')
}`

function exists(p: string): boolean {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

function isSymlink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

function errorText(r: { stderr: string; stdout: string; exitCode: number | null; timedOut: boolean }): string {
  if (r.timedOut) return 'Timed out waiting for Finder (a permission dialog may be open)'
  const text = (r.stderr || r.stdout).trim().replace(/\s+/g, ' ')
  return text || `osascript exited with code ${r.exitCode}`
}

/**
 * Moves paths to the Trash. Whether a path counts as moved is decided by checking
 * that it no longer exists afterwards, not by trusting osascript's exit code.
 * Never deletes anything itself.
 */
export async function trashPaths(paths: string[], timeoutMs: number, deps: TrashDeps = {}): Promise<TrashOutcome> {
  const run = deps.run ?? runCommand
  const deadline = Date.now() + timeoutMs
  const left = () => Math.max(1, deadline - Date.now())
  const reasons = new Map<string, string>()

  const links = paths.filter(isSymlink)
  const plain = paths.filter((p) => !links.includes(p))

  for (let i = 0; i < plain.length; i += BATCH) {
    const batch = plain.slice(i, i + BATCH)
    const script = `tell application "Finder" to delete ${toAppleScriptList(batch)}`
    const r = await run(OSASCRIPT, ['-e', script], { timeoutMs: left() })
    if (r.exitCode === 0 && !r.timedOut) continue
    if (r.timedOut) {
      // A hung Finder usually means a dialog; do not stack more calls behind it.
      batch.forEach((p) => reasons.set(p, errorText(r)))
      continue
    }
    // Retry each still-present path once, alone, to attribute the failure.
    for (const p of batch.filter(exists)) {
      const one = await run(OSASCRIPT, ['-e', `tell application "Finder" to delete ${toAppleScriptList([p])}`], {
        timeoutMs: left(),
      })
      if (one.exitCode !== 0 || one.timedOut) reasons.set(p, errorText(one))
    }
  }

  if (links.length > 0) {
    const r = await run(OSASCRIPT, ['-l', 'JavaScript', '-e', JXA_TRASH, ...links], { timeoutMs: left() })
    const lines = r.stdout.split('\n')
    links.forEach((p, idx) => {
      const line = lines[idx] ?? ''
      if (line.startsWith('ERR ')) reasons.set(p, line.slice(4))
      else if (r.exitCode !== 0 || r.timedOut) reasons.set(p, errorText(r))
    })
  }

  const moved: string[] = []
  const failed: TrashOutcome['failed'] = []
  for (const p of paths) {
    if (!exists(p)) moved.push(p)
    else failed.push({ path: p, reason: reasons.get(p) ?? 'Reported as trashed but the item is still there' })
  }
  return { moved, failed }
}
