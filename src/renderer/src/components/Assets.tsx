import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssetOrigin,
  PinnedAsset,
  Project,
  ReferenceAsset,
  Scope
} from '../../../shared/types'
import { t } from '../i18n'
import { useContextImages } from '../lib/context'
import { handOff, type HandoffItem } from '../lib/handoff'
import { act, uiLog } from '../lib/log'
import { sameScope, scopeOf, type Tab, type View } from '../lib/nav'
import { levelOptions, type ScopeInfo } from '../lib/scopes'
import { Empty, Overlay, Seg } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

function useList<T>(
  load: () => Promise<T[]>,
  subscribe: (cb: () => void) => () => void
): T[] | null {
  const [list, setList] = useState<T[] | null>(null)
  useEffect(() => {
    let alive = true
    const run = (): void => {
      load().then((x) => {
        if (alive) setList(x)
      })
    }
    run()
    const off = subscribe(run)
    return () => {
      alive = false
      off()
    }
  }, [load, subscribe])
  return list
}

const onPinned = (cb: () => void): (() => void) => window.api.pinned.onUpdate(cb)
const onReferences = (cb: () => void): (() => void) => window.api.references.onUpdate(cb)

const usePinned = (scope: Scope): PinnedAsset[] | null => {
  const { level, id } = scope
  const load = useCallback(() => window.api.pinned.list({ level, id }), [level, id])
  return useList(load, onPinned)
}

const useReferences = (scope: Scope): ReferenceAsset[] | null => {
  const { level, id } = scope
  const load = useCallback(() => window.api.references.list({ level, id }), [level, id])
  return useList(load, onReferences)
}

async function uploadAll(files: Iterable<File>): Promise<string[]> {
  const ids: string[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const bytes = new Uint8Array(await f.arrayBuffer())
    const res = await act('assets', 'upload', () => window.api.assets.upload(bytes, 'upload'), {
      name: f.name,
      bytes: bytes.byteLength
    })
    if (res && !res.ok) window.alert(res.error)
    if (res?.ok) ids.push(res.value.id)
  }
  return ids
}

// Закрепить картинку за пространством: подпись и уровень.
export function PinDialog({
  assetId,
  info,
  label: initial = '',
  onClose
}: {
  assetId: string
  info: ScopeInfo
  label?: string
  onClose: () => void
}): React.JSX.Element {
  const levels = useMemo(() => levelOptions(info), [info])
  const [label, setLabel] = useState(initial)
  // по умолчанию проект: логотип и маскот обычно общие для всех досок проекта
  const [level, setLevel] = useState(info.projectId ? 'project' : levels[0].value)
  const save = async (): Promise<void> => {
    const scope = levels.find((l) => l.value === level)!.scope
    const res = await act('assets', 'pin', () =>
      window.api.pinned.add({ assetId, label: label.trim() || null, scope })
    )
    if (res) onClose()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <Overlay onClose={onClose}>
      <div className="modal pin" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('bank.assets.pin.index')}</span>
          <b>{t('bank.assets.pin.title')}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="pin-b">
          <img src={`rb-asset://${assetId}`} alt="" />
          <div className="pin-f">
            <label className="fld">
              <span className="fld-l">
                {t('bank.assets.pin.what')}
                <small>{t('bank.assets.pin.whatHint')}</small>
              </span>
              <input
                className="inp"
                autoFocus
                value={label}
                placeholder={t('bank.assets.pin.placeholder')}
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && save()}
              />
            </label>
            <div className="fld">
              <span className="fld-l">{t('bank.assets.pin.where')}</span>
              <div className="checks">
                {levels.map((l) => (
                  <label key={l.value} className={level === l.value ? 'on' : ''}>
                    <input
                      type="radio"
                      name="pin-level"
                      checked={level === l.value}
                      onChange={() => setLevel(l.value)}
                    />
                    {l.label}
                  </label>
                ))}
              </div>
            </div>
            <button className="btn primary" onClick={save}>
              {t('bank.assets.pin.submit')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

function PinCard({
  p,
  info,
  onBoard
}: {
  p: PinnedAsset
  info: ScopeInfo
  onBoard?: (target: HandoffItem['target'], p: PinnedAsset) => void
}): React.JSX.Element {
  // новую подпись из базы приносит новый key
  const [label, setLabel] = useState(p.label ?? '')
  const levels = levelOptions(info)
  const current = levels.find((l) => sameScope(l.scope, p.scope))
  const commit = (): void => {
    if (label.trim() !== (p.label ?? ''))
      act('assets', 'pin label', () => window.api.pinned.update(p.id, { label }))
  }
  return (
    <article className="acard">
      <div className="athumb">
        <img src={`rb-asset://${p.assetId}`} alt={p.label ?? ''} loading="lazy" />
        <div className="acts" onClick={(e) => e.stopPropagation()}>
          {onBoard && (
            <>
              <button title={t('bank.assets.toChat')} onClick={() => onBoard('chat', p)}>
                →
              </button>
              <button title={t('bank.assets.toRefs')} onClick={() => onBoard('refs', p)}>
                ⊕
              </button>
            </>
          )}
          <button
            title={t('bank.assets.pinned.unpin')}
            onClick={() => {
              const ask =
                p.label !== null
                  ? t('bank.assets.pinned.unpinConfirm', { label: p.label })
                  : t('bank.assets.pinned.unpinConfirmImage')
              if (window.confirm(ask)) act('assets', 'unpin', () => window.api.pinned.remove(p.id))
            }}
          >
            ×
          </button>
        </div>
      </div>
      <input
        className="alabel"
        value={label}
        placeholder={t('bank.assets.pinned.placeholder')}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <div className="afoot mono">
        {current ? (
          <select
            className="bsel"
            title={t('bank.assets.pinned.where')}
            value={current.value}
            onChange={(e) => {
              const scope = levels.find((l) => l.value === e.target.value)!.scope
              act('assets', 'pin level', () => window.api.pinned.update(p.id, { scope }))
            }}
          >
            {levels.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        ) : (
          <span title={p.scopeLabel}>{p.scopeLabel}</span>
        )}
      </div>
    </article>
  )
}

const originLabel = (o: AssetOrigin): string => t(`bank.assets.origin.${o}`)

function RefCard({
  r,
  scope,
  showWhere,
  onNavigate,
  onPin,
  onBoard
}: {
  r: ReferenceAsset
  scope: Scope
  showWhere: boolean
  onNavigate: (v: View) => void
  onPin: (r: ReferenceAsset) => void
  onBoard?: (target: HandoffItem['target'], r: ReferenceAsset) => void
}): React.JSX.Element {
  return (
    <article className={`acard ref-${r.origin}`}>
      <div className="athumb">
        <img src={`rb-asset://${r.assetId}`} alt="" loading="lazy" />
        <i className={`aorigin ${r.origin}`}>{originLabel(r.origin)}</i>
        <div className="acts" onClick={(e) => e.stopPropagation()}>
          {onBoard && (
            <>
              <button title={t('bank.assets.toChat')} onClick={() => onBoard('chat', r)}>
                →
              </button>
              <button title={t('bank.assets.toRefs')} onClick={() => onBoard('refs', r)}>
                ⊕
              </button>
            </>
          )}
          <button title={t('bank.assets.ref.pin')} onClick={() => onPin(r)}>
            ⚲
          </button>
          <button
            title={t('bank.assets.ref.removeTitle')}
            onClick={() => {
              if (window.confirm(t('bank.assets.ref.removeConfirm')))
                act('assets', 'remove reference', () =>
                  window.api.references.remove(r.assetId, scope)
                )
            }}
          >
            ×
          </button>
        </div>
      </div>
      <div className="afoot mono">
        <span title={t('bank.assets.ref.usesTitle')}>×{r.uses}</span>
        {r.source ? (
          <button
            className="lnk"
            title={t('bank.assets.ref.openBoard')}
            onClick={() =>
              onNavigate({
                kind: 'board',
                projectId: r.source!.projectId,
                boardId: r.source!.boardId
              })
            }
          >
            {r.source.boardName} · v{r.source.versionNumber}
          </button>
        ) : (
          showWhere && <span title={r.scopeLabels.join('\n')}>{r.scopeLabels[0]}</span>
        )}
      </div>
    </article>
  )
}

// Вкладка «Ассеты»: закреплённые и банк референсов уровня.
export function AssetsView({
  view,
  mode,
  tree,
  onNavigate,
  onTab
}: {
  view: Level
  mode: 'pinned' | 'refs'
  tree: Project[]
  onNavigate: (v: View) => void
  onTab: (t: Tab) => void
}): React.JSX.Element {
  const scope = scopeOf(view)
  const pinned = usePinned(scope)
  const refs = useReferences(scope)
  const [origin, setOrigin] = useState<AssetOrigin | 'all'>('all')
  const [pinning, setPinning] = useState<ReferenceAsset | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const project = view.kind === 'org' ? undefined : tree.find((p) => p.id === view.projectId)
  const info: ScopeInfo = {
    projectId: project?.id,
    projectName: project?.name,
    boardId: view.kind === 'board' ? view.boardId : null,
    boardName:
      view.kind === 'board' ? project?.boards.find((b) => b.id === view.boardId)?.name : null
  }

  const { level, id: scopeId } = scope
  const addFiles = useCallback(
    async (files: Iterable<File>): Promise<void> => {
      const target = { level, id: scopeId }
      for (const id of await uploadAll(files))
        if (mode === 'pinned')
          await act('assets', 'pin upload', () =>
            window.api.pinned.add({ assetId: id, label: null, scope: target })
          )
        else await act('assets', 'ref upload', () => window.api.references.add(id, target))
    },
    [mode, level, scopeId]
  )

  // Ctrl+V на всём экране вкладки, кроме ввода подписи: там вставляют текст
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && ['INPUT', 'TEXTAREA'].includes(t.tagName)) return
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (files.length) addFiles(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  // подложить на доску: очередь заберёт рабочее место доски при открытии
  const toBoard =
    view.kind === 'board'
      ? (target: HandoffItem['target'], a: PinnedAsset | ReferenceAsset): void => {
          uiLog('info', 'assets', 'to board', { target, assetId: a.assetId })
          handOff(view.boardId, {
            target,
            assetId: a.assetId,
            label: ('label' in a ? a.label : null) ?? '',
            width: a.width,
            height: a.height
          })
          onTab('generations')
        }
      : undefined

  const shownRefs = (refs ?? []).filter((r) => origin === 'all' || r.origin === origin)
  const counts = {
    uploaded: (refs ?? []).filter((r) => r.origin === 'uploaded').length,
    generated: (refs ?? []).filter((r) => r.origin === 'generated').length
  }

  return (
    <section
      className={`canvas assets${dragOver ? ' drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        addFiles(e.dataTransfer.files)
      }}
    >
      <div className="canvas-h">
        <Seg
          options={[
            {
              value: 'pinned' as const,
              label: t('bank.assets.view.pinned', { n: pinned?.length ?? '…' })
            },
            {
              value: 'refs' as const,
              label: t('bank.assets.view.refs', { n: refs?.length ?? '…' })
            }
          ]}
          value={mode}
          onChange={onTab}
        />
        {mode === 'refs' && (refs?.length ?? 0) > 0 && (
          <Seg
            options={[
              { value: 'all' as const, label: t('bank.assets.view.all') },
              {
                value: 'uploaded' as const,
                label: t('bank.assets.view.uploaded', { n: counts.uploaded })
              },
              {
                value: 'generated' as const,
                label: t('bank.assets.view.own', { n: counts.generated })
              }
            ]}
            value={origin}
            onChange={setOrigin}
          />
        )}
        <span className="sp" />
        <span className="mono">
          {dragOver ? t('bank.assets.view.dropHere') : t('bank.assets.view.dropHint')}
        </span>
        <button className="btn sm" onClick={() => fileInput.current?.click()}>
          {t('bank.assets.view.addFile')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = e.target.files ? [...e.target.files] : []
            e.target.value = ''
            addFiles(files)
          }}
        />
      </div>
      <div className="canvas-b">
        {mode === 'pinned' && pinned && !pinned.length && (
          <Empty
            dark
            index={t('bank.assets.view.pinnedIndex')}
            title={t('bank.assets.view.pinnedEmpty')}
            text={t('bank.assets.view.pinnedText')}
          />
        )}
        {mode === 'refs' && refs && !refs.length && (
          <Empty
            dark
            index={t('bank.assets.view.refsIndex')}
            title={t('bank.assets.view.refsEmpty')}
            text={t('bank.assets.view.refsText')}
          />
        )}
        {mode === 'pinned' && pinned && pinned.length > 0 && (
          <div className="agrid">
            {pinned.map((p) => (
              <PinCard key={`${p.id}|${p.label}`} p={p} info={info} onBoard={toBoard} />
            ))}
          </div>
        )}
        {mode === 'refs' && shownRefs.length > 0 && (
          <div className="agrid">
            {shownRefs.map((r) => (
              <RefCard
                key={r.assetId}
                r={r}
                scope={scope}
                showWhere={view.kind !== 'board'}
                onNavigate={(v) => {
                  onNavigate(v)
                  onTab('generations')
                }}
                onPin={setPinning}
                onBoard={toBoard}
              />
            ))}
          </div>
        )}
      </div>
      {pinning && (
        <PinDialog assetId={pinning.assetId} info={info} onClose={() => setPinning(null)} />
      )}
    </section>
  )
}

export interface PickedAsset {
  assetId: string
  label: string
  width: number
  height: number
}

type RefRange = 'board' | 'project' | 'org'

// Выбор из банков прямо на доске: панель генерации и чат. Окно не закрывается, можно взять несколько.
export function AssetPicker({
  boardId,
  projectId,
  title,
  onPick,
  onClose
}: {
  boardId: string
  projectId: string
  title: string
  onPick: (a: PickedAsset) => void
  onClose: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState<'pinned' | 'refs' | 'context'>('pinned')
  const [range, setRange] = useState<RefRange>('board')
  const [taken, setTaken] = useState<string[]>([])
  const pinned = usePinned({ level: 'board', id: boardId })
  const ctxImages = useContextImages(boardId)
  const refs = useReferences(
    range === 'board'
      ? { level: 'board', id: boardId }
      : range === 'project'
        ? { level: 'project', id: projectId }
        : { level: 'org', id: null }
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const take = (a: PickedAsset): void => {
    if (taken.includes(a.assetId)) return
    setTaken([...taken, a.assetId])
    onPick(a)
  }

  const tile = (a: PickedAsset, caption: string, extra = ''): React.JSX.Element => (
    <button
      key={a.assetId + caption}
      className={`atile${extra}${taken.includes(a.assetId) ? ' taken' : ''}`}
      title={caption}
      onClick={() => take(a)}
    >
      <img src={`rb-asset://${a.assetId}`} alt="" loading="lazy" />
      <span className="mono">
        {taken.includes(a.assetId) ? t('bank.assets.picker.taken') : caption}
      </span>
    </button>
  )

  return (
    <Overlay onClose={onClose}>
      <div className="modal wide picker" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('bank.assets.picker.index')}</span>
          <b>{title}</b>
          <Seg
            options={[
              {
                value: 'pinned' as const,
                label: t('bank.assets.view.pinned', { n: pinned?.length ?? '…' })
              },
              { value: 'refs' as const, label: t('bank.assets.picker.refs') },
              {
                value: 'context' as const,
                label: t('bank.assets.picker.context', { n: ctxImages?.length ?? '…' })
              }
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'refs' && (
            <Seg
              options={[
                { value: 'board' as const, label: t('bank.assets.picker.thisBoard') },
                { value: 'project' as const, label: t('bank.assets.picker.project') },
                { value: 'org' as const, label: t('bank.assets.picker.all') }
              ]}
              value={range}
              onChange={setRange}
            />
          )}
          <span className="sp" />
          <button className="btn sm primary" onClick={onClose}>
            {taken.length ? t('bank.assets.picker.done', { n: taken.length }) : 'Esc'}
          </button>
        </div>
        <div className="picker-b">
          {tab === 'pinned' &&
            (pinned?.length ? (
              pinned.map((p) =>
                tile(
                  { assetId: p.assetId, label: p.label ?? '', width: p.width, height: p.height },
                  p.label ?? p.scopeLabel
                )
              )
            ) : (
              <p className="muted">{t('bank.assets.picker.noPinned')}</p>
            ))}
          {tab === 'context' &&
            (ctxImages?.length ? (
              ctxImages.map((c) =>
                tile(
                  { assetId: c.assetId, label: c.caption ?? '', width: c.width, height: c.height },
                  c.caption ?? c.itemTitle ?? c.setName
                )
              )
            ) : (
              <p className="muted">{t('bank.assets.picker.noContext')}</p>
            ))}
          {tab === 'refs' &&
            (refs?.length ? (
              refs.map((r) =>
                tile(
                  { assetId: r.assetId, label: '', width: r.width, height: r.height },
                  r.source
                    ? `${r.source.boardName} · v${r.source.versionNumber}`
                    : originLabel(r.origin),
                  ` ref-${r.origin}`
                )
              )
            ) : (
              <p className="muted">{t('bank.assets.picker.noRefs')}</p>
            ))}
        </div>
      </div>
    </Overlay>
  )
}
