import { randomUUID } from 'node:crypto'
import type { PinInput, PinnedAsset, ReferenceAsset, Scope } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'
import {
  checkedScope,
  LEVEL_ORDER,
  SCOPE_JOIN,
  SCOPE_NAMES,
  scopeLabel,
  toScope,
  visibleAt,
  within,
  type ScopeRow
} from './scopes'

// Банки картинок уровня, кроме банка креативов (bank.ts).
// Закреплённые: логотипы, палитры, маскоты, закреплены пользователем и наследуются вниз.
// Референсы: всё, что подавалось в чат или генерацию, пишется само и собирается снизу вверх.

// ---- закреплённые ----

type PinRow = ScopeRow & {
  id: string
  asset_id: string
  label: string | null
  created_at: number
  width: number
  height: number
}

const PIN_SELECT = `
  SELECT t.*, a.width, a.height, ${SCOPE_NAMES}
  FROM pinned_assets t
  JOIN assets a ON a.id = t.asset_id
  ${SCOPE_JOIN('t')}`

const toPin = (r: PinRow): PinnedAsset => ({
  id: r.id,
  assetId: r.asset_id,
  width: r.width,
  height: r.height,
  label: r.label,
  scope: toScope(r),
  scopeLabel: scopeLabel(r),
  createdAt: r.created_at
})

export function listPinned(db: Db, scope: Scope): PinnedAsset[] {
  const f = visibleAt(scope, 't')
  return (
    db
      .prepare(
        `${PIN_SELECT} WHERE ${f.where} ORDER BY ${LEVEL_ORDER('t')}, t.created_at DESC, t.rowid DESC`
      )
      .all(...f.args) as PinRow[]
  ).map(toPin)
}

// Та же картинка на том же уровне не дублируется: повторное закрепление меняет подпись.
export function pinAsset(db: Db, input: PinInput, now = Date.now()): PinnedAsset {
  if (!db.prepare('SELECT 1 FROM assets WHERE id = ?').get(input.assetId))
    throw new Error(t('app.assets.imageMissing'))
  const [level, id] = checkedScope(db, input.scope)
  db.prepare(
    `INSERT INTO pinned_assets (id, asset_id, scope_level, scope_id, label, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(asset_id, scope_level, scope_id) DO UPDATE SET label = excluded.label`
  ).run(randomUUID(), input.assetId, level, id, input.label?.trim() || null, now)
  return toPin(
    db
      .prepare(`${PIN_SELECT} WHERE t.asset_id = ? AND t.scope_level = ? AND t.scope_id = ?`)
      .get(input.assetId, level, id) as PinRow
  )
}

export function updatePin(
  db: Db,
  id: string,
  patch: { label?: string | null; scope?: Scope }
): void {
  if ('label' in patch)
    db.prepare('UPDATE pinned_assets SET label = ? WHERE id = ?').run(
      patch.label?.trim() || null,
      id
    )
  if (patch.scope) {
    const [level, scopeId] = checkedScope(db, patch.scope)
    try {
      db.prepare('UPDATE pinned_assets SET scope_level = ?, scope_id = ? WHERE id = ?').run(
        level,
        scopeId,
        id
      )
    } catch {
      throw new Error(t('app.assets.alreadyPinned'))
    }
  }
}

// Снимает закрепление; возвращает картинку — кандидата на чистку хранилища.
export function unpin(db: Db, id: string): string[] {
  const row = db.prepare('SELECT asset_id FROM pinned_assets WHERE id = ?').get(id) as
    { asset_id: string } | undefined
  db.prepare('DELETE FROM pinned_assets WHERE id = ?').run(id)
  return row ? [row.asset_id] : []
}

// ---- референсы ----

type AssetRow = { kind: string; generation_id: string | null }

function upsertReference(
  db: Db,
  assetId: string,
  level: Scope['level'],
  scopeId: string,
  uses: number,
  now: number
): void {
  const a = db
    .prepare(
      `SELECT a.kind, (SELECT g.id FROM generations g WHERE g.asset_id = a.id LIMIT 1) AS generation_id
       FROM assets a WHERE a.id = ?`
    )
    .get(assetId) as AssetRow | undefined
  // на картинках с пометками рамки и номера: повторно как референс они не годятся
  if (!a || a.kind === 'annotation') return
  db.prepare(
    `INSERT INTO reference_assets (id, asset_id, scope_level, scope_id, origin, source_generation_id,
       uses, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(asset_id, scope_level, scope_id)
     DO UPDATE SET uses = uses + excluded.uses, last_used_at = excluded.last_used_at`
  ).run(
    randomUUID(),
    assetId,
    level,
    scopeId,
    a.kind === 'generation' ? 'generated' : 'uploaded',
    a.generation_id,
    uses,
    now,
    now
  )
}

// Картинки подали в чат или генерацию этой доски: один запуск — одно использование.
export function recordReferences(
  db: Db,
  boardId: string,
  assetIds: string[],
  now = Date.now()
): void {
  for (const id of new Set(assetIds)) upsertReference(db, id, 'board', boardId, 1, now)
}

// Загружено в банк руками, пока нигде не использовалось.
export function addReference(db: Db, assetId: string, scope: Scope, now = Date.now()): void {
  const [level, id] = checkedScope(db, scope)
  upsertReference(db, assetId, level, id, 0, now)
}

type RefRow = ScopeRow & {
  asset_id: string
  origin: ReferenceAsset['origin']
  source_generation_id: string | null
  uses: number
  created_at: number
  last_used_at: number
  width: number
  height: number
  src_board_id: string | null
  src_project_id: string | null
  src_board_name: string | null
  src_version: number | null
}

// Одна картинка — одна строка, даже если её подавали на нескольких досках уровня.
export function listReferences(db: Db, scope: Scope, limit = 500): ReferenceAsset[] {
  const f = within(scope, 't')
  const rows = db
    .prepare(
      `SELECT t.*, a.width, a.height, ${SCOPE_NAMES},
         g.board_id AS src_board_id, gb.project_id AS src_project_id, gb.name AS src_board_name,
         v.number AS src_version
       FROM reference_assets t
       JOIN assets a ON a.id = t.asset_id
       LEFT JOIN generations g ON g.id = t.source_generation_id
       LEFT JOIN boards gb ON gb.id = g.board_id
       LEFT JOIN prompt_versions v ON v.id = g.version_id
       ${SCOPE_JOIN('t')}
       WHERE ${f.where}
       ORDER BY t.last_used_at DESC, t.rowid DESC`
    )
    .all(...f.args) as RefRow[]
  const out = new Map<string, ReferenceAsset>()
  for (const r of rows) {
    const cur = out.get(r.asset_id)
    if (cur) {
      cur.uses += r.uses
      cur.scopeLabels.push(scopeLabel(r))
      continue
    }
    out.set(r.asset_id, {
      assetId: r.asset_id,
      width: r.width,
      height: r.height,
      origin: r.origin,
      uses: r.uses,
      scopeLabels: [scopeLabel(r)],
      source: r.src_board_id
        ? {
            boardId: r.src_board_id,
            projectId: r.src_project_id!,
            boardName: r.src_board_name!,
            versionNumber: r.src_version!
          }
        : null,
      lastUsedAt: r.last_used_at,
      createdAt: r.created_at
    })
  }
  return [...out.values()].slice(0, limit)
}

// Убирает картинку из банка уровня; возвращает её — кандидата на чистку хранилища.
export function removeReference(db: Db, assetId: string, scope: Scope): string[] {
  const f = within(scope, 'reference_assets')
  db.prepare(`DELETE FROM reference_assets WHERE asset_id = ? AND ${f.where}`).run(
    assetId,
    ...f.args
  )
  return [assetId]
}
