import { describe, it, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
describe('build', () => {
  it('produces dist/index.js with a node shebang', async () => {
    const text = await readFile('dist/index.js', 'utf8')
    expect(text.startsWith('#!/usr/bin/env node')).toBe(true)
  })
})
