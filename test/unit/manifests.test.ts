import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { TOOL_DEFS } from '../../src/tools/index.js'

const root = path.resolve(import.meta.dirname, '../..')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (f: string): any => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))

const pkg = read('package.json')
const TOOL_NAMES = ['storage_overview', 'scan_folder', 'find_large_files', 'list_apps', 'find_app_leftovers', 'move_to_trash']

describe('manifest.json (MCPB)', () => {
  const m = read('manifest.json')
  it('pins the bundle format and server entry', () => {
    expect(m.manifest_version).toBe('0.3')
    expect(m.server.type).toBe('node')
    expect(m.server.entry_point).toBe('dist/index.js')
    expect(m.server.mcp_config.args[0]).toBe('${__dirname}/dist/index.js')
    expect(m.compatibility.platforms).toEqual(['darwin'])
    expect(m.compatibility.runtimes.node).toBe('>=22.12.0')
  })
  it('lists the six tools and the prompt', () => {
    expect(m.tools.map((t: { name: string }) => t.name)).toEqual(TOOL_NAMES)
    expect(m.prompts[0].name).toBe('free_up_space')
  })
  it('tool descriptions match the server byte for byte', () => {
    for (const def of TOOL_DEFS) {
      expect(m.tools.find((t: { name: string }) => t.name === def.name)?.description).toBe(def.description)
    }
  })
})

describe('server.json (MCP registry)', () => {
  const s = read('server.json')
  it('pins schema, name, description and package', () => {
    expect(s.$schema).toBe('https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json')
    expect(s.name).toBe('io.github.nocodegeeks/dissectmac-mcp')
    expect(s.name).toBe(pkg.mcpName)
    expect(s.description.length).toBeLessThanOrEqual(100)
    expect(s.packages[0]).toEqual({
      registryType: 'npm',
      identifier: 'dissectmac-mcp',
      version: pkg.version,
      transport: { type: 'stdio' },
    })
    expect(s.repository.source).toBe('github')
  })
})

describe('Claude Code plugin', () => {
  const p = read('.claude-plugin/plugin.json')
  const mk = read('.claude-plugin/marketplace.json')
  it('plugin.json runs the npm package', () => {
    expect(p.name).toBe('dissectmac')
    expect(p.mcpServers.dissectmac.command).toBe('npx')
    expect(p.mcpServers.dissectmac.args).toEqual(['-y', 'dissectmac-mcp'])
  })
  it('marketplace.json points at the repo root', () => {
    expect(mk.plugins[0].source).toBe('./')
  })
})

describe('versions', () => {
  it('Node floor matches commander 15 (>= 22.12)', () => {
    expect(pkg.engines.node).toBe('>=22.12')
  })
  it('every version equals package.json', () => {
    expect(read('manifest.json').version).toBe(pkg.version)
    expect(read('server.json').version).toBe(pkg.version)
    expect(read('.claude-plugin/plugin.json').version).toBe(pkg.version)
  })
})
