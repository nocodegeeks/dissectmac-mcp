import { describe, it, expect } from 'vitest'
import { runCommand, countPermissionDenials, timeoutMs } from '../../src/lib/exec.js'

describe('runCommand', () => {
  it('collects stdout and exit code', async () => {
    const r = await runCommand('/bin/echo', ['hi'], { timeoutMs: 5000 })
    expect(r.stdout.trim()).toBe('hi')
    expect(r.timedOut).toBe(false)
    expect(r.exitCode).toBe(0)
  })

  it('kills a slow child on timeout and still resolves', async () => {
    const t = await runCommand('/bin/sleep', ['5'], { timeoutMs: 200 })
    expect(t.timedOut).toBe(true)
  })

  it('resolves rather than rejects when the command is missing', async () => {
    const r = await runCommand('/nonexistent/binary', [], { timeoutMs: 1000 })
    expect(r.exitCode).toBeNull()
    expect(r.timedOut).toBe(false)
  })
})

describe('countPermissionDenials', () => {
  it('counts denial lines', () => {
    expect(countPermissionDenials('du: /x: Permission denied\ndu: /y: Operation not permitted\nother')).toBe(2)
  })
})

describe('timeoutMs', () => {
  it('honours the env override', () => {
    process.env.DISSECTMAC_MCP_TIMEOUT_MS = '7'
    expect(timeoutMs(1000)).toBe(7)
    delete process.env.DISSECTMAC_MCP_TIMEOUT_MS
    expect(timeoutMs(1000)).toBe(1000)
  })
})
