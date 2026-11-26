import { describe, expect, it } from 'vitest'
import { renderResult, safeText } from '../../src/tools/index.js'
import { fail, ok } from '../../src/lib/types.js'

describe('safeText', () => {
  it('replaces control characters, DEL and line separators with a single space each', () => {
    expect(safeText('a\nb\tc')).toBe('a b c')
    expect(safeText('x\r\ny')).toBe('x  y')
    expect(safeText('\x00\x1f\x7f')).toBe('   ')
    expect(safeText('p q r')).toBe('p q r')
  })

  it('leaves ordinary and non-ASCII text alone', () => {
    expect(safeText('/Users/t/Café "x" it\'s.mov')).toBe('/Users/t/Café "x" it\'s.mov')
  })

  it('truncates long strings to 300 characters with an ellipsis', () => {
    const out = safeText('a'.repeat(400))
    expect([...out]).toHaveLength(300)
    expect(out.endsWith('…')).toBe(true)
    expect(safeText('b'.repeat(300))).toBe('b'.repeat(300))
  })
})

describe('renderResult sanitises filesystem strings', () => {
  it('keeps every entry on one line and leaves structured data raw', () => {
    const name = 'Evil\nApp\tName'
    const long = '/Users/t/' + 'x'.repeat(400)
    const r = ok({ apps: [{ name, path: '/Applications/Evil\nApp.app', version: '1\n2' }], files: [long], root: 'r oot' })
    const text = renderResult(r)
    const lines = text.split('\n')
    expect(lines.some((l) => l.includes('Evil App Name'))).toBe(false) // path wins as the label
    expect(lines.some((l) => l.includes('/Applications/Evil App.app') && l.includes('version=1 2'))).toBe(true)
    expect(lines.some((l) => l === 'root: r oot')).toBe(true)
    const fileLine = lines.find((l) => l.includes('/Users/t/xxx'))!
    expect(fileLine.endsWith('…')).toBe(true)
    expect(r.data.apps[0].name).toBe(name)
  })

  it('sanitises error messages and hints', () => {
    const text = renderResult(fail('NOT_FOUND', 'No such folder: /tmp/a\nFAKE: line', 'hint\there'))
    expect(text.split('\n')).toEqual(['NOT_FOUND: No such folder: /tmp/a FAKE: line', 'hint here'])
  })
})
