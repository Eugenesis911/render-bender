import { Fragment, type ReactNode } from 'react'

// Перевод с разметкой внутри: ссылки, <code>, <b>. Строка из t() без этих переменных сохраняет {name},
// rich подставляет на их место узлы React. Порядок слов задаёт перевод, а не код.
//   rich(t('settings.keys.intro'), { keys: <a href={KEYS_URL}>openrouter.ai/settings/keys</a> })
export function rich(text: string, nodes: Record<string, ReactNode>): ReactNode {
  const parts = text.split(/\{(\w+)\}/)
  return parts.map((p, i) =>
    i % 2 === 0 ? p : <Fragment key={i}>{p in nodes ? nodes[p] : `{${p}}`}</Fragment>
  )
}
