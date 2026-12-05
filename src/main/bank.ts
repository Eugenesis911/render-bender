import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { applyRuleBlocks, type RuleBlocks } from '../shared/gen'
import { genFileName, slug } from '../shared/naming'
import { cropRect, type Purpose, type Rect } from '../shared/purposes'
import type {
  AnalysisStatus,
  BankEntry,
  BankExport,
  BankPatch,
  BankQuery,
  BankStatus,
  Board,
  GenBankMark,
  GenParams,
  GenRef,
  MessagePart,
  PromptVersion,
  WorkInput
} from '../shared/types'
import { getAsset, type Asset } from './assets'
import { getVersion, type ImageLoader } from './chat'
import { tx, type Db } from './db'
import { llmLang, t } from './i18n'
import type { ChatRequest, ChatResult, ToolSpec } from './openrouter'
import { getPurposes, setBoardDefaults } from './purposes'
import { createBoard } from './workspace'

// Банк креативов: снимок генерации (картинка, промпт, параметры, референсы) + анализ LLM.
// «В работу» — та же запись со статусом work, назначениями и файлами площадок в папке экспорта.

const LIST_LIMIT = 500

type EntryRow = {
  id: string
  generation_id: string | null
  asset_id: string
  project_id: string | null
  board_id: string | null
  project_name: string
  board_name: string
  version_number: number | null
  status: BankStatus
  taken_to_work_at: number | null
  pack_id: string | null
  title: string | null
  description: string | null
  tags: string
  keywords: string
  journey: string | null
  analysis: AnalysisStatus
  analysis_error: string | null
  prompt: string
  params: string
  gen_refs: string
  chat_refs: string
  crops: string
  file_name: string
  created_at: number
  updated_at: number
  width: number
  height: number
  live_project: string | null
  live_board: string | null
  project_color: string | null
}

const ENTRY_SELECT = `
  SELECT e.*, a.width, a.height, p.name AS live_project, b.name AS live_board, p.color AS project_color
  FROM bank_entries e
  JOIN assets a ON a.id = e.asset_id
  LEFT JOIN projects p ON p.id = e.project_id
  LEFT JOIN boards b ON b.id = e.board_id`

function hydrate(db: Db, rows: EntryRow[]): BankEntry[] {
  if (!rows.length) return []
  const ids = JSON.stringify(rows.map((r) => r.id))
  const purposes = db
    .prepare(
      `SELECT x.entry_id, x.purpose_id FROM bank_entry_purposes x
       JOIN purposes p ON p.id = x.purpose_id
       WHERE x.entry_id IN (SELECT value FROM json_each(?))
       ORDER BY p.axis, p.builtin DESC, p.sort, p.created_at`
    )
    .all(ids) as { entry_id: string; purpose_id: string }[]
  const exports = db
    .prepare(
      `SELECT entry_id, purpose_id, path, w, h FROM exports
       WHERE entry_id IN (SELECT value FROM json_each(?)) ORDER BY id`
    )
    .all(ids) as { entry_id: string; purpose_id: string; path: string; w: number; h: number }[]
  return rows.map((r) => ({
    id: r.id,
    generationId: r.generation_id,
    assetId: r.asset_id,
    width: r.width,
    height: r.height,
    fileName: r.file_name,
    projectId: r.project_id,
    projectName: r.live_project ?? r.project_name,
    projectColor: r.project_color,
    boardId: r.board_id,
    boardName: r.live_board ?? r.board_name,
    versionNumber: r.version_number,
    status: r.status,
    takenToWorkAt: r.taken_to_work_at,
    packId: r.pack_id,
    title: r.title,
    description: r.description,
    tags: JSON.parse(r.tags) as string[],
    keywords: JSON.parse(r.keywords) as string[],
    journey: r.journey,
    analysis: r.analysis,
    analysisError: r.analysis_error,
    prompt: r.prompt,
    params: JSON.parse(r.params) as GenParams,
    genRefs: JSON.parse(r.gen_refs) as GenRef[],
    chatRefs: JSON.parse(r.chat_refs) as BankEntry['chatRefs'],
    purposeIds: purposes.filter((p) => p.entry_id === r.id).map((p) => p.purpose_id),
    crops: JSON.parse(r.crops) as Record<string, number>,
    exports: exports
      .filter((x) => x.entry_id === r.id)
      .map((x): BankExport => ({
        purposeId: x.purpose_id,
        path: x.path,
        w: x.w,
        h: x.h,
        exists: existsSync(x.path)
      })),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }))
}

export function getEntry(db: Db, id: string): BankEntry | null {
  const row = db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(id) as EntryRow | undefined
  return row ? hydrate(db, [row])[0] : null
}

export function entryByGeneration(db: Db, generationId: string): BankEntry | null {
  const row = db.prepare(`${ENTRY_SELECT} WHERE e.generation_id = ?`).get(generationId) as
    EntryRow | undefined
  return row ? hydrate(db, [row])[0] : null
}

// Запрос FTS5 из того, что ввёл пользователь: каждое слово — префикс, все слова обязательны.
export function ftsQuery(text: string): string | null {
  const words = text
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .slice(0, 12)
  return words.length ? words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' ') : null
}

export function listBank(db: Db, q: BankQuery): BankEntry[] {
  const where: string[] = []
  const args: (string | number)[] = []
  if (q.scope.level === 'board') {
    where.push('e.board_id = ?')
    args.push(q.scope.id ?? '')
  } else if (q.scope.level === 'project') {
    where.push('e.project_id = ?')
    args.push(q.scope.id ?? '')
  }
  if (q.status) {
    where.push('e.status = ?')
    args.push(q.status)
  }
  if (q.purposeId) {
    where.push(
      'EXISTS (SELECT 1 FROM bank_entry_purposes x WHERE x.entry_id = e.id AND x.purpose_id = ?)'
    )
    args.push(q.purposeId)
  }
  if (q.model) {
    where.push(`json_extract(e.params, '$.model') = ?`)
    args.push(q.model)
  }
  if (q.pack === 'none') where.push('e.pack_id IS NULL')
  else if (q.pack) {
    where.push('e.pack_id = ?')
    args.push(q.pack)
  }
  const match = q.text ? ftsQuery(q.text) : null
  const order =
    q.status === 'work'
      ? 'e.taken_to_work_at DESC, e.rowid DESC'
      : 'e.created_at DESC, e.rowid DESC'
  const sql = match
    ? `${ENTRY_SELECT}
       JOIN (SELECT entry_id, rank FROM bank_fts WHERE bank_fts MATCH ?) f ON f.entry_id = e.id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY f.rank LIMIT ${LIST_LIMIT}`
    : `${ENTRY_SELECT}
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ${order} LIMIT ${LIST_LIMIT}`
  const rows = db.prepare(sql).all(...(match ? [match, ...args] : args)) as EntryRow[]
  return hydrate(db, rows)
}

// Отметки банка и число уроков на генерациях ленты.
export function feedMarks(
  db: Db,
  generationIds: string[]
): { bank: Map<string, GenBankMark>; lessons: Map<string, number> } {
  const ids = JSON.stringify(generationIds)
  const rows = db
    .prepare(
      `SELECT e.id, e.generation_id, e.status,
         (SELECT json_group_array(purpose_id) FROM bank_entry_purposes WHERE entry_id = e.id) AS purposes
       FROM bank_entries e WHERE e.generation_id IN (SELECT value FROM json_each(?))`
    )
    .all(ids) as { id: string; generation_id: string; status: BankStatus; purposes: string }[]
  const lessons = db
    .prepare(
      `SELECT generation_id, COUNT(*) AS n FROM lessons
       WHERE generation_id IN (SELECT value FROM json_each(?)) GROUP BY generation_id`
    )
    .all(ids) as { generation_id: string; n: number }[]
  return {
    bank: new Map(
      rows.map((r) => [
        r.generation_id,
        { id: r.id, status: r.status, purposeIds: JSON.parse(r.purposes) as string[] }
      ])
    ),
    lessons: new Map(lessons.map((l) => [l.generation_id, l.n]))
  }
}

// ---- «В банк» ----

type GenSnapshotRow = {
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
  status: string
  asset_id: string | null
  project_id: string
  board_name: string
  project_name: string
  version_number: number
  ext: string | null
}

// Картинки, которые пользователь прикладывал в чат до ответа с этой версией (без повторов).
function chatRefsUpTo(db: Db, boardId: string, v: PromptVersion): BankEntry['chatRefs'] {
  const until = v.messageId
    ? ((
        db.prepare('SELECT created_at FROM messages WHERE id = ?').get(v.messageId) as
          { created_at: number } | undefined
      )?.created_at ?? v.createdAt)
    : v.createdAt
  const rows = db
    .prepare(
      `SELECT parts FROM messages WHERE board_id = ? AND role = 'user' AND created_at <= ?
       ORDER BY created_at, rowid`
    )
    .all(boardId, until) as { parts: string }[]
  const seen = new Map<string, string | null>()
  for (const r of rows)
    for (const p of JSON.parse(r.parts) as MessagePart[])
      if (p.type === 'image' && !seen.has(p.assetId)) seen.set(p.assetId, p.label)
  return [...seen].slice(-16).map(([assetId, label]) => ({ assetId, label }))
}

// Запись банка по готовой генерации; повторный вызов отдаёт существующую.
export function addToBank(db: Db, generationId: string, now = Date.now()): BankEntry {
  const existing = entryByGeneration(db, generationId)
  if (existing) return existing
  const g = db
    .prepare(
      `SELECT g.*, b.project_id, b.name AS board_name, p.name AS project_name,
         v.number AS version_number, a.ext
       FROM generations g
       JOIN boards b ON b.id = g.board_id
       JOIN projects p ON p.id = b.project_id
       JOIN prompt_versions v ON v.id = g.version_id
       LEFT JOIN assets a ON a.id = g.asset_id
       WHERE g.id = ?`
    )
    .get(generationId) as GenSnapshotRow | undefined
  if (!g) throw new Error(t('ai.common.generationNotFound'))
  if (g.status !== 'done' || !g.asset_id || !g.ext) throw new Error(t('ai.bank.onlyDone'))
  const v = getVersion(db, g.version_id)!
  const params: GenParams = {
    model: g.model,
    aspectRatio: g.aspect_ratio,
    quality: g.quality,
    resolution: g.resolution,
    background: g.background
  }
  const fileName = genFileName(
    {
      projectName: g.project_name,
      boardName: g.board_name,
      versionNumber: g.version_number,
      model: g.model,
      quality: g.quality,
      resolution: g.resolution,
      aspectRatio: g.aspect_ratio,
      seq: g.seq
    },
    g.ext
  )
  const id = randomUUID()
  db.prepare(
    `INSERT INTO bank_entries (id, generation_id, asset_id, project_id, board_id, project_name,
       board_name, version_number, status, analysis, prompt, params, gen_refs, chat_refs,
       file_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bank', 'pending', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    g.id,
    g.asset_id,
    g.project_id,
    g.board_id,
    g.project_name,
    g.board_name,
    g.version_number,
    // финальный промпт — то, что ушло в модель: с блоками правил, применёнными при запуске
    applyRuleBlocks(v.prompt, JSON.parse(g.rules) as RuleBlocks[]),
    JSON.stringify(params),
    g.refs,
    JSON.stringify(chatRefsUpTo(db, g.board_id, v)),
    fileName,
    now,
    now
  )
  return getEntry(db, id)!
}

const cleanList = (v: string[] | undefined, max: number): string[] =>
  [...new Set((v ?? []).map((s) => s.trim()).filter(Boolean))].slice(0, max)

const cleanText = (v: string | null | undefined): string | null => v?.trim() || null

export function setPurposes(db: Db, entryId: string, ids: string[]): void {
  db.prepare('DELETE FROM bank_entry_purposes WHERE entry_id = ?').run(entryId)
  const insert = db.prepare(
    `INSERT OR IGNORE INTO bank_entry_purposes (entry_id, purpose_id)
     SELECT ?, id FROM purposes WHERE id = ?`
  )
  for (const id of new Set(ids)) insert.run(entryId, id)
}

// Ручная правка: поля как есть, пустые — NULL.
export function updateEntry(db: Db, id: string, patch: BankPatch, now = Date.now()): BankEntry {
  if (!getEntry(db, id)) throw new Error(t('ai.bank.entryNotFound'))
  tx(db, () => {
    const sets: string[] = []
    const args: (string | null)[] = []
    const set = (col: string, v: string | null): void => {
      sets.push(`${col} = ?`)
      args.push(v)
    }
    if ('title' in patch) set('title', cleanText(patch.title))
    if ('description' in patch) set('description', cleanText(patch.description))
    if ('journey' in patch) set('journey', cleanText(patch.journey))
    if (patch.tags) set('tags', JSON.stringify(cleanList(patch.tags, 20)))
    if (patch.keywords) set('keywords', JSON.stringify(cleanList(patch.keywords, 30)))
    if (sets.length)
      db.prepare(`UPDATE bank_entries SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(
        ...args,
        now,
        id
      )
    if (patch.purposeIds) {
      setPurposes(db, id, patch.purposeIds)
      db.prepare('UPDATE bank_entries SET updated_at = ? WHERE id = ?').run(now, id)
    }
  })
  return getEntry(db, id)!
}

// «В работу»: запись (из ленты создаётся), статус, назначения, сдвиги кадров. Файлы — exportEntry.
export function setWork(db: Db, input: WorkInput, now = Date.now()): BankEntry {
  const placements = getPurposes(db, input.purposeIds).filter((p) => p.axis === 'placement')
  if (!placements.length) throw new Error(t('ai.bank.needPlacement'))
  return tx(db, () => {
    const entry = input.entryId
      ? getEntry(db, input.entryId)
      : input.generationId
        ? addToBank(db, input.generationId, now)
        : null
    if (!entry) throw new Error(t('ai.bank.entryNotFound'))
    const crops: Record<string, number> = { ...entry.crops }
    for (const [k, v] of Object.entries(input.crops))
      if (Number.isFinite(v)) crops[k] = Math.min(Math.max(v, 0), 1)
    db.prepare(
      `UPDATE bank_entries SET status = 'work', taken_to_work_at = COALESCE(taken_to_work_at, ?),
         title = COALESCE(?, title), crops = ?, updated_at = ? WHERE id = ?`
    ).run(now, cleanText(input.title), JSON.stringify(crops), now, entry.id)
    setPurposes(db, entry.id, input.purposeIds)
    return getEntry(db, entry.id)!
  })
}

// Из работы обратно в банк. Файлы в папке экспорта остаются: ими уже могут пользоваться.
export function unwork(db: Db, id: string, now = Date.now()): void {
  tx(db, () => {
    db.prepare(
      `UPDATE bank_entries SET status = 'bank', taken_to_work_at = NULL, pack_id = NULL,
         updated_at = ? WHERE id = ?`
    ).run(now, id)
    db.prepare('DELETE FROM exports WHERE entry_id = ?').run(id)
  })
}

// Удаляет запись; возвращает картинки записи — кандидаты на чистку хранилища.
export function removeEntry(db: Db, id: string): string[] {
  const e = getEntry(db, id)
  if (!e) return []
  db.prepare('DELETE FROM bank_entries WHERE id = ?').run(id)
  return [e.assetId, ...e.genRefs.map((r) => r.assetId), ...e.chatRefs.map((r) => r.assetId)]
}

// ---- выгрузка файлов площадок ----

// Кроп и ресайз картинки до размера площадки; PNG.
export type RenderCrop = (
  src: { asset: Asset; file: string },
  crop: Rect,
  w: number,
  h: number
) => Buffer

export interface ExportDeps {
  exportDir: string
  assetsDir: string
  render: RenderCrop
  now?: number
}

// Папка подборки: <папка экспорта>/<проект>/<подборка>. У подборки из разных проектов проекта нет.
export function packDir(exportDir: string, pack: { projectName: string; folder: string }): string {
  return join(exportDir, slug(pack.projectName, 40) || 'common', pack.folder)
}

// Подборка записи: имя папки и проект на момент создания.
function packOf(db: Db, packId: string | null): { projectName: string; folder: string } | null {
  if (!packId) return null
  const row = db.prepare('SELECT project_name, folder FROM work_packs WHERE id = ?').get(packId) as
    { project_name: string; folder: string } | undefined
  return row ? { projectName: row.project_name, folder: row.folder } : null
}

// <папка экспорта>/<проект>/<площадка>/<title-slug>.png, у записи в подборке —
// <папка экспорта>/<проект>/<подборка>/<площадка>/<title-slug>.png.
// Занятое имя чужой записи — с суффиксом -2.
function exportPath(
  db: Db,
  deps: ExportDeps,
  e: BankEntry,
  p: Purpose,
  prev: string | undefined
): string {
  const pack = packOf(db, e.packId)
  const dir = pack
    ? join(packDir(deps.exportDir, pack), slug(p.label, 40) || p.id)
    : join(deps.exportDir, slug(e.projectName, 40) || 'project', slug(p.label, 40) || p.id)
  const base =
    slug(e.title ?? '', 60) || slug(e.fileName.replace(/\.[^.]+$/, ''), 80) || e.id.slice(0, 8)
  const taken = db.prepare('SELECT 1 FROM exports WHERE path = ? AND entry_id != ?')
  for (let i = 1; ; i++) {
    const path = join(dir, `${base}${i > 1 ? `-${i}` : ''}.png`)
    if (path === prev) return path
    if (!taken.get(path, e.id) && !existsSync(path)) return path
  }
}

export function exportEntry(
  db: Db,
  id: string,
  deps: ExportDeps
): { entry: BankEntry; errors: string[] } {
  const e = getEntry(db, id)
  if (!e) throw new Error(t('ai.bank.entryNotFound'))
  const asset = getAsset(db, e.assetId)
  if (!asset) throw new Error(t('ai.bank.noImage'))
  const file = join(deps.assetsDir, `${asset.id}.${asset.ext}`)
  const errors: string[] = []
  const placements = getPurposes(db, e.purposeIds).filter((p) => p.axis === 'placement')
  const upsert = db.prepare(
    `INSERT INTO exports (entry_id, purpose_id, path, w, h, crop, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(entry_id, purpose_id) DO UPDATE SET path = excluded.path, w = excluded.w,
       h = excluded.h, crop = excluded.crop, created_at = excluded.created_at`
  )
  for (const p of placements) {
    if (!p.w || !p.h) {
      errors.push(t('ai.bank.noSize', { label: p.label }))
      continue
    }
    try {
      const crop = cropRect(e.width, e.height, p.w, p.h, e.crops[p.id] ?? 0.5)
      const prev = e.exports.find((x) => x.purposeId === p.id)?.path
      const path = exportPath(db, deps, e, p, prev)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, deps.render({ asset, file }, crop, p.w, p.h))
      upsert.run(e.id, p.id, path, p.w, p.h, JSON.stringify(crop), deps.now ?? Date.now())
    } catch (err) {
      errors.push(`${p.label}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  // площадки, снятые с записи: строки убираем, файлы на диске не трогаем
  db.prepare(
    `DELETE FROM exports WHERE entry_id = ? AND purpose_id NOT IN (SELECT value FROM json_each(?))`
  ).run(e.id, JSON.stringify(placements.map((p) => p.id)))
  return { entry: getEntry(db, e.id)!, errors }
}

// ---- «Использовать как старт» ----

export function startBoardFrom(db: Db, entryId: string, projectId: string): Board {
  const e = getEntry(db, entryId)
  if (!e) throw new Error(t('ai.bank.entryNotFound'))
  return tx(db, () => {
    const board = createBoard(
      db,
      projectId,
      t('ai.bank.startBoardName', { name: e.title ?? e.boardName }).slice(0, 80)
    )
    db.prepare('UPDATE boards SET start_bank_id = ? WHERE id = ?').run(e.id, board.id)
    setBoardDefaults(db, board.id, e.purposeIds)
    return { ...board, startBankId: e.id, defaultPurposeIds: e.purposeIds }
  })
}

// Запись-старт для системного промпта чата доски.
export function startContext(db: Db, boardId: string): string | null {
  const row = db.prepare('SELECT start_bank_id FROM boards WHERE id = ?').get(boardId) as
    { start_bank_id: string | null } | undefined
  const e = row?.start_bank_id ? getEntry(db, row.start_bank_id) : null
  if (!e) return null
  return [
    `Доска начата от записи банка «${e.title ?? e.fileName}» (${e.projectName} / ${e.boardName}). Это удачный результат прошлой работы: отталкивайся от него, если пользователь не просит иного.`,
    e.description ? `Описание: ${e.description}` : '',
    e.journey ? `Как к нему пришли:\n${e.journey}` : '',
    `Финальный промпт (${e.params.model}, ${e.params.aspectRatio}):\n${e.prompt}`
  ]
    .filter(Boolean)
    .join('\n')
}

// ---- автоанализ ----

export const ANALYSIS_TOOL: ToolSpec = {
  type: 'function',
  function: {
    name: 'save_analysis',
    description: 'Сохранить карточку креатива для банка.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Заголовок до 60 символов: что изображено и для чего.'
        },
        description: {
          type: 'string',
          description: '2–3 предложения: что на картинке, стиль, для какой задачи.'
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: '5–10 коротких тегов в нижнем регистре: объект, стиль, цвет, формат.'
        },
        keywords: {
          type: 'array',
          items: { type: 'string' },
          description: '8–15 ключевых слов для поиска, русские и английские.'
        },
        journey: {
          type: 'array',
          items: { type: 'string' },
          description:
            '3–7 тезисов пути: с чего начали, что отбросили и почему, какие правки сработали.'
        }
      },
      required: ['title', 'description', 'tags', 'keywords', 'journey']
    }
  }
}

// Запрос к служебной модели с принудительным вызовом инструмента.
export type MetaRequest = ChatRequest & {
  tool_choice?: { type: 'function'; function: { name: string } }
}
export type MetaCall = (req: MetaRequest) => Promise<ChatResult>

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

// Ветка версий от корня до финальной: по ней видно, как пришли к результату.
export function versionChain(v: PromptVersion | undefined, db: Db): PromptVersion[] {
  const chain: PromptVersion[] = []
  for (
    let cur = v;
    cur && chain.length < 40;
    cur = cur.parentId ? getVersion(db, cur.parentId) : undefined
  )
    chain.unshift(cur)
  return chain
}

// Диалог доски до ответа с этой версией: тексты сообщений, картинки — подписью.
export function dialogUpTo(db: Db, boardId: string, final: PromptVersion): string {
  const until = final.messageId
    ? ((
        db.prepare('SELECT created_at FROM messages WHERE id = ?').get(final.messageId) as
          { created_at: number } | undefined
      )?.created_at ?? final.createdAt)
    : final.createdAt
  const msgs = db
    .prepare(
      `SELECT role, parts FROM messages WHERE board_id = ? AND created_at <= ? AND status = 'done'
       ORDER BY created_at, rowid`
    )
    .all(boardId, until) as { role: string; parts: string }[]
  const lines: string[] = []
  for (const m of msgs.slice(-40)) {
    const parts = JSON.parse(m.parts) as MessagePart[]
    const text = parts
      .map((p) =>
        p.type === 'text'
          ? p.text
          : p.type === 'image'
            ? `[картинка${p.label ? `: ${p.label}` : ''}]`
            : p.type === 'prompt'
              ? `[карточка v${getVersion(db, p.versionId)?.number ?? '?'}]`
              : ''
      )
      .filter(Boolean)
      .join(' ')
    if (text)
      lines.push(`${m.role === 'user' ? 'Пользователь' : 'Арт-директор'}: ${clip(text, 1200)}`)
  }
  const dialog = lines.join('\n')
  return dialog.length > 24_000 ? `…${dialog.slice(-24_000)}` : dialog
}

export async function buildAnalysisRequest(
  db: Db,
  entryId: string,
  model: string,
  loadImage: ImageLoader
): Promise<MetaRequest> {
  const e = getEntry(db, entryId)
  if (!e) throw new Error(t('ai.bank.entryNotFound'))
  const g = e.generationId
    ? (db
        .prepare('SELECT version_id, board_id FROM generations WHERE id = ?')
        .get(e.generationId) as { version_id: string; board_id: string } | undefined)
    : undefined
  const final = g ? getVersion(db, g.version_id) : undefined
  const chain = versionChain(final, db)
  const dialog = g && final ? dialogUpTo(db, g.board_id, final) : ''

  const purposes = getPurposes(db, e.purposeIds).map((p) => p.label)
  const context = [
    `Проект «${e.projectName}», доска «${e.boardName}». Модель генерации ${e.params.model}, кадр ${e.params.aspectRatio}.`,
    purposes.length ? `Назначение: ${purposes.join(', ')}.` : '',
    chain.length
      ? `Версии промпта от первой до финальной:\n${chain
          .map(
            (v) =>
              `v${v.number}${v.title ? ` «${v.title}»` : ''}${v.rationale ? ` — ${v.rationale}` : ''}`
          )
          .join('\n')}`
      : '',
    `Финальный промпт:\n${clip(e.prompt, 8000)}`,
    dialog ? `Диалог на доске:\n${dialog}` : 'Диалога нет: промпт писали вручную.'
  ]
    .filter(Boolean)
    .join('\n\n')

  const image = await loadImage(e.assetId)
  const lang = llmLang()
  return {
    model,
    messages: [
      {
        role: 'system',
        content: [
          'Ты каталогизируешь удачные рекламные креативы в банке Render Bender.',
          'По картинке, версиям промпта и диалогу заполни карточку инструментом save_analysis.',
          `Пиши ${lang.inLang}, конкретно, без воды. Путь (journey) бери только из версий и диалога, не выдумывай; если данных мало, так и скажи одним тезисом.`,
          lang.directive
        ]
          .filter((s) => s !== null)
          .join('\n')
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: context },
          ...(image ? [{ type: 'image_url' as const, image_url: { url: image } }] : [])
        ]
      }
    ],
    tools: [ANALYSIS_TOOL],
    tool_choice: { type: 'function', function: { name: 'save_analysis' } }
  }
}

export interface Analysis {
  title: string | null
  description: string | null
  tags: string[]
  keywords: string[]
  journey: string | null
}

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

// Аргументы save_analysis; без вызова инструмента — JSON из текста ответа.
export function parseAnalysis(res: Pick<ChatResult, 'content' | 'toolCalls'>): Analysis {
  const raw = res.toolCalls.find((c) => c.name === 'save_analysis')?.arguments ?? res.content
  let a: Record<string, unknown>
  try {
    a = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new Error(t('ai.bank.noAnalysis'))
  }
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const journey = Array.isArray(a.journey)
    ? strList(a.journey)
        .map((t) => `- ${t.trim().replace(/^[-•]\s*/, '')}`)
        .join('\n')
    : str(a.journey)
  return {
    title: str(a.title)?.slice(0, 120) ?? null,
    description: str(a.description),
    tags: cleanList(
      strList(a.tags).map((t) => t.toLowerCase().replace(/^#/, '')),
      12
    ),
    keywords: cleanList(strList(a.keywords), 20),
    journey: journey || null
  }
}

// Название, которое пользователь дал в «В работу», анализ не затирает.
export function saveAnalysis(db: Db, id: string, a: Analysis, now = Date.now()): void {
  db.prepare(
    `UPDATE bank_entries SET analysis = 'done', analysis_error = NULL, title = COALESCE(title, ?),
       description = ?, tags = ?, keywords = ?, journey = ?, updated_at = ? WHERE id = ?`
  ).run(
    a.title,
    a.description,
    JSON.stringify(a.tags),
    JSON.stringify(a.keywords),
    a.journey,
    now,
    id
  )
}

export function requestAnalysis(db: Db, id: string): void {
  db.prepare(
    `UPDATE bank_entries SET analysis = 'pending', analysis_error = NULL WHERE id = ? AND analysis != 'running'`
  ).run(id)
}

// Анализы, оборванные закрытием приложения, снова в очередь: они стоят доли цента.
export function requeueInterruptedAnalyses(db: Db): void {
  db.prepare(`UPDATE bank_entries SET analysis = 'pending' WHERE analysis = 'running'`).run()
}

export interface AnalyzerDeps {
  db: Db
  call: MetaCall
  loadImage: ImageLoader
  model: () => string
  onUpdate: () => void
  log?: (level: 'info' | 'warn', msg: string, data: Record<string, unknown>) => void
  concurrency?: number
}

export interface Analyzer {
  kick(): void
  // для тестов: дождаться, пока очередь анализа опустеет
  idle(): Promise<void>
}

// Очередь автоанализа: статус в базе, не больше concurrency запросов сразу.
export function createAnalyzer(deps: AnalyzerDeps): Analyzer {
  const { db } = deps
  const concurrency = deps.concurrency ?? 2
  let running = 0
  let waiters: (() => void)[] = []
  const next = db.prepare(
    `SELECT id, board_id, project_id FROM bank_entries WHERE analysis = 'pending'
     ORDER BY created_at, rowid LIMIT 1`
  )

  const run = async (job: {
    id: string
    board_id: string | null
    project_id: string | null
  }): Promise<void> => {
    const model = deps.model()
    try {
      const req = await buildAnalysisRequest(db, job.id, model, deps.loadImage)
      const res = await deps.call(req)
      if (res.usage?.cost !== null && res.usage?.cost !== undefined)
        db.prepare(
          `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
           VALUES ('meta', ?, ?, 'bank', ?, ?, ?, ?)`
        ).run(model, res.usage.cost, job.id, job.board_id, job.project_id, Date.now())
      saveAnalysis(db, job.id, parseAnalysis(res))
      deps.log?.('info', 'analysis done', { id: job.id, model, cost: res.usage?.cost ?? null })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      db.prepare(
        `UPDATE bank_entries SET analysis = 'failed', analysis_error = ? WHERE id = ?`
      ).run(error, job.id)
      deps.log?.('warn', 'analysis failed', { id: job.id, model, error })
    }
  }

  const kick = (): void => {
    while (running < concurrency) {
      const job = next.get() as
        { id: string; board_id: string | null; project_id: string | null } | undefined
      if (!job) break
      db.prepare(`UPDATE bank_entries SET analysis = 'running' WHERE id = ?`).run(job.id)
      running++
      deps.onUpdate()
      void run(job).finally(() => {
        running--
        deps.onUpdate()
        kick()
      })
    }
    if (!running) {
      for (const w of waiters) w()
      waiters = []
    }
  }

  return {
    kick,
    idle: () =>
      new Promise<void>((resolve) => {
        waiters.push(resolve)
        kick()
      })
  }
}
