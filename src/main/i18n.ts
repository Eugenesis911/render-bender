import {
  createT,
  isLang,
  langFromLocale,
  LOCALE,
  type Lang,
  type Leaves,
  type Vars,
  type Widen
} from '../shared/i18n'
import * as enNs from './locales/en'
import * as ruNs from './locales/ru'

// Тексты main, которые видит пользователь: ошибки, подписи в выгрузках, служебные сообщения.
// Словари: locales/en/<раздел>.ts — источник ключей, locales/ru/<раздел>.ts — тот же тип.
//
// Промпты LLM остаются русскими: на них настроено поведение. От языка интерфейса зависит только язык,
// на котором модель пишет тексты для пользователя (llmLang).

const en = { ...enNs }
type Dict = Widen<typeof en>
const ru: Dict = { ...ruNs }
export type MainKey = Leaves<Dict>

let lang: Lang = 'en'
export const getLang = (): Lang => lang
export const setLang = (l: Lang): void => {
  lang = l
}

export const t: (key: MainKey, vars?: Vars) => string = createT<Dict>({ en, ru }, getLang)
export const locale = (): string => LOCALE[lang]

// Выбор пользователя (настройка ui_lang) или язык системы.
export const resolveLang = (stored: string | null, systemLocale: string): Lang =>
  isLang(stored) ? stored : langFromLocale(systemLocale)

// Язык текстов, которые пишет LLM для пользователя (persuasion, уроки, плейбук, анализ банка, чат).
// inLang — вставка в русский промпт вместо «по-русски». directive — отдельная строка в конец системного
// промпта; для русского null, чтобы промпт остался прежним байт в байт.
export function llmLang(): { inLang: string; directive: string | null } {
  return lang === 'ru'
    ? { inLang: 'по-русски', directive: null }
    : {
        inLang: 'на английском',
        directive:
          'Язык интерфейса пользователя — английский. Все тексты для пользователя (ответы, названия, пояснения, выводы) пиши на английском, даже если инструкции выше по-русски. Цитаты и текст с картинок — на языке оригинала.'
      }
}
