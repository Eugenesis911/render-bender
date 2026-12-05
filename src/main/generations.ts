import { randomUUID } from 'node:crypto'
import { normalizePrompt } from '../shared/gen'
import { genFileName } from '../shared/naming'
import type {
  Estimate,
  GenFeed,
  GenParams,
  GenRef,
  GenStartInput,
  GenStarted,
  GenStats,
  Generation,
  Preset,
  PromptVersion,
  RunStatus,
  Scope
} from '../shared/types'
import { getAsset } from './assets'
import { getVersion } from './chat'
import { tx, type Db } from './db'
import { t } from './i18n'
import { recordReferences } from './library'
import { activeBlocks } from './rules'

// Одна генерация = одна картинка = один запрос к API (n=1). n из панели — это n запросов:
// стриминг превью работает только с n=1, отменить и посчитать цену можно по каждой картинке.

const FEED_LIMIT = 400

// Текст версии: та, из которой взят промпт, если его не правили; иначе такая же по тексту
// на доске; иначе новая ручная версия с родителем-источником.
function resolveVersion(db: Db, input: GenStartInput, prompt: string, now: number): PromptVersion {
  const source = input.versionId ? getVersion(db, input.versionId) : undefined
  const src = source && source.boardId === input.boardId ? source : undefined
  if (src && normalizePrompt(src.prompt) === prompt) return src

  const same = db
    .prepare(
      'SELECT id FROM prompt_versions WHERE board_id = ? AND prompt = ? ORDER BY number LIMIT 1'
    )
    .get(input.boardId, prompt) as { id: string } | undefined
  if (same) return getVersion(db, same.id)!

  const { n } = db
    .prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prompt_versions WHERE board_id = ?')
    .get(input.boardId) as { n: number }
  const p = input.params
  const v: PromptVersion = {
    id: randomUUID(),
    boardId: input.boardId,
    parentId: src?.id ?? null,
    number: n,
    title: null,
    prompt,
    params: {
      aspect_ratio: p.aspectRatio,
      ...(p.quality && { quality: p.quality }),
      ...(input.n > 1 && { n: input.n }),
      ...(p.background && { background: p.background })
    },
    rationale: src
      ? t('app.generations.rationaleEdit', { number: src.number })
      : t('app.generations.rationaleOwn'),
    messageId: null,
    createdAt: now
  }
  db.prepare(
    `INSERT INTO prompt_versions (id, board_id, parent_id, number, title, prompt, params, rationale, message_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    v.id,
    v.boardId,
    v.parentId,
    v.number,
    v.title,
    v.prompt,
    JSON.stringify(v.params),
    v.rationale,
    v.messageId,
    v.createdAt
  )
  return v
}

export function enqueue(db: Db, input: GenStartInput, now = Date.now()): GenStarted {
  const prompt = normalizePrompt(input.prompt)
  if (!prompt) throw new Error(t('app.errors.emptyPrompt'))
  if (!Number.isInteger(input.n) || input.n < 1 || input.n > 10)
    throw new Error(t('app.generations.count'))
  const p: GenParams = input.params
  if (!p.model) throw new Error(t('app.errors.noModel'))
  if (!p.aspectRatio) throw new Error(t('app.generations.noAspect'))
  if (!db.prepare('SELECT 1 FROM boards WHERE id = ?').get(input.boardId))
    throw new Error(t('app.errors.boardNotFound'))
  const refs: GenRef[] = input.refs.map((r) => ({ assetId: r.assetId, role: r.role.trim() }))
  for (const r of refs) if (!getAsset(db, r.assetId)) throw new Error(t('app.errors.refMissing'))

  return tx(db, () => {
    const version = resolveVersion(db, input, prompt, now)
    const { last } = db
      .prepare(
        'SELECT COALESCE(MAX(seq), 0) AS last FROM generations WHERE version_id = ? AND aspect_ratio = ?'
      )
      .get(version.id, p.aspectRatio) as { last: number }
    const batch = randomUUID()
    // снимок правил: повтор и банк видят то, что действовало при запуске
    const rules = JSON.stringify(activeBlocks(db, input.boardId))
    recordReferences(
      db,
      input.boardId,
      refs.map((r) => r.assetId),
      now
    )
    const insert = db.prepare(
      `INSERT INTO generations (id, board_id, version_id, batch_id, seq, model, aspect_ratio, quality,
         resolution, background, refs, rules, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
    )
    const ids: string[] = []
    for (let i = 0; i < input.n; i++) {
      const id = randomUUID()
      insert.run(
        id,
        input.boardId,
        version.id,
        batch,
        last + i + 1,
        p.model,
        p.aspectRatio,
        p.quality,
        p.resolution,
        p.background,
        JSON.stringify(refs),
        rules,
        now
      )
      ids.push(id)
    }
    return { version, ids }
  })
}

type GenRow = {
  id: string
  board_id: string
  version_id: string
  seq: number
  model: string
  aspect_ratio: string
  quality: string | null
  resolution: string | null
  background: string | null
  refs: string
  rules: string
  status: RunStatus
  asset_id: string | null
  cost_usd: number | null
  latency_ms: number | null
  error: string | null
  created_at: number
  started_at: number | null
  board_name: string
  project_id: string
  project_name: string
  project_color: string
  version_number: number
  width: number | null
  height: number | null
  ext: string | null
}

const toGeneration = (r: GenRow): Generation => {
  const g: Generation = {
    id: r.id,
    boardId: r.board_id,
    boardName: r.board_name,
    projectId: r.project_id,
    projectName: r.project_name,
    projectColor: r.project_color,
    versionId: r.version_id,
    versionNumber: r.version_number,
    seq: r.seq,
    model: r.model,
    aspectRatio: r.aspect_ratio,
    quality: r.quality,
    resolution: r.resolution,
    background: r.background,
    refs: JSON.parse(r.refs) as GenRef[],
    rules: (JSON.parse(r.rules) as { id: string; name: string }[]).map(({ id, name }) => ({
      id,
      name
    })),
    status: r.status,
    assetId: r.asset_id,
    width: r.width,
    height: r.height,
    costUsd: r.cost_usd,
    latencyMs: r.latency_ms,
    error: r.error,
    createdAt: r.created_at,
    startedAt: r.started_at,
    partial: null,
    fileName: null
  }
  if (r.asset_id && r.ext) g.fileName = genFileName(g, r.ext)
  return g
}

// Лента уровня: новые партии сверху, внутри партии — по порядку запуска.
export function listFeed(db: Db, scope: Scope, limit = FEED_LIMIT): GenFeed {
  const where =
    scope.level === 'board'
      ? 'g.board_id = ?'
      : scope.level === 'project'
        ? 'b.project_id = ?'
        : '1'
  return feedWhere(db, where, scope.level === 'org' ? [] : [scope.id ?? ''], limit)
}

// Лента по условию на генерацию (g), доску (b) или версию (v): уровни и лента агента.
export function feedWhere(db: Db, where: string, args: string[], limit = FEED_LIMIT): GenFeed {
  const rows = db
    .prepare(
      `SELECT g.*, b.name AS board_name, b.project_id, p.name AS project_name, p.color AS project_color,
         v.number AS version_number, a.width, a.height, a.ext
       FROM generations g
       JOIN boards b ON b.id = g.board_id
       JOIN projects p ON p.id = b.project_id
       JOIN prompt_versions v ON v.id = g.version_id
       LEFT JOIN assets a ON a.id = g.asset_id
       WHERE ${where}
       ORDER BY g.created_at DESC, g.rowid
       LIMIT ?`
    )
    .all(...args, limit + 1) as GenRow[]
  const generations = rows.slice(0, limit).map(toGeneration)
  const versions = [...new Set(generations.map((g) => g.versionId))]
    .map((id) => getVersion(db, id))
    .filter((v): v is PromptVersion => !!v)
  return { generations, versions, truncated: rows.length > limit }
}

export function stats(db: Db): GenStats {
  const rows = db
    .prepare(
      `SELECT board_id, SUM(status = 'done') AS count, COALESCE(SUM(cost_usd), 0) AS cost
       FROM generations GROUP BY board_id`
    )
    .all() as { board_id: string; count: number; cost: number }[]
  return {
    boards: Object.fromEntries(rows.map((r) => [r.board_id, { count: r.count, costUsd: r.cost }]))
  }
}

// Оценка цены по последним 20 готовым картинкам той же модели и уровня (генерации + бенчмарк).
// Кадр и референсы влияют на цену меньше, чем уровень, поэтому не учитываются.
export function estimate(db: Db, p: Pick<GenParams, 'model' | 'quality' | 'resolution'>): Estimate {
  const cond = `status = 'done' AND cost_usd IS NOT NULL AND model = ? AND quality IS ? AND resolution IS ?`
  const row = db
    .prepare(
      `SELECT AVG(cost_usd) AS avg, COUNT(*) AS n FROM (
         SELECT cost_usd FROM (
           SELECT cost_usd, finished_at AS t FROM generations WHERE ${cond}
           UNION ALL
           SELECT cost_usd, finished_at AS t FROM bench_runs WHERE ${cond}
         ) ORDER BY t DESC LIMIT 20
       )`
    )
    .get(p.model, p.quality, p.resolution, p.model, p.quality, p.resolution) as {
    avg: number | null
    n: number
  }
  return { avgUsd: row.avg, samples: row.n }
}

// Упавшую — снова в очередь, на то же место в ленте.
export function retry(db: Db, id: string): void {
  db.prepare(
    `UPDATE generations SET status = 'queued', error = NULL, cost_usd = NULL, latency_ms = NULL,
       started_at = NULL, finished_at = NULL
     WHERE id = ? AND status = 'failed'`
  ).run(id)
}

// Убрать из ленты упавшую или готовую. Возвращает картинку удалённой готовой — кандидата на удаление
// файла. Референсы не трогаем: они могут лежать в панели генерации для следующего запуска.
export function remove(db: Db, id: string): string | null {
  const row = db
    .prepare(`SELECT asset_id FROM generations WHERE id = ? AND status IN ('failed', 'done')`)
    .get(id) as { asset_id: string | null } | undefined
  if (!row) return null
  db.prepare('DELETE FROM generations WHERE id = ?').run(id)
  return row.asset_id
}

// Все картинки досок: результаты, референсы генераций, вложения чата. Кандидаты на удаление файлов
// вместе с досками; собирать до удаления, пока строки ещё есть.
export function boardAssets(db: Db, boardIds: string[]): string[] {
  const list = JSON.stringify(boardIds)
  const rows = db
    .prepare(
      `SELECT asset_id AS id FROM generations
         WHERE board_id IN (SELECT value FROM json_each(:list)) AND asset_id IS NOT NULL
       UNION
       SELECT json_extract(j.value, '$.assetId') FROM generations g, json_each(g.refs) j
         WHERE g.board_id IN (SELECT value FROM json_each(:list))
       UNION
       SELECT json_extract(j.value, '$.assetId') FROM messages m, json_each(m.parts) j
         WHERE m.board_id IN (SELECT value FROM json_each(:list))
           AND json_extract(j.value, '$.type') = 'image'`
    )
    .all({ list }) as { id: string | null }[]
  return rows.map((r) => r.id).filter((id): id is string => !!id)
}

// Генерации, оборванные закрытием приложения. За неготовые картинки OpenRouter денег не берёт.
export function failInterruptedGenerations(db: Db): void {
  db.prepare(
    `UPDATE generations SET status = 'failed', error = ?, finished_at = ?
     WHERE status IN ('queued', 'running')`
  ).run(t('app.errors.interrupted'), Date.now())
}

// ---- пресеты ----

type PresetRow = {
  id: string
  name: string
  model: string
  quality: string | null
  resolution: string | null
  n: number
  builtin: number
}

const toPreset = (r: PresetRow): Preset => ({
  id: r.id,
  name: r.name,
  model: r.model,
  quality: r.quality,
  resolution: r.resolution,
  n: r.n,
  builtin: !!r.builtin
})

export function listPresets(db: Db): Preset[] {
  return (
    db
      .prepare('SELECT * FROM presets ORDER BY builtin DESC, created_at, rowid')
      .all() as PresetRow[]
  ).map(toPreset)
}

export function createPreset(db: Db, input: Omit<Preset, 'id' | 'builtin'>): Preset {
  const name = input.name.trim()
  if (!name) throw new Error(t('app.generations.presetEmpty'))
  if (name.length > 24) throw new Error(t('app.generations.presetTooLong'))
  if (!input.model) throw new Error(t('app.errors.noModel'))
  const n = Math.min(Math.max(Math.round(input.n), 1), 10)
  const id = randomUUID()
  db.prepare(
    `INSERT INTO presets (id, name, model, quality, resolution, n, builtin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, name, input.model, input.quality, input.resolution, n, Date.now())
  return toPreset(db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as PresetRow)
}

// Draft и Final встроенные, их не удалить.
export function deletePreset(db: Db, id: string): void {
  db.prepare('DELETE FROM presets WHERE id = ? AND builtin = 0').run(id)
}
