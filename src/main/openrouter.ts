import type { ChatModel, ImageModel, KeyInfo, ParamSpec } from '../shared/types'
import { t } from './i18n'

export const OPENROUTER_API = 'https://openrouter.ai/api/v1'

// Атрибуция приложения (openrouter.ai/docs/app-attribution): HTTP-Referer обязателен для страницы
// приложения и рейтинга, Title задаёт имя, Categories — до двух категорий маркетплейса.
export const ATTRIBUTION_HEADERS: Readonly<Record<string, string>> = {
  'HTTP-Referer': 'https://renderbender.app',
  'X-OpenRouter-Title': 'Render Bender',
  'X-OpenRouter-Categories': 'image-gen'
}

// Заголовки каждого запроса к OpenRouter: JSON, атрибуция и ключ, если он нужен.
function apiHeaders(apiKey: string | null): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...ATTRIBUTION_HEADERS,
    ...(apiKey && { Authorization: `Bearer ${apiKey}` })
  }
}

interface FetchResponse {
  ok: boolean
  status: number
  text(): Promise<string>
  // SSE-поток для чата; у буферизованных ответов не используется
  body?: AsyncIterable<Uint8Array> | null
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }
) => Promise<FetchResponse>

export interface ImageRequest {
  model: string
  prompt: string
  aspect_ratio?: string
  quality?: string
  resolution?: string
  background?: string
  n?: number
  // data: URL или https-ссылки
  input_references?: string[]
  // SSE с частичными превью; только для моделей с supports_streaming и только при n=1
  stream?: boolean
}

export interface ImageResult {
  images: { data: Buffer; mediaType: string | null }[]
  costUsd: number | null
  // картинка пришла стримом: частичные превью были
  streamed?: boolean
}

export interface ImageCallOptions {
  // обрыв запроса: OpenRouter не берёт денег за неготовую картинку
  signal?: AbortSignal
  onPartial?: (data: Buffer) => void
}

// События стрима Images API: partial_image, completed (с usage.cost), error, затем [DONE].
type ImageStreamEvent = {
  type?: string
  b64_json?: string
  media_type?: string
  data?: { b64_json?: string; media_type?: string }[]
  usage?: { cost?: unknown }
  error?: { message?: string }
}

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

// Генерация на max может идти минуты, поэтому свой потолок вместо таймаутов fetch.
const REQUEST_TIMEOUT_MS = 15 * 60_000

// Сведения об одном HTTP-вызове для лога: без ключа и без текста промпта.
export interface RequestInfo {
  method: string
  path: string
  status: number | null
  ms: number
  model?: string
  error?: string
  // причина сбоя сети (ECONNRESET, ENOTFOUND, UND_ERR_…): сам текст ошибки тогда просто «fetch failed»
  cause?: string
  // стрим картинки: сколько пришло событий каждого типа (partial_image, completed…)
  events?: Record<string, number>
}

export type OnRequest = (info: RequestInfo) => void

// Текст ошибки и причина для лога. undici кладёт настоящую причину обрыва в error.cause.
export function failure(e: unknown): { error: string; cause?: string } {
  const error = e instanceof Error ? e.message : String(e)
  const c = e instanceof Error ? e.cause : undefined
  if (c === undefined || c === null) return { error }
  const text = c instanceof Error ? c.message : String(c)
  const code = typeof c === 'object' && 'code' in c && c.code !== undefined ? String(c.code) : ''
  return { error, cause: code && !text.includes(code) ? `${text} (${code})` : text }
}

// Текст ошибки из ответа OpenRouter. У общего «Provider returned error» настоящая причина лежит
// в metadata.raw (ответ провайдера, обычно JSON с error.message): без неё ошибку не разобрать
// ни человеку, ни коду, который решает, повторять ли запрос.
export function apiErrorMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const e = error as { message?: unknown; metadata?: { raw?: unknown } }
  const message = typeof e.message === 'string' && e.message ? e.message : undefined
  const raw = e.metadata?.raw
  if (typeof raw !== 'string' || !raw.trim()) return message
  let reason = raw.trim()
  try {
    const j = JSON.parse(raw) as { message?: unknown; error?: { message?: unknown } | string }
    const inner = typeof j.error === 'object' && j.error !== null ? j.error.message : j.error
    const text = inner ?? j.message
    if (typeof text === 'string' && text) reason = text
  } catch {
    // причина пришла текстом
  }
  reason = reason.slice(0, 400)
  return message && message !== reason ? `${message}: ${reason}` : reason
}

async function request(
  fetchImpl: FetchLike,
  path: string,
  apiKey: string | null,
  body?: unknown,
  onRequest?: OnRequest,
  signal?: AbortSignal
): Promise<unknown> {
  const method = body === undefined ? 'GET' : 'POST'
  const model = (body as { model?: string } | undefined)?.model
  const started = Date.now()
  let status: number | null = null
  try {
    const headers = apiHeaders(apiKey)
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const res = await fetchImpl(`${OPENROUTER_API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    status = res.status
    const text = await res.text()
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      json = undefined
    }
    if (!res.ok) {
      const message = apiErrorMessage((json as { error?: unknown } | undefined)?.error)
      throw new OpenRouterError(message ?? (text.slice(0, 300) || `HTTP ${res.status}`), res.status)
    }
    if (json === undefined) throw new OpenRouterError(t('app.openrouter.notJson'), res.status)
    onRequest?.({ method, path, status, ms: Date.now() - started, model })
    return json
  } catch (e) {
    onRequest?.({ method, path, status, ms: Date.now() - started, model, ...failure(e) })
    throw e
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

// ---- Chat Completions со стримингом ----

export type ChatContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export type ApiToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ApiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ChatContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ApiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface ToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface ChatRequest {
  model: string
  messages: ApiMessage[]
  tools?: ToolSpec[]
  // Потолок ответа. Без него OpenRouter резервирует максимум модели (65k у Opus 5.5) и отклоняет
  // запрос, когда остатка на ключе не хватает на этот максимум, хотя сам ответ стоил бы центы.
  max_tokens?: number
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning' }
  | { type: 'tool_call'; name: string }
  // сколько символов аргументов инструментов уже пришло: прогресс сборки промпта
  | { type: 'tool_args'; chars: number }

export interface ChatUsage {
  cost: number | null
  promptTokens: number | null
  completionTokens: number | null
}

export interface ChatResult {
  content: string
  toolCalls: { id: string; name: string; arguments: string }[]
  usage: ChatUsage | null
  finishReason: string | null
}

type StreamChunk = {
  error?: { message?: string; code?: unknown }
  choices?: {
    delta?: {
      content?: string | null
      reasoning?: string | null
      tool_calls?: {
        index?: number
        id?: string
        function?: { name?: string; arguments?: string }
      }[]
    }
    finish_reason?: string | null
  }[]
  usage?: { cost?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown }
}

// Строки SSE из потока байтов: событие может прийти разрезанным на несколько чанков.
async function* sseData(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, '')
      buffer = buffer.slice(nl + 1)
      // «: OPENROUTER PROCESSING» и пустые строки — служебные
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
  const rest = buffer.trim()
  if (rest.startsWith('data:')) yield rest.slice(5).trim()
}

export interface OpenRouter {
  generateImage(apiKey: string, req: ImageRequest, opts?: ImageCallOptions): Promise<ImageResult>
  getKeyInfo(apiKey: string): Promise<KeyInfo>
  listImageModels(): Promise<ImageModel[]>
  // Модели для чата: принимают картинки и умеют tools.
  listChatModels(): Promise<ChatModel[]>
  streamChat(
    apiKey: string,
    req: ChatRequest,
    onEvent: (e: ChatEvent) => void,
    signal?: AbortSignal
  ): Promise<ChatResult>
}

// Ошибка HTTP-ответа: текст от OpenRouter, если он в JSON, иначе начало тела.
async function httpError(res: FetchResponse): Promise<OpenRouterError> {
  const text = await res.text()
  let message: string | undefined
  try {
    message = apiErrorMessage((JSON.parse(text) as { error?: unknown }).error)
  } catch {
    // не JSON
  }
  return new OpenRouterError(message ?? (text.slice(0, 300) || `HTTP ${res.status}`), res.status)
}

const usd = (n: number): string => `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`

export function createOpenRouter(fetchImpl: FetchLike, onRequest?: OnRequest): OpenRouter {
  // Остаток на аккаунте: куплено минус израсходовано. Общий для всех ключей.
  async function accountBalance(apiKey: string): Promise<number | null> {
    try {
      const json = (await request(fetchImpl, '/credits', apiKey, undefined, onRequest)) as {
        data?: { total_credits?: unknown; total_usage?: unknown }
      }
      const total = num(json.data?.total_credits)
      const used = num(json.data?.total_usage)
      return total === null || used === null ? null : total - used
    } catch {
      return null
    }
  }

  async function getKeyInfo(apiKey: string): Promise<KeyInfo> {
    const [json, balance] = await Promise.all([
      request(fetchImpl, '/key', apiKey, undefined, onRequest) as Promise<{
        data?: Record<string, unknown>
      }>,
      accountBalance(apiKey)
    ])
    const d = json.data ?? {}
    return {
      label: typeof d.label === 'string' ? d.label : null,
      usage: num(d.usage),
      usageDaily: num(d.usage_daily),
      usageMonthly: num(d.usage_monthly),
      limit: num(d.limit),
      limitRemaining: num(d.limit_remaining),
      balance
    }
  }

  // 402 от OpenRouter всегда советует «поднять недельный лимит ключа», даже когда лимит ни при чём
  // и кончились деньги на аккаунте. Смотрим оба остатка и называем настоящую причину.
  // Не удалось посмотреть — остаётся исходная ошибка.
  async function noMoney(apiKey: string, e: unknown): Promise<unknown> {
    if (!(e instanceof OpenRouterError) || e.status !== 402) return e
    let info: KeyInfo
    try {
      info = await getKeyInfo(apiKey)
    } catch {
      return e
    }
    const { balance, limit, limitRemaining: left } = info
    if (balance !== null && (left === null || balance < left))
      return new OpenRouterError(
        left === null
          ? t('app.openrouter.noMoney', { balance: usd(balance) })
          : t('app.openrouter.noMoneyKeyLeft', { balance: usd(balance), left: usd(left) }),
        402
      )
    if (left !== null)
      return new OpenRouterError(
        limit === null
          ? t('app.openrouter.keyLimit', { left: usd(left) })
          : t('app.openrouter.keyLimitOf', { left: usd(left), limit: usd(limit) }),
        402
      )
    return e
  }

  // Стрим Images API: частичные превью отдаём в onPartial, результат — из события completed.
  async function streamImage(
    apiKey: string,
    body: Record<string, unknown>,
    opts: ImageCallOptions
  ): Promise<ImageResult> {
    const path = '/images'
    const started = Date.now()
    let status: number | null = null
    const events: Record<string, number> = {}
    const report = (e?: unknown): void =>
      onRequest?.({
        method: 'POST',
        path,
        status,
        ms: Date.now() - started,
        model: body.model as string,
        ...(e !== undefined && failure(e)),
        events
      })
    try {
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      const res = await fetchImpl(`${OPENROUTER_API}${path}`, {
        method: 'POST',
        headers: apiHeaders(apiKey),
        body: JSON.stringify({ ...body, stream: true }),
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
      })
      status = res.status
      if (!res.ok) throw await httpError(res)
      if (!res.body) throw new OpenRouterError(t('app.openrouter.noStream'), res.status)

      let result: ImageResult | null = null
      for await (const data of sseData(res.body)) {
        if (data === '[DONE]') break
        let ev: ImageStreamEvent
        try {
          ev = JSON.parse(data)
        } catch {
          continue
        }
        const type = ev.type ?? '?'
        events[type] = (events[type] ?? 0) + 1
        // ошибка после 200 OK приходит событием; за неё денег не берут
        if (ev.type === 'error' || ev.error)
          throw new OpenRouterError(ev.error?.message ?? t('app.openrouter.streamFailed'), 502)
        if (ev.type === 'image_generation.partial_image' && typeof ev.b64_json === 'string') {
          opts.onPartial?.(Buffer.from(ev.b64_json, 'base64'))
        } else if (ev.type === 'image_generation.completed') {
          const b64 = ev.b64_json ?? ev.data?.[0]?.b64_json
          const mediaType = ev.media_type ?? ev.data?.[0]?.media_type ?? null
          if (typeof b64 === 'string')
            result = {
              images: [{ data: Buffer.from(b64, 'base64'), mediaType }],
              costUsd: num(ev.usage?.cost)
            }
        }
      }
      if (!result) throw new OpenRouterError(t('app.openrouter.streamNoImage'), 502)
      report()
      return result
    } catch (e) {
      report(e)
      throw e
    }
  }

  async function generateImage(
    apiKey: string,
    req: ImageRequest,
    opts: ImageCallOptions = {}
  ): Promise<ImageResult> {
    try {
      return await generateImageRaw(apiKey, req, opts)
    } catch (e) {
      throw await noMoney(apiKey, e)
    }
  }

  async function generateImageRaw(
    apiKey: string,
    req: ImageRequest,
    opts: ImageCallOptions
  ): Promise<ImageResult> {
    const { input_references, stream, ...rest } = req
    const body = {
      ...rest,
      ...(input_references?.length && {
        input_references: input_references.map((url) => ({
          type: 'image_url',
          image_url: { url }
        }))
      }),
      // OpenAI по умолчанию модерирует строго и отказывает на безобидном. low — самая мягкая
      // допустимая политика; все openai/* эндпоинты принимают её (allowed_passthrough_parameters).
      ...(req.model.startsWith('openai/') && {
        provider: { options: { openai: { moderation: 'low' } } }
      })
    }

    // Правка по референсам (image-to-image) стрим не поддерживает: не тратим на это лишний запрос.
    if (stream && !input_references?.length) {
      try {
        return { ...(await streamImage(apiKey, body, opts)), streamed: true }
      } catch (e) {
        // провайдер без стриминга отвечает 400 сразу, до генерации: повторяем обычным запросом
        if (!(e instanceof OpenRouterError && e.status === 400 && /stream/i.test(e.message)))
          throw e
      }
    }

    const json = (await request(fetchImpl, '/images', apiKey, body, onRequest, opts.signal)) as {
      data?: { b64_json?: string; media_type?: string }[]
      usage?: { cost?: unknown }
    }
    const images = (json.data ?? [])
      .filter((d) => typeof d.b64_json === 'string')
      .map((d) => ({ data: Buffer.from(d.b64_json!, 'base64'), mediaType: d.media_type ?? null }))
    if (!images.length) throw new OpenRouterError(t('app.openrouter.noImages'), 200)
    return { images, costUsd: num(json.usage?.cost) }
  }

  return {
    async streamChat(apiKey, req, onEvent, signal): Promise<ChatResult> {
      const path = '/chat/completions'
      const started = Date.now()
      let status: number | null = null
      const report = (e?: unknown): void =>
        onRequest?.({
          method: 'POST',
          path,
          status,
          ms: Date.now() - started,
          model: req.model,
          ...(e !== undefined && failure(e))
        })
      try {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        const res = await fetchImpl(`${OPENROUTER_API}${path}`, {
          method: 'POST',
          headers: apiHeaders(apiKey),
          body: JSON.stringify({ ...req, stream: true }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        })
        status = res.status
        if (!res.ok) throw await httpError(res)
        if (!res.body) throw new OpenRouterError(t('app.openrouter.noStream'), res.status)

        let content = ''
        const calls = new Map<number, { id: string; name: string; arguments: string }>()
        let argChars = 0
        let usage: ChatUsage | null = null
        let finishReason: string | null = null
        for await (const data of sseData(res.body)) {
          if (data === '[DONE]') break
          let chunk: StreamChunk
          try {
            chunk = JSON.parse(data)
          } catch {
            continue
          }
          // Ошибка после 200 OK приходит событием в потоке
          if (chunk.error) {
            throw new OpenRouterError(
              apiErrorMessage(chunk.error) ?? t('app.openrouter.streamError'),
              200
            )
          }
          const choice = chunk.choices?.[0]
          const delta = choice?.delta
          if (delta?.content) {
            content += delta.content
            onEvent({ type: 'text', text: delta.content })
          } else if (delta?.reasoning) {
            onEvent({ type: 'reasoning' })
          }
          for (const tc of delta?.tool_calls ?? []) {
            const idx = tc.index ?? 0
            let call = calls.get(idx)
            if (!call) {
              call = { id: tc.id ?? `call_${idx}`, name: tc.function?.name ?? '', arguments: '' }
              calls.set(idx, call)
              onEvent({ type: 'tool_call', name: call.name })
            }
            if (tc.id) call.id = tc.id
            if (tc.function?.name) call.name = tc.function.name
            if (tc.function?.arguments) {
              call.arguments += tc.function.arguments
              argChars += tc.function.arguments.length
              onEvent({ type: 'tool_args', chars: argChars })
            }
          }
          if (choice?.finish_reason) finishReason = choice.finish_reason
          if (chunk.usage) {
            usage = {
              cost: num(chunk.usage.cost),
              promptTokens: num(chunk.usage.prompt_tokens),
              completionTokens: num(chunk.usage.completion_tokens)
            }
          }
        }
        report()
        return {
          content,
          toolCalls: [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c),
          usage,
          finishReason
        }
      } catch (e) {
        report(e)
        throw await noMoney(apiKey, e)
      }
    },

    async listChatModels(): Promise<ChatModel[]> {
      const json = (await request(fetchImpl, '/models', null, undefined, onRequest)) as {
        data?: {
          id: string
          name?: string
          architecture?: { input_modalities?: string[] }
          supported_parameters?: string[]
          pricing?: {
            prompt?: string
            completion?: string
            overrides?: { min_prompt_tokens?: number; prompt?: string; completion?: string }[]
          }
        }[]
      }
      const perM = (v: string | undefined): number | null => {
        const n = Number(v)
        // округление до сотых цента: 0.000004 * 1e6 даёт 3.9999999999999996
        return v === undefined || Number.isNaN(n) ? null : Math.round(n * 1e8) / 100
      }
      type Tier = NonNullable<ChatModel['tiers']>[number]
      const tiers = (p: NonNullable<NonNullable<typeof json.data>[number]['pricing']>): Tier[] =>
        (p.overrides ?? []).flatMap((o) => {
          const prompt = perM(o.prompt ?? p.prompt)
          const completion = perM(o.completion ?? p.completion)
          return typeof o.min_prompt_tokens === 'number' && prompt !== null && completion !== null
            ? [
                {
                  minPromptTokens: o.min_prompt_tokens,
                  promptPerM: prompt,
                  completionPerM: completion
                }
              ]
            : []
        })
      return (json.data ?? [])
        .filter(
          (m) =>
            !m.id.includes(':') &&
            m.architecture?.input_modalities?.includes('image') &&
            m.supported_parameters?.includes('tools')
        )
        .map((m) => {
          const promptPerM = perM(m.pricing?.prompt)
          const completionPerM = perM(m.pricing?.completion)
          const t = m.pricing ? tiers(m.pricing) : []
          return {
            id: m.id,
            name: m.name ?? m.id,
            promptPerM,
            completionPerM,
            ...(t.length && { tiers: t }),
            // openrouter/auto и подобные отдают -1: цена известна только после вызова
            ...(((promptPerM ?? 0) < 0 || (completionPerM ?? 0) < 0) && { variable: true })
          }
        })
        .sort((a, b) => a.id.localeCompare(b.id))
    },

    generateImage,

    getKeyInfo,

    // Публичный список image-моделей, ключ не нужен.
    async listImageModels(): Promise<ImageModel[]> {
      const json = (await request(fetchImpl, '/images/models', null, undefined, onRequest)) as {
        data?: {
          id: string
          name?: string
          supported_parameters?: Record<string, ParamSpec>
          supports_streaming?: boolean
        }[]
      }
      return (json.data ?? []).map((m) => ({
        id: m.id,
        name: m.name ?? m.id,
        params: m.supported_parameters ?? {},
        streaming: m.supports_streaming === true
      }))
    }
  }
}
