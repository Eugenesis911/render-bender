import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { folderName, safeFileName } from '../shared/naming'
import type {
  BankEntry,
  PackAddInput,
  PackCreateInput,
  PackPatch,
  PackResult,
  Scope,
  WorkPack
} from '../shared/types'
import { getAsset } from './assets'
import { addToBank, exportEntry, getEntry, packDir, setPurposes, type ExportDeps } from './bank'
import { tx, type Db } from './db'
import { t } from './i18n'
import { listPurposes } from './purposes'

// Подборка «В работе»: именованная группа записей со своим назначением и своей папкой
// <папка экспорта>/<проект>/<подборка>/ — там оригиналы картинок и подпапки площадок с кропами.
// Запись состоит максимум в одной подборке; запись, добавленная в подборку, уходит «в работу».

type PackRow = {
  id: string
  project_id: string | null
  project_name: string
  name: string
  note: string | null
  folder: string
  purposes: string
  created_at: number
  updated_at: number
  project_color: string | null
  live_project: string | null
}

const PACK_SELECT = `
  SELECT k.*, p.color AS project_color, p.name AS live_project
  FROM work_packs k LEFT JOIN projects p ON p.id = k.project_id`

function hydrate(db: Db, rows: PackRow[], exportDir: string): WorkPack[] {
  if (!rows.length) return []
  const members = db
    .prepare(
      `SELECT pack_id, asset_id FROM bank_entries
       WHERE pack_id IN (SELECT value FROM json_each(?))
       ORDER BY taken_to_work_at, rowid`
    )
    .all(JSON.stringify(rows.map((r) => r.id))) as { pack_id: string; asset_id: string }[]
  const known = new Set(listPurposes(db).map((p) => p.id))
  return rows.map((r) => {
    const own = members.filter((m) => m.pack_id === r.id)
    return {
      id: r.id,
      name: r.name,
      note: r.note,
      projectId: r.project_id,
      projectName: r.live_project ?? r.project_name,
      projectColor: r.project_color,
      folder: r.folder,
      dir: packDir(exportDir, { projectName: r.project_name, folder: r.folder }),
      // удалённые из справочника назначения отбрасываются при чтении
      purposeIds: (JSON.parse(r.purposes) as string[]).filter((id) => known.has(id)),
      count: own.length,
      covers: own.slice(0, 4).map((m) => m.asset_id),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  })
}

export function getPack(db: Db, id: string, exportDir: string): WorkPack | null {
  const row = db.prepare(`${PACK_SELECT} WHERE k.id = ?`).get(id) as PackRow | undefined
  return row ? hydrate(db, [row], exportDir)[0] : null
}

// На доске — подборки, где есть её картинки; в проекте — подборки проекта; в «Общем» — все.
export function listPacks(db: Db, scope: Scope, exportDir: string): WorkPack[] {
  let where = '1'
  const args: string[] = []
  if (scope.level === 'project') {
    where = 'k.project_id = ?'
    args.push(scope.id ?? '')
  } else if (scope.level === 'board') {
    where = 'EXISTS (SELECT 1 FROM bank_entries e WHERE e.pack_id = k.id AND e.board_id = ?)'
    args.push(scope.id ?? '')
  }
  const rows = db
    .prepare(`${PACK_SELECT} WHERE ${where} ORDER BY k.updated_at DESC, k.rowid DESC`)
    .all(...args) as PackRow[]
  return hydrate(db, rows, exportDir)
}

function cleanName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error(t('app.packs.nameEmpty'))
  if (n.length > 80) throw new Error(t('app.packs.nameTooLong'))
  return n
}

const cleanNote = (v: string | null | undefined): string | null => v?.trim() || null

// Несуществующие назначения отбрасываются; порядок и повторы приводятся к одному виду.
function knownPurposeIds(db: Db, ids: string[]): string[] {
  const known = new Set(listPurposes(db).map((p) => p.id))
  return [...new Set(ids)].filter((id) => known.has(id))
}

// Имя папки в пределах проекта; без учёта регистра, как в Windows.
function uniqueFolder(db: Db, projectName: string, name: string): string {
  const base = folderName(name) || 'Подборка'
  const taken = db.prepare(
    'SELECT 1 FROM work_packs WHERE project_name = ? AND folder = ? COLLATE NOCASE'
  )
  for (let i = 1; ; i++) {
    const folder = i === 1 ? base : `${base} (${i})`
    if (!taken.get(projectName, folder)) return folder
  }
}

// Выбранное: генерации ленты становятся записями банка (повторно — той же записью).
function resolveEntries(
  db: Db,
  input: { generationIds: string[]; entryIds: string[] },
  now: number
): BankEntry[] {
  const out = new Map<string, BankEntry>()
  for (const id of input.generationIds) {
    const e = addToBank(db, id, now)
    out.set(e.id, e)
  }
  for (const id of input.entryIds) {
    const e = getEntry(db, id)
    if (!e) throw new Error(t('app.packs.entryMissing'))
    out.set(e.id, e)
  }
  return [...out.values()]
}

// Записи — в работу и в подборку. Свои назначения записи заменяются назначением подборки,
// но только если оно задано: подборка без назначения оставляет записи как есть.
function attach(
  db: Db,
  packId: string,
  entries: BankEntry[],
  purposeIds: string[],
  now: number
): void {
  const update = db.prepare(
    `UPDATE bank_entries SET status = 'work', taken_to_work_at = COALESCE(taken_to_work_at, ?),
       pack_id = ?, updated_at = ? WHERE id = ?`
  )
  for (const e of entries) {
    update.run(now, packId, now, e.id)
    if (purposeIds.length) setPurposes(db, e.id, purposeIds)
  }
}

export function createPack(
  db: Db,
  input: PackCreateInput,
  deps: ExportDeps,
  now = Date.now()
): PackResult {
  const name = cleanName(input.name)
  const purposeIds = knownPurposeIds(db, input.purposeIds)
  const id = tx(db, () => {
    const entries = resolveEntries(db, input, now)
    if (!entries.length) throw new Error(t('app.packs.needImage'))
    // подборка из одного проекта привязана к нему, из разных — ни к какому
    const single =
      entries.every((e) => e.projectId === entries[0].projectId) && entries[0].projectId !== null
    const projectName = single ? entries[0].projectName : ''
    const packId = randomUUID()
    db.prepare(
      `INSERT INTO work_packs (id, project_id, project_name, name, note, folder, purposes,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      packId,
      single ? entries[0].projectId : null,
      projectName,
      name,
      cleanNote(input.note),
      uniqueFolder(db, projectName, name),
      JSON.stringify(purposeIds),
      now,
      now
    )
    attach(db, packId, entries, purposeIds, now)
    return packId
  })
  return exportPack(db, id, deps)
}

export function addToPack(
  db: Db,
  input: PackAddInput,
  deps: ExportDeps,
  now = Date.now()
): PackResult {
  tx(db, () => {
    const pack = getPack(db, input.packId, deps.exportDir)
    if (!pack) throw new Error(t('app.packs.notFound'))
    const entries = resolveEntries(db, input, now)
    if (!entries.length) throw new Error(t('app.packs.noneSelected'))
    attach(db, pack.id, entries, pack.purposeIds, now)
    db.prepare('UPDATE work_packs SET updated_at = ? WHERE id = ?').run(now, pack.id)
  })
  return exportPack(db, input.packId, deps)
}

export function updatePack(
  db: Db,
  id: string,
  patch: PackPatch,
  deps: ExportDeps,
  now = Date.now()
): PackResult {
  const cur = getPack(db, id, deps.exportDir)
  if (!cur) throw new Error(t('app.packs.notFound'))
  tx(db, () => {
    if (patch.name !== undefined)
      db.prepare('UPDATE work_packs SET name = ? WHERE id = ?').run(cleanName(patch.name), id)
    if (patch.note !== undefined)
      db.prepare('UPDATE work_packs SET note = ? WHERE id = ?').run(cleanNote(patch.note), id)
    if (patch.purposeIds) {
      const ids = knownPurposeIds(db, patch.purposeIds)
      db.prepare('UPDATE work_packs SET purposes = ? WHERE id = ?').run(JSON.stringify(ids), id)
      if (ids.length)
        for (const e of db.prepare('SELECT id FROM bank_entries WHERE pack_id = ?').all(id) as {
          id: string
        }[])
          setPurposes(db, e.id, ids)
    }
    db.prepare('UPDATE work_packs SET updated_at = ? WHERE id = ?').run(now, id)
  })
  // название папки при переименовании не меняется: файлы остаются там, где их уже взяли
  return exportPack(db, id, deps)
}

// Подборка исчезает, записи остаются в работе без неё. Файлы на диске не трогаем.
export function removePack(db: Db, id: string): void {
  db.prepare('DELETE FROM work_packs WHERE id = ?').run(id)
}

export function unpackEntry(db: Db, entryId: string, now = Date.now()): void {
  db.prepare('UPDATE bank_entries SET pack_id = NULL, updated_at = ? WHERE id = ?').run(
    now,
    entryId
  )
}

// Синхронизирует папку: оригинал каждой записи в корне, кропы площадок — в подпапках.
// Существующие файлы не перезаписываем и не удаляем. Ошибки по записям собираем, не бросаем.
export function exportPack(db: Db, id: string, deps: ExportDeps): PackResult {
  const pack = getPack(db, id, deps.exportDir)
  if (!pack) throw new Error(t('app.packs.notFound'))
  const errors: string[] = []
  try {
    mkdirSync(pack.dir, { recursive: true })
  } catch (err) {
    errors.push(
      t('app.packs.folderError', { error: err instanceof Error ? err.message : String(err) })
    )
    return { pack, errors }
  }
  const ids = db
    .prepare('SELECT id FROM bank_entries WHERE pack_id = ? ORDER BY taken_to_work_at, rowid')
    .all(id) as { id: string }[]
  for (const { id: entryId } of ids) {
    const e = getEntry(db, entryId)
    const asset = e && getAsset(db, e.assetId)
    if (!e || !asset) continue
    try {
      const dest = join(pack.dir, safeFileName(e.fileName, `${asset.id}.${asset.ext}`))
      if (!existsSync(dest)) copyFileSync(join(deps.assetsDir, `${asset.id}.${asset.ext}`), dest)
    } catch (err) {
      errors.push(`${e.fileName}: ${err instanceof Error ? err.message : String(err)}`)
    }
    try {
      errors.push(...exportEntry(db, e.id, deps).errors)
    } catch (err) {
      errors.push(`${e.fileName}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { pack: getPack(db, id, deps.exportDir)!, errors }
}
