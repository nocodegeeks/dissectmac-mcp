import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface GuardVerdict {
  allowed: boolean
  resolved: string
  reason?: string
}

const RELATIVE_REASON = 'Path must be absolute or ~/ (relative paths are never resolved against the working directory)'
const UNRESOLVABLE_REASON = 'Path could not be resolved safely (permission or symlink error)'

/** The caller's own temp root, /private/var/folders/<xx>/<hash>, or null when tmpdir is elsewhere. */
function userTempRoot(): string | null {
  try {
    const parent = path.dirname(fs.realpathSync.native(os.tmpdir()))
    return parent.startsWith('/private/var/folders/') ? parent : null
  } catch {
    return null
  }
}

/** Roots that may be scanned, and (minus the exact-match protections) trashed from. */
export const SCAN_ALLOW_ROOTS = (home: string): string[] => {
  const tmp = userTempRoot()
  return [home, '/Applications', '/Users/Shared', '/Library/Caches', '/Library/Logs', ...(tmp ? [tmp] : [])]
}

/** Subtrees that may never be trashed. Matched case-insensitively and segment-aware. */
export const TRASH_DENY = (home: string): string[] => [
  '/System',
  '/Library/Apple',
  '/usr',
  '/bin',
  '/sbin',
  '/etc',
  '/private/etc',
  `${home}/Library/Keychains`,
  `${home}/Library/Mail`,
  `${home}/Library/Messages`,
  `${home}/Library/Photos`,
  `${home}/Library/Mobile Documents`,
  `${home}/Library/Calendars`,
  `${home}/Library/Application Support/AddressBook`,
  `${home}/Library/Group Containers/group.com.apple.notes`,
  `${home}/Library/Safari`,
  `${home}/Library/CloudStorage`,
  `${home}/.ssh`,
  `${home}/.gnupg`,
]

/** Directory names (any depth) that are never trashed. */
const TRASH_DENY_SEGMENT = (s: string): boolean => s === '.git' || s.endsWith('.photoslibrary')

/** realpath that tolerates a missing tail: resolves the nearest existing ancestor and re-appends the rest. */
function realpathLoose(p: string): string | null {
  try {
    return fs.realpathSync.native(p)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
    const parent = path.dirname(p)
    if (parent === p) return p
    const real = realpathLoose(parent)
    return real === null ? null : path.join(real, path.basename(p))
  }
}

type Resolution = { resolved: string } | { lexical: string; reason: string }

function resolveDetailed(input: string, home: string | undefined): Resolution {
  const h = home ?? process.env.HOME
  let expanded = input
  if (input === '~' || input.startsWith('~/')) {
    if (!h) return { lexical: input, reason: 'HOME is not set' }
    expanded = h + input.slice(1)
  }
  if (!path.isAbsolute(expanded)) return { lexical: input, reason: RELATIVE_REASON }
  const lexical = path.resolve(expanded)
  const real = realpathLoose(lexical)
  return real === null ? { lexical, reason: UNRESOLVABLE_REASON } : { resolved: real }
}

/** Returns an absolute real path, or null for relative or unresolvable input (never resolved against cwd). */
export function resolveUserPath(input: string, home?: string): string | null {
  const r = resolveDetailed(input, home)
  return 'resolved' in r ? r.resolved : null
}

function isWithin(p: string, root: string, ci = false): boolean {
  const a = ci ? p.toLowerCase() : p
  const b = ci ? root.toLowerCase() : root
  return a === b || a.startsWith(b + '/')
}

function realHome(home: string): string {
  try {
    return fs.realpathSync.native(home)
  } catch {
    return home
  }
}

/** Number of path segments after /Volumes (the volume name counts as 1). */
function volumeDepth(p: string): number {
  if (!p.startsWith('/Volumes/')) return 0
  return p.slice('/Volumes/'.length).split('/').filter(Boolean).length
}

function inAllowList(p: string, home: string): boolean {
  if (volumeDepth(p) >= 1) return true
  return SCAN_ALLOW_ROOTS(home).some((r) => isWithin(p, r))
}

function isDirectory(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory()
  } catch {
    return false
  }
}

function deny(resolved: string, reason: string): GuardVerdict {
  return { allowed: false, resolved, reason }
}

function prepare(input: string, home: string | undefined): { resolved: string; home: string } | GuardVerdict {
  const r = resolveDetailed(input, home)
  if (!('resolved' in r)) return deny(r.lexical, r.reason)
  const h = home ?? process.env.HOME
  if (!h) return deny(r.resolved, 'HOME is not set')
  const rh = realHome(h)
  if (rh.split('/').filter(Boolean).length < 2) {
    return deny(r.resolved, 'Home directory is too broad to trust (/ or a top-level folder)')
  }
  return { resolved: r.resolved, home: rh }
}

export function checkScanPath(input: string, home?: string): GuardVerdict {
  const p = prepare(input, home)
  if ('allowed' in p) return p
  if (!inAllowList(p.resolved, p.home)) {
    return deny(p.resolved, 'Path is outside the folders this tool may scan (home, /Applications, /Users/Shared, /Library/Caches, /Library/Logs, your temp folder, /Volumes/<name>)')
  }
  return { allowed: true, resolved: p.resolved }
}

export function checkTrashPath(input: string, home?: string): GuardVerdict {
  const p = prepare(input, home)
  if ('allowed' in p) return p
  const { resolved, home: h } = p
  if (!inAllowList(resolved, h)) {
    return deny(resolved, 'Path is outside the folders this tool may trash from')
  }
  const lower = resolved.toLowerCase()
  const tmp = userTempRoot()
  const protectedExact = [
    ...SCAN_ALLOW_ROOTS(h),
    `${h}/Library`,
    ...(tmp ? ['T', 'C', '0'].map((d) => `${tmp}/${d}`) : []),
  ]
  const parent = path.dirname(lower)
  const isWholeFolder =
    protectedExact.some((r) => lower === r.toLowerCase()) ||
    ((parent === h.toLowerCase() || parent === `${h}/Library`.toLowerCase()) && isDirectory(resolved)) ||
    volumeDepth(resolved) === 1 // /Volumes/<name> mount point
  if (isWholeFolder) {
    return deny(resolved, 'Refusing to trash a whole top-level folder; trash something inside it instead')
  }
  if (TRASH_DENY(h).some((r) => isWithin(resolved, r, true))) {
    return deny(resolved, 'Path is in a protected system or personal-data location')
  }
  if (resolved.split('/').some((s) => TRASH_DENY_SEGMENT(s.toLowerCase()))) {
    return deny(resolved, 'Path is inside a git repository or Photos library')
  }
  return { allowed: true, resolved }
}
