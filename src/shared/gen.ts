// Параметры генерации и текст, который уходит в модель. Общие для main и renderer.
import type { GenParams, GenRef, ImageModel } from './types'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const ratio = (ar: string): number => {
  const [w, h] = ar.split(':').map(Number)
  return w && h ? w / h : 1
}

// Значения параметра модели без «auto»: auto в интерфейсе — это отсутствие выбора.
export function enumValues(m: ImageModel, key: string): string[] {
  const p = m.params[key]
  return p?.type === 'enum' ? p.values.filter((v) => v !== 'auto') : []
}

const nearestAspect = (values: string[], target: string): string =>
  values.reduce((best, a) =>
    Math.abs(Math.log(ratio(a) / ratio(target))) < Math.abs(Math.log(ratio(best) / ratio(target)))
      ? a
      : best
  )

// Параметры, которые модель примет: кадр без поддержки заменяется ближайшим по пропорции
// (4:5 у Sunburst → 3:4), quality и resolution — своими или средними, фон без поддержки — auto.
export function fitParams(model: ImageModel, p: GenParams): GenParams {
  const aspects = enumValues(model, 'aspect_ratio')
  const pick = (values: string[], cur: string | null, fallback: string): string | null =>
    !values.length
      ? null
      : cur && values.includes(cur)
        ? cur
        : values.includes(fallback)
          ? fallback
          : values[0]
  return {
    model: model.id,
    aspectRatio:
      aspects.length && !aspects.includes(p.aspectRatio)
        ? nearestAspect(aspects, p.aspectRatio)
        : p.aspectRatio,
    quality: pick(enumValues(model, 'quality'), p.quality, 'medium'),
    resolution: pick(enumValues(model, 'resolution'), p.resolution, '2K'),
    background:
      p.background && enumValues(model, 'background').includes(p.background) ? p.background : null
  }
}

// Один вид для хранения и сравнения: JSON-объект с отступом 2, как у версий из чата.
export function normalizePrompt(text: string): string {
  const t = text.trim()
  try {
    const json: unknown = JSON.parse(t)
    if (isRecord(json)) return JSON.stringify(json, null, 2)
  } catch {
    // обычный текст
  }
  return t
}

// Блоки JSON-промпта из правила уровня. Снимок хранится в генерации: повтор даёт тот же промпт.
export interface RuleBlocks {
  id: string
  name: string
  blocks: Record<string, unknown>
}

// Какие блоки правил реально добавятся: своё в промпте главнее, правила идут от общего уровня
// к доске, поэтому при совпадении ключа побеждает более узкое.
export function ruleGaps(prompt: string, rules: RuleBlocks[]): Record<string, unknown> {
  const merged: Record<string, unknown> = Object.assign({}, ...rules.map((r) => r.blocks))
  try {
    const json: unknown = JSON.parse(prompt)
    if (isRecord(json))
      return Object.fromEntries(Object.entries(merged).filter(([k]) => !(k in json)))
  } catch {
    // обычный текст
  }
  return merged
}

// Текст, который уходит в модель: в JSON недостающие блоки добавляются ключами верхнего уровня,
// к тексту — приложением. Сами версии промпта не меняются.
export function applyRuleBlocks(prompt: string, rules: RuleBlocks[]): string {
  const gaps = ruleGaps(prompt, rules)
  if (!Object.keys(gaps).length) return prompt
  try {
    const json: unknown = JSON.parse(prompt)
    if (isRecord(json)) return JSON.stringify({ ...json, ...gaps }, null, 2)
  } catch {
    // обычный текст
  }
  return `${prompt}\n\nStyle rules:\n${JSON.stringify(gaps, null, 2)}`
}

// API принимает только сами картинки, по порядку. Роли («image 2 — главный источник») дописываем
// в промпт: в JSON ключом reference_images, в текст — списком. Свой reference_images у промпта главнее.
export function composePrompt(prompt: string, refs: GenRef[]): string {
  const roles = refs
    .map((r, i) => [`image ${i + 1}`, r.role.trim()] as const)
    .filter(([, role]) => role)
  if (!roles.length) return prompt
  try {
    const json: unknown = JSON.parse(prompt)
    if (isRecord(json)) {
      if ('reference_images' in json) return prompt
      return JSON.stringify({ ...json, reference_images: Object.fromEntries(roles) }, null, 2)
    }
  } catch {
    // обычный текст
  }
  return `${prompt}\n\nReference images, in order:\n${roles.map(([k, v]) => `- ${k}: ${v}`).join('\n')}`
}
