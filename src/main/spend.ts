import type { SpendReport, SpendRow } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'

// Сводка расходов из журнала usage_log. Журнал переживает удаление досок и проектов:
// их расход остаётся в итогах под подписью «удалённая доска» и «удалённый проект».

const BOARD_LIMIT = 50
const MODEL_LIMIT = 20

type Row = { k: string | null; name: string | null; sub: string | null; n: number; c: number }

const toRow = (r: Row, label: string, sub: string | null = null): SpendRow => ({
  key: r.k,
  label,
  sub,
  costUsd: r.c,
  count: r.n
})

export function spendReport(db: Db, sinceMs: number | null): SpendReport {
  const where = sinceMs === null ? '' : 'WHERE u.created_at >= ?'
  const args = sinceMs === null ? [] : [sinceMs]
  const all = (sql: string): Row[] => db.prepare(sql).all(...args) as Row[]
  // вызов без цены (провайдер не прислал usage.cost) считается, но ничего не добавляет к сумме
  const cost = 'COALESCE(SUM(u.cost_usd), 0) AS c'

  const total = db
    .prepare(`SELECT COUNT(*) AS n, ${cost} FROM usage_log u ${where}`)
    .get(...args) as { n: number; c: number }

  const bySlot = all(
    `SELECT u.key_slot AS k, NULL AS name, NULL AS sub, COUNT(*) AS n, ${cost}
     FROM usage_log u ${where} GROUP BY u.key_slot ORDER BY c DESC`
  ).map((r) => toRow(r, r.k ?? '?'))

  const byProject = all(
    `SELECT u.project_id AS k, p.name AS name, NULL AS sub, COUNT(*) AS n, ${cost}
     FROM usage_log u LEFT JOIN projects p ON p.id = u.project_id ${where}
     GROUP BY u.project_id ORDER BY c DESC`
  ).map((r) =>
    toRow(r, r.k === null ? t('app.spend.noProject') : (r.name ?? t('app.spend.deletedProject')))
  )

  const byBoard = all(
    `SELECT u.board_id AS k, b.name AS name, COALESCE(bp.name, up.name) AS sub, COUNT(*) AS n, ${cost}
     FROM usage_log u
     LEFT JOIN boards b ON b.id = u.board_id
     LEFT JOIN projects bp ON bp.id = b.project_id
     LEFT JOIN projects up ON up.id = u.project_id
     ${where}
     GROUP BY u.board_id ORDER BY c DESC LIMIT ${BOARD_LIMIT}`
  ).map((r) =>
    toRow(
      r,
      r.k === null ? t('app.spend.noBoard') : (r.name ?? t('app.spend.deletedBoard')),
      r.k === null ? null : (r.sub ?? t('app.spend.deletedProjectSub'))
    )
  )

  const byModel = all(
    `SELECT u.model AS k, NULL AS name, NULL AS sub, COUNT(*) AS n, ${cost}
     FROM usage_log u ${where} GROUP BY u.model ORDER BY c DESC LIMIT ${MODEL_LIMIT}`
  ).map((r) => toRow(r, r.k ?? '?'))

  const byDay = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', u.created_at / 1000, 'unixepoch', 'localtime') AS day, ${cost}
       FROM usage_log u ${where} GROUP BY day ORDER BY day`
    )
    .all(...args) as { day: string; c: number }[]

  return {
    sinceMs,
    totalUsd: total.c,
    count: total.n,
    bySlot,
    byProject,
    byBoard,
    byModel,
    byDay: byDay.map((d) => ({ day: d.day, costUsd: d.c }))
  }
}
