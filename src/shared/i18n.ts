// Переводы: общее ядро для main и renderer.
//
// Словарь — вложенные объекты: строка или формы множественного числа. Английский словарь — источник
// ключей и типа: остальные языки объявляются как Widen<typeof en>, и typecheck падает, если ключа нет
// или он лишний. Подстановки — {name}; множественное число выбирает Intl.PluralRules по vars.count.

export type Lang = 'en' | 'ru'
export const LANGS: readonly Lang[] = ['en', 'ru']
// Название языка на нём самом: для переключателя.
export const LANG_NAMES: Record<Lang, string> = { en: 'English', ru: 'Русский' }

// Формы по категориям Intl.PluralRules. В английском хватает one и other, в русском нужны все четыре.
export interface Plural {
  one: string
  few?: string
  many?: string
  other: string
}

export type Entry = string | Plural

// Тип словаря другого языка: те же ключи, любые строки.
export type Widen<T> = {
  [K in keyof T]: T[K] extends string ? string : T[K] extends Plural ? Plural : Widen<T[K]>
}

// Все ключи словаря через точку: 'board.send', 'feed.count'.
export type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends Entry ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>
}[keyof T & string]

export type Vars = Record<string, string | number>

// Системный язык → язык интерфейса: русский для ru-*, иначе английский.
export function langFromLocale(locale: string | null | undefined): Lang {
  return /^ru(?:[-_]|$)/i.test(locale ?? '') ? 'ru' : 'en'
}

export function isLang(v: unknown): v is Lang {
  return typeof v === 'string' && (LANGS as readonly string[]).includes(v)
}

export function format(s: string, vars?: Vars): string {
  if (!vars) return s
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

const isPlural = (v: unknown): v is Plural =>
  typeof v === 'object' && v !== null && 'other' in v && typeof (v as Plural).other === 'string'

const rules = new Map<Lang, Intl.PluralRules>()
export function pluralForm(lang: Lang, p: Plural, count: number): string {
  let r = rules.get(lang)
  if (!r) rules.set(lang, (r = new Intl.PluralRules(lang)))
  const cat = r.select(count) as keyof Plural
  return p[cat] ?? p.other
}

function lookup(dict: unknown, key: string): unknown {
  let node = dict
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node
}

export type T<D> = (key: Leaves<D>, vars?: Vars) => string

// t по словарям всех языков. Нет перевода — английский, нет и его — сам ключ (видно в интерфейсе).
export function createT<D>(dicts: Record<Lang, D>, getLang: () => Lang): T<D> {
  return (key, vars) => {
    const lang = getLang()
    const entry = lookup(dicts[lang], key) ?? lookup(dicts.en, key)
    if (typeof entry === 'string') return format(entry, vars)
    if (isPlural(entry)) {
      const n = Number(vars?.count ?? 0)
      return format(pluralForm(lang, entry, n), vars)
    }
    return key
  }
}

// Обход словаря для проверок: ключ и значение каждого листа.
export function* entries(dict: unknown, prefix = ''): Generator<[string, Entry]> {
  for (const [k, v] of Object.entries(dict as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string' || isPlural(v)) yield [key, v]
    else if (typeof v === 'object' && v !== null) yield* entries(v, key)
  }
}

// Языковые теги для Intl: числа, даты, валюта.
export const LOCALE: Record<Lang, string> = { en: 'en-US', ru: 'ru-RU' }
