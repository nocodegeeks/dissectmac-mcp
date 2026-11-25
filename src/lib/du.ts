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
  return {
    entries: parseDuOutput(r.stdout),
    partial: r.timedOut,
    skipped: countPermissionDenials(r.stderr),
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
