// Доска: полоса над чатом, чат, панель генерации, дерево версий, карточка промпта.
// Английский — источник ключей. Русский перевод: ../ru/board.ts
export const board = {
  bar: {
    purpose: 'purpose',
    purposeTitle:
      'Placements with zones go into the LLM prompt; goals and placements go into “In work”',
    notSet: 'not set',
    done: 'done',
    edit: 'edit',
    startFromBank: 'start from bank: “{title}” — prompt and path in the LLM context'
  },
  run: {
    confirm: {
      one: 'About {usd} for {count} image. Run?',
      other: 'About {usd} for {count} images. Run?'
    },
    resultLabel: 'result v{n}, {model} {level}'
  },
  ctxSource: {
    mine: 'my message',
    director: 'art director reply'
  },
  view: {
    feed: 'feed',
    tree: 'tree · {count}'
  },
  empty: {
    index: '/feed',
    title: 'No generations yet',
    text: 'Hit “Generate” on a prompt card in the chat or paste your own prompt into the panel on the right. Model and quality come from the panel: Draft for drafts, Final for finals.',
    bench: 'model benchmark →'
  },
  estimate: {
    title:
      'Estimate at OpenRouter prices. Input ≈ {inTokens} tok. ({inUsd}): counted from the assembled request. Output ≈ {outTokens} tok. ({outUsd}): {tail}',
    samples: {
      one: 'median of the last {count} reply from this model; a real reply can be several times longer or shorter.',
      other:
        'median of the last {count} replies from this model; a real reply can be several times longer or shorter.'
    },
    noSamples: 'typical length, this model has no measurements of its own yet.'
  },
  chat: {
    index: '/chat',
    title: 'Board chat',
    count: { one: '{count} msg', other: '{count} msgs' },
    you: 'You',
    toAgentTitle: 'Message addressed to agent “{name}”',
    agentTitle: 'Agent “{name}” replies on {model}: its own specialization, references and ratings',
    tokensTitle: 'prompt {prompt} tokens, reply {completion}',
    ctxTitle: 'Add to project context: a key message and images that apply to all boards',
    ctx: '◎ to context',
    vrefTitle: 'This message continues this version',
    building: 'building prompt…',
    buildingChars: 'building prompt… {count} chars',
    thinking: 'thinking…',
    stopLink: 'stop',
    error: 'error',
    stopped: 'stopped',
    retry: 'retry',
    hello: {
      index: '/start',
      title: 'Describe the task',
      text: 'Brief, references, what you want to get. The LLM will clarify details and assemble a JSON prompt as a card with parameters. Images: file, Ctrl+V, drag here. A result from the feed — with the → button on the generation card.'
    },
    fromTitle: 'The next version will build on this one',
    from: '↩ from v{n}',
    rolePlaceholder: 'role: glasses / main…',
    annotateTitle: 'Mark up the image',
    removeTitle: 'Remove',
    whomAria: 'Who replies',
    whom: 'replies',
    director: 'art director',
    directorTitle: 'Shared art director: board context, rules and lessons, no agent base',
    noBrief: 'No specialization described',
    agentStats: 'References broken down: {refs} · ratings ✓{good} ✗{bad}',
    placeholder: {
      drop: 'Drop to attach',
      agent: 'Message to agent “{name}”. Enter — send, Shift+Enter — new line',
      default: 'Message. Enter — send, Shift+Enter — new line, Ctrl+V — image'
    },
    attachTitle: 'Attach an image',
    file: '+ file',
    banksTitle: 'Pinned assets and reference bank',
    banks: 'banks',
    modelTitle: '{name}{price} per 1M tokens (input / output)',
    recommended: 'recommended',
    allModels: 'all with images and tools',
    spent: '{usd} on this board',
    nothingSpent: 'nothing spent yet',
    stop: 'Stop',
    send: 'Send',
    pickerTitle: 'Attach to message'
  },
  gen: {
    index: '/generation',
    preset: {
      removeConfirm: 'Delete preset “{name}”?',
      removeTitle: 'Delete preset',
      name: 'name',
      addTitle: 'Save model, level and count as a preset'
    },
    status: {
      empty: 'empty',
      edit: 'edit of v{from} → becomes v{next}',
      own: 'own text → becomes v{next}'
    },
    refsTooMany: {
      one: '{model} takes at most {count} reference',
      other: '{model} takes at most {count} references'
    },
    refsTooFew: {
      one: '{model} needs at least {count} reference',
      other: '{model} needs at least {count} references'
    },
    prompt: 'prompt',
    clearTitle: 'Clear: the next generation is your own text with no parent',
    clear: 'clear',
    rulesTitle:
      'Level rules will extend the prompt at launch. The prompt version stays the same; a block with the same key in the prompt itself wins.',
    rulesAdded: '+ from rules: {keys}',
    promptPlaceholder:
      '“Generate” on a chat card puts the prompt here. You can paste your own JSON or text. Ctrl+Enter — run.',
    model: 'model',
    modelsLoading: 'loading list…',
    modelMissing: '{model} — not on OpenRouter',
    groupMain: 'main',
    groupAll: 'all with aspect choice',
    aspect: 'aspect',
    background: 'background',
    count: 'images',
    countHint: 'each one is a separate request',
    refs: 'references',
    refRolePlaceholder: 'role: main / glasses only / composition',
    upTitle: 'Move up: the image number changes',
    removeTitle: 'Remove',
    file: '+ file',
    banksTitle: 'Pinned assets and reference bank',
    banks: 'banks',
    dropHere: 'drop here',
    dropHint: 'Ctrl+V, drag, or ⊕ on a card',
    samplesTitle:
      'from the latest finished images of the same model and level, references not counted',
    samples: 'from {count}',
    noHistory: 'price: no history for {model} · {level}',
    queuing: 'Queuing…',
    generate: 'Generate ×{n}',
    pickerTitle: 'To generation references'
  },
  versions: {
    untitled: 'untitled',
    compareWith: 'Compare with selected',
    pickToCompare: 'Select to compare',
    forkTitle: 'Branch from this version',
    ruleTitle: 'Style settled? Build a rule from the branch up to this version',
    count: 'versions · {count}',
    picked: 'v{n} selected, click ⇄ on the second',
    empty: {
      index: '/versions',
      title: 'No prompt versions yet',
      text: 'Discuss the idea in the chat on the left. When the LLM assembles a prompt, it shows up as a card in the chat and as a node here: a version tree, a diff between any two, a branch from any one. Prompt edits in the generation panel become versions too.',
      bench: 'model benchmark →'
    }
  },
  card: {
    diffTitle: 'Show diff with v{n}',
    root: 'root',
    collapse: 'collapse ▴',
    expand: 'expand ▾ · {count} lines',
    noParams: 'no parameters',
    copied: 'copied',
    copy: 'copy',
    forkTitle: 'The next message will continue this version',
    fork: 'branch ↩',
    generateTitle:
      'Aspect, background and count come from the version, model and level from the generation panel',
    generateTitleHint:
      'Aspect, background and count come from the version, model and level from the generation panel: {hint}',
    generate: 'Generate'
  }
}
