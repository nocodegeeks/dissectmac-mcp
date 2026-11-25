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

/** Drops exact duplicates and any path whose ancestor is also listed. Keeps first-seen order. */
export function dedupeNested(paths: string[]): string[] {
  const unique = [...new Set(paths)]
  return unique.filter((p) => !unique.some((q) => q !== p && (q === '/' || p.startsWith(q + '/'))))
}

/**
 * Trashes each argv item independently with NSFileManager trashItemAtURL (JXA), not Finder:
 * Finder's `POSIX file "…" as alias` follows a leaf symlink and trashes its target, needs an
 * Automation grant, and asks for Touch ID on some paths. trashItemAtURL on a file URL moves
 * the item itself (a symlink stays a symlink). Paths travel as argv, so nothing is escaped.
 * Output: one line per item, `OK\t<index>\t<path>` or `ERR\t<index>\t<path>\t<message>`,
 * with tabs and newlines inside path and message flattened to spaces.
 */
export const JXA_TRASH = `function run(argv) {
  ObjC.import('Foundation')
  var fm = $.NSFileManager.defaultManager
  var flat = function (s) { return String(s).replace(/[\\t\\n\\r]/g, ' ') }
  var out = []
  for (var i = 0; i < argv.length; i++) {
    var err = $()
    var ok = fm.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[i]), null, err)
    out.push(ok ? 'OK\\t' + i + '\\t' + flat(argv[i])
                : 'ERR\\t' + i + '\\t' + flat(argv[i]) + '\\t' + flat(ObjC.unwrap(err.localizedDescription)))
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

function errorText(r: { stderr: string; stdout: string; exitCode: number | null; timedOut: boolean }): string {
  if (r.timedOut) return 'Timed out waiting for osascript'
  const text = r.stderr.trim().replace(/\s+/g, ' ')
  return text || `osascript exited with code ${r.exitCode}`
}

/**
 * Moves paths to the Trash, one osascript per batch of ≤ 50. Whether a path counts as
 * moved is decided by lstat afterwards (path gone), not by osascript's report.
 * Never deletes anything itself.
 */
export async function trashPaths(paths: string[], timeoutMs: number, deps: TrashDeps = {}): Promise<TrashOutcome> {
  const run = deps.run ?? runCommand
  const deadline = Date.now() + timeoutMs
  const reasons = new Map<string, string>()

  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH)
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      batch.forEach((p) => reasons.set(p, 'time budget exhausted before trashing'))
      continue
    }
    const r = await run(OSASCRIPT, ['-l', 'JavaScript', '-e', JXA_TRASH, ...batch], { timeoutMs: remaining })
    for (const line of r.stdout.split('\n')) {
      const [status, idx, , ...msg] = line.split('\t')
      const p = batch[Number(idx)]
      if (status === 'ERR' && p !== undefined) reasons.set(p, msg.join(' ') || 'Could not move to the Trash')
    }
    if (r.exitCode !== 0 || r.timedOut) batch.forEach((p) => reasons.has(p) || reasons.set(p, errorText(r)))
  }

  const moved: string[] = []
  const failed: TrashOutcome['failed'] = []
  for (const p of paths) {
    if (!exists(p)) moved.push(p)
    else failed.push({ path: p, reason: reasons.get(p) ?? 'Reported as trashed but the item is still there' })
  }
  return { moved, failed }
}
