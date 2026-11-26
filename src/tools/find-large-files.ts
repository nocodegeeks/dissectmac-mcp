import fs from 'node:fs'
import path from 'node:path'
import { timeoutMs } from '../lib/exec.js'
import { fileTypeOf, type FileType } from '../lib/file-types.js'
import { runFindLargeFiles } from '../lib/find.js'
import { formatBytes } from '../lib/format.js'
import { lastUsedDates } from '../lib/mdls.js'
import { buildTip } from '../lib/tip.js'
import { fail, ok, type CallOptions, type Result } from '../lib/types.js'
import { resolveDirectory } from './scan-folder.js'

export const FIND_TIMEOUT_MS = 120_000

const DAY_MS = 86_400_000

export interface FindLargeFilesInput {
  path?: string
  min_size_mb?: number
  older_than_days?: number
  limit?: number
}

export interface LargeFile {
  path: string
  bytes: number
  human: string
  modified: string
  last_used: string | null
  type: FileType
}

function realHome(): string | null {
  const h = process.env.HOME
  if (!h) return null
  try {
    return fs.realpathSync.native(h)
  } catch {
    return h
  }
}

export async function findLargeFiles(
  input: FindLargeFilesInput,
  opts: CallOptions = {},
): Promise<Result<{ files: LargeFile[] }>> {
  const minMb = input.min_size_mb ?? 100
  const limit = input.limit ?? 50
  const olderThan = input.older_than_days

  const resolved = await resolveDirectory(input.path ?? '~')
  if ('error' in resolved) return resolved.error
  const { root } = resolved

  // One deadline for find and mdls together: mdls only gets what find left over.
  const deadline = Date.now() + timeoutMs(opts.budgetMs ?? FIND_TIMEOUT_MS)
  const left = () => Math.max(0, deadline - Date.now())
  const found = await runFindLargeFiles(root, minMb, Math.max(1, left()))
  if (found.paths.length === 0 && found.partial) {
    return fail('TIMEOUT', 'The search timed out before any file was found', 'Try a smaller folder or a higher min_size_mb')
  }

  // Scanning the whole home folder skips ~/Library; scanning inside it does not.
  const home = realHome()
  const libraryPrefix = home && root === home ? path.join(home, 'Library') + '/' : null
  const candidates = libraryPrefix ? found.paths.filter((p) => !p.startsWith(libraryPrefix)) : found.paths

  const stats = candidates.flatMap((p) => {
    try {
      const st = fs.statSync(p)
      return [{ p, bytes: st.size, modified: st.mtime }]
    } catch {
      return [] // vanished between find and stat
    }
  })
  stats.sort((a, b) => b.bytes - a.bytes)

  // Without an age filter only the files we return need a last-used date.
  const pool = olderThan === undefined ? stats.slice(0, limit) : stats
  const used = await lastUsedDates(
    pool.map((s) => s.p),
    left(),
  )

  const cutoff = olderThan === undefined ? null : Date.now() - olderThan * DAY_MS
  const files: LargeFile[] = []
  pool.forEach((s, i) => {
    const lastUsed = used.dates[i] ?? null
    if (cutoff !== null && (lastUsed ?? s.modified).getTime() >= cutoff) return
    files.push({
      path: s.p,
      bytes: s.bytes,
      human: formatBytes(s.bytes),
      modified: s.modified.toISOString(),
      last_used: lastUsed ? lastUsed.toISOString() : null,
      type: fileTypeOf(path.basename(s.p)),
    })
  })

  return ok(
    { files: files.slice(0, limit) },
    { partial: found.partial || used.partial, skipped: found.skipped, tip: buildTip('find_large_files') },
  )
}
