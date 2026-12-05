// Английский — источник ключей. Русский перевод: ../ru/agents.ts
// Модуль «Агенты»: список, профиль, панель запуска, референсы, оценки, выводы (плейбук).
export const agents = {
  untitled: 'untitled',
  untitledCap: 'Untitled',
  reference: 'reference',
  save: 'Save',
  approved: '✓ approved',
  rejected: '✗ rejected',
  newRatings: ' · new ratings {count}',
  modes: {
    mix: {
      label: 'mix',
      hint: 'The agent mixes blocks from different references: composition from one, color from another, typography from a third.'
    },
    style: {
      label: 'style',
      hint: 'Keeps the style of the selected references, changes the subject and text to fit the task.'
    },
    auto: {
      label: 'auto',
      hint: 'Picks one fitting reference for each variant and follows it.'
    }
  },
  profile: {
    idx: '/agent',
    title: 'Profile',
    name: 'name',
    brief: 'specialization',
    briefHint: 'goes into reference breakdowns and every prompt assembly',
    briefPlaceholder:
      'Static creatives for hiring CDL drivers in the US. Audience: drivers 30–55, tired of empty promises. Direct tone, big numbers: pay per mile, home every weekend. No stock smiles.',
    purpose: 'purpose',
    purposeHint: 'placements set the frame and danger zones, goals add context',
    remove: 'delete agent',
    removeConfirm:
      'Delete agent “{name}”? Its references ({refs}), runs, ratings ({ratings}) and playbook will be deleted. Images and versions on boards will stay.'
  },
  run: {
    composing: 'composing prompts {time}',
    failed: 'error',
    concepts: { one: '{count} concept', other: '{count} concepts' },
    retryTitle: 'Compose prompts again with the same settings',
    retry: 'retry',
    removeTitle: 'Remove from list',
    styleNoRefs: 'Style mode: pick references below',
    noModel: 'No generation model',
    projectName: 'Agents',
    confirm: {
      one: 'About {usd} for {count} image. Run?',
      other: 'About {usd} for {count} images. Run?'
    },
    profileTitle: 'Name, specialization, purpose',
    profile: 'profile',
    briefHint:
      'Describe the agent’s specialization: audience, offer, tone. Without it, it works only from references. →',
    task: 'task',
    taskHint: 'empty — uses specialization',
    taskPlaceholder: 'What’s needed this time: offer, focus, text on the image. Ctrl+Enter — run.',
    mode: 'mode',
    readyRefs: { one: '{count} analyzed reference', other: '{count} analyzed references' },
    noReadyRefs: 'No analyzed references yet.',
    withImages: 'send style images to the generation model',
    withImagesTitle:
      'Holds the style better, but costs more and has no preview: references are billed in every request',
    variants: 'variants',
    variantsHint: 'distinct concepts',
    images: 'images',
    imagesHint: 'per variant, each a separate request',
    target: 'where',
    targetHint: 'versions and images land on the board',
    newBoard: '+ new board “{board}”',
    newProject: '+ project “{project}” and board “{board}”',
    model: 'generation model',
    modelMissing: '{model} — not in OpenRouter',
    modelsMain: 'main',
    modelsAll: 'all with frame choice',
    aspect: 'frame',
    aspectSuggestTitle: 'Frame of the first placement in the agent’s purpose',
    aspectSuggest: 'placement: {aspect}',
    llm: 'agent LLM',
    llmHint: 'reference breakdowns, prompt assembly, playbook',
    runs: 'runs',
    llmUnknownTitle:
      'images by recent finished ones of the same model and tier; the LLM prompt assembly could not be estimated',
    noPrice: 'price: no history for {model} · {level}',
    starting: 'Starting…',
    start: 'Run agent ×{count}'
  },
  analysis: {
    pending: 'queued',
    running: 'analyzing…',
    done: 'analyzed',
    failed: 'breakdown failed'
  },
  ref: {
    idx: '/reference',
    ratings: ' · results with it: ✓{good} ✗{bad}',
    notJson: 'Not JSON',
    needObject: 'Need a JSON object with blocks',
    styleName: 'style name',
    note: 'why it works',
    noteHint: 'your note: goes into the breakdown and prompt assembly',
    notePlaceholder: 'the big pay-rate number hooks, the background doesn’t fight the text',
    summary: 'technique',
    breakdown: 'breakdown',
    editJson: 'edit JSON',
    toTree: 'back to tree',
    noBreakdown: 'No breakdown. Retry or enter the JSON by hand.',
    inProgress: 'Breakdown in progress.',
    reanalyzeTitle: 'The LLM will break down the image again, taking the note into account',
    reanalyze: '↻ re-analyze',
    saveJson: 'Save JSON',
    ratingsTitle: 'Ratings of images made with this reference',
    activeOn: 'Used in mix and auto. Click to turn off',
    activeOff: 'Off: not used in mix and auto. Click to turn on',
    reanalyzeShort: 'Re-analyze',
    open: 'Breakdown and note',
    remove: 'Remove reference',
    removeConfirm: 'Remove reference “{title}” from the agent?',
    titlePending: 'breakdown will name it',
    waiting: 'awaiting breakdown'
  },
  refs: {
    done: 'analyzed {done}/{total}',
    busy: 'analyzing {count}',
    retryFailedTitle: 'Queue failed breakdowns again',
    retryFailed: 'retry failed ({count})',
    uploading: 'uploading…',
    dropHint: 'Ctrl+V or drop images',
    addFiles: '+ files',
    emptyIdx: '/references',
    emptyTitle: 'Upload a batch of references',
    emptyText:
      'Competitor creatives, your own winners, finds from the web. The LLM breaks each image down into a detailed JSON tree: composition, color, light, typography, graphics, text and why it works. The blocks are the same for all, so the agent can take composition from one reference and the palette from another.'
  },
  ratings: {
    all: 'all · {count}',
    note: 'the latest 30 go into every prompt assembly',
    emptyIdx: '/ratings',
    emptyTitle: 'No ratings yet',
    emptyText:
      'Every agent image has ✓ and ✗ (keys G and X): whether the work is approved, and what exactly worked or went wrong. Ratings go into the next prompt assembly: the agent repeats what worked and drops what didn’t, even if it’s in the references.',
    edit: 'edit',
    removeTitle: 'Remove rating: the agent will stop using it',
    removeConfirm: 'Remove rating? The agent will stop using it.',
    noComment: 'no comment',
    boardChat: 'board chat',
    imageRemoved: ' · image removed from the feed'
  },
  rate: {
    idx: '/rating',
    title: 'Agent “{name}”',
    work: 'work',
    whatWorked: 'what worked',
    whatWrong: 'what’s wrong',
    hint: 'the agent will factor it into future work',
    goodPlaceholder: 'the big number reads at first glance, a real driver’s face',
    badPlaceholder: 'text too small, the truck looks like stock, too many elements'
  },
  playbook: {
    compiledAt: 'compiled {time}',
    notCompiled: 'not compiled yet',
    discard: 'discard',
    distillTitle:
      'The LLM will condense reference breakdowns and all ratings into a short summary. You can edit the result before saving.',
    distilling: 'compiling…',
    distill: '↻ compile with LLM',
    intro:
      'The playbook is the agent’s working memory: what works, what doesn’t, which blocks to combine. It goes into every prompt assembly along with the latest ratings. Compiled by the LLM, edited by hand.',
    distilledCost: ' Compiled for {usd}: review and save.',
    distilled: ' Compiled: review and save.',
    emptyCanDistill: 'Empty. Click “compile with LLM” or write it yourself.',
    emptyNoData: 'Empty. Upload references or rate the agent’s work first.'
  },
  tabs: {
    feed: 'results',
    refs: 'references · {count}',
    ratings: 'ratings · {count}',
    playbook: 'playbook'
  },
  work: {
    emptyIdx: '/results',
    emptyTitle: 'The agent hasn’t made anything yet',
    emptyWithRefs:
      'Describe the task on the left, pick a mode and run. The agent will compose prompts from the reference breakdowns; images will appear here and on the selected board. Rate each one: ✓ or ✗ and a few words why.',
    emptyNoRefs:
      'Start with references: the “references” tab, upload a batch of images. Then describe the task on the left and run.',
    toRefs: 'to references →'
  },
  home: {
    idx: '/agents',
    title: 'An art director for one job',
    refsTitle: 'References.',
    refsText:
      'Upload a batch of images: competitor creatives, your own winners. The LLM breaks each one down into a detailed JSON tree with the same blocks.',
    runTitle: 'Run.',
    runText:
      'The agent composes prompts: a mix of blocks from different references, a chosen style, or it picks a fitting one itself. Images land on the board and in the agent’s feed.',
    ratingsTitle: 'Ratings.',
    ratingsText:
      'Each result gets ✓ or ✗ and a few words. They go into the next assembly and get condensed into the playbook: the agent learns from its own work.',
    newAgent: 'new agent',
    namePlaceholder: 'Creatives: driver hiring',
    brief: 'specialization',
    briefHint: 'can add later, in the profile',
    briefPlaceholder: 'Who it’s for, what we sell, tone, what must be in the image.',
    create: 'Create agent',
    noBrief: 'no specialization yet',
    tileStats: 'references {ready}/{total} · ✓{good} ✗{bad}'
  }
}
