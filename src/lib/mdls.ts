import { runCommand } from './exec.js'

const BATCH = 200

function parseDate(s: string): Date | null {
  if (s === '' || s === '(null)') return null
  // "2026-01-02 03:04:05 +0000" -> ISO 8601
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-])(\d{2})(\d{2})$/.exec(s)
  if (!m) return null
  const d = new Date(`${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Parses `mdls -raw` output: values separated by NUL, "(null)" for missing. Pads to `count`. */
export function parseMdlsRaw(buf: Buffer, count: number): (Date | null)[] {
  const parts = buf.toString('utf8').split('\0')
  const out: (Date | null)[] = []
  for (let i = 0; i < count; i++) out.push(parseDate(parts[i] ?? ''))
  return out
}

type Run = typeof runCommand

async function mdlsBatch(run: Run, paths: string[], timeoutMs: number) {
  const r = await run('/usr/bin/mdls', ['-name', 'kMDItemLastUsedDate', '-raw', ...paths], { timeoutMs })
  // A clean run prints one value per path, NUL-separated (real mdls omits the final NUL).
  const parts = r.stdout.split('\0').length
  const clean =
    !r.timedOut && !r.stdout.includes('could not find') && (parts === paths.length || parts === paths.length + 1)
  return { r, clean }
}

/**
 * timeoutMs is one budget for the whole call. After a timeout or once the budget is spent,
 * no more mdls calls are made: the remaining paths get null and partial is true.
 */
export async function lastUsedDates(
  paths: string[],
  timeoutMs: number,
  deps: { run?: Run } = {},
): Promise<{ dates: (Date | null)[]; partial: boolean }> {
  const run = deps.run ?? runCommand
  const deadline = Date.now() + timeoutMs
  const left = () => Math.max(0, deadline - Date.now())
  const dates: (Date | null)[] = []
  let partial = false
  let stopped = false
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH)
    if (stopped || left() <= 0) {
      stopped = true
      partial = true
      dates.push(...batch.map(() => null))
      continue
    }
    const { r, clean } = await mdlsBatch(run, batch, left())
    if (clean) {
      dates.push(...parseMdlsRaw(Buffer.from(r.stdout, 'utf8'), batch.length))
      continue
    }
    if (r.timedOut) {
      stopped = true
      partial = true
      dates.push(...batch.map(() => null))
      continue
    }
    // A vanished path breaks the whole batch: redo it one path at a time.
    for (const p of batch) {
      if (stopped || left() <= 0) {
        stopped = true
        partial = true
        dates.push(null)
        continue
      }
      const one = await mdlsBatch(run, [p], left())
      if (one.r.timedOut) {
        stopped = true
        partial = true
        dates.push(null)
      } else if (one.clean) {
        dates.push(parseMdlsRaw(Buffer.from(one.r.stdout, 'utf8'), 1)[0] ?? null)
      } else {
        dates.push(null) // path no longer exists: genuinely no date
      }
    }
  }
  return { dates, partial }
}
