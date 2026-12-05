// Английский — источник ключей. Русский перевод: ../ru/feed.ts
// Лента генераций (Feed), диалоги «В работу» и «Внимание» (Actions), пометки на картинке (Annotate).
export const feed = {
  // фильтр по статусу
  status: {
    done: 'done',
    active: 'in progress',
    failed: 'errors'
  },
  remove: {
    confirm:
      'Remove {name} from the feed? The file is deleted unless the image is used as a reference, in chat, in the bank or in a lesson.{bank} The spend stays on record.',
    image: 'the image',
    bankStays: ' The bank entry will stay.'
  },
  card: {
    unselect: 'Remove from selection',
    select: 'Select for a pack (Ctrl+click)',
    error: 'error',
    preview: 'preview',
    generating: 'generating',
    queued: 'queued',
    rateFor: 'Rating for agent “{agent}”',
    rateForComment: 'Rating for agent “{agent}”: {comment}',
    approved: '✓ approved',
    rejected: '✗ rejected',
    agentPrompt: 'Prompt built by agent “{agent}”: you can rate the image (G / X)',
    inWork: '▶ in work',
    inBank: '★ in bank',
    lessons: 'Lessons from this image',
    approve: 'Approve: what worked — the agent will repeat it (G)',
    reject: 'Reject: what is wrong — the agent will stop doing it (X)',
    selectPack: 'Select for an “In work” pack (Ctrl+click)',
    alreadyBank: 'Already in the bank',
    toBank: 'To bank (B)',
    toWork: 'To work: placements and files (W)',
    attention: 'Attention: lesson ➕ / ➖ (A)',
    pin: 'Pin: logo, mascot, palette',
    toContext: 'To project context: image and key message',
    toChat: 'To chat for breakdown: the reply continues this version',
    toRefs: 'To panel references',
    toPanel: 'Version, parameters and references — to the panel',
    saveAs: 'Save as…',
    open: 'Open',
    delete: 'Delete image',
    retry: 'Retry',
    removeFailed: 'Remove from feed',
    abort: "Abort: OpenRouter doesn't charge for an unfinished image",
    unqueue: 'Remove from queue',
    previewN: 'preview {n}',
    background: 'background: {bg}',
    rules: 'Rules at launch: {names}',
    refs: 'references',
    running: 'running {time}',
    failedCost: 'error · {cost}'
  },
  viewer: {
    zonesTitle: 'Placement frame and danger zones over the image',
    zonesNone: 'zones: none',
    purpose: 'purpose',
    fitting: 'fit the frame',
    rateFor: 'Rating for agent “{agent}” ({key})',
    approve: '✓ approve',
    reject: '✗ reject',
    inBank: '★ in bank',
    toBank: '★ to bank',
    toWork: '▶ to work',
    attention: '! attention',
    pin: '⚲ pin',
    toChat: '→ to chat',
    toRefs: '⊕ to references',
    toPanel: '⟲ to panel',
    save: 'Save',
    deleteTitle: 'Delete image (Delete)',
    delete: 'Delete'
  },
  group: {
    openBoard: 'Open board',
    toCard: 'To the card in chat',
    inChat: 'in chat',
    toPanelTitle: 'Version text and parameters — to the generation panel',
    toPanel: 'to panel'
  },
  toolbar: {
    sumTitle: 'finished images and spend for what is shown',
    sum: '{count} img · {usd}',
    shown: ' · shown {shown}/{total}',
    running: 'running {count}',
    waiting: ' · waiting {count}',
    clearQueue: 'clear queue',
    cancelQueued: {
      one: 'Remove {count} generation of this board from the queue?',
      other: 'Remove {count} generations of this board from the queue?'
    },
    selectTitle:
      'Select several images and make an “In work” pack from them (Ctrl+click on an image)',
    select: 'select',
    zonesTitle: 'Placement frames and danger zones on cards: from the entry or board purpose',
    zones: 'zones',
    zoom: 'zoom'
  },
  filter: {
    model: 'model',
    aspect: 'aspect',
    status: 'status',
    reset: 'reset',
    nothing: 'Nothing matches the filter.'
  },
  truncated: {
    one: 'Showing the last {count} generation.',
    other: 'Showing the last {count} generations.'
  },
  selection: {
    count: 'selected {count}',
    allShown: 'all shown ({count})',
    toBank: '★ to bank',
    toPackTitle: 'Collect the selection into a pack with its own folder in the “In work” tab',
    toPack: '▶ to pack',
    clear: 'clear',
    packName: 'Pack {date}'
  },
  // превью кропа под площадку в «В работу»
  crop: {
    loss: ' · crop {pct}%',
    drag: ' · drag the frame, double-click — center',
    noSize: 'no size — no file will be exported',
    heavy: 'heavy crop: a {aspect} frame is better'
  },
  work: {
    idx: '/in work',
    update: 'Update and re-export',
    take: 'Take to work',
    hint: 'Pick placements on the right: each gets a file of the right size, and you can move the frame.',
    fileName: 'file name',
    fileNamePlaceholder: 'empty — name from analysis or the generation name',
    placements: 'placements',
    required: 'required',
    goals: 'goals',
    path: '/project/placement/name.png',
    exporting: 'Exporting…',
    submitFiles: { one: 'To work · {count} file', other: 'To work · {count} files' },
    submit: 'To work'
  },
  attention: {
    idx: '/attention',
    title: 'Lesson from this image',
    regionSet: 'area set ·',
    regionClear: 'clear',
    regionHint: 'outline with the mouse if the comment is about a specific spot (optional)',
    rating: 'rating',
    plus: '➕ keep it up',
    minus: "➖ don't do this",
    comment: 'comment',
    commentPlaceholder:
      "What exactly is good or bad: “the mic blends into the cheek, you can't tell where it ends”",
    where: 'applies to',
    several: 'several allowed',
    board: 'board “{name}”',
    boardHint: 'this board only',
    project: 'project “{name}”',
    projectHint: 'all boards of the project',
    org: 'general',
    orgHint: 'all projects',
    writeRule: 'write the rule yourself',
    distillTitle: 'Ctrl+Enter. LLM via the Service key, fractions of a cent',
    distilling: 'Formulating the rule…',
    distill: 'Formulate the rule',
    rule: 'rule',
    manual: 'manual',
    modelOnlyTitle: 'The lesson applies only when this model is selected in the panel',
    modelOnly: 'only for {model}',
    back: '← comment',
    save: 'Save lesson'
  },
  // пометки на картинке для чата
  annotate: {
    seeFrame: 'see frame',
    label: 'markup: {notes}',
    title: 'Markup on the image',
    hint: 'outline an area with the mouse, label it on the right',
    cancel: 'Cancel (Esc)',
    saving: 'saving…',
    done: 'Done → to chat',
    loading: 'loading…',
    empty: 'No areas yet. Outline what needs fixing.',
    notePlaceholder: "what's wrong here / what to do",
    remove: 'Remove'
  }
}
