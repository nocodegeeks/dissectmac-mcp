import { runCommand } from './exec.js'

export interface DiskUsage {
  mount: string
  total_bytes: number
  used_bytes: number
  free_bytes: number
}

/**
 * Parses `df -k /`: picks the line whose last column is the mount point `/`.
 * On APFS `/` is the sealed system snapshot, so df's Used column counts only the system
 * volume. Used space for the whole container is reported as total minus free instead.
 */
export function parseDf(text: string): DiskUsage {
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 6 || cols[cols.length - 1] !== '/') continue
    const [total, used, free] = [cols[1], cols[2], cols[3]]
    if (![total, used, free].every((c) => /^\d+$/.test(c))) continue
    const total_bytes = Number(total) * 1024
    const free_bytes = Number(free) * 1024
    return { mount: '/', total_bytes, used_bytes: Math.max(0, total_bytes - free_bytes), free_bytes }
  }
  throw new Error('Could not parse df output')
}

export async function diskUsage(timeoutMs: number): Promise<DiskUsage | null> {
  const r = await runCommand('/bin/df', ['-k', '/'], { timeoutMs })
  if (r.timedOut || r.exitCode !== 0) return null
  try {
    return parseDf(r.stdout)
  } catch {
    return null
  }
}

export async function localSnapshotCount(timeoutMs: number): Promise<number | null> {
  const r = await runCommand('/usr/bin/tmutil', ['listlocalsnapshots', '/'], { timeoutMs })
  if (r.timedOut || r.exitCode !== 0) return null
  return r.stdout.split('\n').filter((l) => l.startsWith('com.apple.TimeMachine')).length
}
