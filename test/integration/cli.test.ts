import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCommand } from '../../src/lib/exec.js'

const CLI = path.resolve('dist/index.js')
const cli = (args: string[], env: Record<string, string> = {}) => {
  const saved = { ...process.env }
  Object.assign(process.env, env)
  return runCommand('node', [CLI, ...args], { timeoutMs: 120_000 }).finally(() => {
    for (const k of Object.keys(env)) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })
}

let tmp: string
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmcp-cli-')))
  fs.mkdirSync(path.join(tmp, 'sub'))
  fs.writeFileSync(path.join(tmp, 'sub', 'big.bin'), Buffer.alloc(2 * 1024 * 1024))
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('CLI', () => {
  it('capabilities --json lists six tools with JSON Schema', async () => {
    const r = await cli(['capabilities', '--json'])
    expect(r.exitCode).toBe(0)
    const c = JSON.parse(r.stdout)
    expect(c.name).toBe('dissectmac-mcp')
    expect(c.tools).toHaveLength(6)
    expect(c.tools[1].inputSchema.type).toBe('object')
    expect(c.exit_codes['3']).toBe('partial')
    expect(c.env.DISSECTMAC_MCP_TIMEOUT_MS).toBeTruthy()
  })

  it('scan --json succeeds', async () => {
    const r = await cli(['scan', tmp, '--min', '1', '--json'])
    expect(r.exitCode).toBe(0)
    expect(JSON.parse(r.stdout).ok).toBe(true)
  })

  it('scan prints a table without --json', async () => {
    const r = await cli(['scan', tmp, '--min', '1'])
    expect(r.exitCode).toBe(0)
    expect(r.stdout.split('\n')[0]).toContain('Size')
  })

  it('denied path exits 2', async () => {
    const r = await cli(['scan', 'Downloads', '--json'])
    expect(r.exitCode).toBe(2)
    expect(JSON.parse(r.stdout).code).toBe('PATH_DENIED')
  })

  it('trash without --confirm exits 1 and keeps the file', async () => {
    const f = path.join(tmp, 'keep.txt')
    fs.writeFileSync(f, 'x')
    const r = await cli(['trash', f, '--json'])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stdout).code).toBe('NEEDS_CONFIRM')
    expect(fs.existsSync(f)).toBe(true)
  })

  it('timeout knob yields partial (3) or TIMEOUT (1)', async () => {
    const r = await cli(['scan', tmp, '--json'], { DISSECTMAC_MCP_TIMEOUT_MS: '1' })
    expect([1, 3]).toContain(r.exitCode)
    const j = JSON.parse(r.stdout)
    if (r.exitCode === 3) expect(j.partial).toBe(true)
    else expect(j.code).toBe('TIMEOUT')
  })

  it('apps table header contains Size', async () => {
    // CI runners carry huge /Applications (Xcode); cap the budget so the
    // call returns partial quickly. Exit 0 (complete) or 3 (partial) are both fine.
    const prev = process.env.DISSECTMAC_MCP_TIMEOUT_MS
    process.env.DISSECTMAC_MCP_TIMEOUT_MS = '10000'
    try {
      const r = await cli(['apps'])
      expect([0, 3]).toContain(r.exitCode)
      expect(r.stdout.split('\n')[0]).toContain('Size')
    } finally {
      if (prev === undefined) delete process.env.DISSECTMAC_MCP_TIMEOUT_MS
      else process.env.DISSECTMAC_MCP_TIMEOUT_MS = prev
    }
  })

  it('unknown subcommand exits 1 with stderr', async () => {
    const r = await cli(['bogus'])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toMatch(/unknown command/i)
  })

  it('rejects invalid numeric options with exit 1', async () => {
    const a = await cli(['scan', tmp, '--min', 'abc', '--json'])
    expect(a.exitCode).toBe(1)
    expect(JSON.parse(a.stdout).code).toBe('EXEC_FAILED')
    expect((await cli(['scan', tmp, '--depth', '0', '--json'])).exitCode).toBe(1)
    expect((await cli(['large', tmp, '--limit', '1.5', '--json'])).exitCode).toBe(1)
    expect((await cli(['scan', tmp, '--min', '1', '--json'])).exitCode).toBe(0)
  })
})
