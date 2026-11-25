import { lstatSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { runCommand, countPermissionDenials } from './exec.js'

export interface DuEntry {
  path: string
  bytes: number
}

/** Parses `du -k` lines ("<kb>\t<path>"). The path is everything after the first tab. */
export function parseDuOutput(text: string): DuEntry[] {
  const entries: DuEntry[] = []
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    const kb = line.slice(0, tab)
    if (!/^\d+$/.test(kb)) continue
    const path = line.slice(tab + 1)
    if (path === '') continue
    entries.push({ path, bytes: Number(kb) * 1024 })
  }
  return entries
}

export async function runDu(
  root: string,
  depth: number,
  timeoutMs: number,
): Promise<{ entries: DuEntry[]; partial: boolean; skipped: number }> {
  const r = await runCommand('/usr/bin/du', ['-k', '-x', '-d', String(depth), root], { timeoutMs })
  // A filename containing a newline can forge extra "<kb>\t<path>" lines; keep only
  // entries that exist on disk and sit at or under the scanned root.
  const base = resolve(root)
  const prefix = base.endsWith(sep) ? base : base + sep
  let dropped = 0
  const entries = parseDuOutput(r.stdout).filter((e) => {
    const p = resolve(e.path)
    let ok = p === base || p.startsWith(prefix)
    if (ok) {
      try {
        lstatSync(e.path)
      } catch {
        ok = false
      }
    }
    if (!ok) dropped++
    return ok
  })
  return {
    entries,
    partial: r.timedOut,
    skipped: countPermissionDenials(r.stderr) + dropped,
  }
}

/** Total size in bytes of a path, or null on failure or timeout. */
export async function duTotal(path: string, timeoutMs: number): Promise<number | null> {
  const r = await runCommand('/usr/bin/du', ['-sk', path], { timeoutMs })
  if (r.timedOut) return null
  const entries = parseDuOutput(r.stdout)
  const last = entries[entries.length - 1]
  return last ? last.bytes : null
}
