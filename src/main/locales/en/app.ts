// Английский — источник ключей. Русский перевод: ../ru/app.ts
export const app = {
  // общие ошибки нескольких модулей
  errors: {
    noKey: 'Add an OpenRouter key in Settings',
    boardNotFound: 'Board not found',
    projectNotFound: 'Project not found',
    refMissing: 'Reference not found in storage',
    emptyPrompt: 'Empty prompt',
    noModel: 'No model selected',
    interrupted: 'Interrupted by closing the app'
  },
  main: {
    crashTitle: 'Render Bender: error',
    crashBody: '{message}\n\nDetails in the logs: {dir}',
    background:
      'Generations will finish in the background ({busy}). Open the app to watch the feed.',
    modelListFailed: 'no model list: {error}',
    exportUnreadable: "export can't read {ext}, needs PNG or JPEG",
    assetMissing: 'No asset {id}',
    exportDirTitle: 'Folder for “To work” files'
  },
  keys: {
    empty: 'Empty key',
    rejected: 'OpenRouter rejected the key: {error}',
    unchecked: "Key saved, but couldn't verify it: {error}"
  },
  bench: {
    emptyInput: 'Empty prompt or matrix'
  },
  assets: {
    fileMissing: 'File not found in storage',
    imageFilter: 'Image',
    emptyFile: 'Empty file',
    tooBig: 'File is larger than 30 MB',
    unsupported: 'Unsupported image format: {type}',
    imageMissing: 'Image not found in storage',
    alreadyPinned: 'This image is already pinned at this level'
  },
  openrouter: {
    notJson: 'OpenRouter returned non-JSON',
    noStream: 'OpenRouter returned no stream',
    streamFailed: 'Generation failed mid-stream',
    streamNoImage: 'Stream ended without a finished image',
    noImages: 'The model returned no images',
    streamError: 'OpenRouter stream error',
    noMoney:
      'Not enough money on your OpenRouter account: balance {balance}. Top up: https://openrouter.ai/settings/credits',
    noMoneyKeyLeft:
      "Not enough money on your OpenRouter account: balance {balance}. Top up: https://openrouter.ai/settings/credits. The key limit isn't the issue: {left} left on it",
    keyLimit:
      'OpenRouter key limit reached: {left} left. Raise the limit: https://openrouter.ai/settings/keys',
    keyLimitOf:
      'OpenRouter key limit reached: {left} of {limit} left. Raise the limit: https://openrouter.ai/settings/keys'
  },
  generations: {
    rationaleEdit: 'Manual edit of v{number} in the generation panel',
    rationaleOwn: 'Custom prompt from the generation panel',
    count: 'Number of images: 1 to 10',
    noAspect: 'No aspect ratio selected',
    presetEmpty: 'Empty preset name',
    presetTooLong: 'Preset name is longer than 24 characters'
  },
  packs: {
    nameEmpty: 'Empty pack name',
    nameTooLong: 'Name is longer than 80 characters',
    entryMissing: 'Bank entry not found',
    needImage: 'A pack needs at least one image',
    notFound: 'Pack not found',
    noneSelected: 'No images selected',
    folderError: 'folder: {error}'
  },
  workspace: {
    nameEmpty: "Name can't be empty",
    nameTooLong: 'Name is longer than 80 characters',
    noteEmpty: 'Empty note',
    notesTitle: '# Render Bender PM notes',
    notesUpdated: '_updated {date}_',
    kind: {
      bug: 'Bugs',
      rule: 'Rules',
      idea: 'Ideas'
    }
  },
  scope: {
    org: 'General',
    unknownLevel: 'Unknown level'
  },
  spend: {
    noProject: 'No project: benchmark, general',
    deletedProject: 'Deleted project',
    noBoard: 'No board',
    deletedBoard: 'Deleted board',
    deletedProjectSub: 'deleted project'
  },
  estimate: {
    notListed: 'model not in the OpenRouter list: price unknown',
    variable: 'price depends on where OpenRouter routes the request',
    noPrice: "OpenRouter doesn't report the model's price"
  },
  purposeForm: {
    labelEmpty: 'Empty name',
    labelTooLong: 'Name is longer than 60 characters',
    badAxis: 'Unknown axis',
    badSize: 'Placement size: width and height from 1 to 10000 px',
    badAspect: 'Generation aspect ratio like 4:5',
    duplicate: '“{label}” is already in the list',
    notFound: 'Purpose not found'
  },
  // Встроенные цели и площадки (src/shared/purposes.ts, BUILTIN_PURPOSES): ключ — id,
  // zones.z<i> — подпись i-й зоны сида. В базе лежат русские сид-значения, перевод — при чтении.
  purposes: {
    'goal-b2b': { label: 'B2B clients' },
    'goal-b2c': { label: 'B2C clients' },
    'goal-b2g': { label: 'B2G clients' },
    'goal-hire': { label: 'Hiring staff' },
    'goal-drivers': { label: 'Hiring drivers' },
    'goal-app': { label: 'App promotion' },
    'ig-45': {
      label: 'Instagram post 4:5',
      zones: {
        z0: 'cropped in the profile grid (3:4)',
        z1: 'cropped in the profile grid (3:4)'
      }
    },
    'ig-34': { label: 'Instagram post 3:4' },
    'ig-11': { label: 'Instagram post 1:1' },
    'meta-916': {
      label: 'Instagram / FB Stories and Reels',
      zones: {
        z0: 'header: account, progress',
        z1: 'caption, CTA, reply field',
        z2: 'edge',
        z3: 'edge',
        z4: 'buttons and CTA on the right'
      }
    },
    tiktok: {
      label: 'TikTok',
      zones: {
        z0: 'tabs, LIVE, search',
        z1: 'username, caption, music, CTA',
        z2: 'edge',
        z3: 'edge',
        z4: 'buttons on the right'
      }
    },
    'yt-shorts': {
      label: 'YouTube Shorts',
      zones: {
        z0: 'header',
        z1: 'title, channel, subscribe',
        z2: 'edge',
        z3: 'buttons on the right'
      }
    },
    'fb-group-cover': {
      label: 'Facebook group cover',
      zones: {
        z0: 'cropped on desktop (2.70:1)',
        z1: 'cropped on desktop (2.70:1)'
      }
    },
    'fb-page-cover': {
      label: 'Facebook page cover',
      zones: {
        z0: 'cropped on mobile',
        z1: 'cropped on mobile',
        z2: 'avatar on mobile',
        z3: 'avatar on desktop'
      }
    },
    'fb-post-45': { label: 'Facebook post 4:5' },
    'fb-post-11': { label: 'Facebook post 1:1' },
    'gbp-post': {
      label: 'Google Business Profile post',
      zones: {
        z0: 'cropped in the search carousel',
        z1: 'cropped in the search carousel'
      }
    },
    'gads-h': { label: 'Google Ads / PMax landscape' },
    'gads-sq': { label: 'Google Ads / PMax square' },
    'gads-v': { label: 'Google Ads / PMax portrait' },
    'logo-41': { label: 'Logo 4:1' },
    'yt-thumb': {
      label: 'YouTube thumbnail',
      zones: { z0: 'timestamp' }
    },
    'yt-banner': {
      label: 'YouTube channel banner',
      zones: {
        z0: 'visible on TV only',
        z1: 'visible on TV only',
        z2: 'cropped on mobile and desktop',
        z3: 'cropped on mobile and desktop'
      }
    },
    'site-hero': { label: 'Website hero' }
  }
}
