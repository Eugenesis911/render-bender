// Назначение креатива: цель (для кого) и площадка (куда: размер и опасные зоны).
// Справочник общий для main и renderer: от площадки зависят оверлей в ленте, экспорт и блок
// composition в промпте. Зоны — в процентах итогового кадра площадки, не холста генерации.
import { ratio } from './gen'

export type PurposeAxis = 'goal' | 'placement'

// Прямоугольник в процентах (0–100) или в пикселях — по контексту.
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Zone extends Rect {
  // что перекрывает зону: «подпись и кнопки», «аватар»
  note: string
}

export interface Purpose {
  id: string
  axis: PurposeAxis
  label: string
  // у площадки: итоговый размер, кадр генерации и опасные зоны; у цели — null и []
  w: number | null
  h: number | null
  genAspect: string | null
  zones: Zone[]
  builtin: boolean
}

type Seed = Omit<Purpose, 'builtin'>

const goal = (id: string, label: string): Seed => ({
  id,
  axis: 'goal',
  label,
  w: null,
  h: null,
  genAspect: null,
  zones: []
})

const place = (
  id: string,
  label: string,
  w: number,
  h: number,
  genAspect: string,
  zones: Zone[] = []
): Seed => ({ id, axis: 'placement', label, w, h, genAspect, zones })

const z = (x: number, y: number, w: number, h: number, note: string): Zone => ({ x, y, w, h, note })

// Единая зона Meta для Stories, Reels и Feed 9:16 (официальная схема, файл от февраля 2026).
const META_916: Zone[] = [
  z(0, 0, 100, 14, 'шапка: аккаунт, прогресс'),
  z(0, 65, 100, 35, 'подпись, CTA, поле ответа'),
  z(0, 0, 6, 100, 'край'),
  z(94, 0, 6, 100, 'край'),
  z(79, 60, 21, 40, 'кнопки и CTA справа')
]

// Стартовый справочник. Свои значения пользователь добавляет в приложении; встроенные можно
// править, но не удалять. Зоны сверены 2026-10-29: официальные шаблоны TikTok, Google Ads, Meta
// и замеры живого веба (YouTube, Facebook); источники в SPEC, раздел «Назначение».
export const BUILTIN_PURPOSES: Seed[] = [
  goal('goal-b2b', 'Клиенты B2B'),
  goal('goal-b2c', 'Клиенты B2C'),
  goal('goal-b2g', 'Клиенты B2G'),
  goal('goal-hire', 'Найм сотрудников'),
  goal('goal-drivers', 'Найм водителей'),
  goal('goal-app', 'Продвижение приложения'),

  place('ig-45', 'Instagram пост 4:5', 1080, 1350, '3:4', [
    z(0, 0, 3.1, 100, 'срежется в сетке профиля (3:4)'),
    z(96.9, 0, 3.1, 100, 'срежется в сетке профиля (3:4)')
  ]),
  place('ig-34', 'Instagram пост 3:4', 1080, 1440, '3:4'),
  place('ig-11', 'Instagram пост 1:1', 1080, 1080, '1:1'),
  place('meta-916', 'Instagram / FB Stories и Reels', 1080, 1920, '9:16', META_916),
  // шаблон In-Feed из TikTok Ads (720×1280 → 1080×1920); для органики официальных цифр нет
  place('tiktok', 'TikTok', 1080, 1920, '9:16', [
    z(0, 0, 100, 12.5, 'вкладки, LIVE, поиск'),
    z(0, 65.6, 100, 34.4, 'ник, подпись, музыка, CTA'),
    z(0, 0, 11.1, 100, 'край'),
    z(88.9, 0, 11.1, 100, 'край'),
    z(72.2, 43.8, 27.8, 56.2, 'кнопки справа')
  ]),
  // шаблон вертикальной рекламы Google Ads: строже органики
  place('yt-shorts', 'YouTube Shorts', 1080, 1920, '9:16', [
    z(0, 0, 100, 15, 'шапка'),
    z(0, 65, 100, 35, 'название, канал, подписка'),
    z(0, 0, 4.4, 100, 'край'),
    z(82.2, 0, 17.8, 100, 'кнопки справа')
  ]),
  place('fb-group-cover', 'Facebook обложка группы', 1640, 856, '16:9', [
    z(0, 0, 100, 14.5, 'срежется на десктопе (2.70:1)'),
    z(0, 85.5, 100, 14.5, 'срежется на десктопе (2.70:1)')
  ]),
  place('fb-page-cover', 'Facebook обложка страницы', 1640, 624, '21:9', [
    z(0, 0, 100, 5.5, 'срежется на мобильном'),
    z(0, 94.5, 100, 5.5, 'срежется на мобильном'),
    z(3.1, 78.3, 26.7, 21.7, 'аватар на мобильном'),
    z(3.9, 82.1, 17.9, 17.9, 'аватар на десктопе')
  ]),
  place('fb-post-45', 'Facebook пост 4:5', 1080, 1350, '3:4'),
  place('fb-post-11', 'Facebook пост 1:1', 1080, 1080, '1:1'),
  // официального размера постов нет; карусель в мобильном поиске режет до ~16:9 (гайды)
  place('gbp-post', 'Google Business Profile пост', 1200, 900, '4:3', [
    z(0, 0, 100, 12.5, 'срежется в карусели поиска'),
    z(0, 87.5, 100, 12.5, 'срежется в карусели поиска')
  ]),
  place('gads-h', 'Google Ads / PMax горизонтальный', 1200, 628, '16:9'),
  place('gads-sq', 'Google Ads / PMax квадрат', 1200, 1200, '1:1'),
  place('gads-v', 'Google Ads / PMax вертикальный', 960, 1200, '3:4'),
  place('logo-41', 'Логотип 4:1', 1200, 300, '4:1'),
  // таймкод h:mm:ss в самом мелком превью (сайдбар) — худший случай
  place('yt-thumb', 'YouTube превью', 1280, 720, '16:9', [z(74.4, 82.4, 25.6, 17.6, 'таймкод')]),
  place('yt-banner', 'YouTube баннер канала', 2560, 1440, '16:9', [
    z(0, 0, 100, 35.3, 'видно только на ТВ'),
    z(0, 64.7, 100, 35.3, 'видно только на ТВ'),
    z(0, 35.3, 19.8, 29.4, 'срежется на мобильном и десктопе'),
    z(80.2, 35.3, 19.8, 29.4, 'срежется на мобильном и десктопе')
  ]),
  place('site-hero', 'Сайт hero', 2560, 1000, '21:9')
]

// Кадры, которые умеют модели генерации (GPT Image 2.5 и Nano Banana вместе).
export const GEN_ASPECTS = [
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
  '16:9',
  '4:3',
  '3:2',
  '21:9',
  '4:1',
  '1:4'
]

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

// Кадр площадки на картинке: самый большой прямоугольник нужной пропорции.
// offset 0…1 — сдвиг вдоль оси, по которой есть запас (0 — левый или верхний край, 0.5 — центр).
export function cropRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  offset = 0.5
): Rect {
  const o = clamp(offset, 0, 1)
  if (srcW * dstH > srcH * dstW) {
    const w = Math.min(srcW, Math.round((srcH * dstW) / dstH))
    return { x: Math.round((srcW - w) * o), y: 0, w, h: srcH }
  }
  const h = Math.min(srcH, Math.round((srcW * dstH) / dstW))
  return { x: 0, y: Math.round((srcH - h) * o), w: srcW, h }
}

// Ось, вдоль которой кадр можно двигать; null — пропорции совпадают.
export function cropAxis(srcW: number, srcH: number, dstW: number, dstH: number): 'x' | 'y' | null {
  const c = cropRect(srcW, srcH, dstW, dstH)
  if (c.w < srcW - 1) return 'x'
  if (c.h < srcH - 1) return 'y'
  return null
}

// Доля картинки, которая уйдёт в кроп: 0.06 — срежется 6%.
export function cropLoss(srcW: number, srcH: number, dstW: number, dstH: number): number {
  const c = cropRect(srcW, srcH, dstW, dstH)
  return 1 - (c.w * c.h) / (srcW * srcH)
}

// Площадка подходит картинке, если кроп не съедает больше ~25%: 1:1 → 4:5 да, 9:16 → 4:5 нет.
export function fitsImage(p: Purpose, imgW: number, imgH: number): boolean {
  return !!p.w && !!p.h && cropLoss(imgW, imgH, p.w, p.h) <= 0.26
}

// Кадр площадки и её зоны в процентах картинки: для оверлея поверх миниатюры.
export function overlayOnImage(
  p: Purpose,
  imgW: number,
  imgH: number,
  offset = 0.5
): { crop: Rect; zones: Zone[] } | null {
  if (!p.w || !p.h || !imgW || !imgH) return null
  const c = cropRect(imgW, imgH, p.w, p.h, offset)
  const crop = {
    x: (c.x / imgW) * 100,
    y: (c.y / imgH) * 100,
    w: (c.w / imgW) * 100,
    h: (c.h / imgH) * 100
  }
  return {
    crop,
    zones: p.zones.map((zn) => ({
      x: crop.x + (zn.x * crop.w) / 100,
      y: crop.y + (zn.y * crop.h) / 100,
      w: (zn.w * crop.w) / 100,
      h: (zn.h * crop.h) / 100,
      note: zn.note
    }))
  }
}

const pct = (v: number): string => `${Math.round(v * 10) / 10}`
const span = (a: number, b: number): string => `${pct(a)}–${pct(b)}%`

// Компоновка для LLM: зоны площадки в координатах холста генерации, плюс полосы под кроп.
// Пиксели итогового формата в промпт не идут, только проценты холста.
export function compositionHint(p: Purpose): string | null {
  if (p.axis !== 'placement' || !p.w || !p.h || !p.genAspect) return null
  const r = ratio(p.genAspect)
  // условный холст 1000 по длинной стороне: нужны только проценты
  const cw = r >= 1 ? 1000 : 1000 * r
  const ch = r >= 1 ? 1000 / r : 1000
  const o = overlayOnImage(p, cw, ch)!
  const parts: string[] = []
  const { crop } = o
  if (crop.x > 0.5)
    parts.push(
      `срежется при кропе: x ${span(0, crop.x)} и ${span(crop.x + crop.w, 100)} (по бокам)`
    )
  if (crop.y > 0.5)
    parts.push(
      `срежется при кропе: y ${span(0, crop.y)} и ${span(crop.y + crop.h, 100)} (сверху и снизу)`
    )
  for (const zn of o.zones)
    parts.push(`x ${span(zn.x, zn.x + zn.w)}, y ${span(zn.y, zn.y + zn.h)} — ${zn.note || 'зона'}`)
  const head = `${p.label} (${p.w}×${p.h}) → холст ${p.genAspect}`
  return parts.length ? `${head}; опасные зоны холста: ${parts.join('; ')}` : `${head}; зон нет`
}

// Зоны из JSON базы или редактора: только числа в пределах 0–100.
export function cleanZones(v: unknown): Zone[] {
  if (!Array.isArray(v)) return []
  return v
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map((x) => {
      const n = (k: string): number => clamp(Number(x[k]) || 0, 0, 100)
      // сотые доли: 100 - 88.9 в плавающей точке даёт 11.099999999999994
      const fit = (v: number, from: number): number =>
        Math.round(Math.min(v, 100 - from) * 100) / 100
      const pos = { x: n('x'), y: n('y') }
      return {
        ...pos,
        w: fit(n('w'), pos.x),
        h: fit(n('h'), pos.y),
        note: String(x.note ?? '').trim()
      }
    })
    .filter((zn) => zn.w > 0 && zn.h > 0)
}
