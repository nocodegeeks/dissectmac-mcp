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

async function mdlsBatch(paths: string[], timeoutMs: number) {
  const r = await runCommand('/usr/bin/mdls', ['-name', 'kMDItemLastUsedDate', '-raw', ...paths], { timeoutMs })
  // A clean run prints one value per path, NUL-separated (real mdls omits the final NUL).
  const parts = r.stdout.split('\0').length
  const clean =
    !r.timedOut && !r.stdout.includes('could not find') && (parts === paths.length || parts === paths.length + 1)
  return { r, clean }
}

export async function lastUsedDates(
  paths: string[],
  timeoutMs: number,
): Promise<{ dates: (Date | null)[]; partial: boolean }> {
  const dates: (Date | null)[] = []
  let partial = false
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH)
    const { r, clean } = await mdlsBatch(batch, timeoutMs)
    if (clean) {
      dates.push(...parseMdlsRaw(Buffer.from(r.stdout, 'utf8'), batch.length))
      continue
    }
    // A vanished path (or timeout) breaks the whole batch: redo it one path at a time.
    for (const p of batch) {
      const one = await mdlsBatch([p], timeoutMs)
      if (one.r.timedOut) {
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
