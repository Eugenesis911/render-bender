// Английский — источник ключей. Русский перевод: ../ru/tools.ts
// Инструменты: бенчмарк моделей, справочник площадок, расходы.
export const tools = {
  bench: {
    title: 'Model benchmark',
    noAspect: '{model}: no {aspect}',
    mdHeader: '| Model | Level | Size | Price | Time | Status |',
    error: 'error',
    running: 'generating',
    queued: 'queued',
    saveAs: 'Save as…',
    open: 'Open',
    background: 'background: {bg}',
    zones: 'Meta 9:16 zones',
    save: 'Save',
    total: 'total {usd}',
    copied: 'copied',
    copyMd: 'md table',
    confirmStart: {
      one: 'Run {count} generation? The money will be charged to the image key.',
      other: 'Run {count} generations? The money will be charged to the image key.'
    },
    prompt: 'prompt',
    chars: '{n} chars',
    models: 'models',
    loadingModels: 'loading the list…',
    frame: 'frame',
    bg: 'background',
    skipped: 'skipped: {item}',
    start: 'Run {n}',
    batches: 'batches · {n}',
    zoom: 'zoom',
    emptyIdx: '/feed',
    emptyTitle: 'No batches yet',
    emptyText:
      'Pick models and levels on the left and run. Each generation will appear here with its price, time and actual size.'
  },
  purposes: {
    axis: { goal: 'goal', placement: 'placement' },
    remove: 'Remove',
    add: 'Add “{label}”',
    confirmRemove: 'Delete placement “{label}”? It will be removed from bank entries.',
    idx: '/catalog',
    title: 'Placements, sizes and danger zones',
    noSize: 'no size',
    addPlacement: '+ placement',
    name: 'name',
    width: 'width',
    height: 'height',
    genAspectHint: 'Frame to generate in for this placement; export crops it to size',
    genAspect: 'generation frame',
    zones: 'danger zones, % of placement frame',
    zonesCols: 'x · y · width · height · what’s there',
    zonePlaceholder: 'caption, buttons…',
    addZone: '+ zone',
    resetHint: 'Restore default values',
    reset: 'to default',
    delete: 'delete',
    save: 'Save',
    empty:
      'Pick a placement on the left. Zones are set in percent of the final frame: the feed overlay, the crop on export and the composition block for the LLM are computed from them.'
  },
  spend: {
    idx: '/spend',
    periods: { today: 'today', week: '7 days', month: '30 days', all: 'all time' },
    slots: {
      chat: 'chat (LLM dialogue, agents)',
      image: 'images (generation and benchmark)',
      meta: 'service (bank analysis, lessons, rules, key messages)'
    },
    noData: 'No data for the period.',
    rowCalls: { one: '{count} call', other: '{count} calls' },
    total: 'total {usd} · {calls}',
    calls: { one: '{count} call', other: '{count} calls' },
    emptyTitle: 'Nothing spent in this period',
    emptyText:
      'Spend is recorded on every paid call: chat reply, image, bank analysis, lesson, rule, key message. The log survives deleting boards and projects.',
    bySlot: 'By key',
    byDay: 'By day',
    byProject: 'By project',
    byModel: 'By model',
    byBoard: 'By board'
  }
}
