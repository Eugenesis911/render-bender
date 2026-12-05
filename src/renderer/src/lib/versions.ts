import type { PromptVersion } from '../../../shared/types'

// Параметры версии одной строкой: «xhigh · 1:1 · ×2 · auto».
export function paramChips(v: PromptVersion): string {
  const p = v.params
  return [p.quality, p.aspect_ratio, p.n && p.n > 1 ? `×${p.n}` : null, p.background]
    .filter(Boolean)
    .join(' · ')
}

// Заголовок версии: своё название или поле task из JSON-промпта.
export function versionLabel(v: PromptVersion): string | null {
  if (v.title) return v.title
  try {
    const j = JSON.parse(v.prompt) as { task?: unknown }
    if (typeof j.task === 'string') return j.task.slice(0, 80)
  } catch {
    // текстовый промпт
  }
  return null
}
