import { randomUUID } from 'node:crypto'
import { jsonDiag } from './log'
import { normalizePrompt } from '../shared/gen'
import { compositionHint } from '../shared/purposes'
import type {
  Agent,
  AgentFeedback,
  AgentFeedbackInput,
  AgentInput,
  AgentMode,
  AgentPatch,
  AgentRef,
  AgentRefPatch,
  AgentRun,
  AgentRunInput,
  AgentRunStatus,
  AgentRunVersion,
  AnalysisStatus,
  DistilledPlaybook,
  GenAgentMark,
  GenFeed,
  GenParams,
  GenRef,
  PromptVersion,
  Verdict
} from '../shared/types'
import { getAsset } from './assets'
import type { MetaCall, MetaRequest } from './bank'
import { PROPOSE_PROMPT_TOOL, type AgentTurn, type ImageLoader } from './chat'
import { tx, type Db } from './db'
import { enqueue, feedWhere } from './generations'
import { OpenRouterError, type ChatResult, type ToolSpec } from './openrouter'
import { llmLang, t } from './i18n'
import { getPurposes, listPurposes } from './purposes'

// Агент — специализированный арт-директор («креативы под найм водителей», «карусели»).
// Обучение в два слоя:
// 1. референсы: каждая картинка разбирается LLM в подробное JSON-дерево с фиксированными блоками
//    верхнего уровня, поэтому блоки разных референсов взаимозаменяемы и их можно смешивать;
// 2. оценки: каждая картинка по промпту агента получает «засчитано / не засчитано» и комментарий,
//    оценки идут в следующую сборку промптов и сворачиваются в выводы (playbook).
// Промпты агента — обычные версии на доске, картинки — обычные генерации общей очереди:
// банк, «В работу», «Внимание» и учёт расходов работают для них как для всего остального.

const NAME_MAX = 80
const BRIEF_MAX = 4000
const NOTE_MAX = 1000
const PLAYBOOK_MAX = 8000
const COMMENT_MAX = 1000
const TASK_MAX = 4000
export const VARIANTS_MAX = 6
export const IMAGES_MAX = 4
// сколько картинок стиля подаём в модель генерации в режиме style
const STYLE_IMAGES_MAX = 4
// бюджеты промпта сборки: разборы референсов и оценки
export const REFS_PROMPT_MAX_CHARS = 120_000
const FEEDBACK_IN_PROMPT = 30
const FEEDBACK_PROMPT_MAX_CHARS = 16_000
// Потолки ответа LLM в токенах. Без них OpenRouter резервирует максимум модели (65k у Opus 5.5) и
// отклоняет запрос при небольшом остатке на ключе. Плотный разбор занимает около 5k токенов.
const BREAKDOWN_MAX_TOKENS = 16_000
const VARIANT_MAX_TOKENS = 4_000
const PLAYBOOK_MAX_TOKENS = 4_000

// Блоки верхнего уровня разбора. Набор фиксирован: только так «композиция от R3, цвет от R7» имеет смысл.
// Функция, а не константа: persuasion и weaknesses модель пишет на языке интерфейса.
const breakdownBlocks = (inLang = llmLang().inLang): Record<string, string> => ({
  format:
    'aspect ratio, orientation, medium (photo / 3D render / illustration / collage / screenshot-style), likely placement',
  concept: 'core idea in one line, hook, emotional trigger, who it speaks to, the offer',
  composition:
    'layout grid, focal point, reading order, where each element sits in % of the frame, negative space, text zones, depth layers, balance',
  subject:
    'main subject(s): who or what, pose and action, expression, wardrobe, props, scale in frame',
  environment: 'setting, background, time of day, weather, surfaces, secondary objects',
  style: 'rendering technique, realism level, aesthetic, era, texture and grain, finish',
  color:
    'palette as hex with the role of each color, dominant and accent, contrast, temperature, saturation',
  lighting: 'light type, direction, hardness, contrast, shadows, highlights, mood',
  camera: 'shot type, angle, lens feel, depth of field, perspective, distortion',
  typography:
    'every text element separately (headline, subheadline, body, cta, badges, numbers): exact text, font style, weight, case, color, size relative to frame, position, effects; hierarchy',
  graphic_elements:
    'shapes, frames, stickers, arrows, icons, dividers, overlays, gradients, textures, buttons, UI imitations',
  branding: 'logo: where and how big, brand colors, brand devices, legal lines',
  copy: 'all text on the image verbatim in reading order, language, tone of voice, numbers and claims',
  persuasion: `${inLang}: почему креатив работает на аудиторию, что останавливает скролл, какие триггеры и доказательства, порядок считывания смысла`,
  weaknesses: `${inLang}: что в креативе слабо или спорно, чего не стоит повторять`,
  negative: 'what is deliberately absent and must stay absent to keep the look'
})
const BREAKDOWN_KEYS = Object.keys(breakdownBlocks())

// Блоки, которые агент кладёт в промпт для модели генерации. Смысловые блоки разбора (concept,
// persuasion, weaknesses, copy) в картинку не идут: их выводы воплощаются в остальных.
const PROMPT_BLOCKS =
  'task, composition, subject, environment, style, color, lighting, camera, typography, graphic_elements, branding, negative'

// Подпись режима в промпте сборки (видит только модель). Пользователю — t('ai.agents.mode.*').
const MODE_LABEL: Record<AgentMode, string> = { mix: 'микс', style: 'стиль', auto: 'авто' }

// «по-русски» → «По-русски»: вставка языка в начало фразы промпта.
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return null
  }
}

// Модель с обязательным reasoning не принимает принудительный вызов инструмента: OpenRouter отвечает
// 400 ещё до генерации, денег не берут. Тогда повторяем без tool_choice: системный промпт и так
// требует ответ инструментом, а разбор ответа читает и JSON из текста.
// Так ведёт себя Opus 5.5: «tool_choice: type "tool" and "any" are not supported for this model».
// Отказавшуюся модель запоминаем до перезапуска: дальше запросы к ней сразу идут без принуждения.
export function withToolFallback(call: MetaCall, onFallback?: (model: string) => void): MetaCall {
  const refused = new Set<string>()
  const free = (req: MetaRequest): MetaRequest => {
    const rest = { ...req }
    delete rest.tool_choice
    return rest
  }
  return async (req) => {
    if (req.tool_choice && refused.has(req.model)) return call(free(req))
    try {
      return await call(req)
    } catch (e) {
      const unsupported =
        req.tool_choice &&
        e instanceof OpenRouterError &&
        e.status === 400 &&
        /tool_choice|thinking|reasoning/i.test(e.message)
      if (!unsupported) throw e
      refused.add(req.model)
      onFallback?.(req.model)
      return call(free(req))
    }
  }
}

function cleanName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error(t('ai.agents.emptyName'))
  if (n.length > NAME_MAX) throw new Error(t('ai.agents.nameTooLong', { max: NAME_MAX }))
  return n
}

function cleanPurposes(db: Db, ids: string[] | undefined): string {
  const known = new Set(listPurposes(db).map((p) => p.id))
  return JSON.stringify([...new Set(ids ?? [])].filter((id) => known.has(id)))
}

// ---- агенты ----

type AgentRow = {
  id: string
  name: string
  brief: string
  purposes: string
  playbook: string | null
  playbook_at: number | null
  board_id: string | null
  created_at: number
  updated_at: number
  refs: number
  refs_ready: number
  good: number
  bad: number
  fresh: number
  covers: string
}

const AGENT_SELECT = `
  SELECT a.*,
    (SELECT COUNT(*) FROM agent_refs r WHERE r.agent_id = a.id) AS refs,
    (SELECT COUNT(*) FROM agent_refs r
      WHERE r.agent_id = a.id AND r.analysis = 'done' AND r.active = 1) AS refs_ready,
    (SELECT COUNT(*) FROM agent_feedback f WHERE f.agent_id = a.id AND f.verdict = 'good') AS good,
    (SELECT COUNT(*) FROM agent_feedback f WHERE f.agent_id = a.id AND f.verdict = 'bad') AS bad,
    (SELECT COUNT(*) FROM agent_feedback f
      WHERE f.agent_id = a.id AND f.updated_at > COALESCE(a.playbook_at, 0)) AS fresh,
    (SELECT json_group_array(asset_id) FROM (
       SELECT r.asset_id FROM agent_refs r WHERE r.agent_id = a.id
       ORDER BY r.created_at, r.rowid LIMIT 4)) AS covers
  FROM agents a`

const toAgent = (r: AgentRow): Agent => ({
  id: r.id,
  name: r.name,
  brief: r.brief,
  purposeIds: JSON.parse(r.purposes) as string[],
  playbook: r.playbook,
  playbookAt: r.playbook_at,
  boardId: r.board_id,
  refs: r.refs,
  refsReady: r.refs_ready,
  good: r.good,
  bad: r.bad,
  freshFeedback: r.fresh,
  covers: JSON.parse(r.covers) as string[],
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export function listAgents(db: Db): Agent[] {
  return (db.prepare(`${AGENT_SELECT} ORDER BY a.created_at, a.rowid`).all() as AgentRow[]).map(
    toAgent
  )
}

export function getAgent(db: Db, id: string): Agent | null {
  const row = db.prepare(`${AGENT_SELECT} WHERE a.id = ?`).get(id) as AgentRow | undefined
  return row ? toAgent(row) : null
}

function mustAgent(db: Db, id: string): Agent {
  const a = getAgent(db, id)
  if (!a) throw new Error(t('ai.agents.notFound'))
  return a
}

export function createAgent(db: Db, input: AgentInput, now = Date.now()): Agent {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO agents (id, name, brief, purposes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    cleanName(input.name),
    (input.brief ?? '').trim().slice(0, BRIEF_MAX),
    cleanPurposes(db, input.purposeIds),
    now,
    now
  )
  return getAgent(db, id)!
}

export function updateAgent(db: Db, id: string, patch: AgentPatch, now = Date.now()): Agent {
  mustAgent(db, id)
  tx(db, () => {
    if (patch.name !== undefined)
      db.prepare('UPDATE agents SET name = ? WHERE id = ?').run(cleanName(patch.name), id)
    if (patch.brief !== undefined)
      db.prepare('UPDATE agents SET brief = ? WHERE id = ?').run(
        patch.brief.trim().slice(0, BRIEF_MAX),
        id
      )
    if (patch.purposeIds !== undefined)
      db.prepare('UPDATE agents SET purposes = ? WHERE id = ?').run(
        cleanPurposes(db, patch.purposeIds),
        id
      )
    if (patch.playbook !== undefined) {
      db.prepare('UPDATE agents SET playbook = ? WHERE id = ?').run(
        patch.playbook?.trim().slice(0, PLAYBOOK_MAX) || null,
        id
      )
      // выводы, собранные LLM, учли все текущие оценки; ручная правка их не учитывает
      if (patch.playbookDistilled)
        db.prepare('UPDATE agents SET playbook_at = ? WHERE id = ?').run(now, id)
    }
    db.prepare('UPDATE agents SET updated_at = ? WHERE id = ?').run(now, id)
  })
  return getAgent(db, id)!
}

// Удаляет агента с референсами, запусками и оценками. Версии и генерации на досках остаются.
// Возвращает картинки агента — кандидаты на чистку хранилища.
export function removeAgent(db: Db, id: string): string[] {
  const rows = db
    .prepare(
      `SELECT asset_id AS id FROM agent_refs WHERE agent_id = :id
       UNION SELECT asset_id FROM agent_feedback WHERE agent_id = :id AND asset_id IS NOT NULL`
    )
    .all({ id }) as { id: string }[]
  db.prepare('DELETE FROM agents WHERE id = ?').run(id)
  return rows.map((r) => r.id)
}

// ---- референсы ----

type RefRow = {
  id: string
  agent_id: string
  asset_id: string
  title: string | null
  summary: string | null
  note: string | null
  breakdown: string | null
  analysis: AnalysisStatus
  analysis_error: string | null
  model: string | null
  cost_usd: number | null
  active: number
  created_at: number
  updated_at: number
  width: number
  height: number
  good: number
  bad: number
}

const REF_SELECT = `
  SELECT r.*, a.width, a.height,
    (SELECT COUNT(*) FROM agent_feedback f, json_each(f.used_refs) j
      WHERE f.agent_id = r.agent_id AND f.verdict = 'good' AND j.value = r.id) AS good,
    (SELECT COUNT(*) FROM agent_feedback f, json_each(f.used_refs) j
      WHERE f.agent_id = r.agent_id AND f.verdict = 'bad' AND j.value = r.id) AS bad
  FROM agent_refs r JOIN assets a ON a.id = r.asset_id`

const toRef = (r: RefRow): AgentRef => ({
  id: r.id,
  agentId: r.agent_id,
  assetId: r.asset_id,
  width: r.width,
  height: r.height,
  title: r.title,
  summary: r.summary,
  note: r.note,
  breakdown: r.breakdown ? (JSON.parse(r.breakdown) as Record<string, unknown>) : null,
  analysis: r.analysis,
  analysisError: r.analysis_error,
  model: r.model,
  costUsd: r.cost_usd,
  active: !!r.active,
  good: r.good,
  bad: r.bad,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

// Новые сверху: свежезагруженное видно сразу.
export function listRefs(db: Db, agentId: string): AgentRef[] {
  return (
    db
      .prepare(`${REF_SELECT} WHERE r.agent_id = ? ORDER BY r.created_at DESC, r.rowid DESC`)
      .all(agentId) as RefRow[]
  ).map(toRef)
}

export function getRef(db: Db, id: string): AgentRef | null {
  const row = db.prepare(`${REF_SELECT} WHERE r.id = ?`).get(id) as RefRow | undefined
  return row ? toRef(row) : null
}

// Картинки из хранилища — в референсы агента. Уже добавленная картинка не дублируется.
export function addRefs(db: Db, agentId: string, assetIds: string[], now = Date.now()): AgentRef[] {
  mustAgent(db, agentId)
  const insert = db.prepare(
    `INSERT OR IGNORE INTO agent_refs (id, agent_id, asset_id, analysis, created_at, updated_at)
     VALUES (?, ?, ?, 'pending', ?, ?)`
  )
  tx(db, () => {
    // порядок загрузки сохраняется: created_at растёт внутри пачки
    ;[...new Set(assetIds)].forEach((assetId, i) => {
      if (!getAsset(db, assetId)) throw new Error(t('ai.common.imageNotInStorage'))
      insert.run(randomUUID(), agentId, assetId, now + i, now + i)
    })
  })
  return listRefs(db, agentId)
}

export function updateRef(db: Db, id: string, patch: AgentRefPatch, now = Date.now()): void {
  if (!getRef(db, id)) throw new Error(t('ai.agents.refNotFound'))
  tx(db, () => {
    if (patch.title !== undefined)
      db.prepare('UPDATE agent_refs SET title = ? WHERE id = ?').run(
        patch.title?.trim().slice(0, 120) || null,
        id
      )
    if (patch.note !== undefined)
      db.prepare('UPDATE agent_refs SET note = ? WHERE id = ?').run(
        patch.note?.trim().slice(0, NOTE_MAX) || null,
        id
      )
    if (patch.breakdown !== undefined) {
      if (!isRecord(patch.breakdown) || !Object.keys(patch.breakdown).length)
        throw new Error(t('ai.agents.breakdownNotObject'))
      // ручной разбор считается готовым, даже если автоматический упал
      db.prepare(
        `UPDATE agent_refs SET breakdown = ?, analysis = 'done', analysis_error = NULL WHERE id = ?`
      ).run(JSON.stringify(patch.breakdown), id)
    }
    if (patch.active !== undefined)
      db.prepare('UPDATE agent_refs SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, id)
    db.prepare('UPDATE agent_refs SET updated_at = ? WHERE id = ?').run(now, id)
  })
}

// Возвращает картинку референса — кандидата на чистку хранилища.
export function removeRef(db: Db, id: string): string[] {
  const row = db.prepare('SELECT asset_id FROM agent_refs WHERE id = ?').get(id) as
    { asset_id: string } | undefined
  if (!row) return []
  db.prepare('DELETE FROM agent_refs WHERE id = ?').run(id)
  return [row.asset_id]
}

export function requestRefAnalysis(db: Db, id: string): void {
  db.prepare(
    `UPDATE agent_refs SET analysis = 'pending', analysis_error = NULL
     WHERE id = ? AND analysis != 'running'`
  ).run(id)
}

// Разборы, оборванные закрытием приложения, снова в очередь.
export function requeueInterruptedRefs(db: Db): void {
  db.prepare(`UPDATE agent_refs SET analysis = 'pending' WHERE analysis = 'running'`).run()
}

// ---- разбор референса в JSON-дерево ----

const breakdownTool = (inLang: string): ToolSpec => ({
  type: 'function',
  function: {
    name: 'save_breakdown',
    description: 'Сохранить разбор референса: название, приём и подробное JSON-дерево.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: `Как назвать этот стиль в списке: 2–5 слов, ${inLang}.`
        },
        summary: {
          type: 'string',
          description: `В чём приём и почему он работает: 1–2 предложения, ${inLang}.`
        },
        breakdown: {
          type: 'object',
          description:
            'Дерево разбора. Ключи верхнего уровня строго из списка; блок, которого на картинке нет, — null. Внутри блока — вложенные объекты и массивы любой глубины.',
          properties: Object.fromEntries(
            Object.entries(breakdownBlocks(inLang)).map(([k, description]) => [
              k,
              { type: ['object', 'array', 'string', 'null'], description }
            ])
          ),
          required: BREAKDOWN_KEYS
        }
      },
      required: ['title', 'summary', 'breakdown']
    }
  }
})

export async function buildBreakdownRequest(
  db: Db,
  refId: string,
  model: string,
  loadImage: ImageLoader
): Promise<MetaRequest> {
  const ref = getRef(db, refId)
  if (!ref) throw new Error(t('ai.agents.refNotFound'))
  const agent = mustAgent(db, ref.agentId)
  const image = await loadImage(ref.assetId)
  if (!image) throw new Error(t('ai.agents.refFileUnavailable'))
  const lang = llmLang()
  return {
    model,
    messages: [
      {
        role: 'system',
        content: [
          `Ты разбираешь рекламный креатив-референс для агента Render Bender «${agent.name}».`,
          agent.brief ? `Специализация агента: ${agent.brief}` : null,
          '',
          'Разложи картинку в максимально подробное JSON-дерево: такое, по которому модель генерации воссоздала бы её почти один в один, а арт-директор взял бы любой блок отдельно и смешал с блоками других референсов.',
          '- Ответ только инструментом save_breakdown.',
          `- Ключи верхнего уровня breakdown фиксированы, чтобы блоки разных референсов были взаимозаменяемы: ${BREAKDOWN_KEYS.join(', ')}. Блок, которого на картинке нет, — null. Внутри блока детализируй без ограничений: вложенные объекты и массивы, каждый элемент отдельно.`,
          '- Описывай на английском, конкретно и измеримо: положение и размер в процентах кадра, цвета в hex, пропорции, толщины, углы, количество. Никаких «красиво» и «современно» без того, что именно это даёт.',
          '- Текст с картинки (copy, typography.*.text) — дословно, на языке оригинала.',
          `- persuasion и weaknesses — ${lang.inLang}: почему креатив работает на аудиторию, что останавливает скролл, и что в нём слабо. Это главное для агента: он решает, какие приёмы повторять.`,
          '- Не оценивай общими словами и не выдумывай того, чего на картинке не видно.',
          lang.directive
        ]
          .filter((s) => s !== null)
          .join('\n')
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: ref.note
              ? `Что пользователь считает важным в этом референсе: ${ref.note}\n\nРазбери референс.`
              : 'Разбери референс.'
          },
          { type: 'image_url', image_url: { url: image } }
        ]
      }
    ],
    tools: [breakdownTool(lang.inLang)],
    tool_choice: { type: 'function', function: { name: 'save_breakdown' } },
    max_tokens: BREAKDOWN_MAX_TOKENS
  }
}

export interface Breakdown {
  title: string | null
  summary: string | null
  breakdown: Record<string, unknown>
}

// Аргументы save_breakdown; без вызова инструмента — JSON из текста ответа.
export function parseBreakdown(
  res: Pick<ChatResult, 'content' | 'toolCalls'> & { finishReason?: string | null }
): Breakdown {
  const raw = res.toolCalls.find((c) => c.name === 'save_breakdown')?.arguments ?? res.content
  const a = safeJson(raw)
  if (!isRecord(a))
    throw new Error(
      res.finishReason === 'length' ? t('ai.agents.breakdownCut') : t('ai.agents.noBreakdown')
    )
  // модель иногда отдаёт дерево строкой с JSON или сразу блоками без обёртки
  const tree = typeof a.breakdown === 'string' ? safeJson(a.breakdown) : a.breakdown
  const blocks = isRecord(tree)
    ? tree
    : Object.fromEntries(Object.entries(a).filter(([k]) => BREAKDOWN_KEYS.includes(k)))
  const filled = Object.fromEntries(Object.entries(blocks).filter(([, v]) => v !== undefined))
  if (!Object.values(filled).some((v) => v !== null && v !== ''))
    throw new Error(t('ai.agents.emptyBreakdown'))
  return { title: str(a.title)?.slice(0, 120) ?? null, summary: str(a.summary), breakdown: filled }
}

export interface RefAnalyzerDeps {
  db: Db
  call: MetaCall
  loadImage: ImageLoader
  model: () => string
  onUpdate: () => void
  log?: (level: 'info' | 'warn', msg: string, data: Record<string, unknown>) => void
  concurrency?: number
}

export interface RefAnalyzer {
  kick(): void
  // для тестов: дождаться, пока очередь разбора опустеет
  idle(): Promise<void>
}

// Очередь разбора референсов: статус в базе, не больше concurrency запросов сразу.
export function createRefAnalyzer(deps: RefAnalyzerDeps): RefAnalyzer {
  const { db } = deps
  const concurrency = deps.concurrency ?? 2
  let running = 0
  let waiters: (() => void)[] = []
  const next = db.prepare(
    `SELECT id FROM agent_refs WHERE analysis = 'pending' ORDER BY created_at, rowid LIMIT 1`
  )

  const run = async (id: string): Promise<void> => {
    const model = deps.model()
    let cost: number | null = null
    // ответ модели — для лога, если разбор не распарсился
    let res: Awaited<ReturnType<MetaCall>> | null = null
    try {
      const req = await buildBreakdownRequest(db, id, model, deps.loadImage)
      res = await deps.call(req)
      cost = res.usage?.cost ?? null
      if (cost !== null)
        db.prepare(
          `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, created_at)
           VALUES ('chat', ?, ?, 'agent_ref', ?, ?)`
        ).run(model, cost, id, Date.now())
      const b = parseBreakdown(res)
      // название, которое пользователь уже дал или поправил, разбор не затирает
      db.prepare(
        `UPDATE agent_refs SET analysis = 'done', analysis_error = NULL, title = COALESCE(title, ?),
           summary = ?, breakdown = ?, model = ?, cost_usd = ?, updated_at = ? WHERE id = ?`
      ).run(b.title, b.summary, JSON.stringify(b.breakdown), model, cost, Date.now(), id)
      deps.log?.('info', 'ref analyzed', { id, model, cost })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      db.prepare(
        `UPDATE agent_refs SET analysis = 'failed', analysis_error = ?, model = ?,
           cost_usd = COALESCE(?, cost_usd) WHERE id = ?`
      ).run(error, model, cost, id)
      deps.log?.('warn', 'ref analysis failed', {
        id,
        model,
        error,
        cost,
        finish: res?.finishReason ?? null,
        tools: res?.toolCalls.map((c) => c.name) ?? null,
        ...(res ? jsonDiag(res.toolCalls[0]?.arguments ?? res.content) : {})
      })
    }
  }

  const kick = (): void => {
    while (running < concurrency) {
      const job = next.get() as { id: string } | undefined
      if (!job) break
      db.prepare(`UPDATE agent_refs SET analysis = 'running' WHERE id = ?`).run(job.id)
      running++
      deps.onUpdate()
      void run(job.id).finally(() => {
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

// ---- оценки ----

type FeedbackRow = {
  id: string
  agent_id: string
  generation_id: string | null
  asset_id: string | null
  verdict: Verdict
  comment: string
  title: string | null
  idea: string | null
  prompt: string
  task: string | null
  mode: AgentMode | null
  used_refs: string
  model: string | null
  created_at: number
  updated_at: number
}

const toFeedback = (r: FeedbackRow): AgentFeedback => ({
  id: r.id,
  agentId: r.agent_id,
  generationId: r.generation_id,
  assetId: r.asset_id,
  verdict: r.verdict,
  comment: r.comment,
  title: r.title,
  idea: r.idea,
  prompt: r.prompt,
  task: r.task,
  mode: r.mode,
  usedRefs: JSON.parse(r.used_refs) as string[],
  model: r.model,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export function listFeedback(db: Db, agentId: string): AgentFeedback[] {
  return (
    db
      .prepare(
        'SELECT * FROM agent_feedback WHERE agent_id = ? ORDER BY updated_at DESC, rowid DESC'
      )
      .all(agentId) as FeedbackRow[]
  ).map(toFeedback)
}

const checkVerdict = (v: unknown): Verdict => {
  if (v !== 'good' && v !== 'bad') throw new Error(t('ai.agents.badVerdict'))
  return v
}

// Оценка готовой картинки по промпту агента. Снимок концепта и промпта хранится в оценке:
// она переживает удаление картинки, версии и доски. Повторная оценка заменяет прежнюю.
export function rate(db: Db, input: AgentFeedbackInput, now = Date.now()): AgentFeedback {
  const verdict = checkVerdict(input.verdict)
  const g = db
    .prepare(
      `SELECT g.id, g.status, g.asset_id, g.model, v.title, v.prompt,
         av.agent_id, av.used_refs, av.idea, r.task, r.mode
       FROM generations g
       JOIN prompt_versions v ON v.id = g.version_id
       LEFT JOIN agent_variants av ON av.version_id = g.version_id
       LEFT JOIN agent_runs r ON r.id = av.run_id
       WHERE g.id = ?`
    )
    .get(input.generationId) as
    | {
        id: string
        status: string
        asset_id: string | null
        model: string
        title: string | null
        prompt: string
        agent_id: string | null
        used_refs: string | null
        idea: string | null
        task: string | null
        mode: AgentMode | null
      }
    | undefined
  if (!g) throw new Error(t('ai.common.generationNotFound'))
  if (!g.agent_id) throw new Error(t('ai.agents.notByAgent'))
  if (g.status !== 'done' || !g.asset_id) throw new Error(t('ai.agents.rateOnlyDone'))
  db.prepare(
    `INSERT INTO agent_feedback (id, agent_id, generation_id, asset_id, verdict, comment, title, idea,
       prompt, task, mode, used_refs, model, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(generation_id) DO UPDATE SET verdict = excluded.verdict, comment = excluded.comment,
       updated_at = excluded.updated_at`
  ).run(
    randomUUID(),
    g.agent_id,
    g.id,
    g.asset_id,
    verdict,
    input.comment.trim().slice(0, COMMENT_MAX),
    g.title,
    g.idea,
    g.prompt,
    g.task,
    g.mode,
    g.used_refs ?? '[]',
    g.model,
    now,
    now
  )
  return toFeedback(
    db.prepare('SELECT * FROM agent_feedback WHERE generation_id = ?').get(g.id) as FeedbackRow
  )
}

export function updateFeedback(
  db: Db,
  id: string,
  patch: { verdict?: Verdict; comment?: string },
  now = Date.now()
): void {
  if (patch.verdict !== undefined)
    db.prepare('UPDATE agent_feedback SET verdict = ?, updated_at = ? WHERE id = ?').run(
      checkVerdict(patch.verdict),
      now,
      id
    )
  if (patch.comment !== undefined)
    db.prepare('UPDATE agent_feedback SET comment = ?, updated_at = ? WHERE id = ?').run(
      patch.comment.trim().slice(0, COMMENT_MAX),
      now,
      id
    )
}

// Возвращает картинку оценки — кандидата на чистку хранилища.
export function removeFeedback(db: Db, id: string): string[] {
  const row = db.prepare('SELECT asset_id FROM agent_feedback WHERE id = ?').get(id) as
    { asset_id: string | null } | undefined
  if (!row) return []
  db.prepare('DELETE FROM agent_feedback WHERE id = ?').run(id)
  return row.asset_id ? [row.asset_id] : []
}

// Отметки агента на карточках ленты: чей промпт и как оценили картинку.
export function agentMarks(db: Db, generationIds: string[]): Map<string, GenAgentMark> {
  const rows = db
    .prepare(
      `SELECT g.id, a.id AS agent_id, a.name, f.verdict, f.comment
       FROM generations g
       JOIN agent_variants av ON av.version_id = g.version_id
       JOIN agents a ON a.id = av.agent_id
       LEFT JOIN agent_feedback f ON f.generation_id = g.id
       WHERE g.id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(generationIds)) as {
    id: string
    agent_id: string
    name: string
    verdict: Verdict | null
    comment: string | null
  }[]
  return new Map(
    rows.map((r) => [
      r.id,
      { agentId: r.agent_id, agentName: r.name, verdict: r.verdict, comment: r.comment }
    ])
  )
}

// Все картинки по промптам агента, с любых досок.
export function listAgentFeed(db: Db, agentId: string): GenFeed {
  return feedWhere(
    db,
    'g.version_id IN (SELECT version_id FROM agent_variants WHERE agent_id = ?)',
    [agentId]
  )
}

// ---- запуск: сборка промптов ----

type RunRow = {
  id: string
  agent_id: string
  board_id: string | null
  task: string
  mode: AgentMode
  ref_ids: string
  variants: number
  n: number
  params: string
  with_images: number
  status: AgentRunStatus
  error: string | null
  model: string | null
  cost_usd: number | null
  created_at: number
  finished_at: number | null
  board_name: string | null
  project_id: string | null
}

const RUN_SELECT = `
  SELECT r.*, b.name AS board_name, b.project_id
  FROM agent_runs r LEFT JOIN boards b ON b.id = r.board_id`

function hydrateRuns(db: Db, rows: RunRow[]): AgentRun[] {
  if (!rows.length) return []
  const versions = db
    .prepare(
      `SELECT av.run_id, v.id, v.number, v.title, av.idea, av.used_refs
       FROM agent_variants av JOIN prompt_versions v ON v.id = av.version_id
       WHERE av.run_id IN (SELECT value FROM json_each(?)) ORDER BY v.number`
    )
    .all(JSON.stringify(rows.map((r) => r.id))) as {
    run_id: string
    id: string
    number: number
    title: string | null
    idea: string | null
    used_refs: string
  }[]
  return rows.map((r) => ({
    id: r.id,
    agentId: r.agent_id,
    boardId: r.board_id,
    boardName: r.board_name,
    projectId: r.project_id,
    task: r.task,
    mode: r.mode,
    refIds: JSON.parse(r.ref_ids) as string[],
    variants: r.variants,
    n: r.n,
    params: JSON.parse(r.params) as GenParams,
    withImages: !!r.with_images,
    status: r.status,
    error: r.error,
    model: r.model,
    costUsd: r.cost_usd,
    versions: versions
      .filter((v) => v.run_id === r.id)
      .map((v): AgentRunVersion => ({
        id: v.id,
        number: v.number,
        title: v.title,
        idea: v.idea,
        usedRefs: JSON.parse(v.used_refs) as string[]
      })),
    createdAt: r.created_at,
    finishedAt: r.finished_at
  }))
}

export function getRun(db: Db, id: string): AgentRun | null {
  const row = db.prepare(`${RUN_SELECT} WHERE r.id = ?`).get(id) as RunRow | undefined
  return row ? hydrateRuns(db, [row])[0] : null
}

export function listRuns(db: Db, agentId: string, limit = 30): AgentRun[] {
  return hydrateRuns(
    db,
    db
      .prepare(
        `${RUN_SELECT} WHERE r.agent_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`
      )
      .all(agentId, limit) as RunRow[]
  )
}

// Убрать упавший запуск из списка.
export function removeRun(db: Db, id: string): void {
  db.prepare(`DELETE FROM agent_runs WHERE id = ? AND status = 'failed'`).run(id)
}

// Сборки, оборванные закрытием приложения: их можно повторить.
export function failInterruptedRuns(db: Db): void {
  db.prepare(
    `UPDATE agent_runs SET status = 'failed', error = ?, finished_at = ?
     WHERE status = 'composing'`
  ).run(t('ai.common.interrupted'), Date.now())
}

const variantsTool = (inLang: string): ToolSpec => ({
  type: 'function',
  function: {
    name: 'propose_variants',
    description: 'Отдать собранные промпты: по одному на вариант креатива.',
    parameters: {
      type: 'object',
      properties: {
        variants: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: `Название концепта, 2–5 слов, ${inLang}.` },
              idea: {
                type: 'string',
                description: `${cap(inLang)}, 1–3 предложения: в чём идея и какой блок от какого референса взят и почему.`
              },
              used_references: {
                type: 'array',
                items: { type: 'string' },
                description: 'Номера использованных референсов: R1, R4.'
              },
              prompt: {
                type: 'object',
                description: `Промпт для модели генерации: JSON-объект на английском с блоками ${PROMPT_BLOCKS}. Без параметров API.`
              }
            },
            required: ['title', 'idea', 'used_references', 'prompt']
          }
        }
      },
      required: ['variants']
    }
  }
})

const MODE_RULES: Record<AgentMode, string> = {
  mix: 'Режим «микс». Не копируй ни один референс целиком. Каждый вариант собери из блоков разных референсов: например, composition от R3, color и lighting от R7, typography от R1, приём из persuasion от R5. Сначала реши, что именно работает в каждом референсе (блок persuasion, оценки), потом смешивай. Блоки должны сочетаться: если палитра спорит с типографикой, адаптируй один под другой. Варианты отличаются друг от друга набором источников и идеей, а не мелочами.',
  style:
    'Режим «стиль». Пользователь выбрал референсы ниже: держи их стиль (composition, style, color, lighting, camera, typography, graphic_elements) максимально близко к разбору. Меняй только то, чего требует задача: subject, текст, оффер, детали сцены. Если референсов несколько, каждый вариант следует одному из них, по очереди.',
  auto: 'Режим «авто». Для каждого варианта выбери ОДИН референс, который лучше всего подходит под задачу (смотри persuasion, format и оценки), и следуй его структуре близко: меняй subject, текст и детали под задачу. Разные варианты — разные референсы, если их хватает.'
}

// Номера референсов из ответа модели («R2», «r1», 2) → id, без повторов и несуществующих.
function refsByNumber(list: unknown, refIds: string[]): string[] {
  const used = (Array.isArray(list) ? list : [])
    .map((x) => refIds[Number(String(x).replace(/\D/g, '')) - 1])
    .filter((id): id is string => !!id)
  return [...new Set(used)]
}

// Названия референсов для подписей в промптах и версиях.
const refTitles = (refs: AgentRef[]): Map<string, string> =>
  new Map(refs.map((r) => [r.id, r.title ?? t('ai.agents.refFallback', { id: r.id.slice(0, 4) })]))

// Оценки для промпта сборки: новые сверху, с тем, что было в картинке.
function feedbackSection(db: Db, agentId: string, titles: Map<string, string>): string | null {
  const all = listFeedback(db, agentId).slice(0, FEEDBACK_IN_PROMPT)
  if (!all.length) return null
  const lines: string[] = []
  let chars = 0
  for (const f of all) {
    const used = f.usedRefs.map((id) => titles.get(id)).filter(Boolean)
    const line = [
      `- ${f.verdict === 'good' ? '✔ засчитано' : '✘ не засчитано'}`,
      f.title ? ` «${f.title}»` : '',
      // у работы из чата доски режима нет
      ` [${f.mode ? MODE_LABEL[f.mode] : 'чат'}${used.length ? `; референсы: ${used.join(', ')}` : ''}]`,
      f.comment ? `: ${f.comment}` : ': без комментария',
      f.idea ? `\n  Идея была: ${clip(f.idea, 300)}` : '',
      `\n  Промпт (начало): ${clip(f.prompt.replace(/\s+/g, ' '), 400)}`
    ].join('')
    if (chars + line.length > FEEDBACK_PROMPT_MAX_CHARS) break
    chars += line.length
    lines.push(line)
  }
  return [
    'Оценки твоих прошлых работ, новые сверху. ✔ — приём сработал: повторяй и развивай. ✘ — не сработал: не используй, даже если он есть в референсах. Комментарий пользователя главнее референсов.',
    ...lines
  ].join('\n')
}

// Разборы референсов для промпта, пронумерованные R1, R2… Что не влезло в бюджет, идёт кратко:
// название, приём и блок persuasion.
function refsSection(refs: AgentRef[], maxChars: number): string | null {
  if (!refs.length) return null
  let chars = 0
  let brief = 0
  const lines = refs.map((r, i) => {
    const head = `R${i + 1} «${r.title ?? 'без названия'}»${
      r.good || r.bad ? ` (оценки работ с ним: ✔${r.good} ✘${r.bad})` : ''
    }${r.note ? `\n  Пользователь о нём: ${r.note}` : ''}${r.summary ? `\n  Приём: ${r.summary}` : ''}`
    const json = JSON.stringify(r.breakdown)
    if (chars + json.length > maxChars) {
      brief++
      const why = r.breakdown?.persuasion
      return `${head}\n  (кратко, без полного разбора)${why ? `\n  persuasion: ${clip(JSON.stringify(why), 800)}` : ''}`
    }
    chars += json.length
    return `${head}\n  ${json}`
  })
  return `Референсы${brief ? ` (${brief} из ${refs.length} даны кратко: полные разборы не влезли)` : ''}:\n${lines.join('\n')}`
}

// Назначение агента: цели и площадки с зонами в координатах холста.
function purposeLines(db: Db, agent: Agent): string[] {
  const purposes = getPurposes(db, agent.purposeIds)
  const goals = purposes.filter((p) => p.axis === 'goal').map((p) => p.label)
  const placements = purposes
    .filter((p) => p.axis === 'placement')
    .map((p) => compositionHint(p) ?? `${p.label} (размер не задан)`)
  if (!goals.length && !placements.length) return []
  return [
    'Назначение агента:',
    ...(goals.length ? [`- цели: ${goals.join(', ')}`] : []),
    ...placements.map((p) => `- ${p}`),
    ...(placements.length
      ? [
          'Опасные зоны и полосы под кроп описывай в composition тем, что там находится (фон, продолжение сцены): текст, лого и лица туда не ставь.'
        ]
      : [])
  ]
}

export interface ComposeRequest {
  req: MetaRequest
  // id референсов в порядке нумерации R1, R2…: по ним разбирается used_references
  refIds: string[]
}

export function buildComposeRequest(
  db: Db,
  run: AgentRun,
  model: string,
  // что доска добавляет к промпту: назначение, контекст проекта, правила, уроки
  context: string[] = []
): ComposeRequest {
  const agent = mustAgent(db, run.agentId)
  const all = listRefs(db, agent.id)
  const ready = all.filter((r) => r.analysis === 'done' && r.breakdown)
  // выбранный стиль действует, даже если референс выключен для остальных режимов
  const picked = run.refIds
    .map((id) => ready.find((r) => r.id === id))
    .filter((r): r is AgentRef => !!r)
  const refs = run.mode === 'style' ? picked : ready.filter((r) => r.active)
  if (run.mode === 'style' && !refs.length) throw new Error(t('ai.agents.styleNeedsRef'))
  const purposes = purposeLines(db, agent)
  const feedback = feedbackSection(db, agent.id, refTitles(all))
  const refsText = refsSection(refs, REFS_PROMPT_MAX_CHARS)
  const lang = llmLang()

  // null — раздела нет; пустая строка — разделитель
  const system = [
    `Ты — агент-арт-директор Render Bender «${agent.name}»: собираешь промпты для модели генерации картинок (GPT Image, Nano Banana).`,
    agent.brief ? `Твоя специализация: ${agent.brief}` : null,
    'Ты обучен на разобранных референсах (JSON-деревья ниже, блоки верхнего уровня у всех одинаковые) и на оценках своих прошлых работ.',
    '',
    refs.length
      ? MODE_RULES[run.mode]
      : 'Референсов пока нет: работай по специализации, выводам и оценкам.',
    '',
    'Правила промпта:',
    `- prompt — структурированный JSON-объект на английском. Блоки верхнего уровня: ${PROMPT_BLOCKS}. Блоки concept, persuasion, weaknesses и copy из разборов в prompt не клади: их выводы должны быть воплощены в остальных блоках.`,
    '- Весь текст, который должен быть на картинке, пиши дословно и в кавычках внутри typography (headline, subheadline, cta, badges), на языке аудитории. Текст, логотипы, названия компаний и лица из референсов не переноси: это чужие креативы. Текст и оффер бери из задачи и специализации; чего там нет, придумай уместное.',
    `- Кадр генерации ${run.params.aspectRatio}: composition описывай в координатах этого холста и языком кадра (что находится в какой зоне), без пикселей и названий форматов. Параметры API (aspect ratio, quality, размер) в prompt не включай.`,
    `- В idea ${lang.inLang} объясни, в чём идея и какой блок от какого референса взят и почему. В used_references перечисли номера использованных референсов.`,
    `- Ответ — один вызов propose_variants, вариантов ровно ${run.variants}.`,
    ...(purposes.length ? ['', ...purposes] : []),
    ...context.flatMap((s) => ['', s]),
    agent.playbook
      ? `\nТвои выводы (что работает и что нет, собрано из референсов и оценок):\n${agent.playbook}`
      : null,
    feedback ? `\n${feedback}` : null,
    refsText ? `\n${refsText}` : null,
    lang.directive && `\n${lang.directive}`
  ]
    .filter((s) => s !== null)
    .join('\n')

  return {
    refIds: refs.map((r) => r.id),
    req: {
      model,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            `Задача: ${run.task.trim() || 'сделай новые креативы по своей специализации.'}`,
            `Вариантов: ${run.variants}. Режим: ${MODE_LABEL[run.mode]}.`
          ].join('\n')
        }
      ],
      tools: [variantsTool(lang.inLang)],
      tool_choice: { type: 'function', function: { name: 'propose_variants' } },
      max_tokens: VARIANT_MAX_TOKENS * run.variants + 2_000
    }
  }
}

export interface Variant {
  title: string | null
  idea: string | null
  usedRefs: string[]
  prompt: string
}

// Аргументы propose_variants. Лишние варианты отбрасываются: тратой управляет пользователь.
export function parseVariants(
  res: Pick<ChatResult, 'content' | 'toolCalls' | 'finishReason'>,
  max: number,
  refIds: string[]
): Variant[] {
  const raw = res.toolCalls.find((c) => c.name === 'propose_variants')?.arguments ?? res.content
  const a = safeJson(raw)
  const list = isRecord(a) ? a.variants : a
  if (!Array.isArray(list))
    throw new Error(
      res.finishReason === 'length' ? t('ai.agents.variantsCut') : t('ai.agents.noPrompts')
    )
  const out: Variant[] = []
  for (const v of list) {
    if (!isRecord(v)) continue
    const p = typeof v.prompt === 'string' ? (safeJson(v.prompt) ?? v.prompt.trim()) : v.prompt
    const prompt = isRecord(p) ? JSON.stringify(p, null, 2) : typeof p === 'string' ? p : ''
    if (!prompt) continue
    out.push({
      title: str(v.title)?.slice(0, 120) ?? null,
      idea: str(v.idea),
      usedRefs: refsByNumber(v.used_references, refIds),
      prompt: normalizePrompt(prompt)
    })
    if (out.length >= max) break
  }
  if (!out.length) throw new Error(t('ai.agents.noPromptAtAll'))
  return out
}

export interface RunnerDeps {
  db: Db
  call: MetaCall
  model: () => string
  // разделы системного промпта от доски: назначение, контекст проекта, правила, уроки
  context?: (boardId: string, imageModel: string) => string[]
  // запуски и оценки изменились
  onUpdate: () => void
  // на доске появились версии, их генерации поставлены в очередь
  onQueued: (boardId: string) => void
  // сборка закончилась (успехом или ошибкой)
  onSettled?: () => void
  log?: (level: 'info' | 'warn', msg: string, data: Record<string, unknown>) => void
  now?: () => number
}

export interface AgentRunner {
  // запись запуска появляется сразу, промпты собираются в фоне
  start(input: AgentRunInput): AgentRun
  // упавший запуск — заново, с теми же настройками
  retry(id: string): AgentRun
  // сколько сборок идёт
  busy(): number
  // для тестов: дождаться конца всех сборок
  idle(): Promise<void>
}

// Запрос сборки без запуска: для оценки стоимости в панели запуска. Запись agent_runs не создаётся.
export function previewCompose(
  db: Db,
  input: AgentRunInput,
  model: string,
  context: string[] = []
): MetaRequest {
  const ready = new Set(
    listRefs(db, input.agentId)
      .filter((r) => r.analysis === 'done' && r.breakdown)
      .map((r) => r.id)
  )
  const run: AgentRun = {
    id: 'preview',
    agentId: input.agentId,
    boardId: input.boardId,
    boardName: null,
    projectId: null,
    task: input.task.trim().slice(0, TASK_MAX),
    mode: input.mode,
    refIds: input.mode === 'style' ? input.refIds.filter((id) => ready.has(id)) : [],
    variants: Math.min(Math.max(1, input.variants), VARIANTS_MAX),
    n: input.n,
    params: input.params,
    withImages: input.withImages,
    status: 'composing',
    error: null,
    model,
    costUsd: null,
    versions: [],
    createdAt: 0,
    finishedAt: null
  }
  return buildComposeRequest(db, run, model, context).req
}

// Типичный вариант агента в ответе: идея + JSON-промпт, около 1200 токенов (оценка, не замер).
export const VARIANT_TOKENS_TYPICAL = 1_200

export function createAgentRunner(deps: RunnerDeps): AgentRunner {
  const { db } = deps
  const now = deps.now ?? ((): number => Date.now())
  let running = 0
  let waiters: (() => void)[] = []

  function insertVersion(
    run: AgentRun,
    agent: Agent,
    v: Variant,
    titles: Map<string, string>
  ): PromptVersion {
    const { n } = db
      .prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prompt_versions WHERE board_id = ?')
      .get(run.boardId) as { n: number }
    const p = run.params
    const used = v.usedRefs.map((id) => titles.get(id)).filter(Boolean)
    const version: PromptVersion = {
      id: randomUUID(),
      boardId: run.boardId!,
      parentId: null,
      number: n,
      title: v.title,
      prompt: v.prompt,
      params: {
        aspect_ratio: p.aspectRatio,
        ...(p.quality && { quality: p.quality }),
        ...(run.n > 1 && { n: run.n }),
        ...(p.background && { background: p.background })
      },
      rationale: [
        used.length
          ? t('ai.agents.versionNoteRefs', {
              name: agent.name,
              mode: t(`ai.agents.mode.${run.mode}`),
              refs: used.join(' + ')
            })
          : t('ai.agents.versionNote', { name: agent.name, mode: t(`ai.agents.mode.${run.mode}`) }),
        v.idea ?? ''
      ]
        .filter(Boolean)
        .join(' '),
      messageId: null,
      createdAt: now()
    }
    db.prepare(
      `INSERT INTO prompt_versions (id, board_id, parent_id, number, title, prompt, params, rationale, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      version.id,
      version.boardId,
      null,
      version.number,
      version.title,
      version.prompt,
      JSON.stringify(version.params),
      version.rationale,
      null,
      version.createdAt
    )
    db.prepare(
      `INSERT INTO agent_variants (version_id, run_id, agent_id, used_refs, idea) VALUES (?, ?, ?, ?, ?)`
    ).run(version.id, run.id, agent.id, JSON.stringify(v.usedRefs), v.idea)
    return version
  }

  async function compose(runId: string): Promise<void> {
    const model = deps.model()
    let cost: number | null = null
    try {
      const run = getRun(db, runId)
      if (!run) return
      if (!run.boardId) throw new Error(t('ai.agents.runBoardDeleted'))
      const agent = mustAgent(db, run.agentId)
      const { req, refIds } = buildComposeRequest(
        db,
        run,
        model,
        deps.context?.(run.boardId, run.params.model)
      )
      const res = await deps.call(req)
      cost = res.usage?.cost ?? null
      if (cost !== null)
        db.prepare(
          `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
           VALUES ('chat', ?, ?, 'agent_run', ?, ?, (SELECT project_id FROM boards WHERE id = ?), ?)`
        ).run(model, cost, run.id, run.boardId, run.boardId, now())
      const variants = parseVariants(res, run.variants, refIds)
      // пока модель думала, агента или доску могли удалить
      if (!getAgent(db, agent.id)) return
      if (!db.prepare('SELECT 1 FROM boards WHERE id = ?').get(run.boardId))
        throw new Error(t('ai.agents.runBoardDeleted'))

      const refs = listRefs(db, agent.id)
      const titles = refTitles(refs)
      const versions = tx(db, () => variants.map((v) => insertVersion(run, agent, v, titles)))
      // режим style: картинки выбранных референсов идут в модель генерации
      const genRefs: GenRef[] =
        run.mode === 'style' && run.withImages
          ? refIds
              .map((id) => refs.find((r) => r.id === id))
              .filter((r): r is AgentRef => !!r)
              .slice(0, STYLE_IMAGES_MAX)
              .map((r) => ({
                assetId: r.assetId,
                role: 'style reference: follow its layout, typography and rendering; do not copy its text, logo or people'
              }))
          : []
      for (const v of versions)
        enqueue(
          db,
          {
            boardId: run.boardId,
            versionId: v.id,
            prompt: v.prompt,
            params: run.params,
            n: run.n,
            refs: genRefs
          },
          now()
        )
      tx(db, () => {
        db.prepare(
          `UPDATE agent_runs SET status = 'done', error = NULL, model = ?, cost_usd = ?, finished_at = ?
           WHERE id = ?`
        ).run(model, cost, now(), run.id)
        db.prepare('UPDATE agents SET board_id = ? WHERE id = ?').run(run.boardId, agent.id)
      })
      deps.log?.('info', 'run composed', {
        id: run.id,
        agent: agent.name,
        mode: run.mode,
        model,
        cost,
        variants: versions.length,
        images: versions.length * run.n
      })
      deps.onQueued(run.boardId)
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      db.prepare(
        `UPDATE agent_runs SET status = 'failed', error = ?, model = ?, cost_usd = ?, finished_at = ?
         WHERE id = ?`
      ).run(error, model, cost, now(), runId)
      deps.log?.('warn', 'run failed', { id: runId, model, error, cost })
    }
  }

  function launch(runId: string): void {
    running++
    void compose(runId).finally(() => {
      running--
      deps.onUpdate()
      deps.onSettled?.()
      if (!running) {
        for (const w of waiters) w()
        waiters = []
      }
    })
  }

  return {
    start(input): AgentRun {
      const agent = mustAgent(db, input.agentId)
      if (!db.prepare('SELECT 1 FROM boards WHERE id = ?').get(input.boardId))
        throw new Error(t('ai.common.boardNotFound'))
      if (!['mix', 'style', 'auto'].includes(input.mode))
        throw new Error(t('ai.agents.unknownMode'))
      if (!Number.isInteger(input.variants) || input.variants < 1 || input.variants > VARIANTS_MAX)
        throw new Error(t('ai.agents.variantsRange', { max: VARIANTS_MAX }))
      if (!Number.isInteger(input.n) || input.n < 1 || input.n > IMAGES_MAX)
        throw new Error(t('ai.agents.imagesRange', { max: IMAGES_MAX }))
      if (!input.params?.model) throw new Error(t('ai.agents.noModel'))
      if (!input.params.aspectRatio) throw new Error(t('ai.agents.noAspect'))
      // стиль держится на разборе: неразобранный референс агенту нечем повторить
      const ready = new Set(
        listRefs(db, agent.id)
          .filter((r) => r.analysis === 'done' && r.breakdown)
          .map((r) => r.id)
      )
      const refIds = [...new Set(input.refIds)].filter((id) => ready.has(id))
      if (input.mode === 'style' && !refIds.length) throw new Error(t('ai.agents.styleNeedsRef'))
      const id = randomUUID()
      db.prepare(
        `INSERT INTO agent_runs (id, agent_id, board_id, task, mode, ref_ids, variants, n, params,
           with_images, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'composing', ?)`
      ).run(
        id,
        agent.id,
        input.boardId,
        input.task.trim().slice(0, TASK_MAX),
        input.mode,
        JSON.stringify(input.mode === 'style' ? refIds : []),
        input.variants,
        input.n,
        JSON.stringify(input.params),
        input.mode === 'style' && input.withImages ? 1 : 0,
        now()
      )
      launch(id)
      return getRun(db, id)!
    },

    retry(id): AgentRun {
      const { changes } = db
        .prepare(
          `UPDATE agent_runs SET status = 'composing', error = NULL, cost_usd = NULL, finished_at = NULL
           WHERE id = ? AND status = 'failed'`
        )
        .run(id)
      if (!changes) throw new Error(t('ai.agents.retryOnlyFailed'))
      launch(id)
      return getRun(db, id)!
    },

    busy: () => running,

    idle: () =>
      new Promise<void>((resolve) => {
        if (!running) return resolve()
        waiters.push(resolve)
      })
  }
}

// ---- агент в чате доски ----

// В чате разборы уходят с каждым сообщением, поэтому бюджет вдвое меньше, чем у запуска.
export const CHAT_REFS_MAX_CHARS = 60_000

// propose_prompt с номерами использованных референсов: по ним считается, какие референсы работают.
const CHAT_TOOL: ToolSpec = {
  type: 'function',
  function: {
    ...PROPOSE_PROMPT_TOOL.function,
    parameters: {
      ...PROPOSE_PROMPT_TOOL.function.parameters,
      properties: {
        ...(PROPOSE_PROMPT_TOOL.function.parameters.properties as Record<string, unknown>),
        used_references: {
          type: 'array',
          items: { type: 'string' },
          description: 'Номера твоих референсов, из которых собран промпт: R1, R4.'
        }
      }
    }
  }
}

// Агент отвечает в чате доски вместо общего арт-директора: тот же диалог и propose_prompt, но со
// своей специализацией, разборами референсов, выводами и оценками. В одном чате могут по очереди
// отвечать разные агенты. Версии из его ответа привязываются к нему: их картинки попадают в его
// работы и получают оценки.
export function agentChatTurn(db: Db, agentId: string): AgentTurn | null {
  const agent = getAgent(db, agentId)
  if (!agent) return null
  const all = listRefs(db, agent.id)
  const refs = all.filter((r) => r.analysis === 'done' && r.breakdown && r.active)
  const refIds = refs.map((r) => r.id)
  const purposes = purposeLines(db, agent)
  const feedback = feedbackSection(db, agent.id, refTitles(all))
  const refsText = refsSection(refs, CHAT_REFS_MAX_CHARS)

  const head = [
    `Сейчас в этом чате отвечаешь ты — агент «${agent.name}», специализированный арт-директор. Правила работы и propose_prompt, описанные выше, в силе.`,
    agent.brief ? `Твоя специализация: ${agent.brief}` : null,
    'В чате по очереди могут отвечать разные агенты и общий арт-директор. Прошлые ответы и версии в истории могли быть не твои: учитывай их как контекст задачи, но работай по своей специализации, референсам и оценкам.',
    ...(refs.length
      ? [
          'Ты обучен на разобранных референсах (JSON-деревья ниже, блоки верхнего уровня у всех одинаковые) и на оценках своих прошлых работ. Как с ними работать:',
          '- По умолчанию смешивай: собирай промпт из блоков разных референсов (composition от одного, color от другого, typography от третьего) и коротко говори, что откуда взял и почему.',
          '- Если пользователь называет референс или просит «в стиле …», держи этот стиль близко к разбору и меняй только сюжет, текст и детали.',
          '- Если просит выбрать самому, возьми один самый подходящий референс и следуй ему.',
          `- В промпт для модели генерации клади блоки ${PROMPT_BLOCKS}. Смысловые блоки разбора (concept, persuasion, weaknesses, copy) воплощай в них, а не копируй.`,
          '- Текст, логотипы, названия компаний и лица из референсов не переноси: это чужие креативы.',
          '- В propose_prompt заполняй used_references номерами использованных референсов (R1, R4), в rationale пиши, какой блок откуда.'
        ]
      : ['Референсов у тебя пока нет: работай по специализации, выводам и оценкам.'])
  ]
    .filter((s) => s !== null)
    .join('\n')

  return {
    name: agent.name,
    sections: [
      head,
      purposes.join('\n'),
      agent.playbook
        ? `Твои выводы (что работает и что нет, собрано из референсов и оценок):\n${agent.playbook}`
        : '',
      feedback ?? '',
      refsText ?? ''
    ].filter(Boolean),
    tool: CHAT_TOOL,
    tag(versionId, argsJson, rationale) {
      const args = safeJson(argsJson)
      const used = refsByNumber(isRecord(args) ? args.used_references : null, refIds)
      db.prepare(
        `INSERT OR IGNORE INTO agent_variants (version_id, run_id, agent_id, used_refs, idea)
         VALUES (?, NULL, ?, ?, ?)`
      ).run(versionId, agent.id, JSON.stringify(used), rationale)
    }
  }
}

// ---- выводы агента ----

export function buildPlaybookRequest(db: Db, agentId: string, model: string): MetaRequest {
  const agent = mustAgent(db, agentId)
  const refs = listRefs(db, agentId).filter((r) => r.analysis === 'done' && r.active)
  const feedback = listFeedback(db, agentId).slice(0, 80)
  if (!refs.length && !feedback.length) throw new Error(t('ai.agents.nothingToDistill'))
  const titles = refTitles(listRefs(db, agentId))
  const refText = refs.map((r) => {
    const why = r.breakdown?.persuasion
    const weak = r.breakdown?.weaknesses
    return [
      `- «${r.title ?? 'без названия'}»${r.good || r.bad ? ` (оценки работ с ним: ✔${r.good} ✘${r.bad})` : ''}`,
      r.note ? `  Пользователь: ${r.note}` : '',
      r.summary ? `  Приём: ${r.summary}` : '',
      why ? `  persuasion: ${clip(JSON.stringify(why), 900)}` : '',
      weak ? `  weaknesses: ${clip(JSON.stringify(weak), 400)}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  })
  const fbText = feedback.map((f) => {
    const used = f.usedRefs.map((id) => titles.get(id)).filter(Boolean)
    return [
      `- ${f.verdict === 'good' ? '✔' : '✘'}${f.title ? ` «${f.title}»` : ''}${
        used.length ? ` [${used.join(', ')}]` : ''
      }: ${f.comment || 'без комментария'}`,
      f.idea ? `  Идея: ${clip(f.idea, 240)}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  })
  const lang = llmLang()
  return {
    model,
    messages: [
      {
        role: 'system',
        content: [
          `Ты собираешь рабочие выводы агента-арт-директора «${agent.name}»: короткий свод, по которому он будет делать следующие креативы.`,
          'Источники: разборы референсов (почему они работают) и оценки пользователем прошлых работ агента. Оценки и комментарии пользователя главнее референсов.',
          `Формат — простой текст ${lang.inLang}, до 2500 символов, разделы: «Что работает», «Что не работает», «Приёмы для микса» (какие блоки каких референсов сочетать), «Проверить перед отдачей». Пункты конкретные и проверяемые, без общих слов. Не выдумывай того, чего нет в источниках; если оценок мало, так и напиши одной строкой.`,
          'Если есть прежние выводы, сохрани из них то, чему новые оценки не противоречат: их мог править пользователь.',
          lang.directive
        ]
          .filter((s) => s !== null)
          .join('\n')
      },
      {
        role: 'user',
        content: [
          agent.brief ? `Специализация агента: ${agent.brief}` : '',
          refText.length ? `Референсы:\n${refText.join('\n')}` : 'Референсов нет.',
          fbText.length ? `Оценки работ, новые сверху:\n${fbText.join('\n')}` : 'Оценок пока нет.',
          agent.playbook ? `Прежние выводы:\n${agent.playbook}` : ''
        ]
          .filter(Boolean)
          .join('\n\n')
      }
    ],
    max_tokens: PLAYBOOK_MAX_TOKENS
  }
}

// Выводы из референсов и оценок. В базу не пишутся: пользователь правит и сохраняет сам.
export async function distillPlaybook(
  db: Db,
  agentId: string,
  deps: { call: MetaCall; model: string }
): Promise<DistilledPlaybook> {
  const res = await deps.call(buildPlaybookRequest(db, agentId, deps.model))
  const cost = res.usage?.cost ?? null
  if (cost !== null)
    db.prepare(
      `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, created_at)
       VALUES ('chat', ?, ?, 'agent_playbook', ?, ?)`
    ).run(deps.model, cost, agentId, Date.now())
  const playbook = res.content.trim().slice(0, PLAYBOOK_MAX)
  if (!playbook) throw new Error(t('ai.agents.noPlaybook'))
  return { playbook, costUsd: cost }
}
