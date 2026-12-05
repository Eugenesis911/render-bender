import type { ChatModel, CostEstimate, Result } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'
import type { ChatRequest } from './openrouter'

// Оценка стоимости вызова LLM до отправки, по ценам из GET /models.
//
// Вход считается по собранному запросу: символы / CHARS_PER_TOKEN плюс IMAGE_TOKENS на картинку.
// Выход заранее не известен: берём медиану completion_tokens последних ответов этой модели
// (в живой базе у Opus 5.5 ответы от 242 до 12 384 токенов), поэтому в интерфейсе это «≈», а в
// подсказке — отдельно вход и выход.

// Коэффициенты подобраны по живой базе (2026-12-04, 17 досок, Opus 5.5 и Haiku 5.5): собранный запрос
// против prompt_tokens последнего хода. Русский текст и JSON — около 3.2 символа на токен; картинка
// (до 1600px по длинной стороне) — около 2400 токенов. Разброс входа — примерно ±30%.
export const CHARS_PER_TOKEN = 3.2
export const IMAGE_TOKENS = 2400
// Ответов модели меньше этого: медиана по всем моделям, затем DEFAULT_COMPLETION.
const MIN_SAMPLES = 3
const DEFAULT_COMPLETION = 3000

export interface RequestSize {
  chars: number
  images: number
}

// Размер запроса: тексты сообщений, аргументы инструментов, описание инструментов.
export function requestSize(req: Pick<ChatRequest, 'messages' | 'tools'>): RequestSize {
  let chars = 0
  let images = 0
  for (const m of req.messages) {
    if (typeof m.content === 'string') chars += m.content.length
    else if (Array.isArray(m.content))
      for (const p of m.content) {
        if (p.type === 'text') chars += p.text.length
        else images++
      }
    if (m.role === 'assistant')
      for (const c of m.tool_calls ?? [])
        chars += c.function.arguments.length + c.function.name.length
  }
  if (req.tools) chars += JSON.stringify(req.tools).length
  return { chars, images }
}

export const inputTokens = (s: RequestSize): number =>
  Math.ceil(s.chars / CHARS_PER_TOKEN) + s.images * IMAGE_TOKENS

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

// Типичная длина ответа модели в чате: медиана последних 20 готовых ответов.
export function typicalCompletion(db: Db, model: string): { tokens: number; samples: number } {
  const recent = (sql: string, ...args: string[]): number[] =>
    (db.prepare(sql).all(...args) as { t: number }[]).map((r) => r.t)
  const own = recent(
    `SELECT completion_tokens AS t FROM messages
     WHERE role = 'assistant' AND status = 'done' AND completion_tokens > 0 AND model = ?
     ORDER BY created_at DESC LIMIT 20`,
    model
  )
  if (own.length >= MIN_SAMPLES) return { tokens: median(own), samples: own.length }
  const any = recent(
    `SELECT completion_tokens AS t FROM messages
     WHERE role = 'assistant' AND status = 'done' AND completion_tokens > 0
     ORDER BY created_at DESC LIMIT 20`
  )
  if (any.length >= MIN_SAMPLES) return { tokens: median(any), samples: 0 }
  return { tokens: DEFAULT_COMPLETION, samples: 0 }
}

// Цена по прайсу модели. Ступенчатый прайс (у Haiku 5.5 дороже от 100k токенов входа) учитывается.
// null + причина — оценке нельзя верить: показывать её не надо.
export function estimateCost(
  model: ChatModel | undefined,
  size: RequestSize,
  output: number,
  outputSamples: number
): Result<CostEstimate> {
  const input = inputTokens(size)
  if (!model) return { ok: false, error: t('app.estimate.notListed') }
  if (model.variable) return { ok: false, error: t('app.estimate.variable') }
  if (model.promptPerM === null || model.completionPerM === null)
    return { ok: false, error: t('app.estimate.noPrice') }
  const tier = [...(model.tiers ?? [])]
    .sort((a, b) => b.minPromptTokens - a.minPromptTokens)
    .find((t) => input >= t.minPromptTokens)
  const promptPerM = tier?.promptPerM ?? model.promptPerM
  const completionPerM = tier?.completionPerM ?? model.completionPerM
  const inputUsd = (input * promptPerM) / 1e6
  const outputUsd = (output * completionPerM) / 1e6
  return {
    ok: true,
    value: {
      usd: inputUsd + outputUsd,
      inputUsd,
      outputUsd,
      inputTokens: input,
      inputChars: size.chars,
      inputImages: size.images,
      outputTokens: output,
      outputSamples
    }
  }
}
