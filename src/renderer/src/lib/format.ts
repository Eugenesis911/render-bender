import { BUILTIN_PURPOSES } from '../../../shared/purposes'
import { locale, t } from '../i18n'

export const money = (v: number | null): string =>
  v === null ? '—' : v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(v >= 10 ? 2 : 3)}`

export const secs = (ms: number | null): string =>
  ms ? t('shell.format.secs', { n: Math.round(ms / 1000) }) : ''

// 0:42, 2:18 — сколько идёт генерация
export const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const shortTime = (ms: number): string =>
  new Date(ms).toLocaleString(locale(), {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })

// Единая зона Meta для Stories/Reels 9:16 в процентах кадра — из встроенного справочника площадок.
export const META_916_ZONES = BUILTIN_PURPOSES.find((p) => p.id === 'meta-916')!.zones.map((z) => ({
  top: z.y,
  left: z.x,
  width: z.w,
  height: z.h
}))
