import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { diffLines, diffStats } from '../../../shared/diff'
import type { PromptVersion } from '../../../shared/types'
import { t } from '../i18n'
import { paramChips, versionLabel } from '../lib/versions'
import { Empty } from './ui'

type Node = { v: PromptVersion; children: Node[] }

function buildTree(versions: PromptVersion[]): Node[] {
  const byId = new Map(versions.map((v) => [v.id, { v, children: [] as Node[] }]))
  const roots: Node[] = []
  for (const n of byId.values()) {
    const parent = n.v.parentId ? byId.get(n.v.parentId) : undefined
    if (parent) parent.children.push(n)
    else roots.push(n)
  }
  return roots
}

// Дерево версий промпта на тёмном холсте; второй вид холста доски рядом с лентой генераций.
export function VersionsTree({
  versions,
  toolbar,
  onFocus,
  onDiff,
  onFork,
  onRule,
  onBench
}: {
  versions: PromptVersion[]
  toolbar?: ReactNode
  onFocus: (v: PromptVersion) => void
  onDiff: (a: PromptVersion, b: PromptVersion) => void
  onFork: (v: PromptVersion) => void
  // собрать правило из ветки до этой версии
  onRule: (v: PromptVersion) => void
  onBench: () => void
}): React.JSX.Element {
  const [picked, setPickA] = useState<string | null>(null)
  const tree = useMemo(() => buildTree(versions), [versions])
  // выбранная для сравнения версия могла исчезнуть вместе с доской
  const pickA = picked && versions.some((v) => v.id === picked) ? picked : null

  const pick = (v: PromptVersion): void => {
    if (!pickA) return setPickA(v.id)
    const a = versions.find((x) => x.id === pickA)
    setPickA(null)
    if (a && a.id !== v.id) onDiff(a, v)
  }

  const render = (nodes: Node[], depth: number): React.JSX.Element[] =>
    nodes.flatMap((n) => [
      <div
        key={n.v.id}
        className={`vnode${pickA === n.v.id ? ' picked' : ''}`}
        style={{ '--d': depth } as React.CSSProperties}
        onClick={() => onFocus(n.v)}
        role="button"
      >
        <span className="vline" />
        <b>v{n.v.number}</b>
        <span className="vtitle">{versionLabel(n.v) ?? t('board.versions.untitled')}</span>
        <span className="mono">{paramChips(n.v)}</span>
        <span className="vacts" onClick={(e) => e.stopPropagation()}>
          <button
            className={pickA === n.v.id ? 'on' : ''}
            title={pickA ? t('board.versions.compareWith') : t('board.versions.pickToCompare')}
            onClick={() => pick(n.v)}
          >
            ⇄
          </button>
          <button title={t('board.versions.forkTitle')} onClick={() => onFork(n.v)}>
            ↩
          </button>
          <button title={t('board.versions.ruleTitle')} onClick={() => onRule(n.v)}>
            ⚙
          </button>
        </span>
      </div>,
      ...render(n.children, depth + 1)
    ])

  return (
    <>
      <div className="canvas-h">
        {toolbar ?? (
          <span className="mono">{t('board.versions.count', { count: versions.length })}</span>
        )}
        {pickA && (
          <span className="mono pickhint">
            {t('board.versions.picked', {
              n: versions.find((v) => v.id === pickA)?.number ?? ''
            })}
            <button onClick={() => setPickA(null)}>×</button>
          </span>
        )}
        <span className="sp" />
      </div>
      <div className="canvas-b">
        {versions.length === 0 ? (
          <Empty
            dark
            index={t('board.versions.empty.index')}
            title={t('board.versions.empty.title')}
            text={t('board.versions.empty.text')}
            action={
              <button className="btn sm" onClick={onBench}>
                {t('board.versions.empty.bench')}
              </button>
            }
          />
        ) : (
          <div className="vtree">{render(tree, 0)}</div>
        )}
      </div>
    </>
  )
}

export function DiffModal({
  a,
  b,
  onClose
}: {
  a: PromptVersion
  b: PromptVersion
  onClose: () => void
}): React.JSX.Element {
  const lines = useMemo(() => diffLines(a.prompt, b.prompt), [a, b])
  const stats = diffStats(lines)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="viewer" onClick={onClose}>
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <b className="mono">
          v{a.number} → v{b.number}
        </b>
        <span className="mono">
          <i className="dadd">+{stats.added}</i> <i className="ddel">−{stats.removed}</i>
        </span>
        <span className="mono">
          {versionLabel(a) ?? ''} → {versionLabel(b) ?? ''}
        </span>
        <span className="sp" />
        <button className="btn sm" onClick={onClose}>
          Esc
        </button>
      </div>
      <div className="diff" onClick={(e) => e.stopPropagation()}>
        {lines.map((l, i) => (
          <div key={i} className={`dl ${l.kind}`}>
            <span className="dm">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
            <span>{l.text || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
