import fs from 'node:fs/promises'
import path from 'node:path'
import { runDu } from '../lib/du.js'
import { timeoutMs } from '../lib/exec.js'
import { fileTypeOf, type FileType } from '../lib/file-types.js'
import { runFindLargeFiles } from '../lib/find.js'
import { formatBytes } from '../lib/format.js'
import { checkScanPath } from '../lib/path-guard.js'
import { buildTip } from '../lib/tip.js'
import { fail, ok, type CallOptions, type Result } from '../lib/types.js'

export const SCAN_TIMEOUT_MS = 120_000

const MB = 1024 * 1024

export interface ScanFolderInput {
  path: string
  depth?: number
  min_size_mb?: number
  limit?: number
}

export interface ScanEntry {
  path: string
  bytes: number
  human: string
  kind: 'folder' | 'file'
  type?: FileType
}

export interface ScanFolderData {
  root: string
  total_bytes: number
  folders: ScanEntry[]
  files: ScanEntry[]
}

export function toScanEntry(p: string, bytes: number, kind: 'folder' | 'file'): ScanEntry {
  const entry: ScanEntry = { path: p, bytes, human: formatBytes(bytes), kind }
  if (kind === 'file') entry.type = fileTypeOf(path.basename(p))
  return entry
}

/** Resolves a user path through the guard and checks it is an existing directory. */
export async function resolveDirectory(input: string): Promise<{ root: string } | { error: Result<never> }> {
  const verdict = checkScanPath(input)
  if (!verdict.allowed) {
    return { error: fail('PATH_DENIED', verdict.reason ?? 'Path is not allowed', 'Use an absolute path or ~/…') }
  }
  try {
    const st = await fs.stat(verdict.resolved)
    if (!st.isDirectory()) return { error: fail('NOT_FOUND', `Not a directory: ${verdict.resolved}`) }
  } catch {
    return { error: fail('NOT_FOUND', `No such folder: ${verdict.resolved}`) }
  }
  return { root: verdict.resolved }
}

export interface ScanFolderDeps {
  du?: typeof runDu
  find?: typeof runFindLargeFiles
}

export async function scanFolder(
  input: ScanFolderInput,
  deps: ScanFolderDeps = {},
  opts: CallOptions = {},
): Promise<Result<ScanFolderData>> {
  const depth = Math.min(4, Math.max(1, Math.trunc(input.depth ?? 2)))
  const minMb = input.min_size_mb ?? 50
  const limit = input.limit ?? 40

  const resolved = await resolveDirectory(input.path)
  if ('error' in resolved) return resolved.error
  const { root } = resolved

  // du and find walk the same tree side by side, both bounded by one deadline.
  const deadline = Date.now() + timeoutMs(opts.budgetMs ?? SCAN_TIMEOUT_MS)
  const left = () => Math.max(1, deadline - Date.now())
  const [du, found] = await Promise.all([
    (deps.du ?? runDu)(root, depth, left()),
    (deps.find ?? runFindLargeFiles)(root, minMb, left()),
  ])

  const rootEntry = du.entries.find((e) => path.resolve(e.path) === root)
  if (du.partial && du.entries.length === 0) {
    return fail('TIMEOUT', 'The scan timed out before any size was measured', 'Try a smaller folder or a lower depth')
  }

  const minBytes = minMb * MB
  const folders = du.entries
    .filter((e) => path.resolve(e.path) !== root && e.bytes >= minBytes)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit)
    .map((e) => toScanEntry(e.path, e.bytes, 'folder'))

  const sized = await Promise.all(
    found.paths.map(async (p) => {
      try {
        return { p, bytes: (await fs.stat(p)).size }
      } catch {
        return null // vanished between find and stat
      }
    }),
  )
  const files = sized
    .filter((f): f is { p: string; bytes: number } => f !== null)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit)
    .map((f) => toScanEntry(f.p, f.bytes, 'file'))

  // du prints the root line last, so a timeout can leave children but no root: sum the depth-1 children.
  const totalBytes =
    rootEntry?.bytes ??
    du.entries.filter((e) => path.dirname(path.resolve(e.path)) === root).reduce((n, e) => n + e.bytes, 0)

  return ok(
    { root, total_bytes: totalBytes, folders, files },
    { partial: du.partial || found.partial, skipped: du.skipped + found.skipped, tip: buildTip('scan_folder') },
  )
}
