import type { Widen } from '../../../shared/i18n'
import type { ai as en } from '../en/ai'

export const ai: Widen<typeof en> = {
  common: {
    interrupted: 'Прервано закрытием приложения',
    boardNotFound: 'Доска не найдена',
    generationNotFound: 'Генерация не найдена',
    imageNotInStorage: 'Картинка не найдена в хранилище',
    titleTooLong: 'Название длиннее {max} символов',
    noRule: 'Модель не вернула правило',
    orgScope: 'Общее'
  },
  agents: {
    emptyName: 'Пустое имя агента',
    nameTooLong: 'Имя длиннее {max} символов',
    notFound: 'Агент не найден',
    refNotFound: 'Референс не найден',
    refFileUnavailable: 'Файл референса недоступен',
    breakdownNotObject: 'Разбор — JSON-объект с блоками',
    breakdownCut:
      'Разбор оборван по длине ответа: повтори, если повторится — упрости заметку к референсу',
    noBreakdown: 'Модель не вернула разбор',
    emptyBreakdown: 'Модель вернула пустой разбор',
    badVerdict: 'Оценка: засчитано или не засчитано',
    notByAgent: 'Эту картинку делал не агент: для неё есть «Внимание»',
    rateOnlyDone: 'Оценить можно только готовую картинку',
    runBoardDeleted: 'Доска запуска удалена',
    unknownMode: 'Неизвестный режим',
    variantsRange: 'Вариантов: от 1 до {max}',
    imagesRange: 'Картинок на вариант: от 1 до {max}',
    noModel: 'Не выбрана модель',
    noAspect: 'Не выбран кадр',
    styleNeedsRef: 'Режим «стиль»: выбери хотя бы один разобранный референс',
    retryOnlyFailed: 'Повторить можно только упавший запуск',
    variantsCut: 'Ответ модели оборван по длине: уменьши число вариантов',
    noPrompts: 'Модель не вернула промпты',
    noPromptAtAll: 'Модель не вернула ни одного промпта',
    nothingToDistill: 'Выводы собирать не из чего: нет ни разобранных референсов, ни оценок',
    noPlaybook: 'Модель не вернула выводы',
    refFallback: 'референс {id}',
    mode: { mix: 'микс', style: 'стиль', auto: 'авто' },
    versionNote: 'Агент «{name}», {mode}.',
    versionNoteRefs: 'Агент «{name}», {mode}: {refs}.'
  },
  chat: {
    argsNotJson: 'аргументы не JSON',
    argsNotObject: 'аргументы не объект',
    noPrompt: 'нет prompt',
    emptyPrompt: 'пустой prompt',
    unknownTool: '⚠ Неизвестный инструмент {name}',
    emptyMessage: 'Пустое сообщение',
    noChatModel: 'Не выбрана модель чата',
    messageNotFound: 'Сообщение не найдено',
    stillStreaming: 'Ответ ещё идёт'
  },
  lessons: {
    emptyRule: 'Пустое правило',
    emptyComment: 'Пустой комментарий',
    needSentiment: 'Нужна оценка ➕ или ➖',
    needScope: 'Выбери хотя бы один уровень: доска, проект или общее',
    notFound: 'Урок не найден',
    scopeRequired: 'Урок должен действовать хотя бы на одном уровне'
  },
  rules: {
    needBlock: 'В правиле генерации нужен хотя бы один блок JSON-промпта',
    unknownKind: 'Неизвестный тип правила',
    needInstruction: 'В правиле общения нужен текст инструкции',
    emptyName: 'Пустое название правила',
    notFound: 'Правило не найдено',
    noSource: 'Нет источника: выбери версию или запись банка',
    defaultName: 'Новое правило'
  },
  bank: {
    onlyDone: 'В банк — только готовые',
    entryNotFound: 'Запись банка не найдена',
    needPlacement: 'В работу — хотя бы одна площадка',
    noImage: 'Картинки записи нет в хранилище',
    noSize: '{label}: у площадки нет размера, файл не выгружен',
    startBoardName: '{name} — от банка',
    noAnalysis: 'Модель не вернула карточку анализа'
  },
  context: {
    emptyName: 'Пустое название набора',
    projectNotFound: 'Проект не найден',
    setNotFound: 'Набор не найден',
    mainNotRemovable: '«Основное» не удаляется: удаляй тезисы в нём',
    tooManyImages: 'Картинок в тезисе не больше {max}',
    needTextOrImage: 'В тезисе нужен текст или картинка',
    textTooLong: 'Тезис длиннее {max} символов',
    boardScope: 'Тезис кладётся в проект или «Общее»',
    itemNotFound: 'Тезис не найден',
    sourceLabel: 'из «{name}» · {scope}',
    mainOf: 'Основное · {scope}',
    noText: 'Нет текста, из которого сделать тезис',
    noThesis: 'Модель не вернула тезис'
  }
}
