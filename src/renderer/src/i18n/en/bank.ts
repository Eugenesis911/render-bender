// Английский — источник ключей. Русский перевод: ../ru/bank.ts
// Банк креативов (Bank.tsx), ассеты и референсы (Assets.tsx), подборки «В работе» (Packs.tsx).
export const bank = {
  analysis: {
    pending: 'analysis queued',
    running: 'analyzing…',
    failed: 'analysis failed',
    failedWith: 'analysis failed: {error}',
    retry: 'retry'
  },
  card: {
    work: 'in work',
    files: { one: '{count} file', other: '{count} files' },
    missing: ' · {missing} not on disk'
  },
  list: {
    titleWork: 'in work',
    titleBank: 'bank',
    search: 'search: title, tags, path, prompt',
    status: { all: 'all', bank: 'bank', work: 'in work' },
    purposeAny: 'purpose: any',
    placements: 'placements',
    goals: 'goals',
    modelAny: 'model: any',
    reset: 'reset',
    noPackCount: '{count} without pack',
    noPackHeader: 'without pack · {count}',
    dir: 'folder: {dir}',
    openDir: 'open',
    changeDir: 'change',
    metaTitle: 'Model for auto-analysis and lessons (meta key)',
    meta: 'analysis',
    placementsBtn: 'placements'
  },
  empty: {
    indexWork: '/in work',
    indexBank: '/bank',
    notFound: 'Nothing found',
    work: 'Nothing in work yet',
    bank: 'The bank is empty',
    searchText:
      'Search covers title, description, tags, keywords, path and prompt. Words match by prefix.',
    workText:
      'In the feed press “select” (or Ctrl+click images), mark a few and gather them into a pack: it gets its own name, purpose and folder of files. For a single image, use ▶ on the card or W: a file of the right size is exported for each placement.',
    bankText:
      'On a generation card press ★ or B: the entry keeps the image, prompt, references and path to result. The LLM writes the title, description and tags itself.'
  },
  detail: {
    placementsFiles: '▶ placements and files',
    toWork: '▶ to work',
    unworkTitle: 'The entry stays in the bank, the files stay in the folder',
    unwork: 'out of work',
    startTitle: 'New board: the entry prompt in the chat and panel',
    noProject: 'No project',
    start: 'as start',
    pinTitle: 'Pin to a space',
    pin: '⚲ pin',
    ruleTitle: 'Got a style? Build a rule from this entry',
    rule: '⚙ to rule',
    toBoard: 'to board',
    remove: 'delete',
    removeConfirm: 'Delete “{title}” from the bank?',
    removeConfirmFiles: 'Delete “{title}” from the bank? Files in the export folder will stay.',
    zones: 'zones:',
    workSince: 'in work since {time}',
    title: 'title',
    description: 'description',
    tags: 'tags',
    keywords: 'keywords',
    commaSeparated: 'comma-separated',
    journey: 'path to result',
    journeyPlaceholder: '- where we started\n- what we dropped and why\n- which edits worked',
    reanalyzeTitle: 'The title stays, the rest is rewritten',
    reanalyze: 'reanalyze',
    placements: 'placements',
    goals: 'goals',
    files: 'files',
    missingFile: 'not on disk: {path}',
    show: 'show',
    prompt: 'final prompt',
    copied: 'copied',
    copy: 'copy',
    refs: 'references',
    genRef: 'generation · image {n}',
    chatRef: 'chat'
  },
  assets: {
    toChat: 'To chat',
    toRefs: 'To generation panel references',
    pin: {
      index: '/pin',
      title: 'To a space',
      what: 'what is it',
      whatHint: 'becomes the reference role',
      placeholder: 'logo, palette, mascot…',
      where: 'applies to',
      submit: 'Pin'
    },
    pinned: {
      unpin: 'Unpin',
      unpinConfirm: 'Unpin “{label}”?',
      unpinConfirmImage: 'Unpin this image?',
      placeholder: 'caption: logo, palette…',
      where: 'Applies to'
    },
    origin: { uploaded: 'uploaded', generated: 'own generation' },
    ref: {
      pin: 'Pin to a space',
      removeTitle: 'Remove from the bank at this level',
      removeConfirm: 'Remove the image from this level’s reference bank?',
      usesTitle: 'Times sent to chat or generation',
      openBoard: 'Open the board of this generation'
    },
    view: {
      pinned: 'pinned · {n}',
      refs: 'references · {n}',
      all: 'all',
      uploaded: 'uploaded {n}',
      own: 'own {n}',
      dropHere: 'drop here',
      dropHint: 'Ctrl+V or drag',
      addFile: '+ file',
      pinnedIndex: '/pinned',
      pinnedEmpty: 'Nothing pinned yet',
      pinnedText:
        'Logo, palette, approved mascot: whatever is pinned to a space. Upload here or press ⚲ on a generation card. On a board they go into the generation panel and the chat in one click.',
      refsIndex: '/references',
      refsEmpty: 'No references yet',
      refsText:
        'Everything sent to the chat or to generation lands here by itself: uploads and own generations. Reuse them from here.'
    },
    picker: {
      taken: '✓ taken',
      index: '/from banks',
      refs: 'references',
      context: 'context · {n}',
      thisBoard: 'this board',
      project: 'project',
      all: 'all',
      done: 'Done · {n}',
      noPinned: 'Nothing pinned at this level. Use the Assets tab or ⚲ on a generation card.',
      noContext:
        'No images in context. Context tab: key messages with images and the project’s design systems; in chat — “◎ to context”.',
      noRefs: 'No references in this range.'
    }
  },
  packs: {
    placements: 'placements',
    placementsHint: 'a subfolder with a right-sized file for each',
    goals: 'goals',
    dialog: {
      index: '/in work',
      ready: 'Pack ready',
      title: 'To pack · {count}',
      done: {
        one: '“{name}”: {count} image in the folder',
        other: '“{name}”: {count} images in the folder'
      },
      close: 'Done',
      openDir: 'Open folder',
      new: 'new pack',
      existing: 'to existing',
      existingCount: 'to existing · {count}',
      name: 'name',
      namePlaceholder: 'Hiring Reels, FB covers…',
      note: 'note',
      optional: 'optional',
      pack: 'pack',
      purpose: 'pack purpose',
      noPurpose: 'not set: originals go to the folder',
      hint: 'Images go “to work” and to the bank. Files go to the pack folder: originals and placement subfolders.',
      exporting: 'Exporting…',
      create: 'Create pack',
      add: 'Add'
    },
    edit: {
      index: '/pack',
      name: 'name',
      folderHint: 'the “{folder}” folder is not renamed',
      note: 'note',
      save: 'Save'
    },
    entries: {
      removeTitle: 'The entry stays in work, and so does the file in the folder',
      remove: 'remove'
    },
    card: {
      removeConfirm:
        'Delete the “{name}” pack? The images stay in In work without a pack, and the files in the folder stay too.',
      contents: 'Pack contents',
      empty: 'empty',
      count: { one: '{count} image', other: '{count} images' },
      openDir: 'open folder',
      collapse: 'collapse',
      expand: 'contents',
      edit: 'edit',
      remove: 'delete'
    },
    section: 'packs · {count}'
  }
}
