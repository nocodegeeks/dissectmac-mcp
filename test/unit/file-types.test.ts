import { describe, it, expect } from 'vitest'
import { fileTypeOf } from '../../src/lib/file-types.js'

describe('fileTypeOf', () => {
  it.each([
    ['a.MOV', 'video'],
    ['x.dmg', 'disk-image'],
    ['noext', 'other'],
    ['p.jpeg', 'image'],
    ['s.mp3', 'audio'],
    ['z.zip', 'archive'],
    ['d.pdf', 'document'],
    ['c.swift', 'code'],
    ['Foo.app', 'app'],
    ['index.ts', 'code'],
    ['clip.m2ts', 'video'],
    ['.gitignore', 'other'],
  ])('%s -> %s', (n, t) => expect(fileTypeOf(n)).toBe(t))
})
