import fs from 'node:fs'
import path from 'node:path'
import { expandHome } from './format.js'

export interface GuardVerdict {
  allowed: boolean
  resolved: string
  reason?: string
}

const RELATIVE_REASON = 'Path must be absolute or ~/ (relative paths are never resolved against the working directory)'

/** Roots that may be scanned, and (minus the exact-match protections) trashed from. */
export const SCAN_ALLOW_ROOTS = (home: string): string[] => [
  home,
  '/Applications',
  '/Users/Shared',
  '/Library/Caches',
  '/Library/Logs',
  '/private/var/folders',
]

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
  `${home}/.ssh`,
  `${home}/.gnupg`,
]

/** Directory names (any depth) that are never trashed. */
const TRASH_DENY_SEGMENT = (s: string): boolean => s === '.git' || s.endsWith('.photoslibrary')

/** Returns an absolute path, or null for relative input (never resolved against cwd). */
export function resolveUserPath(input: string): string | null {
  const expanded = expandHome(input.trim())
  if (!path.isAbsolute(expanded)) return null
  const resolved = path.resolve(expanded)
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function isWithin(p: string, root: string, ci = false): boolean {
  const a = ci ? p.toLowerCase() : p
  const b = ci ? root.toLowerCase() : root
  if (b === '/') return true
  return a === b || a.startsWith(b + '/')
}

function realHome(home: string): string {
  try {
    return fs.realpathSync.native(home)
  } catch {
    return home
  }
}

/** /Volumes/<name>/<something>: external or backup volume contents. */
function volumeDepth(p: string): number {
  if (!p.startsWith('/Volumes/')) return 0
  return p.slice('/Volumes/'.length).split('/').filter(Boolean).length
}

function inAllowList(p: string, home: string): boolean {
  if (volumeDepth(p) >= 1) return true
  return SCAN_ALLOW_ROOTS(home).some((r) => isWithin(p, r))
}

function deny(resolved: string, reason: string): GuardVerdict {
  return { allowed: false, resolved, reason }
}

function prepare(input: string, home: string | undefined): { resolved: string; home: string } | GuardVerdict {
  const resolved = resolveUserPath(input)
  if (resolved === null) return deny(input, RELATIVE_REASON)
  const h = home ?? process.env.HOME
  if (!h) return deny(resolved, 'HOME is not set')
  return { resolved, home: realHome(h) }
}

export function checkScanPath(input: string, home?: string): GuardVerdict {
  const p = prepare(input, home)
  if ('allowed' in p) return p
  if (!inAllowList(p.resolved, p.home)) {
    return deny(p.resolved, 'Path is outside the folders this tool may scan (home, /Applications, /Users/Shared, /Library/Caches, /Library/Logs, /Volumes/<name>)')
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
  const protectedExact = [...SCAN_ALLOW_ROOTS(h), `${h}/Library`]
  const lower = resolved.toLowerCase()
  if (protectedExact.some((r) => lower === r.toLowerCase()) || (resolved.startsWith('/Volumes/') && volumeDepth(resolved) === 1)) {
    return deny(resolved, 'Refusing to trash a top-level protected folder; trash something inside it instead')
  }
  if (TRASH_DENY(h).some((r) => isWithin(resolved, r, true))) {
    return deny(resolved, 'Path is in a protected system or personal-data location')
  }
  if (resolved.split('/').some((s) => TRASH_DENY_SEGMENT(s.toLowerCase()))) {
    return deny(resolved, 'Path is inside a git repository or Photos library')
  }
  return { allowed: true, resolved }
}
