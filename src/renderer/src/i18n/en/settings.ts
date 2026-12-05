// Экран «Настройки» и первый запуск.
export const settings = {
  title: '/settings',
  slots: {
    chat: {
      title: 'Chat and agents',
      text: 'conversation with the art director, reference breakdowns, prompt assembly'
    },
    image: { title: 'Images', text: 'generation on boards and the benchmark' },
    meta: { title: 'Service', text: 'bank analysis, lessons, rules, theses: fractions of a cent' }
  },
  info: {
    balance: 'balance {usd}',
    keyLimit: ' · key limit {left} of {limit}',
    today: ' · today {usd}'
  },
  input: {
    check: 'Check and save',
    checking: 'checking…',
    saveFailed: 'Could not save',
    newKey: 'new key sk-or-v1-…',
    extraKey: 'separate key sk-or-v1-… (optional)'
  },
  key: {
    hint: 'key {hint}',
    fromEnv: 'from environment variable',
    plain: 'not encrypted',
    plainTitle: 'No system keychain (keyring)',
    check: 'check',
    replace: 'replace',
    remove: 'remove',
    shared:
      'No own key: the “{from}” key is used ({hint}). A separate key is only needed to see the spend separately.',
    none: 'No key.'
  },
  keys: {
    title: 'OpenRouter keys',
    intro:
      'One key is enough: all three purposes use it. Separate keys let you see the spend separately in your OpenRouter dashboard. Keys are stored on this computer, encrypted (the {file} file in the data folder), and are sent only to OpenRouter. Get a key: {keys}, add credits: {credits}.'
  },
  lang: {
    title: 'Language',
    intro:
      'Interface language. The art director, reference breakdowns, lessons, agent playbooks and bank analysis answer in it too.',
    system: 'System ({lang})',
    reload: 'The window will reload.'
  },
  onboard: {
    idx: '/start',
    title: 'Connect OpenRouter',
    intro:
      'Render Bender runs on your own {openrouter} keys: one account for hundreds of models, from Claude and GPT to GPT Image and Nano Banana. You pay OpenRouter directly and only for what you generate. There is no Render Bender account; your data and key stay on this computer.',
    step1:
      'Sign up and add credits: {link}. $5 is plenty to start: a draft image costs about a cent.',
    step2: 'Create a key: {link}.',
    step3: 'Paste it here. Separate keys for images and service calls — later, in Settings.',
    saved: 'Key saved.',
    done: 'Done'
  }
}
