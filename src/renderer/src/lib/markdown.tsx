import type { ReactNode } from 'react'

// Минимальный markdown для ответов LLM без HTML-инъекций: абзацы, списки, заголовки,
// блоки кода, `код`, **жирный**, *курсив*. Всё остальное — текст как есть.

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}-${i++}`
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k}>{m[2].slice(2, -2)}</strong>)
    else if (m[3]) out.push(<em key={k}>{m[3].slice(1, -1)}</em>)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function lines(text: string, key: string): ReactNode[] {
  const parts = text.split('\n')
  return parts.flatMap((l, i) => [
    ...inline(l, `${key}-l${i}`),
    ...(i < parts.length - 1 ? [<br key={`${key}-br${i}`} />] : [])
  ])
}

export function Markdown({ text }: { text: string }): React.JSX.Element {
  const blocks: ReactNode[] = []
  const src = text.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  let k = 0
  while (i < src.length) {
    const line = src[i]
    if (!line.trim()) {
      i++
      continue
    }
    const key = `b${k++}`
    if (line.startsWith('```')) {
      const buf: string[] = []
      i++
      while (i < src.length && !src[i].startsWith('```')) buf.push(src[i++])
      i++
      blocks.push(<pre key={key}>{buf.join('\n')}</pre>)
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (h) {
      blocks.push(<h4 key={key}>{inline(h[2], key)}</h4>)
      i++
      continue
    }
    if (/^\s*[-*•]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line)
      const items: string[] = []
      while (i < src.length && (/^\s*[-*•]\s+/.test(src[i]) || /^\s*\d+[.)]\s+/.test(src[i]))) {
        items.push(src[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))
        i++
        // продолжение пункта с отступом
        while (i < src.length && /^\s{2,}\S/.test(src[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(src[i]))
          items[items.length - 1] += '\n' + src[i++].trim()
      }
      const li = items.map((it, j) => <li key={j}>{lines(it, `${key}-i${j}`)}</li>)
      blocks.push(ordered ? <ol key={key}>{li}</ol> : <ul key={key}>{li}</ul>)
      continue
    }
    const buf: string[] = []
    while (
      i < src.length &&
      src[i].trim() &&
      !src[i].startsWith('```') &&
      !/^(#{1,4})\s+/.test(src[i]) &&
      !/^\s*([-*•]|\d+[.)])\s+/.test(src[i])
    )
      buf.push(src[i++])
    blocks.push(<p key={key}>{lines(buf.join('\n'), key)}</p>)
  }
  return <div className="md">{blocks}</div>
}
