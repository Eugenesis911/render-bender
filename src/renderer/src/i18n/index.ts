import {
  createT,
  LOCALE,
  type Lang,
  type Leaves,
  type Vars,
  type Widen
} from '../../../shared/i18n'
import * as enNs from './en'
import * as ruNs from './ru'

// Переводы интерфейса. Словари по экранам: en/<экран>.ts — источник ключей, ru/<экран>.ts — тот же тип.
//
// Язык известен синхронно до первого импорта компонентов (preload спрашивает main), поэтому t() можно
// звать и в константах модулей. Смена языка — сохранить и перезагрузить окно: так пересчитается всё.

export const en = { ...enNs }
export type Dict = Widen<typeof en>
export const ru: Dict = { ...ruNs }
export type Key = Leaves<Dict>

const initial = (): Lang => {
  const l = typeof window !== 'undefined' ? window.api?.lang : undefined
  return l === 'ru' ? 'ru' : 'en'
}

let lang: Lang = initial()

export const getLang = (): Lang => lang
// Для тестов; в приложении язык меняет setLang.
export const setLangForTest = (l: Lang): void => {
  lang = l
}

export const t: (key: Key, vars?: Vars) => string = createT<Dict>({ en, ru }, getLang)

// Числа и даты по языку интерфейса.
export const locale = (): string => LOCALE[lang]

// null — как в системе.
export async function setLang(next: Lang | null): Promise<void> {
  await window.api.settings.setLang(next)
  location.reload()
}
