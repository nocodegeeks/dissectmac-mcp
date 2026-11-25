import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { moveToTrash } from '../../src/tools/move-to-trash.js'

// The ONLY test in the suite that drives the real Finder. It uses a file created
// directly in $HOME, which Finder trashes without an approval prompt.
describe.skipIf(!!process.env.CI)('moveToTrash (real Finder)', () => {
  it('moves a file from ~ into ~/.Trash', async (ctx) => {
    const home = fs.realpathSync.native(process.env.HOME as string)
    const name = `dissectmac-mcp-test-${Math.random().toString(36).slice(2)}.txt`
    const file = path.join(home, name)
    fs.writeFileSync(file, 'dissectmac-mcp test file, safe to delete\n')
    const trashed = path.join(home, '.Trash', name)
    try {
      const r = await moveToTrash({ paths: [file], confirm: true })
      if (!r.ok) throw new Error(`${r.code}: ${r.message}`)
      const notAuthorized = r.data.failed.find((f) => /-1743|Not authori[sz]ed/i.test(f.reason))
      if (notAuthorized) {
        ctx.skip() // Automation permission for Finder not granted to this client
        return
      }
      expect(r.data.moved).toEqual([file])
      expect(fs.existsSync(file)).toBe(false)
      expect(fs.existsSync(trashed)).toBe(true)
    } finally {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true })
      try {
        fs.rmSync(trashed, { force: true })
      } catch {
        // ~/.Trash can be closed to this process by macOS privacy controls; the file is a few bytes.
      }
    }
  }, 60_000)
})
