// Английский — источник ключей. Русский перевод: ../ru/ai.ts
// Тексты для пользователя из агентов, чата, уроков, правил, банка и контекста: ошибки и подписи,
// которые пишутся в базу. Промпты LLM здесь не живут: они остаются русскими в коде модулей.
export const ai = {
  common: {
    interrupted: 'Interrupted by closing the app',
    boardNotFound: 'Board not found',
    generationNotFound: 'Generation not found',
    imageNotInStorage: 'Image not found in storage',
    titleTooLong: 'Name is longer than {max} characters',
    noRule: 'The model returned no rule',
    orgScope: 'General'
  },
  agents: {
    emptyName: 'Agent name is empty',
    nameTooLong: 'Name is longer than {max} characters',
    notFound: 'Agent not found',
    refNotFound: 'Reference not found',
    refFileUnavailable: 'Reference file is unavailable',
    breakdownNotObject: 'A breakdown is a JSON object with blocks',
    breakdownCut:
      'The breakdown was cut off at the response limit: retry, and if it happens again, simplify the reference note',
    noBreakdown: 'The model returned no breakdown',
    emptyBreakdown: 'The model returned an empty breakdown',
    badVerdict: 'Rating: approved or rejected',
    notByAgent: 'This image wasn’t made by an agent: use “Attention” for it',
    rateOnlyDone: 'Only a finished image can be rated',
    runBoardDeleted: 'The run’s board was deleted',
    unknownMode: 'Unknown mode',
    variantsRange: 'Variants: 1 to {max}',
    imagesRange: 'Images per variant: 1 to {max}',
    noModel: 'No model selected',
    noAspect: 'No aspect ratio selected',
    styleNeedsRef: 'Style mode: pick at least one reference with a breakdown',
    retryOnlyFailed: 'Only a failed run can be retried',
    variantsCut: 'The model’s response was cut off: reduce the number of variants',
    noPrompts: 'The model returned no prompts',
    noPromptAtAll: 'The model didn’t return a single prompt',
    nothingToDistill: 'Nothing to build a playbook from: no analyzed references and no ratings',
    noPlaybook: 'The model returned no playbook',
    refFallback: 'reference {id}',
    mode: { mix: 'mix', style: 'style', auto: 'auto' },
    versionNote: 'Agent “{name}”, {mode}.',
    versionNoteRefs: 'Agent “{name}”, {mode}: {refs}.'
  },
  chat: {
    argsNotJson: 'arguments are not JSON',
    argsNotObject: 'arguments are not an object',
    noPrompt: 'no prompt',
    emptyPrompt: 'empty prompt',
    unknownTool: '⚠ Unknown tool {name}',
    emptyMessage: 'Empty message',
    noChatModel: 'No chat model selected',
    messageNotFound: 'Message not found',
    stillStreaming: 'The reply is still streaming'
  },
  lessons: {
    emptyRule: 'Empty rule',
    emptyComment: 'Empty comment',
    needSentiment: 'Rate it ➕ or ➖',
    needScope: 'Pick at least one level: board, project or general',
    notFound: 'Lesson not found',
    scopeRequired: 'A lesson must apply on at least one level'
  },
  rules: {
    needBlock: 'A generation rule needs at least one JSON prompt block',
    unknownKind: 'Unknown rule type',
    needInstruction: 'A chat rule needs instruction text',
    emptyName: 'Rule name is empty',
    notFound: 'Rule not found',
    noSource: 'No source: pick a version or a bank entry',
    defaultName: 'New rule'
  },
  bank: {
    onlyDone: 'Only finished images go to the bank',
    entryNotFound: 'Bank entry not found',
    needPlacement: 'To work: at least one placement',
    noImage: 'The entry’s image is missing from storage',
    noSize: '{label}: the placement has no size, file not exported',
    startBoardName: '{name} — from bank',
    noAnalysis: 'The model returned no analysis card'
  },
  context: {
    emptyName: 'Set name is empty',
    projectNotFound: 'Project not found',
    setNotFound: 'Set not found',
    mainNotRemovable: '“Main” can’t be deleted: delete its key messages instead',
    tooManyImages: 'No more than {max} images per key message',
    needTextOrImage: 'A key message needs text or an image',
    textTooLong: 'Key message is longer than {max} characters',
    boardScope: 'Key messages go into a project or “General”',
    itemNotFound: 'Key message not found',
    sourceLabel: 'from “{name}” · {scope}',
    mainOf: 'Main · {scope}',
    noText: 'No text to make a key message from',
    noThesis: 'The model returned no key message'
  }
}
