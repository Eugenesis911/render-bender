import type { Widen } from '../../../../shared/i18n'
import type { shell as en } from '../en/shell'

export const shell: Widen<typeof en> = {
  general: 'Общее',
  boot: 'загрузка…',
  keyMissing: {
    text: 'Добавьте ключ OpenRouter в настройках: без него запросы не уходят.',
    open: 'открыть настройки'
  },
  format: { secs: '{n}с' },
  tabs: {
    generations: 'Генерации',
    bank: 'Банк',
    work: 'В работе',
    pinned: 'Ассеты',
    context: 'Контекст',
    knowledge: 'Знания'
  },
  scope: {
    board: 'доска',
    boardNamed: 'доска «{name}»',
    project: 'проект',
    projectNamed: 'проект «{name}»',
    org: 'общее'
  },
  crash: {
    title: 'Интерфейс упал',
    details: 'Подробности уже в логе.',
    openLogs: 'Открыть логи',
    reload: 'Перезагрузить'
  },
  ui: { step: 'шаг {step}' },
  notes: {
    kinds: { idea: 'идея', rule: 'правило', bug: 'баг' },
    title: 'Заметки PM',
    here: 'здесь {n}',
    all: 'все {n}',
    collapse: 'Свернуть (Esc)',
    noneHere: 'На этом уровне заметок нет.',
    none: 'Заметок пока нет.',
    reopen: 'Вернуть в работу',
    done: 'Готово',
    remove: 'Удалить',
    confirmRemove: 'Удалить заметку?',
    placeholder: 'Мысль: идея, правило или баг. Ctrl+Enter — записать',
    scopeHint: 'Заметка привяжется к этому уровню',
    fileHint: 'pm-notes.md рядом с базой',
    save: 'Записать',
    pillHint: 'Заметки PM (Ctrl+Shift+N)',
    pill: '✎ Заметки'
  },
  side: {
    spaces: '/01 пространства',
    projects: '{n} пр.',
    newBoard: 'Новая доска',
    rename: 'Переименовать',
    removeProject: 'Удалить проект',
    readyImages: 'готовых картинок',
    removeBoard: 'Удалить доску',
    boardName: 'Название доски',
    addBoard: '+ доска',
    projectName: 'Название проекта',
    addProject: '+ проект',
    agents: '/02 агенты',
    allAgentsHint: 'Арт-директора под задачу: учатся на референсах и на оценках своих работ',
    allAgents: 'Все агенты',
    agentStats: 'разобранных референсов · засчитано / не засчитано',
    agentName: 'Имя агента',
    addAgent: '+ агент',
    banks: '/03 банки',
    bankHint: 'Удачные генерации с анализом пути, поиск по всем уровням',
    bank: 'Банк креативов',
    workHint: 'Креативы в использовании и их файлы по площадкам',
    work: 'В работе',
    pinnedHint: 'Логотипы, палитры, маскоты, закреплённые за пространством',
    pinned: 'Закреплённые ассеты',
    refsHint: 'Всё, что подавалось референсом: загруженное и свои генерации',
    refs: 'Референсы',
    context: '/04 контекст и правила',
    contextHint: 'Тезисы и дизайн-системы проекта: действуют на всех его досках',
    contextLabel: 'Контекст и дизайн-системы',
    rulesHint: 'Паттерны стиля из рабочих процессов: JSON-блоки + логика',
    rules: 'Блоки правил',
    tools: '/05 инструменты',
    bench: 'Бенчмарк моделей',
    spendHint: 'Сколько потрачено: по ключам, проектам, доскам, моделям и дням',
    spend: 'Расходы',
    settingsHint: 'Ключи OpenRouter',
    settings: 'Настройки',
    gens: {
      one: ' Удалится {count} картинка вместе с файлами, кроме сохранённых в банках. Учёт расходов останется.',
      few: ' Удалятся {count} картинки вместе с файлами, кроме сохранённых в банках. Учёт расходов останется.',
      many: ' Удалятся {count} картинок вместе с файлами, кроме сохранённых в банках. Учёт расходов останется.',
      other:
        ' Удалятся {count} картинки вместе с файлами, кроме сохранённых в банках. Учёт расходов останется.'
    },
    boards: {
      one: '{count} доску',
      few: '{count} доски',
      many: '{count} досок',
      other: '{count} доски'
    },
    confirmRemoveProject:
      'Удалить проект «{name}» и {boards}?{gens} Заметки, уроки, правила и банки переедут в «Общее». Наборы контекста проекта удалятся (копии в других проектах останутся).',
    confirmRemoveBoard:
      'Удалить доску «{name}»?{gens} Заметки, уроки, правила и банки переедут в проект.'
  },
  top: {
    spendHint: 'Расход за сегодня по ключам OpenRouter. Клик — обновить.',
    keyInfo: '{label} {hint}\nсегодня {today}, месяц {month}, всего {total}\nлимит {limit}',
    shared: 'Отдельного ключа нет, используется ключ {from}',
    noKey: 'Ключа нет: добавьте в настройках',
    error: 'ошибка',
    today: 'сегодня {usd}',
    balance: 'баланс',
    lowBalance:
      'На аккаунте OpenRouter почти не осталось денег: чат, агенты и генерация встанут. Пополнить: openrouter.ai/settings/credits',
    balanceHint: 'Остаток на аккаунте OpenRouter, общий для всех ключей',
    agents: 'Агенты',
    tools: 'инструменты',
    bench: 'Бенчмарк моделей',
    spend: 'Расходы',
    settings: 'Настройки',
    logsHint: 'Открыть папку логов'
  },
  update: {
    confirm: 'Идут генерации или сборки агентов ({busy}). Перезапуск их оборвёт. Обновить сейчас?',
    hint: 'Render Bender {version}: скачать, установить и перезапустить',
    downloading: 'обновление · {percent}%',
    ready: 'перезапустить · {version}',
    available: 'доступно обновление · {version}'
  }
}
