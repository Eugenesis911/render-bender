import { describe, expect, it } from 'vitest'
import { diffLines, diffStats, type DiffLine } from './diff'

const left = (d: DiffLine[]): string =>
  d
    .filter((l) => l.kind !== 'add')
    .map((l) => l.text)
    .join('\n')
const right = (d: DiffLine[]): string =>
  d
    .filter((l) => l.kind !== 'del')
    .map((l) => l.text)
    .join('\n')

describe('diff версий промпта', () => {
  it('из diff восстанавливаются оба текста, общие строки не трогаются', () => {
    const a = ['{', '  "task": "logo",', '  "style": "flat",', '  "bg": "black"', '}'].join('\n')
    const b = [
      '{',
      '  "task": "logo",',
      '  "style": "flat vector",',
      '  "bg": "black",',
      '  "n": 2',
      '}'
    ].join('\n')
    const d = diffLines(a, b)
    expect(left(d)).toBe(a)
    expect(right(d)).toBe(b)
    expect(d.filter((l) => l.kind === 'same').map((l) => l.text.trim())).toEqual([
      '{',
      '"task": "logo",',
      '}'
    ])
    expect(diffStats(d)).toEqual({ added: 3, removed: 2 })
  })

  it('одинаковые тексты дают только same, пустой текст против непустого — только add', () => {
    expect(diffLines('a\nb', 'a\nb').every((l) => l.kind === 'same')).toBe(true)
    expect(diffLines('', 'x\ny').map((l) => l.kind)).toEqual(['del', 'add', 'add'])
  })
})
