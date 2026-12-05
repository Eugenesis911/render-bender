import { randomUUID } from 'node:crypto'
import {
  BUILTIN_PURPOSES,
  cleanZones,
  type Purpose,
  type PurposeAxis,
  type Zone
} from '../shared/purposes'
import type { Db } from './db'
import { t, type MainKey } from './i18n'

// Справочник назначений: цели и площадки. Встроенные засеваются в openDb, свои добавляются
// из комбобокса («Добавить "…"») и редактора площадок.

type PurposeRow = {
  id: string
  axis: PurposeAxis
  label: string
  w: number | null
  h: number | null
  gen_aspect: string | null
  zones: string
  builtin: number
}

const toPurpose = (r: PurposeRow): Purpose => ({
  id: r.id,
  axis: r.axis,
  label: r.label,
  w: r.w,
  h: r.h,
  genAspect: r.gen_aspect,
  zones: cleanZones(JSON.parse(r.zones)),
  builtin: !!r.builtin
})

// Встроенные лежат в базе русским сидом. Перевод — при чтении для интерфейса и промптов: строка или
// подпись зоны, совпадающая с сидом, показывается на языке интерфейса; изменённое пользователем — как есть.
// listPurposes/getPurposes отдают базу без перевода: по label строятся папки выгрузки (bank.exportPath).
const SEEDS = new Map(BUILTIN_PURPOSES.map((p) => [p.id, p]))

const labelKey = (id: string): string => `app.purposes.${id}.label`
const zoneKey = (id: string, i: number): string => `app.purposes.${id}.zones.z${i}`

// Ключа нет (новый сид без перевода) — текст как в базе.
function builtinText(key: string, fallback: string): string {
  const s = t(key as MainKey)
  return s === key ? fallback : s
}

export function localizePurpose(p: Purpose): Purpose {
  const seed = p.builtin ? SEEDS.get(p.id) : undefined
  if (!seed) return p
  return {
    ...p,
    label: p.label === seed.label ? builtinText(labelKey(p.id), p.label) : p.label,
    zones: p.zones.map((zn) => {
      const i = zn.note ? seed.zones.findIndex((s) => s.note === zn.note) : -1
      return i < 0 ? zn : { ...zn, note: builtinText(zoneKey(p.id, i), zn.note) }
    })
  }
}

// Список для интерфейса.
export function listLocalized(db: Db): Purpose[] {
  return listPurposes(db).map(localizePurpose)
}

export function listPurposes(db: Db): Purpose[] {
  return (
    db
      .prepare('SELECT * FROM purposes ORDER BY axis, builtin DESC, sort, created_at, rowid')
      .all() as PurposeRow[]
  ).map(toPurpose)
}

export function getPurposes(db: Db, ids: string[]): Purpose[] {
  const all = listPurposes(db)
  return ids.map((id) => all.find((p) => p.id === id)).filter((p): p is Purpose => !!p)
}

const ASPECT_RE = /^\d+:\d+$/

// Обратно к сиду: интерфейс присылает встроенную площадку в переводе, в базу она ложится русским сидом,
// иначе правка одной зоны на английском записала бы английское название как пользовательское.
function seedLabel(id: string | undefined, label: string): string {
  const seed = id ? SEEDS.get(id) : undefined
  return seed && label === builtinText(labelKey(seed.id), seed.label) ? seed.label : label
}

function seedZones(id: string | undefined, zones: Zone[]): Zone[] {
  const seed = id ? SEEDS.get(id) : undefined
  if (!seed) return zones
  return zones.map((zn) => {
    const i = zn.note
      ? seed.zones.findIndex((s, j) => builtinText(zoneKey(seed.id, j), s.note) === zn.note)
      : -1
    return i < 0 ? zn : { ...zn, note: seed.zones[i].note }
  })
}

export function savePurpose(
  db: Db,
  input: Omit<Purpose, 'id' | 'builtin'> & { id?: string }
): Purpose {
  const typed = input.label.trim()
  if (!typed) throw new Error(t('app.purposeForm.labelEmpty'))
  if (typed.length > 60) throw new Error(t('app.purposeForm.labelTooLong'))
  if (input.axis !== 'goal' && input.axis !== 'placement')
    throw new Error(t('app.purposeForm.badAxis'))
  const label = seedLabel(input.id, typed)
  const placement = input.axis === 'placement'
  const size = (v: number | null): number | null =>
    placement && v !== null && Number.isFinite(v) ? Math.round(v) : null
  const w = size(input.w)
  const h = size(input.h)
  // своя площадка из комбобокса может быть без размера: экспорта и зон у неё тогда нет
  if (placement && (w !== null || h !== null) && !(w && h && w <= 10000 && h <= 10000))
    throw new Error(t('app.purposeForm.badSize'))
  if (placement && input.genAspect && !ASPECT_RE.test(input.genAspect))
    throw new Error(t('app.purposeForm.badAspect'))
  const zones = placement ? JSON.stringify(seedZones(input.id, cleanZones(input.zones))) : '[]'
  const genAspect = placement ? input.genAspect || null : null

  const dup = db
    .prepare('SELECT id FROM purposes WHERE axis = ? AND label = ? COLLATE NOCASE AND id IS NOT ?')
    .get(input.axis, label, input.id ?? null) as { id: string } | undefined
  // встроенная в переводе: «B2B clients» при сиде «Клиенты B2B» — тоже повтор
  const dupLocalized = listPurposes(db).some((p) => {
    if (!p.builtin || p.axis !== input.axis || p.id === input.id) return false
    const shown = localizePurpose(p).label
    return shown !== p.label && shown.toLowerCase() === typed.toLowerCase()
  })
  if (dup || dupLocalized) throw new Error(t('app.purposeForm.duplicate', { label: typed }))

  if (input.id) {
    const { changes } = db
      .prepare(
        'UPDATE purposes SET label = ?, w = ?, h = ?, gen_aspect = ?, zones = ? WHERE id = ?'
      )
      .run(label, w, h, genAspect, zones, input.id)
    if (!changes) throw new Error(t('app.purposeForm.notFound'))
    return localizePurpose(getPurposes(db, [input.id])[0])
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO purposes (id, axis, label, w, h, gen_aspect, zones, builtin, sort, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1000, ?)`
  ).run(id, input.axis, label, w, h, genAspect, zones, Date.now())
  return localizePurpose(getPurposes(db, [id])[0])
}

// Свои значения удаляются (вместе с отметками на записях банка), встроенные — нет.
export function deletePurpose(db: Db, id: string): void {
  db.prepare('DELETE FROM purposes WHERE id = ? AND builtin = 0').run(id)
}

export function resetPurpose(db: Db, id: string): void {
  const seed = BUILTIN_PURPOSES.find((p) => p.id === id)
  if (!seed) return
  db.prepare(
    'UPDATE purposes SET label = ?, w = ?, h = ?, gen_aspect = ?, zones = ? WHERE id = ?'
  ).run(seed.label, seed.w, seed.h, seed.genAspect, JSON.stringify(seed.zones), id)
}

// Назначения доски по умолчанию; несуществующие id отбрасываются.
export function setBoardDefaults(db: Db, boardId: string, ids: string[]): void {
  const known = new Set(listPurposes(db).map((p) => p.id))
  const clean = [...new Set(ids)].filter((id) => known.has(id))
  db.prepare('UPDATE boards SET default_purposes = ? WHERE id = ?').run(
    JSON.stringify(clean),
    boardId
  )
}

export function boardDefaults(db: Db, boardId: string): Purpose[] {
  const row = db.prepare('SELECT default_purposes FROM boards WHERE id = ?').get(boardId) as
    { default_purposes: string } | undefined
  return row ? getPurposes(db, JSON.parse(row.default_purposes) as string[]) : []
}
