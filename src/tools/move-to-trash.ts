import fs from 'node:fs'
import path from 'node:path'
import { duTotal } from '../lib/du.js'
import { timeoutMs } from '../lib/exec.js'
import { formatBytes } from '../lib/format.js'
import { checkTrashPath } from '../lib/path-guard.js'
import { buildTip } from '../lib/tip.js'
import { dedupeNested, trashPaths, type Run } from '../lib/trash.js'
import { fail, ok, type CallOptions, type Fail, type Result } from '../lib/types.js'

export const TRASH_TIMEOUT_MS = 60_000
const MAX_PATHS = 50
const MIN_TRASH_BUDGET_MS = 2000

export interface MoveToTrashInput {
  paths: string[]
  confirm?: boolean
}

export interface TrashPreview {
  would_move: { path: string; bytes: number | null; human: string | null }[]
  total_bytes: number
}

export interface TrashData {
  moved: string[]
  failed: { path: string; reason: string }[]
  reclaimed_bytes: number
}

export type NeedsConfirm = Fail & { code: 'NEEDS_CONFIRM'; preview: TrashPreview }

export interface MoveToTrashDeps {
  run?: Run
  du?: typeof duTotal
  home?: string
}

function expand(p: string, home: string | undefined): string {
  if (home && (p === '~' || p.startsWith('~/'))) return home + p.slice(1)
  return p
}

function lstat(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p)
  } catch {
    return null
  }
}

function realpath(p: string): string | null {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return null
  }
}

function denied(list: { input: string; reason: string }[]): Fail {
  return fail(
    'PATH_DENIED',
    `Refused, nothing was moved. Not allowed: ${list.map((d) => `${d.input} (${d.reason})`).join('; ')}`,
    'Remove the protected paths and call again',
  )
}

export async function moveToTrash(
  input: MoveToTrashInput,
  deps: MoveToTrashDeps = {},
  opts: CallOptions = {},
): Promise<Result<TrashData> | NeedsConfirm> {
  const paths = input?.paths
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > MAX_PATHS) {
    return fail('EXEC_FAILED', `paths must list 1 to ${MAX_PATHS} items`)
  }
  if (paths.some((p) => typeof p !== 'string' || p.trim() === '')) {
    return fail('EXEC_FAILED', 'Every path must be a non-empty string')
  }
  const home = deps.home ?? process.env.HOME

  // 1. Guard every path first. Any refusal aborts the whole call.
  const verdicts = paths.map((p) => ({ input: p, v: checkTrashPath(p, home) }))
  const refused = verdicts.filter((x) => !x.v.allowed).map((x) => ({ input: x.input, reason: x.v.reason ?? 'denied' }))
  if (refused.length > 0) return denied(refused)

  // 2. Work out what is handed to the Trash. The guard resolves a leaf symlink, so for
  // ~/Downloads/shortcut -> ~/Documents/thesis its verdict is about the thesis. The item
  // trashed must be the link itself: realpath the parent, re-append the name, lstat it.
  // For a symlink the link's own location and its realpath'd target must both pass the
  // guard. A dangling link (lstat ok, realpath fails) is trashed as the link.
  const targets: string[] = []
  const missing: string[] = []
  const linkRefusals: { input: string; reason: string }[] = []
  for (const { input: raw } of verdicts) {
    const lexical = path.resolve(expand(raw, home))
    const parent = realpath(path.dirname(lexical))
    const target = parent === null ? lexical : path.join(parent, path.basename(lexical))
    const st = parent === null ? null : lstat(target)
    if (!st) {
      missing.push(raw)
      continue
    }
    if (st.isSymbolicLink()) {
      // The link's location: probe a name that does not exist beside it, so the guard
      // checks the folder's allow/deny rules without following the link.
      const probe = path.join(parent as string, `.dissectmac-probe-${process.pid}-${Date.now()}-${path.basename(lexical)}`)
      const where = checkTrashPath(probe, home)
      if (!where.allowed) linkRefusals.push({ input: raw, reason: where.reason ?? 'denied' })
      const real = realpath(target)
      if (real !== null) {
        const to = checkTrashPath(real, home)
        if (!to.allowed) linkRefusals.push({ input: raw, reason: `symlink target ${real}: ${to.reason ?? 'denied'}` })
      }
    }
    targets.push(target)
  }
  if (linkRefusals.length > 0) return denied(linkRefusals)
  if (missing.length > 0) {
    return fail('NOT_FOUND', `Nothing was moved. These paths do not exist: ${missing.join(', ')}`)
  }

  // 3. Collapse duplicates and children of listed folders, then size what is left.
  const unique = dedupeNested(targets)
  const deadline = Date.now() + timeoutMs(opts.budgetMs ?? TRASH_TIMEOUT_MS)
  const du = deps.du ?? duTotal
  const sizes = new Map<string, number | null>()
  for (const p of unique) {
    const remaining = deadline - Date.now()
    sizes.set(p, remaining > 0 ? await du(p, remaining) : null)
  }

  // 4. Confirm gate: only the boolean true counts ("true", 1, {} do not).
  if (input.confirm !== true) {
    const would_move = unique.map((p) => {
      const bytes = sizes.get(p) ?? null
      return { path: p, bytes, human: bytes === null ? null : formatBytes(bytes) }
    })
    const total_bytes = would_move.reduce((s, w) => s + (w.bytes ?? 0), 0)
    return {
      ...fail(
        'NEEDS_CONFIRM',
        `${unique.length} item(s), ${formatBytes(total_bytes)} would be moved to the Trash`,
        'Show the user this list and call again with confirm: true',
      ),
      code: 'NEEDS_CONFIRM',
      preview: { would_move, total_bytes },
    }
  }

  // 5. Trash, unless too little budget is left to do it safely.
  const left = deadline - Date.now()
  const out =
    left < MIN_TRASH_BUDGET_MS
      ? { moved: [], failed: unique.map((p) => ({ path: p, reason: 'time budget exhausted before trashing' })) }
      : await trashPaths(unique, left, { run: deps.run })
  const reclaimed_bytes = out.moved.reduce((s, p) => s + (sizes.get(p) ?? 0), 0)
  return ok(
    { moved: out.moved, failed: out.failed, reclaimed_bytes },
    { partial: out.failed.length > 0, tip: buildTip('move_to_trash') },
  )
}
