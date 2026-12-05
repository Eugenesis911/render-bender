import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as mainEn from '../main/locales/en'
import * as mainRu from '../main/locales/ru'
import * as uiEn from '../renderer/src/i18n/en'
import * as uiRu from '../renderer/src/i18n/ru'
import { createT, entries, type Entry, type Lang } from './i18n'

// Словари проверяются по содержимому: TypeScript уже гарантирует, что ключи совпадают, но не видит
// подстановок {name} и форм множественного числа.

const placeholders = (e: Entry): string[] => {
  const texts = typeof e === 'string' ? [e] : Object.values(e).filter(Boolean)
  return [...new Set(texts.flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort()
}

const pairs: [string, unknown, unknown][] = [
  ['интерфейс', uiEn, uiRu],
  ['main', mainEn, mainRu]
]

describe.each(pairs)('словари: %s', (_name, en, ru) => {
  const enMap = new Map(entries(en))
  const ruMap = new Map(entries(ru))

  it('у перевода те же подстановки, что в английском', () => {
    const broken = [...enMap].filter(
      ([k, v]) => ruMap.has(k) && placeholders(v).join() !== placeholders(ruMap.get(k)!).join()
    )
    expect(broken.map(([k]) => k)).toEqual([])
  })

  it('в русском у множественного числа все четыре формы', () => {
    const missing = [...ruMap]
      .filter(([, v]) => typeof v !== 'string')
      .filter(([, v]) => {
        const p = v as Exclude<Entry, string>
        return !(p.one && p.few && p.many && p.other)
      })
    expect(missing.map(([k]) => k)).toEqual([])
  })

  it('пустых строк нет', () => {
    const empty = [...enMap, ...ruMap].filter(([, v]) => typeof v === 'string' && !v.trim())
    expect(empty.map(([k]) => k)).toEqual([])
  })
})

describe('t', () => {
  const dicts = {
    en: { n: { one: '{count} image', other: '{count} images' }, hi: 'Hi, {name}' },
    ru: {
      n: {
        one: '{count} картинка',
        few: '{count} картинки',
        many: '{count} картинок',
        other: '{count} картинки'
      },
      hi: 'Привет, {name}'
    }
  }
  let lang: Lang = 'ru'
  const t = createT(dicts, () => lang)

  it('русские формы по числу', () => {
    expect([1, 2, 5, 11, 21, 22, 25, 1.5].map((count) => t('n', { count }))).toEqual([
      '1 картинка',
      '2 картинки',
      '5 картинок',
      '11 картинок',
      '21 картинка',
      '22 картинки',
      '25 картинок',
      '1.5 картинки'
    ])
  })

  it('английские формы и подстановки', () => {
    lang = 'en'
    expect([t('n', { count: 1 }), t('n', { count: 0 }), t('hi', { name: 'Ann' })]).toEqual([
      '1 image',
      '0 images',
      'Hi, Ann'
    ])
  })
})

// Строки интерфейса — только в словарях. Кириллица в коде рендерера вне комментариев — забытый перевод.
describe('интерфейс без захардкоженных строк', () => {
  const root = join(__dirname, '../renderer/src')
  const skip = [join(root, 'i18n')]
  const files: string[] = []
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      if (skip.includes(p)) continue
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)) files.push(p)
    }
  }
  walk(root)

  // комментарии вырезаются грубо: //… до конца строки (кроме :// в адресах), /* … */ и {/* … */}
  const strip = (src: string): string =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      .replace(/(^|[^:])\/\/.*$/gm, '$1')

  it('кириллица только в комментариях', () => {
    const found: string[] = []
    for (const f of files) {
      strip(readFileSync(f, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (/[А-Яа-яЁё]/.test(line)) found.push(`${relative(root, f)}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(found).toEqual([])
  })
})
