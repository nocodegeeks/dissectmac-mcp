import { Command, CommanderError } from 'commander'
import { z } from 'zod'
import { fail, type Result } from './lib/types.js'
import { version } from './server.js'
import { TOOL_DEFS, renderResult, runTool, safeText } from './tools/index.js'

const CAPABILITIES_ENV = {
  DISSECTMAC_MCP_TIMEOUT_MS:
    'Testing knob only. Overrides every tool timeout (milliseconds); a tiny value forces partial or TIMEOUT results.',
}

export function exitCodeFor(r: Result<unknown>): number {
  if (r.ok) return r.partial ? 3 : 0
  return r.code === 'PATH_DENIED' ? 2 : 1
}

type Cell = string | number | null | undefined

/** Fixed-width table; the header row is the first line of output. */
export function formatTable(headers: string[], rows: Cell[][]): string {
  const cells = rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : safeText(String(c)))))
  const widths = headers.map((h, i) => Math.max(h.length, ...cells.map((r) => r[i]?.length ?? 0)))
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd()
  return [line(headers), line(widths.map((w) => '-'.repeat(w))), ...cells.map(line)].join('\n')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tableFor(tool: string, data: any): string | null {
  switch (tool) {
    case 'scan_folder':
      return formatTable(
        ['Size', 'Kind', 'Path'],
        [...data.folders, ...data.files].map((e: { human: string; kind: string; path: string }) => [e.human, e.kind, e.path]),
      )
    case 'find_large_files':
      return formatTable(
        ['Size', 'Modified', 'Last used', 'Path'],
        data.files.map((f: { human: string; modified: string; last_used: string | null; path: string }) => [
          f.human,
          f.modified,
          f.last_used ?? '-',
          f.path,
        ]),
      )
    case 'list_apps':
      return formatTable(
        ['Name', 'Size', 'Version', 'Last used'],
        data.apps.map((a: { name: string; human: string | null; version: string | null; last_used: string | null }) => [
          a.name,
          a.human ?? '?',
          a.version ?? '-',
          a.last_used ?? '-',
        ]),
      )
    default:
      return null
  }
}

function print(toolName: string, result: Result<unknown>, json: boolean): void {
  if (json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    return
  }
  const table = result.ok ? tableFor(toolName, result.data) : null
  if (table === null) {
    process.stdout.write(renderResult(result) + '\n')
    return
  }
  const extra = [
    result.ok && result.partial ? 'Results are partial (some probes timed out or failed).' : '',
    result.ok && result.tip ? result.tip : '',
  ].filter(Boolean)
  process.stdout.write([table, ...extra].join('\n') + '\n')
}

function capabilities() {
  return {
    name: 'dissectmac-mcp',
    version: version(),
    tools: TOOL_DEFS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: z.toJSONSchema(z.object(t.inputSchema)),
    })),
    exit_codes: { 0: 'complete', 3: 'partial', 2: 'path denied', 1: 'error or needs confirm' },
    env: CAPABILITIES_ENV,
  }
}

export async function runCli(argv: string[]): Promise<number> {
  let code = 0
  const program = new Command()
  program
    .name('dissectmac-mcp')
    .description('Find what is eating your Mac disk space. Read-only except trash --confirm.')
    .version(version())
    .option('--json', 'print the raw JSON result')
    .exitOverride()

  const json = () => program.opts().json === true
  const num = (v: string) => Number(v)
  const run = async (name: string, input: unknown) => {
    const def = TOOL_DEFS.find((t) => t.name === name)!
    const parsed = z.object(def.inputSchema).safeParse(input)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      if (json()) {
        process.stdout.write(
          JSON.stringify({ ok: false, code: 'EXEC_FAILED', message: 'invalid input', issues }, null, 2) + '\n',
        )
      } else {
        process.stderr.write(issues.map((i) => `${i.path || 'input'}: ${i.message}`).join('\n') + '\n')
      }
      code = 1
      return
    }
    let result: Result<unknown>
    try {
      result = await runTool(def, input)
    } catch (e) {
      result = fail('EXEC_FAILED', e instanceof Error ? e.message : String(e))
    }
    print(name, result, json())
    code = exitCodeFor(result)
  }

  program.command('overview').description('Disk usage, snapshots and reclaimable caches').action(() => run('storage_overview', {}))
  program
    .command('scan <path>')
    .description('Largest subfolders and files under a path')
    .option('--depth <n>', 'folder depth', num)
    .option('--min <mb>', 'minimum size in MB', num)
    .option('--limit <n>', 'max entries', num)
    .action((p, o) => run('scan_folder', { path: p, depth: o.depth, min_size_mb: o.min, limit: o.limit }))
  program
    .command('large [path]')
    .description('Large files with last-used dates')
    .option('--min <mb>', 'minimum size in MB', num)
    .option('--older <days>', 'only files not used for this many days', num)
    .option('--limit <n>', 'max entries', num)
    .action((p, o) => run('find_large_files', { path: p, min_size_mb: o.min, older_than_days: o.older, limit: o.limit }))
  program.command('apps').description('Installed apps by size').action(() => run('list_apps', {}))
  program.command('leftovers <app>').description('Files left behind by an app').action((app) => run('find_app_leftovers', { app }))
  program
    .command('trash <paths...>')
    .description('Move files to the Trash (recoverable); preview unless --confirm')
    .option('--confirm', 'actually move the files')
    .action((paths, o) => run('move_to_trash', { paths, confirm: o.confirm === true }))
  program
    .command('capabilities')
    .description('Tools, JSON Schemas and exit codes')
    .action(() => {
      const caps = capabilities()
      if (json()) process.stdout.write(JSON.stringify(caps, null, 2) + '\n')
      else {
        const lines = [`${caps.name} ${caps.version}`, '', 'Tools:', ...caps.tools.map((t) => `  ${t.name}: ${t.description}`)]
        lines.push('', 'Exit codes:', ...Object.entries(caps.exit_codes).map(([k, v]) => `  ${k}: ${v}`))
        lines.push('', 'Environment:', ...Object.entries(caps.env).map(([k, v]) => `  ${k}: ${v}`))
        process.stdout.write(lines.join('\n') + '\n')
      }
      code = 0
    })

  try {
    await program.parseAsync(argv)
  } catch (e) {
    if (e instanceof CommanderError) return e.exitCode === 0 ? 0 : 1
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
  return code
}
