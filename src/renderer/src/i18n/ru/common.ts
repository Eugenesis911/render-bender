import type { Widen } from '../../../../shared/i18n'
import type { common as en } from '../en/common'

export const common: Widen<typeof en> = {
  cancel: 'Отмена',
  save: 'Сохранить',
  delete: 'Удалить',
  close: 'Закрыть',
  open: 'Открыть',
  edit: 'Изменить',
  add: 'Добавить',
  remove: 'Убрать',
  rename: 'Переименовать',
  retry: 'Повторить',
  done: 'Готово',
  loading: 'загрузка…',
  error: 'ошибка',
  none: '—',
  yes: 'Да',
  no: 'Нет',
  untitled: 'без названия',
  images: {
    one: '{count} картинка',
    few: '{count} картинки',
    many: '{count} картинок',
    other: '{count} картинки'
  }
}
