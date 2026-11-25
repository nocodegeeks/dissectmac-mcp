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

export async function lastUsedDates(paths: string[], timeoutMs: number): Promise<(Date | null)[]> {
  const out: (Date | null)[] = []
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH)
    const r = await runCommand(
      '/usr/bin/mdls',
      ['-name', 'kMDItemLastUsedDate', '-raw', ...batch],
      { timeoutMs },
    )
    out.push(...parseMdlsRaw(Buffer.from(r.stdout, 'utf8'), batch.length))
  }
  return out
}
