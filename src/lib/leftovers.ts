import { existsSync, promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { listInstalledApps, type InstalledApp } from './apps.js'
import { duTotal } from './du.js'
import { runCommand, timeoutMs } from './exec.js'
import { formatBytes } from './format.js'
import { checkTrashPath } from './path-guard.js'
import { buildTip } from './tip.js'
import { fail, ok, type Result } from './types.js'

export const LEFTOVERS_TIMEOUT_MS = 60_000
const CONCURRENCY = 4

export type LeftoverCategory =
  | 'Application Support'
  | 'Caches'
  | 'Preferences'
  | 'Containers'
  | 'Group Containers'
  | 'Saved Application State'
  | 'Logs'
  | 'LaunchAgents'
  | 'HTTPStorages'
  | 'Cookies'
  | 'WebKit'
  | 'Other'

export interface Leftover {
  path: string
  bytes: number | null
  human: string | null
  category: LeftoverCategory
  match: 'bundle_id' | 'name'
  confidence: 'high' | 'low'
}

export interface LeftoversData {
  app: string
  bundle_id: string | null
  installed_at: string | null
  leftovers: Leftover[]
  total_bytes: number
}

const CATEGORIES: LeftoverCategory[] = [
  'Application Support',
  'Caches',
  'Preferences',
  'Containers',
  'Group Containers',
  'Saved Application State',
  'Logs',
  'LaunchAgents',
  'HTTPStorages',
  'Cookies',
  'WebKit',
]

export function categorize(p: string, home: string): LeftoverCategory {
  for (const lib of [`${home}/Library/`, '/Library/']) {
    if (!p.startsWith(lib)) continue
    const seg = p.slice(lib.length).split('/')[0]
    if (lib === '/Library/') return seg === 'LaunchAgents' ? 'LaunchAgents' : 'Other'
    return (CATEGORIES as string[]).includes(seg) ? (seg as LeftoverCategory) : 'Other'
  }
  return 'Other'
}

export function isValidBundleId(s: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s) && !s.includes('..')
}

export function parseAppInput(input: string): { kind: 'bundle_id' | 'name'; value: string } {
  const s = input.trim()
  const isApp = /\.app$/i.test(s)
  if (!isApp && s.includes('.') && isValidBundleId(s)) return { kind: 'bundle_id', value: s }
  return { kind: 'name', value: isApp ? s.slice(0, -4) : s }
}

/** Port of findFilesByHeuristics in dissectmac-app/src/main/app-cleaner.ts (strategies A, B, C). */
export async function heuristicCandidates(
  appName: string,
  bundleId: string | null,
  home: string,
  readdir: typeof fsp.readdir = fsp.readdir,
): Promise<string[]> {
  const dirs = [
    ...['Application Support', 'Caches', 'Preferences', 'Saved Application State', 'Logs', 'Containers', 'Group Containers', 'WebKit'].map(
      (d) => join(home, 'Library', d),
    ),
    join(home, 'Library/LaunchAgents'),
    '/Library/LaunchAgents',
    join(home, 'Library/HTTPStorages'),
    join(home, 'Library/Cookies'),
  ]
  const lowerName = appName.toLowerCase()
  const lowerBundle = (bundleId ?? '').toLowerCase()
  if (lowerName === '' && !bundleId) return []
  const nameParts = appName.split(' ').filter((p) => p.length > 2)

  let vendor: string | null = null
  let product: string | null = null
  if (bundleId) {
    const filtered = bundleId
      .toLowerCase()
      .split('.')
      .filter((p) => !['com', 'org', 'net', 'io', 'app', 'uk', 'co'].includes(p))
    if (filtered.length >= 2) {
      vendor = filtered[0]
      product = filtered[1]
    }
  }

  const list = async (d: string): Promise<string[]> => {
    try {
      return (await readdir(d)) as string[]
    } catch {
      return []
    }
  }

  const found = new Set<string>()
  for (const dir of dirs) {
    for (const item of await list(dir)) {
      const itemLower = item.toLowerCase()
      const itemPath = join(dir, item)
      // A (plus delimited bundle-id forms, which the source's name-only match misses, e.g. com.google.Chrome.plist)
      const bundleHit =
        lowerBundle !== '' &&
        (itemLower === lowerBundle ||
          ['.plist', '.savedstate', '.binarycookies'].some((x) => itemLower === lowerBundle + x) ||
          itemLower.startsWith('group.' + lowerBundle))
      if ((lowerName.length >= 3 && itemLower.includes(lowerName)) || bundleHit) {
        found.add(itemPath)
        continue
      }
      if (nameParts.length > 1 && itemLower === nameParts[0].toLowerCase()) {
        for (const sub of await list(itemPath)) {
          if (sub.toLowerCase().includes(nameParts[1].toLowerCase())) found.add(join(itemPath, sub))
        }
      }
      if (vendor && product && itemLower === vendor) {
        for (const sub of await list(itemPath)) {
          if (sub.toLowerCase().includes(product)) found.add(join(itemPath, sub))
        }
      }
    }
  }
  return [...found]
}

export async function bundleIdCandidates(
  bundleId: string,
  timeout: number,
  home: string = process.env.HOME || '',
  run: typeof runCommand = runCommand,
): Promise<string[]> {
  if (!isValidBundleId(bundleId)) return []
  const out = new Set<string>()
  const r = await run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == '${bundleId}'`], { timeoutMs: timeout })
  for (const line of r.stdout.split('\n')) if (line.trim() !== '') out.add(line)
  const lib = join(home, 'Library')
  for (const rel of [
    `Preferences/${bundleId}.plist`,
    `Caches/${bundleId}`,
    `Containers/${bundleId}`,
    `Saved Application State/${bundleId}.savedState`,
    `HTTPStorages/${bundleId}`,
    `Cookies/${bundleId}.binarycookies`,
  ]) {
    const p = join(lib, rel)
    if (p.startsWith(lib + '/') && existsSync(p)) out.add(p)
  }
  return [...out]
}

export interface LeftoverDeps {
  home?: () => string
  listApps?: (home: string, timeoutMs: number) => Promise<{ apps: InstalledApp[]; partial: boolean }>
  bundleIdCandidates?: (bundleId: string, timeoutMs: number, home?: string) => Promise<string[]>
  heuristicCandidates?: typeof heuristicCandidates
  du?: (path: string, timeoutMs: number) => Promise<number | null>
}

const stripApp = (s: string) => s.replace(/\.app$/i, '').toLowerCase()

export async function findAppLeftovers(
  input: { app: string },
  deps: LeftoverDeps = {},
  budgetMs: number = timeoutMs(LEFTOVERS_TIMEOUT_MS),
): Promise<Result<LeftoversData>> {
  const raw = (input.app ?? '').trim()
  if (raw === '') return fail('NOT_FOUND', 'No app name or bundle id given', 'Pass an app name like "Spotify" or a bundle id like "com.spotify.client"')
  const home = (deps.home ?? (() => process.env.HOME || ''))()
  const deadline = Date.now() + budgetMs
  const left = () => Math.max(0, deadline - Date.now())

  const parsed = parseAppInput(raw)
  const { apps, partial: appsPartial } = await (deps.listApps ?? listInstalledApps)(home, left())
  const installed =
    parsed.kind === 'name'
      ? apps.find((a) => stripApp(a.name) === stripApp(parsed.value))
      : apps.find((a) => a.bundle_id?.toLowerCase() === parsed.value.toLowerCase())
  const bundleId = installed?.bundle_id ?? (parsed.kind === 'bundle_id' ? parsed.value : null)
  const appName = installed?.name ?? (parsed.kind === 'name' ? parsed.value : '')

  const byBundle = bundleId ? await (deps.bundleIdCandidates ?? bundleIdCandidates)(bundleId, left(), home) : []
  const byName = await (deps.heuristicCandidates ?? heuristicCandidates)(appName, bundleId, home)

  const matches = new Map<string, 'bundle_id' | 'name'>()
  for (const p of byName) matches.set(p, 'name')
  for (const p of byBundle) matches.set(p, 'bundle_id')

  const entries: Leftover[] = []
  for (const [p, match] of matches) {
    if (p === installed?.path || p.endsWith('.app')) continue
    const verdict = checkTrashPath(p, home)
    if (!verdict.allowed) continue
    entries.push({
      path: p,
      bytes: null,
      human: null,
      category: categorize(p, home),
      match,
      confidence: match === 'bundle_id' ? 'high' : 'low',
    })
  }

  const du = deps.du ?? duTotal
  let partial = appsPartial
  let next = 0
  const worker = async () => {
    while (next < entries.length) {
      const e = entries[next++]
      const remaining = left()
      if (remaining <= 0) {
        partial = true
        continue
      }
      let timer: NodeJS.Timeout | undefined
      const cutoff = new Promise<null>((r) => {
        timer = setTimeout(() => r(null), remaining)
      })
      try {
        const bytes = await Promise.race([du(e.path, remaining), cutoff])
        if (bytes === null) partial = true
        else {
          e.bytes = bytes
          e.human = formatBytes(bytes)
        }
      } catch {
        partial = true
      } finally {
        clearTimeout(timer)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker))

  entries.sort((a, b) => {
    if (a.bytes === null && b.bytes === null) return basename(a.path).localeCompare(basename(b.path))
    if (a.bytes === null) return 1
    if (b.bytes === null) return -1
    return b.bytes - a.bytes
  })
  const total = entries.reduce((s, e) => s + (e.bytes ?? 0), 0)
  return ok(
    {
      app: installed?.name ?? appName,
      bundle_id: bundleId,
      installed_at: installed?.path ?? null,
      leftovers: entries,
      total_bytes: total,
    },
    { partial, tip: buildTip('find_app_leftovers', { app: appName, bundle_id: bundleId }) },
  )
}
