import type { Scope } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'

// Уровень в таблицах с одной строкой на уровень (закреплённые, референсы, правила).
// Колонки scope_level и scope_id, у «Общего» scope_id = ''.

export type Level = Scope['level']

export function scopeKey(s: Scope): [Level, string] {
  return [s.level, s.level === 'org' ? '' : (s.id ?? '')]
}

// Уровень, куда пишем: проект и доска должны существовать.
export function checkedScope(db: Db, s: Scope): [Level, string] {
  const [level, id] = scopeKey(s)
  if (level === 'org') return [level, id]
  const table = level === 'project' ? 'projects' : level === 'board' ? 'boards' : null
  if (!table) throw new Error(t('app.scope.unknownLevel'))
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id))
    throw new Error(
      level === 'project' ? t('app.errors.projectNotFound') : t('app.errors.boardNotFound')
    )
  return [level, id]
}

export interface ScopeFilter {
  where: string
  args: string[]
}

// Что видно на уровне: на доске — действующее на ней (общее + её проект + она), в проекте — общее,
// проект и его доски, в «Общем» — всё. Для закреплённых и правил, они наследуются вниз.
export function visibleAt(scope: Scope, t: string): ScopeFilter {
  const id = scope.id ?? ''
  if (scope.level === 'board')
    return {
      where: `(${t}.scope_level = 'org'
        OR (${t}.scope_level = 'project' AND ${t}.scope_id = (SELECT project_id FROM boards WHERE id = ?))
        OR (${t}.scope_level = 'board' AND ${t}.scope_id = ?))`,
      args: [id, id]
    }
  if (scope.level === 'project')
    return {
      where: `(${t}.scope_level = 'org'
        OR (${t}.scope_level = 'project' AND ${t}.scope_id = ?)
        OR (${t}.scope_level = 'board' AND ${t}.scope_id IN (SELECT id FROM boards WHERE project_id = ?)))`,
      args: [id, id]
    }
  return { where: '1', args: [] }
}

// Что лежит внутри уровня, без наследования: доска — только своё, проект — своё и его доски,
// «Общее» — всё. Для референсов: они собираются снизу вверх.
export function within(scope: Scope, t: string): ScopeFilter {
  const id = scope.id ?? ''
  if (scope.level === 'board')
    return { where: `(${t}.scope_level = 'board' AND ${t}.scope_id = ?)`, args: [id] }
  if (scope.level === 'project')
    return {
      where: `((${t}.scope_level = 'project' AND ${t}.scope_id = ?)
        OR (${t}.scope_level = 'board' AND ${t}.scope_id IN (SELECT id FROM boards WHERE project_id = ?)))`,
      args: [id, id]
    }
  return { where: '1', args: [] }
}

// Подпись уровня: присоединить к запросу и выбрать sp_name, sb_name, sbp_name.
export const SCOPE_JOIN = (t: string): string => `
  LEFT JOIN projects sp ON ${t}.scope_level = 'project' AND sp.id = ${t}.scope_id
  LEFT JOIN boards sb ON ${t}.scope_level = 'board' AND sb.id = ${t}.scope_id
  LEFT JOIN projects sbp ON sbp.id = sb.project_id`
export const SCOPE_NAMES = 'sp.name AS sp_name, sb.name AS sb_name, sbp.name AS sbp_name'

export type ScopeRow = {
  scope_level: Level
  scope_id: string
  sp_name: string | null
  sb_name: string | null
  sbp_name: string | null
}

export const toScope = (r: ScopeRow): Scope => ({
  level: r.scope_level,
  id: r.scope_level === 'org' ? null : r.scope_id
})

export function scopeLabel(r: ScopeRow): string {
  if (r.scope_level === 'org') return t('app.scope.org')
  if (r.scope_level === 'project') return r.sp_name ?? '?'
  return `${r.sbp_name ?? '?'} / ${r.sb_name ?? '?'}`
}

// Порядок вывода: сначала общее, потом проект, потом доска.
export const LEVEL_ORDER = (t: string): string =>
  `CASE ${t}.scope_level WHEN 'org' THEN 0 WHEN 'project' THEN 1 ELSE 2 END`
