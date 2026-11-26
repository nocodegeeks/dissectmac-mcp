import { describe, expect, it } from 'vitest'
import { exitCodeFor } from '../../src/cli.js'
import { fail, ok } from '../../src/lib/types.js'

describe('exitCodeFor', () => {
  it('maps results to exit codes', () => {
    expect(exitCodeFor(ok({}))).toBe(0)
    expect(exitCodeFor(ok({}, { partial: true }))).toBe(3)
    expect(exitCodeFor(fail('PATH_DENIED', 'no'))).toBe(2)
    expect(exitCodeFor(fail('NEEDS_CONFIRM', 'preview'))).toBe(1)
    expect(exitCodeFor(fail('TIMEOUT', 'slow'))).toBe(1)
  })
})
