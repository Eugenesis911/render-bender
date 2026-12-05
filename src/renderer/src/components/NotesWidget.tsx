import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoteKind, PmNote, Scope } from '../../../shared/types'
import { locale, t } from '../i18n'
import { act } from '../lib/log'
import { sameScope } from '../lib/nav'
import { Seg } from './ui'

const KINDS: { value: NoteKind; label: string }[] = [
  { value: 'idea', label: t('shell.notes.kinds.idea') },
  { value: 'rule', label: t('shell.notes.kinds.rule') },
  { value: 'bug', label: t('shell.notes.kinds.bug') }
]
const KIND_LABEL: Record<NoteKind, string> = {
  idea: t('shell.notes.kinds.idea'),
  rule: t('shell.notes.kinds.rule'),
  bug: t('shell.notes.kinds.bug')
}

const OPEN_KEY = 'rb.notes.open'
const readOpen = (): boolean => {
  try {
    return localStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}

const time = (ms: number): string =>
  new Date(ms).toLocaleString(locale(), {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })

// Плавающие PM-заметки в любом окне: идея, правило или баг. Ctrl+Shift+N — открыть и писать.
export function NotesWidget({
  scope,
  scopeLabel
}: {
  scope: Scope
  scopeLabel: string
}): React.JSX.Element {
  const [open, setOpen] = useState(readOpen)
  const [notes, setNotes] = useState<PmNote[]>([])
  const [kind, setKind] = useState<NoteKind>('idea')
  const [text, setText] = useState('')
  const [filter, setFilter] = useState<'here' | 'all'>('here')
  const input = useRef<HTMLTextAreaElement>(null)

  const refresh = useCallback(() => {
    window.api.notes.list().then(setNotes)
  }, [])
  useEffect(refresh, [refresh])

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, open ? '1' : '0')
    } catch {
      // не запоминаем
    }
    if (open) input.current?.focus()
  }, [open])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyN') {
        e.preventDefault()
        setOpen(true)
        setTimeout(() => input.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const add = async (): Promise<void> => {
    if (!text.trim()) return
    const note = await act('notes', 'add', () => window.api.notes.add({ kind, text, scope }), {
      kind,
      scope
    })
    if (note) {
      setText('')
      refresh()
    }
  }

  const here = notes.filter((n) => sameScope(n.scope, scope))
  const shown = [...(filter === 'here' ? here : notes)].sort(
    (a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || b.createdAt - a.createdAt
  )
  const openCount = here.filter((n) => !n.doneAt).length

  return (
    <div className={`notes${open ? ' open' : ''}`}>
      {open && (
        <div className="notes-box" role="dialog" aria-label={t('shell.notes.title')}>
          <div className="notes-h">
            <b>{t('shell.notes.title')}</b>
            <Seg
              options={[
                { value: 'here', label: t('shell.notes.here', { n: here.length }) },
                { value: 'all', label: t('shell.notes.all', { n: notes.length }) }
              ]}
              value={filter}
              onChange={setFilter}
            />
            <button
              className="icon-btn"
              title={t('shell.notes.collapse')}
              onClick={() => setOpen(false)}
            >
              —
            </button>
          </div>

          <ul>
            {shown.length === 0 && (
              <li className="none muted">
                {filter === 'here' ? t('shell.notes.noneHere') : t('shell.notes.none')}
              </li>
            )}
            {shown.map((n) => (
              <li key={n.id} className={n.doneAt ? 'done' : ''}>
                <input
                  type="checkbox"
                  checked={!!n.doneAt}
                  title={n.doneAt ? t('shell.notes.reopen') : t('shell.notes.done')}
                  onChange={async () => {
                    await act('notes', 'done', () => window.api.notes.setDone(n.id, !n.doneAt))
                    refresh()
                  }}
                />
                <i className={`k ${n.kind}`}>{KIND_LABEL[n.kind]}</i>
                <span className="t">
                  {n.text}
                  {filter === 'all' && <small>{n.scopeLabel}</small>}
                </span>
                <time>{time(n.createdAt)}</time>
                <button
                  className="x"
                  title={t('shell.notes.remove')}
                  onClick={async () => {
                    if (!window.confirm(t('shell.notes.confirmRemove'))) return
                    await act('notes', 'remove', () => window.api.notes.remove(n.id))
                    refresh()
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>

          <div className="notes-new">
            <Seg options={KINDS} value={kind} onChange={setKind} />
            <textarea
              ref={input}
              rows={3}
              value={text}
              placeholder={t('shell.notes.placeholder')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.ctrlKey) add()
                if (e.key === 'Escape') setOpen(false)
              }}
            />
          </div>
          <div className="notes-f">
            <span className="mono muted" title={t('shell.notes.scopeHint')}>
              → {scopeLabel}
            </span>
            <span className="sp" />
            <button
              className="btn sm"
              title={t('shell.notes.fileHint')}
              onClick={() => window.api.notes.openFile()}
            >
              .md
            </button>
            <button className="btn sm primary" disabled={!text.trim()} onClick={add}>
              {t('shell.notes.save')}
            </button>
          </div>
        </div>
      )}
      <button
        className="notes-pill"
        title={t('shell.notes.pillHint')}
        onClick={() => setOpen(!open)}
      >
        {t('shell.notes.pill')}
        {openCount > 0 && <em>{openCount}</em>}
      </button>
    </div>
  )
}
