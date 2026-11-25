import { runCommand, countPermissionDenials } from './exec.js'

export async function runFindLargeFiles(
  root: string,
  minMb: number,
  timeoutMs: number,
): Promise<{ paths: string[]; partial: boolean; skipped: number }> {
  const r = await runCommand(
    '/usr/bin/find',
    [root, '-xdev', '-type', 'f', '-size', `+${minMb}M`, '-print0'],
    { timeoutMs },
  )
  return {
    paths: r.stdout.split('\0').filter((p) => p !== ''),
    partial: r.timedOut,
    skipped: countPermissionDenials(r.stderr),
  }
}
