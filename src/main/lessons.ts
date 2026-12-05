import { randomUUID } from 'node:crypto'
import { modelShort } from '../shared/naming'
import type { Rect } from '../shared/purposes'
import type {
  BoardLesson,
  DistillInput,
  Distilled,
  Lesson,
  LessonInput,
  LessonPatch,
  MessagePart,
  Scope,
  Sentiment
} from '../shared/types'
import type { MetaCall, MetaRequest } from './bank'
import { getVersion, type ImageLoader } from './chat'
import { tx, type Db } from './db'
import { llmLang, t } from './i18n'
import type { ToolSpec } from './openrouter'
import { scopeKey } from './scopes'

// Знания: урок = комментарий «Внимание» (➕ так держать / ➖ так не надо) + обобщённое правило,
// которое LLM вывела из него. Действует на уровнях (доска / проект / общее), на доске можно выключить.

type LessonRow = {
  id: string
  sentiment: Sentiment
  comment: string
  rule: string
  model: string | null
  region: string | null
  generation_id: string | null
  asset_id: string | null
  active: number
  keywords: string
  always: number
  created_at: number
}

type ScopeRow = {
  lesson_id: string
  scope_level: Scope['level']
  scope_id: string
  project_name: string | null
  board_name: string | null
  board_project: string | null
}

function hydrate(db: Db, rows: LessonRow[]): Lesson[] {
  if (!rows.length) return []
  const scopes = db
    .prepare(
      `SELECT s.*, p.name AS project_name, b.name AS board_name, bp.name AS board_project
       FROM lesson_scopes s
       LEFT JOIN projects p ON s.scope_level = 'project' AND p.id = s.scope_id
       LEFT JOIN boards b ON s.scope_level = 'board' AND b.id = s.scope_id
       LEFT JOIN projects bp ON bp.id = b.project_id
       WHERE s.lesson_id IN (SELECT value FROM json_each(?))
       ORDER BY CASE s.scope_level WHEN 'org' THEN 0 WHEN 'project' THEN 1 ELSE 2 END`
    )
    .all(JSON.stringify(rows.map((r) => r.id))) as ScopeRow[]
  return rows.map((r) => {
    const own = scopes.filter((s) => s.lesson_id === r.id)
    return {
      id: r.id,
      sentiment: r.sentiment,
      comment: r.comment,
      rule: r.rule,
      model: r.model,
      region: r.region ? (JSON.parse(r.region) as Rect) : null,
      generationId: r.generation_id,
      assetId: r.asset_id,
      active: !!r.active,
      keywords: JSON.parse(r.keywords) as string[],
      always: !!r.always,
      scopes: own.map((s) => ({
        level: s.scope_level,
        id: s.scope_level === 'org' ? null : s.scope_id
      })),
      scopeLabels: own.map((s) =>
        s.scope_level === 'org'
          ? t('ai.common.orgScope')
          : s.scope_level === 'project'
            ? (s.project_name ?? '?')
            : `${s.board_project ?? '?'} / ${s.board_name ?? '?'}`
      ),
      createdAt: r.created_at
    }
  })
}

export function getLesson(db: Db, id: string): Lesson | null {
  const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id) as LessonRow | undefined
  return row ? hydrate(db, [row])[0] : null
}

// Уроки уровня: на доске — действующие на ней (общее + проект + доска); в проекте — общие, проекта
// и его досок; в «Общем» — все.
export function listLessons(db: Db, scope: Scope): Lesson[] {
  let where = '1'
  const args: string[] = []
  if (scope.level === 'board') {
    where = `EXISTS (SELECT 1 FROM lesson_scopes s WHERE s.lesson_id = l.id AND (
      s.scope_level = 'org'
      OR (s.scope_level = 'project' AND s.scope_id = (SELECT project_id FROM boards WHERE id = ?))
      OR (s.scope_level = 'board' AND s.scope_id = ?)))`
    args.push(scope.id ?? '', scope.id ?? '')
  } else if (scope.level === 'project') {
    where = `EXISTS (SELECT 1 FROM lesson_scopes s WHERE s.lesson_id = l.id AND (
      s.scope_level = 'org'
      OR (s.scope_level = 'project' AND s.scope_id = ?)
      OR (s.scope_level = 'board' AND s.scope_id IN (SELECT id FROM boards WHERE project_id = ?))))`
    args.push(scope.id ?? '', scope.id ?? '')
  }
  const rows = db
    .prepare(`SELECT l.* FROM lessons l WHERE ${where} ORDER BY l.created_at DESC, l.rowid DESC`)
    .all(...args) as LessonRow[]
  return hydrate(db, rows)
}

// Пока уроков немного, в промпт идут все. Дальше — подбор под бриф: длинный список размывает
// внимание модели и платится в каждом ходе чата.
export const LESSONS_IN_PROMPT = 12

const STOPWORDS = new Set(
  'для что как это или при над под без так все ещё уже тоже надо нужно можно если чтобы только очень the and with for from this that task style'.split(
    ' '
  )
)

// OR-запрос FTS5: слово без окончания как префикс, чтобы «гарнитуры» находили «гарнитура».
export function relevanceQuery(text: string): string | null {
  const stems = new Set<string>()
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    if (STOPWORDS.has(w)) continue
    stems.add(w.length >= 6 ? w.slice(0, -2) : w.length >= 4 ? w.slice(0, -1) : w)
    if (stems.size >= 40) break
  }
  return stems.size ? [...stems].map((s) => `"${s}"*`).join(' OR ') : null
}

// Бриф доски: её название, последние сообщения пользователя и суть свежей версии промпта.
export function briefFor(db: Db, boardId: string): string {
  const board = db.prepare('SELECT name FROM boards WHERE id = ?').get(boardId) as
    { name: string } | undefined
  const messages = db
    .prepare(
      `SELECT parts FROM messages WHERE board_id = ? AND role = 'user'
       ORDER BY created_at DESC, rowid DESC LIMIT 3`
    )
    .all(boardId) as { parts: string }[]
  const texts = messages.flatMap((m) =>
    (JSON.parse(m.parts) as MessagePart[]).flatMap((p) => (p.type === 'text' ? [p.text] : []))
  )
  const v = db
    .prepare('SELECT title, prompt FROM prompt_versions WHERE board_id = ? ORDER BY number DESC')
    .get(boardId) as { title: string | null; prompt: string } | undefined
  let task = v?.prompt.slice(0, 300) ?? ''
  try {
    const json = JSON.parse(v?.prompt ?? '') as { task?: unknown }
    if (typeof json.task === 'string') task = json.task
  } catch {
    // текстовый промпт
  }
  return [board?.name, ...texts, v?.title, task].filter(Boolean).join('\n')
}

// Какие из действующих уроков идут в промпт. Без подбора — привязанные к выбранной модели,
// уроки самой доски и отмеченные «всегда»; остальные места — по совпадению с брифом, затем свежие.
function pickLessons(db: Db, boardId: string, candidates: Lesson[]): Set<string> {
  if (candidates.length <= LESSONS_IN_PROMPT) return new Set(candidates.map((l) => l.id))
  const picked = new Set(
    candidates
      .filter(
        (l) => l.always || l.model || l.scopes.some((s) => s.level === 'board' && s.id === boardId)
      )
      .map((l) => l.id)
  )
  const known = new Set(candidates.map((l) => l.id))
  const query = relevanceQuery(briefFor(db, boardId))
  const ranked = query
    ? (db
        .prepare('SELECT lesson_id FROM lessons_fts WHERE lessons_fts MATCH ? ORDER BY rank')
        .all(query) as { lesson_id: string }[])
    : []
  for (const id of [...ranked.map((r) => r.lesson_id), ...candidates.map((l) => l.id)]) {
    if (picked.size >= LESSONS_IN_PROMPT) break
    if (known.has(id)) picked.add(id)
  }
  return picked
}

// Уроки доски для полосы над чатом: выключен ли на доске, действует ли при выбранной модели,
// попал ли в промпт при подборе под бриф.
export function lessonsForBoard(db: Db, boardId: string, imageModel: string | null): BoardLesson[] {
  const off = new Set(
    (
      db.prepare('SELECT lesson_id FROM board_lessons_off WHERE board_id = ?').all(boardId) as {
        lesson_id: string
      }[]
    ).map((r) => r.lesson_id)
  )
  const lessons = listLessons(db, { level: 'board', id: boardId }).filter((l) => l.active)
  const applies = (l: Lesson): boolean => !l.model || l.model === imageModel
  const picked = pickLessons(
    db,
    boardId,
    lessons.filter((l) => !off.has(l.id) && applies(l))
  )
  return lessons.map((lesson) => ({
    lesson,
    off: off.has(lesson.id),
    applies: applies(lesson),
    picked: picked.has(lesson.id)
  }))
}

// Уроки, которые уходят в системный промпт чата доски.
export function boardLessonsPrompt(
  db: Db,
  boardId: string,
  imageModel: string | null
): string | null {
  const live = lessonsForBoard(db, boardId, imageModel).filter((x) => x.picked)
  if (!live.length) return null
  return [
    'Уроки из прошлых разборов (пользователь их подтвердил). Учитывай их в каждом промпте; если урок мешает задаче, скажи об этом:',
    ...live.map(
      ({ lesson: l }) =>
        `- ${l.sentiment === 'plus' ? '➕ так держать' : '➖ так не надо'}: ${l.rule}${
          l.model ? ` (только для ${modelShort(l.model)})` : ''
        }`
    )
  ].join('\n')
}

function cleanScopes(db: Db, scopes: Scope[]): [Scope['level'], string][] {
  const out = new Map<string, [Scope['level'], string]>()
  for (const s of scopes) {
    const [level, id] = scopeKey(s)
    if (level === 'project' && !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) continue
    if (level === 'board' && !db.prepare('SELECT 1 FROM boards WHERE id = ?').get(id)) continue
    if (level !== 'org' && level !== 'project' && level !== 'board') continue
    out.set(`${level}|${id}`, [level, id])
  }
  return [...out.values()]
}

function writeScopes(db: Db, lessonId: string, scopes: [Scope['level'], string][]): void {
  db.prepare('DELETE FROM lesson_scopes WHERE lesson_id = ?').run(lessonId)
  const insert = db.prepare(
    'INSERT INTO lesson_scopes (lesson_id, scope_level, scope_id) VALUES (?, ?, ?)'
  )
  for (const [level, id] of scopes) insert.run(lessonId, level, id)
}

export function createLesson(db: Db, input: LessonInput, now = Date.now()): Lesson {
  const rule = input.rule.trim()
  if (!rule) throw new Error(t('ai.lessons.emptyRule'))
  const comment = input.comment.trim()
  if (!comment) throw new Error(t('ai.lessons.emptyComment'))
  if (input.sentiment !== 'plus' && input.sentiment !== 'minus')
    throw new Error(t('ai.lessons.needSentiment'))
  const scopes = cleanScopes(db, input.scopes)
  if (!scopes.length) throw new Error(t('ai.lessons.needScope'))
  const asset = input.generationId
    ? (db.prepare('SELECT asset_id FROM generations WHERE id = ?').get(input.generationId) as
        { asset_id: string | null } | undefined)
    : undefined
  const id = randomUUID()
  tx(db, () => {
    db.prepare(
      `INSERT INTO lessons (id, sentiment, comment, rule, model, region, generation_id, asset_id, active, keywords, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      id,
      input.sentiment,
      comment,
      rule,
      input.model || null,
      input.region ? JSON.stringify(input.region) : null,
      asset ? input.generationId : null,
      asset?.asset_id ?? null,
      JSON.stringify(input.keywords ?? []),
      now
    )
    writeScopes(db, id, scopes)
  })
  return getLesson(db, id)!
}

export function updateLesson(db: Db, id: string, patch: LessonPatch): void {
  if (!getLesson(db, id)) throw new Error(t('ai.lessons.notFound'))
  tx(db, () => {
    if (patch.rule !== undefined) {
      const rule = patch.rule.trim()
      if (!rule) throw new Error(t('ai.lessons.emptyRule'))
      db.prepare('UPDATE lessons SET rule = ? WHERE id = ?').run(rule, id)
    }
    if (patch.active !== undefined)
      db.prepare('UPDATE lessons SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, id)
    if (patch.always !== undefined)
      db.prepare('UPDATE lessons SET always = ? WHERE id = ?').run(patch.always ? 1 : 0, id)
    if (patch.model !== undefined)
      db.prepare('UPDATE lessons SET model = ? WHERE id = ?').run(patch.model || null, id)
    if (patch.scopes) {
      const scopes = cleanScopes(db, patch.scopes)
      if (!scopes.length) throw new Error(t('ai.lessons.scopeRequired'))
      writeScopes(db, id, scopes)
    }
  })
}

// Удаляет урок; возвращает картинку-источник — кандидат на чистку хранилища.
export function removeLesson(db: Db, id: string): string[] {
  const l = getLesson(db, id)
  db.prepare('DELETE FROM lessons WHERE id = ?').run(id)
  return l?.assetId ? [l.assetId] : []
}

export function setBoardOff(db: Db, boardId: string, lessonId: string, off: boolean): void {
  if (off)
    db.prepare('INSERT OR IGNORE INTO board_lessons_off (board_id, lesson_id) VALUES (?, ?)').run(
      boardId,
      lessonId
    )
  else
    db.prepare('DELETE FROM board_lessons_off WHERE board_id = ? AND lesson_id = ?').run(
      boardId,
      lessonId
    )
}

// ---- дистилляция правила ----

export const LESSON_TOOL: ToolSpec = {
  type: 'function',
  function: {
    name: 'save_lesson',
    description: 'Сохранить урок: обобщённое правило из комментария пользователя.',
    parameters: {
      type: 'object',
      properties: {
        rule: {
          type: 'string',
          description:
            'Правило для будущих промптов, 1–2 предложения, повелительно и конкретно. Пример: «маскот с гарнитурой: явно указывать, где кончается микрофон».'
        },
        model_specific: {
          type: 'boolean',
          description:
            'По умолчанию false. true — только если пользователь прямо пишет про модель или это известная слабость модели генерации (коверкает текст, лишние пальцы), а не принцип композиции или стиля.'
        },
        keywords: {
          type: 'array',
          items: { type: 'string' },
          description:
            '5–12 слов, по которым урок найдётся под похожую задачу: предмет, приём, стиль. И по-русски, и по-английски (микрофон, headset, контур, outline).'
        }
      },
      required: ['rule', 'model_specific', 'keywords']
    }
  }
}

export async function buildDistillRequest(
  db: Db,
  input: DistillInput,
  model: string,
  loadImage: ImageLoader
): Promise<{ req: MetaRequest; boardId: string; projectId: string }> {
  const comment = input.comment.trim()
  if (!comment) throw new Error(t('ai.lessons.emptyComment'))
  const g = db
    .prepare(
      `SELECT g.model, g.asset_id, g.version_id, g.aspect_ratio, g.board_id, b.project_id
       FROM generations g JOIN boards b ON b.id = g.board_id WHERE g.id = ?`
    )
    .get(input.generationId) as
    | {
        model: string
        asset_id: string | null
        version_id: string
        aspect_ratio: string
        board_id: string
        project_id: string
      }
    | undefined
  if (!g?.asset_id) throw new Error(t('ai.common.generationNotFound'))
  const v = getVersion(db, g.version_id)
  const levels = input.scopes.map((s) =>
    s.level === 'org' ? 'вся система' : s.level === 'project' ? 'проект' : 'доска'
  )
  const region = input.region
    ? `Комментарий относится к области: x ${Math.round(input.region.x)}–${Math.round(
        input.region.x + input.region.w
      )}%, y ${Math.round(input.region.y)}–${Math.round(input.region.y + input.region.h)}% (обведена на картинке).`
    : ''
  const image = await loadImage(input.regionAssetId ?? g.asset_id)
  const text = [
    `Оценка: ${input.sentiment === 'plus' ? '➕ так держать' : '➖ так не надо'}.`,
    `Комментарий пользователя: «${comment}»`,
    region,
    `Урок будет действовать на уровне: ${levels.join(', ') || 'доска'}.`,
    `Модель генерации: ${g.model}, кадр ${g.aspect_ratio}.`,
    v ? `Промпт этой картинки:\n${v.prompt.slice(0, 6000)}` : ''
  ]
    .filter(Boolean)
    .join('\n')
  const lang = llmLang()
  return {
    boardId: g.board_id,
    projectId: g.project_id,
    req: {
      model,
      messages: [
        {
          role: 'system',
          content: [
            'Ты помогаешь арт-директору копить уроки по генерации рекламных картинок.',
            'Из комментария пользователя к картинке выведи обобщённое правило для будущих промптов: что повторять (➕) или чего избегать и как это обойти (➖).',
            `Правило должно быть применимо к другим картинкам того же уровня, без деталей этой конкретной картинки, если они не нужны. Пиши ${lang.inLang}, 1–2 предложения. Ответ — только инструментом save_lesson.`,
            lang.directive
          ]
            .filter((s) => s !== null)
            .join('\n')
        },
        {
          role: 'user',
          content: [
            { type: 'text', text },
            ...(image ? [{ type: 'image_url' as const, image_url: { url: image } }] : [])
          ]
        }
      ],
      tools: [LESSON_TOOL],
      tool_choice: { type: 'function', function: { name: 'save_lesson' } }
    }
  }
}

export function parseDistill(res: Awaited<ReturnType<MetaCall>>): Omit<Distilled, 'costUsd'> {
  const raw = res.toolCalls.find((c) => c.name === 'save_lesson')?.arguments ?? res.content
  let a: { rule?: unknown; model_specific?: unknown; keywords?: unknown }
  try {
    a = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    // модель ответила текстом: это и есть правило
    if (raw.trim()) return { rule: raw.trim().slice(0, 600), modelSpecific: false, keywords: [] }
    throw new Error(t('ai.common.noRule'))
  }
  // оценку ➕/➖ приложение ставит само: модель иногда дублирует её в начале правила
  const rule = typeof a.rule === 'string' ? a.rule.trim().replace(/^[➕➖+−-]\s*/u, '') : ''
  if (!rule) throw new Error(t('ai.common.noRule'))
  const keywords = Array.isArray(a.keywords)
    ? [...new Set(a.keywords.filter((k): k is string => typeof k === 'string' && !!k.trim()))]
    : []
  return { rule, modelSpecific: a.model_specific === true, keywords: keywords.slice(0, 20) }
}

export async function distill(
  db: Db,
  input: DistillInput,
  deps: { call: MetaCall; model: string; loadImage: ImageLoader }
): Promise<Distilled> {
  const { req, boardId, projectId } = await buildDistillRequest(
    db,
    input,
    deps.model,
    deps.loadImage
  )
  const res = await deps.call(req)
  const cost = res.usage?.cost ?? null
  if (cost !== null)
    db.prepare(
      `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
       VALUES ('meta', ?, ?, 'lesson', ?, ?, ?, ?)`
    ).run(deps.model, cost, input.generationId, boardId, projectId, Date.now())
  return { ...parseDistill(res), costUsd: cost }
}
