import { z } from 'zod'
import { fail, type CallOptions, type Result } from '../lib/types.js'
import type { ToolName } from '../lib/tip.js'
import { platformOk } from '../lib/exec.js'
import { formatBytes } from '../lib/format.js'
import { findAppLeftovers } from './find-app-leftovers.js'
import { findLargeFiles } from './find-large-files.js'
import { listApps } from './list-apps.js'
import { moveToTrash } from './move-to-trash.js'
import { scanFolder } from './scan-folder.js'
import { storageOverview } from './storage-overview.js'

export interface ToolDef {
  name: ToolName
  title: string
  description: string
  inputSchema: z.ZodRawShape
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: (input: any, opts?: CallOptions) => Promise<Result<unknown>>
}

/**
 * Wall-clock budget for one MCP tool call. The MCP SDK client and most hosts give up on a
 * request after 60 s, so every call must end (partial if need be) well before that.
 * The CLI passes no budget and keeps each tool's longer default.
 */
export const MCP_CALL_BUDGET_MS = 45_000

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const
const posInt = z.number().int().positive().optional()

export const TOOL_DEFS: ToolDef[] = [
  {
    name: 'storage_overview',
    title: 'Storage overview',
    description:
      'Read-only. Disk free/used, local Time Machine snapshots and known reclaimable caches on this Mac, each tagged safe or caution.',
    inputSchema: {},
    annotations: readOnly,
    run: (_i, o) => storageOverview(o),
  },
  {
    name: 'scan_folder',
    title: 'Scan folder',
    description:
      'Read-only. Largest subfolders and files under a path (default depth 2, min 50 MB). Use ~/ or absolute paths.',
    inputSchema: { path: z.string(), depth: posInt, min_size_mb: posInt, limit: posInt },
    annotations: readOnly,
    run: (i, o) => scanFolder(i, {}, o),
  },
  {
    name: 'find_large_files',
    title: 'Find large files',
    description:
      'Read-only. Large files under a path with size, modified and last-used dates; optional older_than_days filter.',
    inputSchema: { path: z.string().optional(), min_size_mb: posInt, older_than_days: posInt, limit: posInt },
    annotations: readOnly,
    run: (i, o) => findLargeFiles(i, o),
  },
  {
    name: 'list_apps',
    title: 'List apps',
    description:
      'Read-only. Installed apps in /Applications and ~/Applications with size, bundle id, version and last used.',
    inputSchema: {},
    annotations: readOnly,
    run: (_i, o) => listApps(o),
  },
  {
    name: 'find_app_leftovers',
    title: 'Find app leftovers',
    description:
      'Read-only. Support files, caches, preferences and launch agents left by an app (installed or already deleted). Name-only matches are low confidence; review them.',
    inputSchema: { app: z.string().min(1) },
    annotations: readOnly,
    run: (i, o) => findAppLeftovers(i, o),
  },
  {
    name: 'move_to_trash',
    title: 'Move to Trash',
    description:
      'Moves files to the Trash (recoverable). Requires confirm=true; without it returns a preview. Size, age or folder name never prove something is safe to delete; ask the user first.',
    inputSchema: { paths: z.array(z.string()).min(1).max(50), confirm: z.boolean().optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (i, o) => moveToTrash(i, {}, o),
  },
]

export const FDA_LINE =
  'Some folders were skipped (permission denied). Give your AI client Full Disk Access in System Settings > Privacy & Security to include them.'

export async function runTool(def: ToolDef, input: unknown, opts?: CallOptions): Promise<Result<unknown>> {
  if (!platformOk()) return fail('NOT_MACOS', 'dissectmac-mcp only works on macOS')
  return def.run(input, opts)
}

const SAFE_TEXT_MAX = 300
// C0 controls, DEL, and the Unicode line and paragraph separators.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\x00-\x1f\x7f\u2028\u2029]/g

/**
 * Makes a filesystem-derived string safe for one line of rendered text: every control
 * character, DEL, U+2028 and U+2029 becomes a single space, and anything over 300
 * characters is cut with an ellipsis. structuredContent keeps the raw value.
 */
export function safeText(s: string): string {
  const flat = String(s).replace(UNSAFE_CHARS, ' ')
  const chars = [...flat]
  return chars.length > SAFE_TEXT_MAX ? chars.slice(0, SAFE_TEXT_MAX - 1).join('') + '…' : flat
}

const BYTES_KEY = /_?bytes$/
const scalar = (k: string, v: unknown): string =>
  BYTES_KEY.test(k) && typeof v === 'number' ? `${formatBytes(v)} (${v} B)` : safeText(String(v))

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function label(o: Record<string, unknown>): string {
  const main = o.path ?? o.name ?? o.label ?? o.id
  const size = o.human ?? (typeof o.bytes === 'number' ? `${o.bytes} B` : undefined)
  const extras = Object.entries(o)
    .filter(([k, v]) => !['path', 'name', 'label', 'id', 'human', 'bytes'].includes(k) && v !== null && typeof v !== 'object')
    .map(([k, v]) => `${k}=${scalar(k, v)}`)
  return [
    main !== undefined ? safeText(String(main)) : undefined,
    size !== undefined ? safeText(String(size)) : undefined,
    extras.length ? `(${extras.join(', ')})` : undefined,
  ]
    .filter(Boolean)
    .join('  ')
}

function renderValue(key: string, v: unknown, indent: string, out: string[]): void {
  if (v === null || v === undefined) return
  if (Array.isArray(v)) {
    if (v.length === 0) return
    out.push(`${indent}${key}:`)
    for (const item of v) out.push(`${indent}  - ${isObj(item) ? label(item) : safeText(String(item))}`)
  } else if (isObj(v)) {
    out.push(`${indent}${key}:`)
    for (const [k, x] of Object.entries(v)) renderValue(k, x, indent + '  ', out)
  } else {
    out.push(`${indent}${key}: ${scalar(key, v)}`)
  }
}

export function renderResult(r: Result<unknown>): string {
  const lines: string[] = []
  if (!r.ok) {
    lines.push(`${r.code}: ${safeText(r.message)}`)
    if (r.hint) lines.push(safeText(r.hint))
    const preview = (r as { preview?: { would_move: { path: string; human: string | null }[]; total_bytes: number } }).preview
    if (preview) {
      lines.push('Would move to the Trash:')
      for (const m of preview.would_move) lines.push(`  - ${safeText(m.path)}  ${m.human ?? 'size unknown'}`)
      lines.push(`Total: ${formatBytes(preview.total_bytes)} (${preview.total_bytes} B)`)
    }
    return lines.join('\n')
  }
  if (isObj(r.data)) for (const [k, v] of Object.entries(r.data)) renderValue(k, v, '', lines)
  if (r.partial) lines.push('Results are partial (some probes timed out or failed).')
  if (r.skipped > 0) lines.push(FDA_LINE)
  if (r.tip) lines.push(r.tip)
  return lines.join('\n')
}
