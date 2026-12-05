import type { GenParams, GenRef, ImageModel } from '../../../shared/types'

// Состояние панели генерации доски: что и чем генерируем.
export interface Draft {
  // версия, из которой взят текст; null — свой текст
  versionId: string | null
  prompt: string
  params: GenParams
  n: number
  refs: GenRef[]
}

export const DEFAULT_PARAMS: GenParams = {
  model: 'openai/gpt-image-2.5-flare',
  aspectRatio: '1:1',
  quality: 'medium',
  resolution: null,
  background: null
}

// Модели сверху списка: черновик, финал, нативные 4:5 и 4K.
export const FAVORITE_MODELS = [
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2.5-sunburst',
  'google/gemini-nano-banana-2.1',
  'google/gemini-3-pro-image'
]

// В панели — модели с выбором кадра, кроме векторных (SVG в хранилище не ляжет).
export function usableModels(models: ImageModel[]): ImageModel[] {
  return models.filter((m) => {
    if (!m.params.aspect_ratio) return false
    const f = m.params.output_format
    return !(f?.type === 'enum' && f.values.every((v) => v === 'svg'))
  })
}

const key = (boardId: string): string => `rb.gen.draft.${boardId}`
const LAST_KEY = 'rb.gen.last'

// Черновик доски переживает переключение досок и перезапуск; у новой доски — последние параметры.
export function loadDraft(boardId: string): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(key(boardId)) ?? 'null') as Draft | null
    if (saved?.params?.model) return saved
    const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as {
      params: GenParams
      n: number
    } | null
    if (last?.params?.model)
      return { versionId: null, prompt: '', params: last.params, n: last.n, refs: [] }
  } catch {
    // нет сохранённого
  }
  return { versionId: null, prompt: '', params: DEFAULT_PARAMS, n: 2, refs: [] }
}

export function saveDraft(boardId: string, d: Draft): void {
  try {
    localStorage.setItem(key(boardId), JSON.stringify(d))
  } catch {
    // не запоминаем
  }
}

export function rememberLast(d: Draft): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ params: d.params, n: d.n }))
  } catch {
    // не запоминаем
  }
}
