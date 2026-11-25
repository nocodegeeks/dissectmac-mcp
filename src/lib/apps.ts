import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { duTotal } from './du.js'
import { runCommand } from './exec.js'
import { formatBytes } from './format.js'
import { lastUsedDates } from './mdls.js'

export const APPS_TIMEOUT_MS = 90_000
const CONCURRENCY = 4
const SYSTEM_PROTECTED_PATHS = ['/System']

export interface InstalledApp {
  name: string
  path: string
  bundle_id: string | null
  version: string | null
  bytes: number | null
  human: string | null
  last_used: string | null
}

/** Port of the path filter in dissectmac-app/src/main/app-cleaner.ts scanInstalledApps. */
export function filterAppPaths(paths: string[]): string[] {
  return paths.filter((p) => {
    if (SYSTEM_PROTECTED_PATHS.some((sys) => p.startsWith(sys))) return false
    if (p.includes('.app/')) return false // nested bundle
    if (p.includes('/Library/Application Support/') && !p.startsWith('/Applications')) return false
    if (p.includes('/Library/Frameworks/')) return false
    if (p.includes('/node_modules/')) return false
    if (p.includes('/Contents/MacOS/')) return false
    return true
  })
}

async function readdirApps(
  root: string,
  readdir: typeof fsp.readdir,
): Promise<string[]> {
  const out: string[] = []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const full = join(root, e.name)
    if (e.name.endsWith('.app')) {
      out.push(full)
    } else if (e.isDirectory()) {
      try {
        for (const child of await readdir(full, { withFileTypes: true })) {
          if (child.name.endsWith('.app')) out.push(join(full, child.name))
        }
      } catch {
        // unreadable folder: skip
      }
    }
  }
  return out
}

/** Spotlight first; if it returns nothing (disabled or still indexing), list the roots plus one nested level. */
export async function findAppBundles(
  roots: string[],
  timeoutMs: number,
  deps: { mdfind?: typeof runCommand; readdir?: typeof fsp.readdir } = {},
): Promise<string[]> {
  const mdfind = deps.mdfind ?? runCommand
  const readdir = deps.readdir ?? fsp.readdir
  const args = ["kMDItemContentType == 'com.apple.application-bundle'"]
  for (const r of roots) args.push('-onlyin', r)
  const r = await mdfind('/usr/bin/mdfind', args, { timeoutMs })
  const fromSpotlight = filterAppPaths(r.stdout.split('\n').filter((p) => p.trim() !== ''))
  if (fromSpotlight.length > 0) return [...new Set(fromSpotlight)]
  const found: string[] = []
  for (const root of roots) found.push(...(await readdirApps(root, readdir)))
  return [...new Set(filterAppPaths(found))]
}

async function readPlistKey(appPath: string, key: string, timeoutMs: number): Promise<string | null> {
  const r = await runCommand('/usr/bin/defaults', ['read', `${appPath}/Contents/Info`, key], { timeoutMs })
  if (r.timedOut || r.exitCode !== 0) return null
  const v = r.stdout.trim()
  return v === '' ? null : v
}

export async function readBundleInfo(
  appPath: string,
  timeoutMs: number,
): Promise<{ bundle_id: string | null; version: string | null }> {
  const [bundle_id, version] = await Promise.all([
    readPlistKey(appPath, 'CFBundleIdentifier', timeoutMs),
    readPlistKey(appPath, 'CFBundleShortVersionString', timeoutMs),
  ])
  return { bundle_id, version }
}

export async function listInstalledApps(
  home: string,
  timeoutMs: number,
): Promise<{ apps: InstalledApp[]; partial: boolean }> {
  const deadline = Date.now() + timeoutMs
  const left = () => Math.max(0, deadline - Date.now())
  const paths = await findAppBundles(['/Applications', join(home, 'Applications')], left())
  const apps: InstalledApp[] = paths.map((p) => ({
    name: basename(p, '.app'),
    path: p,
    bundle_id: null,
    version: null,
    bytes: null,
    human: null,
    last_used: null,
  }))

  const lastUsedP = lastUsedDates(paths, left())
  let partial = false
  let next = 0
  const worker = async () => {
    while (next < apps.length) {
      const app = apps[next++]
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
        const info = await Promise.race([readBundleInfo(app.path, remaining), cutoff.then(() => null)])
        if (info) {
          app.bundle_id = info.bundle_id
          app.version = info.version
        }
        const bytes = await Promise.race([duTotal(app.path, left()), cutoff])
        if (bytes === null) partial = true
        else {
          app.bytes = bytes
          app.human = formatBytes(bytes)
        }
      } catch {
        partial = true
      } finally {
        clearTimeout(timer)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, apps.length) }, worker))

  const used = await lastUsedP
  if (used.partial) partial = true
  apps.forEach((a, i) => {
    const d = used.dates[i]
    a.last_used = d ? d.toISOString() : null
  })

  apps.sort((a, b) => {
    if (a.bytes === null && b.bytes === null) return a.name.localeCompare(b.name)
    if (a.bytes === null) return 1
    if (b.bytes === null) return -1
    return b.bytes - a.bytes
  })
  return { apps, partial }
}
