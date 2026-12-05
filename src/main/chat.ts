import { randomUUID } from 'node:crypto'
import { jsonDiag } from './log'
import type {
  ChatDelta,
  ChatPreviewInput,
  ChatMessage,
  ChatSendInput,
  MessagePart,
  MessageStatus,
  PromptParams,
  PromptVersion
} from '../shared/types'
import { withVisualContext } from './contextSets'
import type { Db } from './db'
import { getLang, llmLang, t } from './i18n'
import { recordReferences } from './library'
import type {
  ApiMessage,
  ChatContentPart,
  ChatEvent,
  ChatRequest,
  ChatResult,
  ToolSpec
} from './openrouter'

// ---- tool, через который LLM отдаёт промпт ----

// Потолок ответа в чате. Без него OpenRouter резервирует максимум модели (65k токенов у Opus 5.5)
// и отклоняет запрос, когда остатка на ключе не хватает на этот максимум. Ответ с несколькими
// карточками промптов занимает до 10k токенов, запас двукратный.
const CHAT_MAX_TOKENS = 24_000

const ASPECTS = ['1:1', '4:5', '3:4', '2:3', '9:16', '16:9', '4:3', '3:2', '21:9', '4:1', '1:4']
const QUALITIES = ['low', 'medium', 'high', 'xhigh', 'max']
const BACKGROUNDS = ['auto', 'opaque', 'transparent']

export const PROPOSE_PROMPT_TOOL: ToolSpec = {
  type: 'function',
  function: {
    name: 'propose_prompt',
    description:
      'Сохранить готовую версию промпта для генерации картинки. Вызывай для каждого готового промпта вместо того, чтобы писать JSON промпта в тексте ответа: пользователь увидит карточку версии с кнопкой «Сгенерировать».',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Короткое название версии, 2–5 слов: «ромб с гарнитурой, низ под CTA».'
        },
        prompt: {
          type: ['object', 'string'],
          description:
            'Промпт для модели генерации: структурированный JSON-объект на английском (task, style, subject, composition, color_palette, background, negative_prompt…). Параметры API (aspect ratio, quality, n) сюда не включать.'
        },
        params: {
          type: 'object',
          description: 'Параметры API генерации. В текст промпта они не попадают.',
          properties: {
            aspect_ratio: { type: 'string', enum: ASPECTS },
            quality: {
              type: 'string',
              enum: QUALITIES,
              description: 'Для GPT Image: low/medium — черновик, xhigh/max — финал.'
            },
            n: { type: 'integer', minimum: 1, maximum: 4, description: 'Сколько вариантов.' },
            background: { type: 'string', enum: BACKGROUNDS }
          },
          required: ['aspect_ratio']
        },
        rationale: {
          type: 'string',
          description:
            'Чем руководствовался: что изменено относительно родительской версии и зачем, 1–3 предложения.'
        },
        parent: {
          type: 'integer',
          description:
            'Номер версии (без «v»), от которой отталкивается эта. Не указывай для первой версии и когда развиваешь последнюю.'
        }
      },
      required: ['prompt', 'params']
    }
  }
}

export function systemPrompt(ctx: {
  project: string
  board: string
  versions: PromptVersion[]
  // назначение, уроки, старт от банка (src/main/context.ts)
  extra?: string[]
}): string {
  const versions = ctx.versions.length
    ? 'Версии промпта на доске: ' +
      ctx.versions
        .slice(-12)
        .map(
          (v) =>
            `v${v.number}${v.title ? ` «${v.title}»` : ''}${
              v.parentId
                ? ` ← v${ctx.versions.find((p) => p.id === v.parentId)?.number ?? '?'}`
                : ''
            }`
        )
        .join('; ') +
      '.'
    : 'Версий промпта на доске пока нет.'
  const lang = llmLang()
  // русский промпт остаётся прежним: «на русском», а не «по-русски»
  const answerIn = getLang() === 'ru' ? 'на русском' : lang.inLang
  return [
    'Ты арт-директор и промпт-инженер в Render Bender: помогаешь делать рекламные креативы (логотипы, обложки, посты, Reels), которые генерируют модели GPT Image 2.5 (Flare — черновики, Sunburst — финал) и Nano Banana.',
    `Проект: «${ctx.project}». Доска: «${ctx.board}». ${versions}`,
    '',
    'Как работать:',
    '- Обсуждай концепт коротко и по делу. Спрашивай только то, без чего промпт не собрать; остальное решай сам и говори, что решил.',
    '- Каждый готовый промпт отдавай ТОЛЬКО инструментом propose_prompt, не вставляй JSON промпта в текст ответа.',
    '- Перед вызовом propose_prompt всегда напиши в тексте одну-три фразы: что делаешь или что изменилось и почему. Пользователь читает их, пока собирается промпт.',
    '- prompt — структурированный JSON-объект на английском: task, style (genre, rendering, linework), subject/pictogram с правилами, composition, color_palette с hex, background, negative_prompt. Текст, который должен появиться на картинке, пиши точно и в кавычках.',
    '- Параметры API (aspect_ratio, quality, n, background) — только в params. Компоновку описывай внутри промпта блоком composition в координатах холста и языком кадра: что именно находится в зоне («нижняя треть — пустой асфальт уходящей дороги»), а не «keep clear» и не пиксели форматов.',
    '- Новая версия развивает предыдущую: укажи parent, если отталкиваешься не от последней версии. Варианты под разные форматы — несколько вызовов propose_prompt с одним parent.',
    '- Картинки в сообщениях пользователя подписаны «image 1», «image 2»… с ролью в скобках; ссылайся на них так же. Если прислали результат генерации — разбери его против промпта: что совпало, что нет, и предложи исправленную версию.',
    `- Отвечай ${answerIn}, кратко. Markdown только простой: списки, **жирный**, \`код\`.`,
    ...(ctx.extra ?? []).flatMap((s) => ['', s]),
    ...(lang.directive ? ['', lang.directive] : [])
  ].join('\n')
}

// ---- хранение ----

type MessageRow = {
  id: string
  board_id: string
  role: 'user' | 'assistant'
  parts: string
  model: string | null
  status: MessageStatus
  error: string | null
  cost_usd: number | null
  prompt_tokens: number | null
  completion_tokens: number | null
  agent_id: string | null
  agent_name: string | null
  created_at: number
}

type VersionRow = {
  id: string
  board_id: string
  parent_id: string | null
  number: number
  title: string | null
  prompt: string
  params: string
  rationale: string | null
  message_id: string | null
  created_at: number
}

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  boardId: r.board_id,
  role: r.role,
  parts: JSON.parse(r.parts) as MessagePart[],
  model: r.model,
  status: r.status,
  error: r.error,
  costUsd: r.cost_usd,
  promptTokens: r.prompt_tokens,
  completionTokens: r.completion_tokens,
  agentId: r.agent_id,
  agentName: r.agent_name,
  createdAt: r.created_at
})

const toVersion = (r: VersionRow): PromptVersion => ({
  id: r.id,
  boardId: r.board_id,
  parentId: r.parent_id,
  number: r.number,
  title: r.title,
  prompt: r.prompt,
  params: JSON.parse(r.params) as PromptParams,
  rationale: r.rationale,
  messageId: r.message_id,
  createdAt: r.created_at
})

export function listMessages(db: Db, boardId: string): ChatMessage[] {
  return (
    db
      .prepare('SELECT * FROM messages WHERE board_id = ? ORDER BY created_at, rowid')
      .all(boardId) as MessageRow[]
  ).map(toMessage)
}

export function getMessage(db: Db, id: string): ChatMessage | undefined {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined
  return row && toMessage(row)
}

export function listVersions(db: Db, boardId: string): PromptVersion[] {
  return (
    db
      .prepare('SELECT * FROM prompt_versions WHERE board_id = ? ORDER BY number')
      .all(boardId) as VersionRow[]
  ).map(toVersion)
}

export function getVersion(db: Db, id: string): PromptVersion | undefined {
  const row = db.prepare('SELECT * FROM prompt_versions WHERE id = ?').get(id) as
    VersionRow | undefined
  return row && toVersion(row)
}

// Ответы, оборванные закрытием приложения. Частичный текст, если успел записаться, остаётся.
export function failInterruptedMessages(db: Db): void {
  db.prepare(
    `UPDATE messages SET status = 'failed', error = ?
     WHERE status = 'streaming'`
  ).run(t('ai.common.interrupted'))
}

function insertMessage(db: Db, m: ChatMessage): void {
  db.prepare(
    `INSERT INTO messages (id, board_id, role, parts, model, status, error, cost_usd, prompt_tokens,
       completion_tokens, agent_id, agent_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    m.id,
    m.boardId,
    m.role,
    JSON.stringify(m.parts),
    m.model,
    m.status,
    m.error,
    m.costUsd,
    m.promptTokens,
    m.completionTokens,
    m.agentId,
    m.agentName,
    m.createdAt
  )
}

// ---- разбор вызова propose_prompt ----

export interface Proposal {
  title: string | null
  prompt: string
  params: PromptParams
  rationale: string | null
  parent: number | null
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function parseProposal(argsJson: string): Proposal {
  let args: unknown
  try {
    args = JSON.parse(argsJson)
  } catch {
    throw new Error(t('ai.chat.argsNotJson'))
  }
  if (!isRecord(args)) throw new Error(t('ai.chat.argsNotObject'))

  let prompt: string
  if (isRecord(args.prompt)) prompt = JSON.stringify(args.prompt, null, 2)
  else if (typeof args.prompt === 'string') {
    prompt = args.prompt.trim()
    // JSON, присланный строкой, приводим к одному виду
    try {
      const parsed: unknown = JSON.parse(prompt)
      if (isRecord(parsed)) prompt = JSON.stringify(parsed, null, 2)
    } catch {
      // обычный текст
    }
  } else throw new Error(t('ai.chat.noPrompt'))
  if (!prompt) throw new Error(t('ai.chat.emptyPrompt'))

  const params: PromptParams = {}
  if (isRecord(args.params)) {
    const p = args.params
    if (typeof p.aspect_ratio === 'string') params.aspect_ratio = p.aspect_ratio
    if (typeof p.quality === 'string') params.quality = p.quality
    if (typeof p.background === 'string') params.background = p.background
    if (typeof p.n === 'number' && Number.isInteger(p.n)) params.n = Math.min(Math.max(p.n, 1), 10)
  }

  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    title: str(args.title),
    prompt,
    params,
    rationale: str(args.rationale),
    parent: typeof args.parent === 'number' && Number.isInteger(args.parent) ? args.parent : null
  }
}

// ---- история для API ----

export type ImageLoader = (assetId: string) => Promise<string | null>

export async function buildHistory(
  db: Db,
  boardId: string,
  loadImage: ImageLoader
): Promise<ApiMessage[]> {
  const out: ApiMessage[] = []
  for (const m of listMessages(db, boardId)) {
    if (m.status === 'streaming') continue
    if (m.role === 'user') {
      const content: ChatContentPart[] = []
      let img = 0
      for (const p of m.parts) {
        if (p.type === 'text') {
          if (p.text.trim()) content.push({ type: 'text', text: p.text })
        } else if (p.type === 'version_ref') {
          const v = getVersion(db, p.versionId)
          // версии без сообщения (правка в панели генерации) модель в истории не видит: даём текст
          if (v)
            content.push({
              type: 'text',
              text:
                `(Отвечаю от версии v${v.number}: следующая версия должна отталкиваться от неё, parent=${v.number}.)` +
                (v.messageId ? '' : `\nПромпт v${v.number} правили вручную, вот он:\n${v.prompt}`)
            })
        } else if (p.type === 'image') {
          img++
          const url = await loadImage(p.assetId)
          content.push({
            type: 'text',
            text: `image ${img}${p.label ? ` (${p.label})` : ''}:${url ? '' : ' [файл недоступен]'}`
          })
          if (url) content.push({ type: 'image_url', image_url: { url } })
        }
      }
      if (!content.length) continue
      out.push({
        role: 'user',
        content: content.length === 1 && content[0].type === 'text' ? content[0].text : content
      })
    } else {
      const text = m.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim()
      const calls: { id: string; args: Record<string, unknown>; result: string }[] = []
      for (const p of m.parts) {
        if (p.type !== 'prompt') continue
        const v = getVersion(db, p.versionId)
        if (!v) continue
        let prompt: unknown = v.prompt
        try {
          prompt = JSON.parse(v.prompt)
        } catch {
          // текстовый промпт
        }
        const parent = v.parentId ? getVersion(db, v.parentId)?.number : undefined
        calls.push({
          id: p.toolCallId,
          args: {
            ...(v.title && { title: v.title }),
            prompt,
            params: v.params,
            ...(v.rationale && { rationale: v.rationale }),
            ...(parent !== undefined && { parent })
          },
          result: JSON.stringify({ ok: true, version: v.number, id: v.id })
        })
      }
      if (!text && !calls.length) continue
      out.push({
        role: 'assistant',
        content: text || null,
        ...(calls.length && {
          tool_calls: calls.map((c) => ({
            id: c.id,
            type: 'function' as const,
            function: { name: 'propose_prompt', arguments: JSON.stringify(c.args) }
          }))
        })
      })
      for (const c of calls) out.push({ role: 'tool', tool_call_id: c.id, content: c.result })
    }
  }
  return out
}

// Картинки контекста в виде data URL; недоступные файлы пропускаются.
async function loadVisual(
  images: { assetId: string; label: string }[],
  loadImage: ImageLoader
): Promise<{ label: string; url: string }[]> {
  const out: { label: string; url: string }[] = []
  for (const im of images) {
    const url = await loadImage(im.assetId)
    if (url) out.push({ label: im.label, url })
  }
  return out
}

// ---- сервис ----

export type StreamFn = (
  req: ChatRequest,
  onEvent: (e: ChatEvent) => void,
  signal: AbortSignal
) => Promise<ChatResult>

// Агент, отвечающий в этом ходе чата вместо общего арт-директора (src/main/agents.ts).
export interface AgentTurn {
  name: string
  // разделы системного промпта: специализация, как работать с референсами, выводы, оценки, разборы
  sections: string[]
  // propose_prompt с полем used_references
  tool: ToolSpec
  // версию из этого хода привязать к агенту: её картинки станут его работами и получат оценки
  tag: (versionId: string, argsJson: string, rationale: string | null) => void
}

export interface ChatDeps {
  db: Db
  stream: StreamFn
  // агент по id; null — агента нет (удалён): отвечает общий арт-директор
  agent?: (agentId: string) => AgentTurn | null
  loadImage: ImageLoader
  onDelta: (d: ChatDelta) => void
  onUpdate: (boardId: string) => void
  log?: (level: 'info' | 'warn', msg: string, data: Record<string, unknown>) => void
  // доп. разделы системного промпта доски; imageModel — модель генерации из панели
  context?: (boardId: string, imageModel: string | null) => string[]
  // картинки контекста проекта, которые видит модель: уходят в первое сообщение каждый ход
  visualContext?: (boardId: string) => { assetId: string; label: string }[]
  now?: () => number
  // интервалы отправки дельт в UI и записи частичного текста в БД
  flushMs?: number
  persistMs?: number
}

export interface Turn {
  user?: ChatMessage
  assistant: ChatMessage
  // завершение ответа LLM (для тестов и логов); сам вызов не бросает
  done: Promise<void>
}

export interface ChatService {
  send(input: ChatSendInput): Turn
  retry(messageId: string, model: string, imageModel?: string): Turn
  stop(messageId: string): void
  // запрос следующего хода без отправки и без чтения картинок: для оценки стоимости
  preview(input: ChatPreviewInput): Promise<ChatRequest>
}

// Заглушка вместо data URL: для оценки важно только, сколько картинок уходит.
const NO_IMAGE: ImageLoader = async () => 'data:,'

export function createChatService(deps: ChatDeps): ChatService {
  const { db } = deps
  const now = deps.now ?? ((): number => Date.now())
  const controllers = new Map<string, AbortController>()

  function boardContext(boardId: string): { project: string; board: string } {
    const row = db
      .prepare(
        'SELECT b.name AS board, p.name AS project FROM boards b JOIN projects p ON p.id = b.project_id WHERE b.id = ?'
      )
      .get(boardId) as { board: string; project: string } | undefined
    if (!row) throw new Error(t('ai.common.boardNotFound'))
    return row
  }

  function createVersion(
    boardId: string,
    messageId: string,
    proposal: Proposal,
    defaultParentId: string | null
  ): PromptVersion {
    let parentId = defaultParentId
    if (proposal.parent !== null) {
      const byNumber = db
        .prepare('SELECT id FROM prompt_versions WHERE board_id = ? AND number = ?')
        .get(boardId, proposal.parent) as { id: string } | undefined
      if (byNumber) parentId = byNumber.id
    }
    const { n } = db
      .prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prompt_versions WHERE board_id = ?')
      .get(boardId) as { n: number }
    const v: PromptVersion = {
      id: randomUUID(),
      boardId,
      parentId,
      number: n,
      title: proposal.title,
      prompt: proposal.prompt,
      params: proposal.params,
      rationale: proposal.rationale,
      messageId,
      createdAt: now()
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

  // Родитель по умолчанию: версия, от которой отвечает пользователь, иначе последняя на доске.
  function defaultParent(boardId: string, userMessage: ChatMessage | undefined): string | null {
    const ref = userMessage?.parts.find((p) => p.type === 'version_ref')
    if (ref && ref.type === 'version_ref' && getVersion(db, ref.versionId)) return ref.versionId
    const last = db
      .prepare('SELECT id FROM prompt_versions WHERE board_id = ? ORDER BY number DESC LIMIT 1')
      .get(boardId) as { id: string } | undefined
    return last?.id ?? null
  }

  // Запрос хода: системный промпт доски (и агента), история, инструмент.
  async function buildRequest(
    boardId: string,
    model: string,
    agent: AgentTurn | null,
    imageModel: string | null,
    loadImage: ImageLoader
  ): Promise<ChatRequest> {
    const ctx = boardContext(boardId)
    const history = withVisualContext(
      await buildHistory(db, boardId, loadImage),
      await loadVisual(deps.visualContext?.(boardId) ?? [], loadImage)
    )
    return {
      model,
      messages: [
        {
          role: 'system',
          content: systemPrompt({
            ...ctx,
            versions: listVersions(db, boardId),
            // сначала доска (назначение, контекст, правила, уроки), потом агент со своей базой
            extra: [...(deps.context?.(boardId, imageModel) ?? []), ...(agent?.sections ?? [])]
          })
        },
        ...history
      ],
      tools: [agent?.tool ?? PROPOSE_PROMPT_TOOL],
      max_tokens: CHAT_MAX_TOKENS
    }
  }

  async function runTurn(
    assistant: ChatMessage,
    userMessage: ChatMessage | undefined,
    imageModel: string | null
  ): Promise<void> {
    const { boardId, id, model } = assistant
    const controller = new AbortController()
    controllers.set(id, controller)
    const parentId = defaultParent(boardId, userMessage)

    let text = ''
    let pending = ''
    // прогресс аргументов инструмента: в UI уходит не чаще, чем текст
    let toolChars: number | null = null
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    let persistTimer: ReturnType<typeof setTimeout> | null = null
    const persist = (): void => {
      persistTimer = null
      db.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(
        JSON.stringify(text ? [{ type: 'text', text }] : []),
        id
      )
    }
    const flush = (): void => {
      flushTimer = null
      if (toolChars !== null) {
        deps.onDelta({ boardId, messageId: id, toolChars })
        toolChars = null
      }
      if (!pending) return
      deps.onDelta({ boardId, messageId: id, text: pending })
      pending = ''
      if (!persistTimer) persistTimer = setTimeout(persist, deps.persistMs ?? 400)
    }
    const schedule = (): void => {
      if (!flushTimer) flushTimer = setTimeout(flush, deps.flushMs ?? 50)
    }
    const onEvent = (e: ChatEvent): void => {
      if (e.type === 'text') {
        text += e.text
        pending += e.text
        schedule()
      } else if (e.type === 'tool_call') {
        flush()
        deps.onDelta({ boardId, messageId: id, tool: e.name })
      } else if (e.type === 'tool_args') {
        toolChars = e.chars
        schedule()
      }
    }

    const finish = (
      status: MessageStatus,
      parts: MessagePart[],
      extra: { error?: string | null; usage?: ChatResult['usage'] } = {}
    ): void => {
      db.prepare(
        `UPDATE messages SET status = ?, parts = ?, error = ?, cost_usd = ?, prompt_tokens = ?, completion_tokens = ? WHERE id = ?`
      ).run(
        status,
        JSON.stringify(parts),
        extra.error ?? null,
        extra.usage?.cost ?? null,
        extra.usage?.promptTokens ?? null,
        extra.usage?.completionTokens ?? null,
        id
      )
    }

    try {
      // агента могли удалить между сообщением и повтором: тогда отвечает общий арт-директор
      const agent = assistant.agentId ? (deps.agent?.(assistant.agentId) ?? null) : null
      const result = await deps.stream(
        await buildRequest(boardId, model!, agent, imageModel, deps.loadImage),
        onEvent,
        controller.signal
      )
      if (flushTimer) clearTimeout(flushTimer)
      flush()

      const parts: MessagePart[] = []
      const notes: string[] = []
      for (const call of result.toolCalls) {
        if (call.name !== 'propose_prompt') {
          notes.push(t('ai.chat.unknownTool', { name: call.name }))
          continue
        }
        try {
          const v = createVersion(boardId, id, parseProposal(call.arguments), parentId)
          agent?.tag(v.id, call.arguments, v.rationale)
          parts.push({ type: 'prompt', versionId: v.id, toolCallId: call.id })
        } catch (e) {
          notes.push(`⚠ propose_prompt: ${e instanceof Error ? e.message : String(e)}`)
          deps.log?.('warn', 'proposal rejected', {
            boardId,
            model,
            error: e instanceof Error ? e.message : String(e),
            finish: result.finishReason,
            ...jsonDiag(call.arguments)
          })
        }
      }
      const fullText = [result.content.trim(), ...notes].filter(Boolean).join('\n\n')
      if (fullText) parts.unshift({ type: 'text', text: fullText })
      finish('done', parts, { usage: result.usage })
      if (result.usage?.cost !== null && result.usage?.cost !== undefined) {
        db.prepare(
          `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
           VALUES ('chat', ?, ?, 'message', ?, ?, (SELECT project_id FROM boards WHERE id = ?), ?)`
        ).run(model, result.usage.cost, id, boardId, boardId, now())
      }
    } catch (e) {
      if (flushTimer) clearTimeout(flushTimer)
      flush()
      const parts: MessagePart[] = text ? [{ type: 'text', text }] : []
      if (controller.signal.aborted) finish('stopped', parts)
      else finish('failed', parts, { error: e instanceof Error ? e.message : String(e) })
    } finally {
      if (persistTimer) clearTimeout(persistTimer)
      controllers.delete(id)
      deps.onUpdate(boardId)
    }
  }

  return {
    async preview(input): Promise<ChatRequest> {
      const agent = input.agentId ? (deps.agent?.(input.agentId) ?? null) : null
      const req = await buildRequest(
        input.boardId,
        input.model,
        agent,
        input.imageModel ?? null,
        NO_IMAGE
      )
      const content: ChatContentPart[] = []
      if (input.text.trim()) content.push({ type: 'text', text: input.text })
      for (let i = 0; i < input.images; i++) {
        content.push({ type: 'text', text: `image ${i + 1}:` })
        content.push({ type: 'image_url', image_url: { url: 'data:,' } })
      }
      if (content.length) req.messages.push({ role: 'user', content })
      return req
    },

    send(input): Turn {
      const text = input.text.trim()
      if (!text && !input.attachments.length) throw new Error(t('ai.chat.emptyMessage'))
      if (!input.model.trim()) throw new Error(t('ai.chat.noChatModel'))
      boardContext(input.boardId)
      const agent = input.agentId ? (deps.agent?.(input.agentId) ?? null) : null
      if (input.agentId && !agent) throw new Error(t('ai.agents.notFound'))
      const at = now()
      const parts: MessagePart[] = []
      if (input.fromVersionId && getVersion(db, input.fromVersionId))
        parts.push({ type: 'version_ref', versionId: input.fromVersionId })
      if (text) parts.push({ type: 'text', text })
      for (const a of input.attachments)
        parts.push({ type: 'image', assetId: a.assetId, label: a.label?.trim() || null })
      const user: ChatMessage = {
        id: randomUUID(),
        boardId: input.boardId,
        role: 'user',
        parts,
        model: null,
        status: 'done',
        error: null,
        costUsd: null,
        promptTokens: null,
        completionTokens: null,
        // у сообщения пользователя — кому адресовано, у ответа — кто отвечает
        agentId: agent ? input.agentId! : null,
        agentName: agent?.name ?? null,
        createdAt: at
      }
      const assistant: ChatMessage = {
        ...user,
        id: randomUUID(),
        role: 'assistant',
        parts: [],
        model: input.model,
        status: 'streaming',
        createdAt: at + 1
      }
      db.exec('BEGIN')
      try {
        insertMessage(db, user)
        insertMessage(db, assistant)
        recordReferences(
          db,
          input.boardId,
          input.attachments.map((a) => a.assetId),
          at
        )
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      return { user, assistant, done: runTurn(assistant, user, input.imageModel || null) }
    },

    retry(messageId, model, imageModel): Turn {
      const old = getMessage(db, messageId)
      if (!old || old.role !== 'assistant') throw new Error(t('ai.chat.messageNotFound'))
      if (old.status === 'streaming') throw new Error(t('ai.chat.stillStreaming'))
      // предыдущее сообщение пользователя задаёт родителя версии
      const prev = db
        .prepare(
          `SELECT * FROM messages WHERE board_id = ? AND role = 'user' AND created_at <= ? AND id != ?
             ORDER BY created_at DESC, rowid DESC LIMIT 1`
        )
        .get(old.boardId, old.createdAt, old.id) as MessageRow | undefined
      const assistant: ChatMessage = {
        ...old,
        id: randomUUID(),
        parts: [],
        model,
        status: 'streaming',
        error: null,
        costUsd: null,
        promptTokens: null,
        completionTokens: null,
        // остаётся на своём месте в истории
        createdAt: old.createdAt
      }
      db.exec('BEGIN')
      try {
        db.prepare('DELETE FROM messages WHERE id = ?').run(old.id)
        insertMessage(db, assistant)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      return { assistant, done: runTurn(assistant, prev && toMessage(prev), imageModel || null) }
    },

    stop(messageId): void {
      controllers.get(messageId)?.abort()
    }
  }
}
