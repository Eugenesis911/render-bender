import type { Widen } from '../../../shared/i18n'
import type { app as en } from '../en/app'

export const app: Widen<typeof en> = {
  errors: {
    noKey: 'Добавьте ключ OpenRouter в настройках',
    boardNotFound: 'Доска не найдена',
    projectNotFound: 'Проект не найден',
    refMissing: 'Референс не найден в хранилище',
    emptyPrompt: 'Пустой промпт',
    noModel: 'Не выбрана модель',
    interrupted: 'Прервано закрытием приложения'
  },
  main: {
    crashTitle: 'Render Bender: ошибка',
    crashBody: '{message}\n\nПодробности в логах: {dir}',
    background: 'Генерации доделаются в фоне ({busy}). Открой приложение, чтобы смотреть ленту.',
    modelListFailed: 'нет списка моделей: {error}',
    exportUnreadable: 'экспорт не читает {ext}, нужен PNG или JPEG',
    assetMissing: 'Нет ассета {id}',
    exportDirTitle: 'Папка для файлов «В работу»'
  },
  keys: {
    empty: 'Пустой ключ',
    rejected: 'OpenRouter не принял ключ: {error}',
    unchecked: 'Ключ сохранён, но проверить не удалось: {error}'
  },
  bench: {
    emptyInput: 'Пустой промпт или матрица'
  },
  assets: {
    fileMissing: 'Файл не найден в хранилище',
    imageFilter: 'Картинка',
    emptyFile: 'Пустой файл',
    tooBig: 'Файл больше 30 МБ',
    unsupported: 'Неподдерживаемый формат картинки: {type}',
    imageMissing: 'Картинка не найдена в хранилище',
    alreadyPinned: 'Эта картинка уже закреплена на этом уровне'
  },
  openrouter: {
    notJson: 'OpenRouter вернул не JSON',
    noStream: 'OpenRouter не вернул поток',
    streamFailed: 'Генерация упала в потоке',
    streamNoImage: 'Поток закончился без готовой картинки',
    noImages: 'Модель не вернула ни одной картинки',
    streamError: 'Ошибка в потоке OpenRouter',
    noMoney:
      'Не хватает денег на аккаунте OpenRouter: баланс {balance}. Пополнить: https://openrouter.ai/settings/credits',
    noMoneyKeyLeft:
      'Не хватает денег на аккаунте OpenRouter: баланс {balance}. Пополнить: https://openrouter.ai/settings/credits. Лимит ключа ни при чём: на нём ещё {left}',
    keyLimit:
      'Исчерпан лимит ключа OpenRouter: осталось {left}. Поднять лимит: https://openrouter.ai/settings/keys',
    keyLimitOf:
      'Исчерпан лимит ключа OpenRouter: осталось {left} из {limit}. Поднять лимит: https://openrouter.ai/settings/keys'
  },
  generations: {
    rationaleEdit: 'Правка v{number} вручную в панели генерации',
    rationaleOwn: 'Свой промпт из панели генерации',
    count: 'Количество картинок: от 1 до 10',
    noAspect: 'Не выбран кадр',
    presetEmpty: 'Пустое имя пресета',
    presetTooLong: 'Имя пресета длиннее 24 символов'
  },
  packs: {
    nameEmpty: 'Пустое название подборки',
    nameTooLong: 'Название длиннее 80 символов',
    entryMissing: 'Запись банка не найдена',
    needImage: 'В подборке нужна хотя бы одна картинка',
    notFound: 'Подборка не найдена',
    noneSelected: 'Не выбрано ни одной картинки',
    folderError: 'папка: {error}'
  },
  workspace: {
    nameEmpty: 'Имя не может быть пустым',
    nameTooLong: 'Имя длиннее 80 символов',
    noteEmpty: 'Пустая заметка',
    notesTitle: '# PM-заметки Render Bender',
    notesUpdated: '_обновлено {date}_',
    kind: {
      bug: 'Баги',
      rule: 'Правила',
      idea: 'Идеи'
    }
  },
  scope: {
    org: 'Общее',
    unknownLevel: 'Неизвестный уровень'
  },
  spend: {
    noProject: 'Без проекта: бенчмарк, общее',
    deletedProject: 'Удалённый проект',
    noBoard: 'Без доски',
    deletedBoard: 'Удалённая доска',
    deletedProjectSub: 'удалённый проект'
  },
  estimate: {
    notListed: 'модели нет в списке OpenRouter: цена неизвестна',
    variable: 'цена зависит от того, куда OpenRouter отправит запрос',
    noPrice: 'OpenRouter не отдаёт цену модели'
  },
  purposeForm: {
    labelEmpty: 'Пустое название',
    labelTooLong: 'Название длиннее 60 символов',
    badAxis: 'Неизвестная ось',
    badSize: 'Размер площадки: ширина и высота от 1 до 10000 px',
    badAspect: 'Кадр генерации в виде 4:5',
    duplicate: '«{label}» уже есть в справочнике',
    notFound: 'Назначение не найдено'
  },
  // Совпадает с сидом BUILTIN_PURPOSES: по нему встроенные строки базы узнаются как «не изменённые».
  purposes: {
    'goal-b2b': { label: 'Клиенты B2B' },
    'goal-b2c': { label: 'Клиенты B2C' },
    'goal-b2g': { label: 'Клиенты B2G' },
    'goal-hire': { label: 'Найм сотрудников' },
    'goal-drivers': { label: 'Найм водителей' },
    'goal-app': { label: 'Продвижение приложения' },
    'ig-45': {
      label: 'Instagram пост 4:5',
      zones: {
        z0: 'срежется в сетке профиля (3:4)',
        z1: 'срежется в сетке профиля (3:4)'
      }
    },
    'ig-34': { label: 'Instagram пост 3:4' },
    'ig-11': { label: 'Instagram пост 1:1' },
    'meta-916': {
      label: 'Instagram / FB Stories и Reels',
      zones: {
        z0: 'шапка: аккаунт, прогресс',
        z1: 'подпись, CTA, поле ответа',
        z2: 'край',
        z3: 'край',
        z4: 'кнопки и CTA справа'
      }
    },
    tiktok: {
      label: 'TikTok',
      zones: {
        z0: 'вкладки, LIVE, поиск',
        z1: 'ник, подпись, музыка, CTA',
        z2: 'край',
        z3: 'край',
        z4: 'кнопки справа'
      }
    },
    'yt-shorts': {
      label: 'YouTube Shorts',
      zones: {
        z0: 'шапка',
        z1: 'название, канал, подписка',
        z2: 'край',
        z3: 'кнопки справа'
      }
    },
    'fb-group-cover': {
      label: 'Facebook обложка группы',
      zones: {
        z0: 'срежется на десктопе (2.70:1)',
        z1: 'срежется на десктопе (2.70:1)'
      }
    },
    'fb-page-cover': {
      label: 'Facebook обложка страницы',
      zones: {
        z0: 'срежется на мобильном',
        z1: 'срежется на мобильном',
        z2: 'аватар на мобильном',
        z3: 'аватар на десктопе'
      }
    },
    'fb-post-45': { label: 'Facebook пост 4:5' },
    'fb-post-11': { label: 'Facebook пост 1:1' },
    'gbp-post': {
      label: 'Google Business Profile пост',
      zones: {
        z0: 'срежется в карусели поиска',
        z1: 'срежется в карусели поиска'
      }
    },
    'gads-h': { label: 'Google Ads / PMax горизонтальный' },
    'gads-sq': { label: 'Google Ads / PMax квадрат' },
    'gads-v': { label: 'Google Ads / PMax вертикальный' },
    'logo-41': { label: 'Логотип 4:1' },
    'yt-thumb': {
      label: 'YouTube превью',
      zones: { z0: 'таймкод' }
    },
    'yt-banner': {
      label: 'YouTube баннер канала',
      zones: {
        z0: 'видно только на ТВ',
        z1: 'видно только на ТВ',
        z2: 'срежется на мобильном и десктопе',
        z3: 'срежется на мобильном и десктопе'
      }
    },
    'site-hero': { label: 'Сайт hero' }
  }
}
