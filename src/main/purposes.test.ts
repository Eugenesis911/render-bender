import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { entries } from '../shared/i18n'
import { BUILTIN_PURPOSES, type Purpose } from '../shared/purposes'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import { app as en } from './locales/en/app'
import { app as ru } from './locales/ru/app'
import { listLocalized, savePurpose } from './purposes'

let dir: string
let db: Db

beforeEach(() => {
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-purposes-'))
  db = openDb(join(dir, 'db.sqlite'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const byId = (id: string): Purpose => listLocalized(db).find((p) => p.id === id)!
const raw = (id: string): { label: string; zones: string } =>
  db.prepare('SELECT label, zones FROM purposes WHERE id = ?').get(id) as {
    label: string
    zones: string
  }

describe('встроенные назначения на языке интерфейса', () => {
  it('встроенная — на языке интерфейса, переименованная пользователем — как есть; база не меняется', () => {
    savePurpose(db, { ...byId('goal-b2c'), label: 'Розница' })
    const before = [raw('ig-45'), raw('goal-b2c')]

    setLang('en')
    expect(byId('ig-45').label).toBe('Instagram post 4:5')
    expect(byId('ig-45').zones.map((z) => z.note)).toEqual([
      'cropped in the profile grid (3:4)',
      'cropped in the profile grid (3:4)'
    ])
    expect(byId('goal-b2b').label).toBe('B2B clients')
    expect(byId('goal-b2c').label).toBe('Розница')

    setLang('ru')
    expect(byId('ig-45').label).toBe('Instagram пост 4:5')
    expect(byId('ig-45').zones[0].note).toBe('срежется в сетке профиля (3:4)')
    expect(byId('goal-b2c').label).toBe('Розница')

    expect([raw('ig-45'), raw('goal-b2c')]).toEqual(before)
  })

  it('правка встроенной на английском: нетронутые название и подписи ложатся в базу русским сидом', () => {
    setLang('en')
    const tiktok = byId('tiktok')
    const saved = savePurpose(db, {
      ...tiktok,
      zones: [
        { ...tiktok.zones[0], h: 20 },
        { ...tiktok.zones[1], note: 'my caption' }
      ]
    })
    expect(saved.label).toBe('TikTok')
    expect(saved.zones.map((z) => z.note)).toEqual(['tabs, LIVE, search', 'my caption'])
    expect(JSON.parse(raw('tiktok').zones).map((z: { note: string }) => z.note)).toEqual([
      'вкладки, LIVE, поиск',
      'my caption'
    ])

    savePurpose(db, { ...byId('ig-45'), w: 1080 })
    expect(raw('ig-45').label).toBe('Instagram пост 4:5')
    setLang('ru')
    expect(byId('ig-45').label).toBe('Instagram пост 4:5')
  })

  it('своё назначение с именем встроенной в переводе — повтор', () => {
    setLang('en')
    expect(() =>
      savePurpose(db, {
        axis: 'goal',
        label: 'b2b clients',
        w: null,
        h: null,
        genAspect: null,
        zones: []
      })
    ).toThrow('already in the list')
  })

  it('словари: русский совпадает с сидом, английский есть у каждой встроенной и различает подписи зон', () => {
    const dict = (d: typeof en.purposes, id: string): Map<string, string> =>
      new Map([...entries((d as Record<string, unknown>)[id])].map(([k, v]) => [k, v as string]))
    for (const seed of BUILTIN_PURPOSES) {
      const ruMap = dict(ru.purposes as typeof en.purposes, seed.id)
      const enMap = dict(en.purposes, seed.id)
      expect(ruMap.get('label'), seed.id).toBe(seed.label)
      expect(enMap.get('label'), seed.id).toBeTruthy()
      seed.zones.forEach((z, i) => {
        expect(ruMap.get(`zones.z${i}`), `${seed.id} z${i}`).toBe(z.note)
        expect(enMap.get(`zones.z${i}`), `${seed.id} z${i}`).toBeTruthy()
      })
      // разные русские подписи — разные английские, иначе правка на английском перепутает зоны
      const pairs = new Set(seed.zones.map((z, i) => `${z.note}→${enMap.get(`zones.z${i}`)}`))
      const enNotes = new Set(seed.zones.map((_, i) => enMap.get(`zones.z${i}`)))
      expect(enNotes.size, seed.id).toBe(new Set(seed.zones.map((z) => z.note)).size)
      expect(pairs.size, seed.id).toBe(enNotes.size)
    }
  })
})
