import { useState } from 'react'
import type { PromptVersion } from '../../../shared/types'
import { t } from '../i18n'
import { uiLog } from '../lib/log'
import { paramChips, versionLabel } from '../lib/versions'

const CLIP_LINES = 18

// Карточка версии промпта в чате: JSON, параметры, родитель, действия.
export function PromptCard({
  version,
  parent,
  onDiff,
  onFork,
  onGenerate,
  genHint
}: {
  version: PromptVersion
  parent: PromptVersion | null
  onDiff: (a: PromptVersion, b: PromptVersion) => void
  onFork: (v: PromptVersion) => void
  onGenerate?: (v: PromptVersion) => void
  // чем будет генерация: модель и уровень из панели
  genHint?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const long = version.prompt.split('\n').length > CLIP_LINES
  const label = versionLabel(version)

  const copy = (): void => {
    navigator.clipboard.writeText(version.prompt)
    uiLog('info', 'chat', 'copy prompt', { version: version.number })
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <article className="pcard" id={`pv-${version.id}`}>
      <div className="pcard-h">
        <b>v{version.number}</b>
        {label && <span className="pcard-t">{label}</span>}
        <span className="sp" />
        {parent ? (
          <button
            className="lnk mono"
            title={t('board.card.diffTitle', { n: parent.number })}
            onClick={() => onDiff(parent, version)}
          >
            ← v{parent.number} · diff
          </button>
        ) : (
          <span className="mono muted">{t('board.card.root')}</span>
        )}
      </div>
      <pre className={long && !open ? 'clip' : ''}>{version.prompt}</pre>
      {long && (
        <button className="pcard-more mono" onClick={() => setOpen(!open)}>
          {open
            ? t('board.card.collapse')
            : t('board.card.expand', { count: version.prompt.split('\n').length })}
        </button>
      )}
      {version.rationale && <p className="pcard-r">{version.rationale}</p>}
      <div className="pcard-f">
        <span className="mono">{paramChips(version) || t('board.card.noParams')}</span>
        <span className="sp" />
        <button className="btn sm" onClick={copy}>
          {copied ? t('board.card.copied') : t('board.card.copy')}
        </button>
        <button
          className="btn sm"
          title={t('board.card.forkTitle')}
          onClick={() => onFork(version)}
        >
          {t('board.card.fork')}
        </button>
        <button
          className="btn sm primary"
          disabled={!onGenerate}
          title={
            genHint
              ? t('board.card.generateTitleHint', { hint: genHint })
              : t('board.card.generateTitle')
          }
          onClick={() => onGenerate?.(version)}
        >
          {t('board.card.generate')}
          {version.params.n && version.params.n > 1 ? ` ×${version.params.n}` : ''}
        </button>
      </div>
    </article>
  )
}
