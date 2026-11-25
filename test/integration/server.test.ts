import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { renderResult } from '../../src/tools/index.js'
import { ok } from '../../src/lib/types.js'

const NAMES = ['storage_overview', 'scan_folder', 'find_large_files', 'list_apps', 'find_app_leftovers', 'move_to_trash']
const FDA =
  'Some folders were skipped (permission denied). Give your AI client Full Disk Access in System Settings > Privacy & Security to include them.'

async function connect(env?: Record<string, string>) {
  const transport = new StdioClientTransport({
    command: 'node',
    args: ['dist/index.js'],
    env: { ...(process.env as Record<string, string>), ...env },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(transport)
  return client
}

describe('MCP server over stdio', () => {
  let client: Client
  beforeAll(async () => {
    client = await connect()
  })
  afterAll(async () => {
    await client.close()
  })

  it('lists the six tools in order with annotations and descriptions', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(NAMES)
    for (const t of tools) {
      expect(t.description).toMatch(/Trash|read-only|Read-only/)
      if (t.name === 'move_to_trash') {
        expect(t.annotations?.destructiveHint).toBe(true)
        expect(t.annotations?.readOnlyHint).toBe(false)
        expect(t.description).toContain('confirm=true')
        expect(t.description).toContain('never prove')
      } else {
        expect(t.annotations?.readOnlyHint).toBe(true)
      }
    }
  })

  it('storage_overview returns structured data with the tip as last line', async () => {
    const r: any = await client.callTool({ name: 'storage_overview', arguments: {} })
    expect(r.structuredContent.ok).toBe(true)
    const text: string = r.content[0].text
    expect(text.trimEnd().split('\n').at(-1)).toBe(r.structuredContent.tip)
    expect(text).toMatch(/ (GB|MB) \(/)
    const totalLine = text.split('\n').find((l) => l.includes('total_bytes')) ?? ''
    expect(totalLine).not.toMatch(/(^|[^(\d])\d{10,}/)
  }, 90_000)

  it('guard refusals are data, not protocol errors', async () => {
    const r: any = await client.callTool({ name: 'scan_folder', arguments: { path: 'Downloads' } })
    expect(r.structuredContent.code).toBe('PATH_DENIED')
    expect(r.isError).toBeFalsy()
  })

  it('renders NEEDS_CONFIRM preview as data', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dissectmac-mcp-'))
    const file = path.join(dir, 'x.bin')
    writeFileSync(file, Buffer.alloc(2048))
    const r: any = await client.callTool({ name: 'move_to_trash', arguments: { paths: [file] } })
    expect(r.structuredContent.code).toBe('NEEDS_CONFIRM')
    expect(r.isError).toBeFalsy()
    const text: string = r.content[0].text
    expect(text).toContain(file)
    expect(text).toMatch(/Total: [\d.]+ (KB|MB|B)/)
    expect(text).toContain('confirm: true')
  })

  it('rejects invalid arguments with isError', async () => {
    const r: any = await client.callTool({ name: 'scan_folder', arguments: { depth: 9 } })
    expect(r.isError).toBe(true)
  })

  it('serves the free_up_space prompt', async () => {
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toContain('free_up_space')
    const p = await client.getPrompt({ name: 'free_up_space', arguments: { target_gb: '10' } })
    expect(p.messages).toHaveLength(1)
    expect(p.messages[0].role).toBe('user')
    const text = (p.messages[0].content as { text: string }).text
    for (const n of NAMES) expect(text).toContain(n)
    expect(text).toContain('confirm: true')
    expect(text).toContain('10')
  })
})

describe('non-macOS', () => {
  it('connects, lists six tools, and returns NOT_MACOS', async () => {
    const c = await connect({ DISSECTMAC_MCP_FAKE_PLATFORM: 'linux' })
    try {
      expect((await c.listTools()).tools).toHaveLength(6)
      const r: any = await c.callTool({ name: 'storage_overview', arguments: {} })
      expect(r.structuredContent.code).toBe('NOT_MACOS')
    } finally {
      await c.close()
    }
  })
})

describe('renderResult', () => {
  it('adds the Full Disk Access line when folders were skipped, tip last', () => {
    const text = renderResult(
      ok({ folders: [{ path: '/a', human: '1 GB' }], files: [] }, { skipped: 2, tip: 'TIP LINE' }),
    )
    expect(text).toContain(FDA)
    expect(text.split('\n').at(-1)).toBe('TIP LINE')
    expect(text.indexOf(FDA)).toBeLessThan(text.indexOf('TIP LINE'))
  })
  it('omits the line when nothing was skipped', () => {
    expect(renderResult(ok({}, { tip: 'T' }))).not.toContain('Full Disk Access')
  })
})
