import { spawn } from 'node:child_process'

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

const KILL_GRACE_MS = 2000

export function runCommand(
  cmd: string,
  args: string[],
  opts: { timeoutMs: number; maxBuffer?: number },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    const max = opts.maxBuffer ?? 64 * 1024 * 1024

    const finish = (exitCode: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(termTimer)
      if (killTimer) clearTimeout(killTimer)
      resolve({ stdout, stderr, exitCode, timedOut })
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      stderr = e instanceof Error ? e.message : String(e)
      resolve({ stdout, stderr, exitCode: null, timedOut: false })
      return
    }

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      if (stdout.length < max) stdout += d
    })
    child.stderr?.on('data', (d: string) => {
      if (stderr.length < max) stderr += d
    })

    const termTimer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
    }, opts.timeoutMs)

    child.on('error', (e) => {
      stderr += e.message
      finish(null)
    })
    child.on('close', (code) => finish(code))
  })
}

export function countPermissionDenials(stderr: string): number {
  return stderr.split('\n').filter((l) => /Permission denied|Operation not permitted/.test(l)).length
}

export function timeoutMs(defaultMs: number): number {
  const n = Number(process.env.DISSECTMAC_MCP_TIMEOUT_MS)
  return Number.isFinite(n) && n > 0 ? n : defaultMs
}

export function platformOk(): boolean {
  return (process.env.DISSECTMAC_MCP_FAKE_PLATFORM ?? process.platform) === 'darwin'
}
