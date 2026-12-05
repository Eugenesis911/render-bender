// Английский — источник ключей. Русский перевод: ../ru/shell.ts
// Оболочка окна: шапка, сайдбар, заметки, экран ошибки, общие помощники из lib/.
export const shell = {
  general: 'General',
  boot: 'loading…',
  keyMissing: {
    text: 'Add an OpenRouter key in Settings: without it, requests are not sent.',
    open: 'open settings'
  },
  format: { secs: '{n}s' },
  tabs: {
    generations: 'Generations',
    bank: 'Bank',
    work: 'In work',
    pinned: 'Assets',
    context: 'Context',
    knowledge: 'Knowledge'
  },
  scope: {
    board: 'board',
    boardNamed: 'board “{name}”',
    project: 'project',
    projectNamed: 'project “{name}”',
    org: 'general'
  },
  crash: {
    title: 'The interface crashed',
    details: 'Details are already in the log.',
    openLogs: 'Open logs',
    reload: 'Reload'
  },
  ui: { step: 'step {step}' },
  notes: {
    kinds: { idea: 'idea', rule: 'rule', bug: 'bug' },
    title: 'PM notes',
    here: 'here {n}',
    all: 'all {n}',
    collapse: 'Collapse (Esc)',
    noneHere: 'No notes on this level.',
    none: 'No notes yet.',
    reopen: 'Reopen',
    done: 'Done',
    remove: 'Delete',
    confirmRemove: 'Delete the note?',
    placeholder: 'A thought: idea, rule or bug. Ctrl+Enter to save',
    scopeHint: 'The note will be attached to this level',
    fileHint: 'pm-notes.md next to the database',
    save: 'Save',
    pillHint: 'PM notes (Ctrl+Shift+N)',
    pill: '✎ Notes'
  },
  side: {
    spaces: '/01 spaces',
    projects: '{n} proj.',
    newBoard: 'New board',
    rename: 'Rename',
    removeProject: 'Delete project',
    readyImages: 'ready images',
    removeBoard: 'Delete board',
    boardName: 'Board name',
    addBoard: '+ board',
    projectName: 'Project name',
    addProject: '+ project',
    agents: '/02 agents',
    allAgentsHint:
      'Art directors for a task: they learn from references and from ratings of their work',
    allAgents: 'All agents',
    agentStats: 'references broken down · approved / rejected',
    agentName: 'Agent name',
    addAgent: '+ agent',
    banks: '/03 banks',
    bankHint: 'Successful generations with path analysis, search across all levels',
    bank: 'Creative bank',
    workHint: 'Creatives in use and their files by placement',
    work: 'In work',
    pinnedHint: 'Logos, palettes, mascots pinned to the space',
    pinned: 'Pinned assets',
    refsHint: 'Everything used as a reference: uploads and your own generations',
    refs: 'References',
    context: '/04 context and rules',
    contextHint: 'Key messages and design systems of the project: apply to all its boards',
    contextLabel: 'Context and design systems',
    rulesHint: 'Style patterns from workflows: JSON blocks + logic',
    rules: 'Rule blocks',
    tools: '/05 tools',
    bench: 'Model benchmark',
    spendHint: 'How much was spent: by keys, projects, boards, models and days',
    spend: 'Spend',
    settingsHint: 'OpenRouter keys',
    settings: 'Settings',
    gens: {
      one: ' {count} image will be deleted along with its files, except those saved in banks. Spend history stays.',
      other:
        ' {count} images will be deleted along with their files, except those saved in banks. Spend history stays.'
    },
    boards: { one: '{count} board', other: '{count} boards' },
    confirmRemoveProject:
      'Delete project “{name}” and {boards}?{gens} Notes, lessons, rules and banks will move to “General”. The project’s context sets will be deleted (copies in other projects stay).',
    confirmRemoveBoard:
      'Delete board “{name}”?{gens} Notes, lessons, rules and banks will move to the project.'
  },
  top: {
    spendHint: 'Today’s spend by OpenRouter key. Click to refresh.',
    keyInfo: '{label} {hint}\ntoday {today}, month {month}, total {total}\nlimit {limit}',
    shared: 'No separate key, the {from} key is used',
    noKey: 'No key: add one in Settings',
    error: 'error',
    today: 'today {usd}',
    balance: 'balance',
    lowBalance:
      'Almost no money left on the OpenRouter account: chat, agents and generation will stop. Top up: openrouter.ai/settings/credits',
    balanceHint: 'OpenRouter account balance, shared by all keys',
    agents: 'Agents',
    tools: 'tools',
    bench: 'Model benchmark',
    spend: 'Spend',
    settings: 'Settings',
    logsHint: 'Open the logs folder'
  },
  update: {
    confirm:
      'Generations or agent builds are running ({busy}). Restarting will cut them off. Update now?',
    hint: 'Render Bender {version}: download, install and restart',
    downloading: 'updating · {percent}%',
    ready: 'restart · {version}',
    available: 'update available · {version}'
  }
}
