import { describe, it, expect } from 'vitest'
import { formatBytes, expandHome } from '../../src/lib/format.js'

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1_288_490_188)).toBe('1.2 GB')
  })
})

describe('expandHome', () => {
  it('expands only a leading ~ or ~/', () => {
    expect(expandHome('~/Downloads')).toBe(`${process.env.HOME}/Downloads`)
    expect(expandHome('~')).toBe(process.env.HOME)
    expect(expandHome('/tmp')).toBe('/tmp')
    expect(expandHome('Downloads')).toBe('Downloads')
    expect(expandHome('~other/x')).toBe('~other/x')
  })
})
