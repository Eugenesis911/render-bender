// Контекст проекта (тезисы, дизайн-системы), правила, уроки и обзор уровня.
// Английский — источник ключей. Русский перевод: ../ru/context.ts
export const context = {
  // общее для экранов контекста, правил и уроков
  general: 'General',
  main: 'Main',
  mainOf: 'Main · {scope}',
  orgMain: 'General · Main',
  active: 'active',
  boardOnly: 'Only for this board',
  boardOn: 'Enable for board',
  boardOff: 'Disable for board',
  delete: 'delete',
  remove: 'remove',
  optional: 'optional',
  where: 'where',
  toProject: 'to another project',
  addImage: '+ image',
  dropped: ' · {count} trimmed',
  quote: '“{text}”',
  thesis: {
    idx: '/context',
    title: 'To project context',
    whereHint: 'a key message applies on every board of the project',
    mainProject: 'Main (project key messages)',
    newSet: '+ new design system…',
    newName: 'design system name',
    newNamePh: 'Brand book, Marketplace style, Winter campaign',
    titleLabel: 'title',
    titlePh: 'Palette, Tone of voice, Don’ts',
    text: 'key message',
    textPh: 'A short, lasting rule or fact. From a long message: “condense via LLM”.',
    images: 'images',
    imagesHint: 'the caption becomes the role when the image is attached as a reference',
    captionPh: 'caption: logo mark, palette',
    vision: 'model sees images in chat',
    visionHint: '≈1–2k tokens per image every turn; otherwise captions only',
    distillTitle: 'Service key: fractions of a cent',
    working: 'working…',
    distill: 'condense via LLM',
    save: 'Save to context'
  },
  share: {
    idx: '/share',
    itemTitle: 'Key message to another project',
    setTitle: '“{name}” to another project',
    whereHint: 'the copy is independent: editing in one project doesn’t change the other',
    allProjects: ' (to all projects)',
    doneItem: 'key message → {scope}',
    someSet: 'set',
    doneSet: '“{name}” → {scope}',
    copied: '✓ copied: {what}',
    done: 'Done',
    cancel: 'Cancel',
    again: 'One more copy',
    copy: 'Copy'
  },
  item: {
    captionPh: 'caption',
    titlePh: 'title',
    textPh: 'key message text',
    activeTitle: 'A disabled key message isn’t sent to the prompt',
    visionTitle: 'The key message’s images go to the model every chat turn: ≈1–2k tokens per image',
    vision: 'model sees images',
    confirmRemove: 'Delete key message?'
  },
  set: {
    kindDesign: 'design system',
    kindThesis: 'key messages',
    activeTitle: 'A disabled set has no effect anywhere',
    boardOff: 'off on board',
    confirmRemove: {
      one: 'Delete design system “{name}” along with {count} key message? Copies in other projects will stay.',
      other:
        'Delete design system “{name}” along with {count} key messages? Copies in other projects will stay.'
    },
    empty: 'Nothing yet.',
    add: '+ key message'
  },
  view: {
    idx: '/context',
    sets: { one: '{count} set', other: '{count} sets' },
    promptChars: ' · {chars} chars in board prompt',
    add: '+ key message',
    addSet: '+ design system',
    newSetPrompt: 'Design system name (Brand book, Marketplace style…)',
    emptyTitle: 'Context is empty',
    emptyText:
      'Key messages and images that apply on every board of the project: style decisions, brand rules, client facts. In the chat, click “◎ to context” on the message you need. A design system is a named set (Brand book, Marketplace style): you can turn it on and off per board and copy it to other projects.'
  },
  bar: {
    title: 'Project key messages and design systems in the chat system prompt',
    head: 'context · {live}/{total} sets · {chars} chars',
    vision: ' · model sees {count} img.',
    kindDesign: 'design',
    kindThesis: 'key messages',
    items: { one: '{count} key message · {scope}', other: '{count} key messages · {scope}' },
    offEverywhere: ' · off everywhere'
  },
  rules: {
    kind: { generation: 'style', chat: 'chat' },
    parse: {
      empty: 'At least one block is needed',
      notObject: 'A JSON object is needed: { "style": … }',
      notJson: 'Not JSON'
    },
    dialog: {
      idx: '/rule',
      from: 'From “{title}”',
      new: 'New rule',
      what: 'what it is',
      kindGeneration: 'style: JSON prompt blocks',
      kindChat: 'chat: how to run the dialogue',
      where: 'where it applies',
      now: 'now: {scope}',
      pattern: 'what counts as the pattern',
      patternPh: 'only lines and palette, no composition',
      manual: 'write it myself',
      building: 'Building…',
      build: 'Build rule',
      name: 'name',
      blocks: 'JSON prompt blocks',
      blocksHint: 'the prompt’s own blocks win, missing ones are added at run time',
      instruction: 'instruction to the art director',
      instructionPh: 'Ask only what the prompt can’t be built without.',
      rationale: 'reasoning: what guided us, how we got here, why',
      buildingLower: 'building…',
      rebuild: 'build again',
      buildLlm: 'build via LLM',
      save: 'Save',
      saveRule: 'Save rule'
    },
    card: {
      from: 'from {source}',
      activeTitle: 'A disabled rule has no effect anywhere',
      boardOff: 'off on board',
      edit: 'edit',
      confirmRemove: 'Delete rule “{name}”? Old generations will keep it.'
    },
    tabs: { lessons: 'lessons', rules: 'rules' },
    view: {
      idx: '/knowledge',
      add: '+ rule',
      emptyIdx: '/rules',
      emptyTitle: 'No rules yet',
      emptyText:
        'Once a style settles, build a rule: ⚙ in the version tree or “to rule” on a bank card. The LLM takes the settled JSON prompt blocks and the reasoning. The rule goes into the chat system prompt and fills in the prompt when a generation runs.'
    },
    bar: 'rules · active {live}/{total}'
  },
  lessons: {
    plus: 'keep it up',
    minus: 'don’t do this',
    only: 'only {model}',
    activeTitle: 'A disabled lesson has no effect anywhere',
    alwaysTitle:
      'When there are many lessons, the rest are picked for the brief; this one always goes into the prompt',
    always: 'always in prompt',
    boardOff: 'off on board',
    confirmRemove: 'Delete lesson?',
    view: {
      idx: '/knowledge',
      active: 'active {count}',
      emptyTitle: 'No lessons yet',
      emptyText:
        'On a generation card press ! or A: a rating ➕ or ➖, a comment and an area on the image. The LLM derives a rule from it, and the rule goes into the chat system prompt at the chosen levels.'
    },
    bar: {
      selectiveTitle:
        'Many lessons: board lessons, “always” ones and model-bound ones always go in, the rest are picked for the current task',
      head: 'lessons · in prompt {picked}/{total}',
      selective: ' · picked for brief',
      onlyModel: ' · only {model}',
      otherModel: ', another model in panel',
      notPicked: ' · not picked for this brief'
    }
  },
  level: {
    spent: '{count} img · {usd}',
    noGens: 'no generations',
    projectsIdx: '/projects',
    boards: { one: '{count} board', other: '{count} boards' },
    boardsIdx: '/boards',
    since: 'since {date}',
    startTitle: 'Start with a project',
    startText:
      'A project is a brand or a client (e.g. Acme Freight Co). Inside it are boards: logo, FB cover, hiring Reels. Create a project in the left column: “+ project”.',
    noBoardsTitle: 'No boards in this project yet',
    noBoardsText:
      'A board is one task: logo, cover, a Reels series. A board has an LLM chat and a generation feed. Add one: “+ board” under the project on the left.',
    feedAll: 'feed of all projects',
    feedProject: 'project feed',
    feedIdx: '/feed',
    feedEmptyTitle: 'No generations yet',
    feedEmptyText:
      'Generations run on boards: a prompt card in the chat or the generation panel on the right. They all gather here, tagged with their board.'
  }
}
