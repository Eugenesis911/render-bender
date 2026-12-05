import { useCallback, useMemo, useRef, useState } from 'react'
import type {
  ContextImage,
  ContextImageInput,
  ContextItem,
  ContextSet,
  ContextTarget,
  Project,
  Scope
} from '../../../shared/types'
import { t } from '../i18n'
import { useBoardContext, useContextSets } from '../lib/context'
import { useDialogKeys } from '../lib/dialog'
import { money, shortTime } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { scopeOf, type View } from '../lib/nav'
import { Empty, Overlay } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

const ORG: Scope = { level: 'org', id: null }

// Картинки из файлов → хранилище. Подпись пустая: её вводят в диалоге.
async function uploadImages(files: Iterable<File>): Promise<ContextImageInput[]> {
  const out: ContextImageInput[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const bytes = new Uint8Array(await f.arrayBuffer())
    const res = await act('context', 'upload', () => window.api.assets.upload(bytes, 'upload'), {
      name: f.name,
      bytes: bytes.byteLength
    })
    if (!res) continue
    if (!res.ok) {
      window.alert(res.error)
      continue
    }
    out.push({ assetId: res.value.id, caption: null })
  }
  return out
}

const setLabel = (s: ContextSet): string =>
  s.kind === 'main'
    ? s.projectId
      ? t('context.mainOf', { scope: s.scopeLabel })
      : t('context.orgMain')
    : s.name

// ---- добавление тезиса: из чата, из ленты и из самого набора ----

export interface ThesisSource {
  title?: string
  text: string
  images: { assetId: string; caption: string }[]
  // откуда взят: «Логотип-ромб: сообщение в чате»
  sourceLabel: string | null
  // доска, с которой пришёл текст: расход LLM пишется на неё
  boardId: string | null
}

// Тезис в контекст проекта: выбрать набор (или создать дизайн-систему), поправить текст и картинки.
// Текст можно сжать в тезис через LLM (ключ meta, доли цента).
export function ThesisDialog({
  source,
  scope,
  setId,
  onClose
}: {
  source: ThesisSource
  // проект, чей контекст пополняем, или «Общее»
  scope: Scope
  // набор, в который кладём; иначе «Основное» уровня
  setId?: string | null
  onClose: () => void
}): React.JSX.Element {
  const sets = useContextSets(scope)
  const [choice, setChoice] = useState(setId ?? 'main')
  const [newName, setNewName] = useState('')
  const [title, setTitle] = useState(source.title ?? '')
  const [text, setText] = useState(source.text)
  const [images, setImages] = useState<ContextImageInput[]>(
    source.images.map((i) => ({ assetId: i.assetId, caption: i.caption || null }))
  )
  const [vision, setVision] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cost, setCost] = useState<number | null>(null)
  const file = useRef<HTMLInputElement>(null)

  // «Основное» уровня — отдельный вариант: его может ещё не быть, создастся при сохранении
  const main = sets?.find(
    (s) =>
      s.kind === 'main' && (scope.level === 'org' ? s.projectId === null : s.projectId === scope.id)
  )
  const others = (sets ?? []).filter((s) => s.id !== main?.id)
  const canSave =
    !busy && (!!text.trim() || images.length > 0) && (choice !== 'new' || !!newName.trim())

  const distill = async (): Promise<void> => {
    if (!text.trim() || busy) return
    setBusy(true)
    setError(null)
    const res = await act('context', 'distill', () =>
      window.api.context.distill({ text, hint: '', boardId: source.boardId })
    )
    setBusy(false)
    if (!res) return
    if (!res.ok) return setError(res.error)
    setText(res.value.text)
    if (res.value.title && !title.trim()) setTitle(res.value.title)
    setCost(res.value.costUsd)
  }

  const save = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true)
    setError(null)
    try {
      let target: ContextTarget = { setId: choice === 'main' ? null : choice, scope }
      if (choice === 'new') {
        const set = await window.api.context.createSet({
          projectId: scope.level === 'org' ? null : scope.id,
          name: newName
        })
        target = { setId: set.id, scope }
      }
      await window.api.context.addItem({
        target,
        title: title.trim() || null,
        text,
        images,
        vision,
        sourceLabel: source.sourceLabel
      })
      uiLog('info', 'context', 'add item', { images: images.length, chars: text.length })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  useDialogKeys(onClose, save)

  return (
    <Overlay onClose={onClose}>
      <div className="modal rule" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('context.thesis.idx')}</span>
          <b>{t('context.thesis.title')}</b>
          {source.sourceLabel && <span className="mono muted">{source.sourceLabel}</span>}
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          <label className="fld">
            <span className="fld-l">
              {t('context.where')}
              <small>{t('context.thesis.whereHint')}</small>
            </span>
            <select className="inp" value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="main">
                {scope.level === 'org' ? t('context.orgMain') : t('context.thesis.mainProject')}
              </option>
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {setLabel(s)}
                  {s.kind === 'design' ? ` · ${s.scopeLabel}` : ''}
                </option>
              ))}
              <option value="new">{t('context.thesis.newSet')}</option>
            </select>
          </label>
          {choice === 'new' && (
            <label className="fld">
              <span className="fld-l">{t('context.thesis.newName')}</span>
              <input
                className="inp"
                autoFocus
                value={newName}
                maxLength={80}
                placeholder={t('context.thesis.newNamePh')}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
          )}
          <label className="fld">
            <span className="fld-l">
              {t('context.thesis.titleLabel')}
              <small>{t('context.optional')}</small>
            </span>
            <input
              className="inp"
              value={title}
              maxLength={120}
              placeholder={t('context.thesis.titlePh')}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="fld">
            <span className="fld-l">
              {t('context.thesis.text')}
              {cost !== null && <small>LLM · {money(cost)}</small>}
            </span>
            <textarea
              className="inp"
              rows={6}
              autoFocus={choice !== 'new'}
              value={text}
              placeholder={t('context.thesis.textPh')}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="fld">
            <span className="fld-l">
              {t('context.thesis.images')}
              <small>{t('context.thesis.imagesHint')}</small>
            </span>
            <div className="cimgs edit">
              {images.map((im, i) => (
                <figure key={im.assetId}>
                  <img src={`rb-asset://${im.assetId}`} alt="" />
                  <input
                    className="inp"
                    value={im.caption ?? ''}
                    placeholder={t('context.thesis.captionPh')}
                    maxLength={80}
                    onChange={(e) =>
                      setImages(
                        images.map((x, j) =>
                          j === i ? { ...x, caption: e.target.value || null } : x
                        )
                      )
                    }
                  />
                  <button
                    className="lnk"
                    onClick={() => setImages(images.filter((_, j) => j !== i))}
                  >
                    {t('context.remove')}
                  </button>
                </figure>
              ))}
              <button className="btn sm" onClick={() => file.current?.click()}>
                {t('context.addImage')}
              </button>
              <input
                ref={file}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={async (e) => {
                  const added = e.target.files ? await uploadImages(e.target.files) : []
                  if (added.length) setImages((cur) => [...cur, ...added])
                  e.target.value = ''
                }}
              />
            </div>
          </div>
          {images.length > 0 && (
            <div className="checks vis">
              <label className={vision ? 'on' : ''}>
                <input
                  type="checkbox"
                  checked={vision}
                  onChange={(e) => setVision(e.target.checked)}
                />
                {t('context.thesis.vision')}
                <small>{t('context.thesis.visionHint')}</small>
              </label>
            </div>
          )}
          {error && <div className="bad">{error}</div>}
          <div className="row-btns">
            <button
              className="lnk mono"
              disabled={busy || !text.trim()}
              title={t('context.thesis.distillTitle')}
              onClick={distill}
            >
              {busy ? t('context.thesis.working') : t('context.thesis.distill')}
            </button>
            <button className="btn primary" disabled={!canSave} onClick={save} title="Ctrl+Enter">
              {t('context.thesis.save')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

// ---- поделиться: копия тезиса или набора в другой проект ----

type ShareTarget = { kind: 'item'; item: ContextItem } | { kind: 'set'; set: ContextSet }

function ShareDialog({
  target,
  tree,
  onClose
}: {
  target: ShareTarget
  tree: Project[]
  onClose: () => void
}): React.JSX.Element {
  const all = useContextSets(ORG)
  const [dest, setDest] = useState('')
  const [done, setDone] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useDialogKeys(onClose)

  // варианты: «Основное» каждого проекта и «Общего», затем дизайн-системы
  const groups = useMemo(() => {
    const own = target.kind === 'item' ? target.item.setId : target.set.id
    const mk = (
      projectId: string | null,
      label: string
    ): { label: string; projectId: string | null; sets: ContextSet[] } => ({
      label,
      projectId,
      sets: (all ?? []).filter(
        (s) => s.projectId === projectId && s.kind === 'design' && s.id !== own
      )
    })
    return [mk(null, t('context.general')), ...tree.map((p) => mk(p.id, p.name))]
  }, [all, tree, target])

  const first = target.kind === 'item' ? 'main:' : 'proj:'
  const value = dest || `${first}${groups[0]?.projectId ?? ''}`

  const copy = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const [kind, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
    try {
      let label: string
      if (target.kind === 'item') {
        const to: ContextTarget =
          kind === 'set'
            ? { setId: id, scope: ORG }
            : { setId: null, scope: id ? { level: 'project', id } : ORG }
        const item = await window.api.context.copyItem(target.item.id, to)
        label = t('context.share.doneItem', {
          scope: all?.find((s) => s.id === item.setId)?.scopeLabel ?? t('context.share.someSet')
        })
      } else {
        const set = await window.api.context.copySet(target.set.id, id || null)
        label = t('context.share.doneSet', { name: set.name, scope: set.scopeLabel })
      }
      setDone((d) => [...d, label])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }

  return (
    <Overlay onClose={onClose}>
      <div className="modal rule" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('context.share.idx')}</span>
          <b>
            {target.kind === 'item'
              ? t('context.share.itemTitle')
              : t('context.share.setTitle', { name: target.set.name })}
          </b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          {target.kind === 'item' && (
            <p className="lcomment">
              {target.item.title ? `${target.item.title}: ` : ''}
              {target.item.text}
            </p>
          )}
          <label className="fld">
            <span className="fld-l">
              {t('context.where')}
              <small>{t('context.share.whereHint')}</small>
            </span>
            <select className="inp" value={value} onChange={(e) => setDest(e.target.value)}>
              {target.kind === 'item'
                ? groups.map((g) => (
                    <optgroup key={g.projectId ?? 'org'} label={g.label}>
                      <option value={`main:${g.projectId ?? ''}`}>{t('context.main')}</option>
                      {g.sets.map((s) => (
                        <option key={s.id} value={`set:${s.id}`}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  ))
                : groups.map((g) => (
                    <option key={g.projectId ?? 'org'} value={`proj:${g.projectId ?? ''}`}>
                      {g.label}
                      {g.projectId === null ? t('context.share.allProjects') : ''}
                    </option>
                  ))}
            </select>
          </label>
          {done.map((d, i) => (
            <div key={i} className="ok mono">
              {t('context.share.copied', { what: d })}
            </div>
          ))}
          {error && <div className="bad">{error}</div>}
          <div className="row-btns">
            <button className="btn" onClick={onClose}>
              {done.length ? t('context.share.done') : t('context.share.cancel')}
            </button>
            <button className="btn primary" disabled={busy} onClick={copy}>
              {done.length ? t('context.share.again') : t('context.share.copy')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

// ---- вкладка «Контекст» ----

function ImageStrip({
  images,
  onChange
}: {
  images: ContextImage[]
  onChange: (next: ContextImageInput[]) => void
}): React.JSX.Element {
  const file = useRef<HTMLInputElement>(null)
  const current: ContextImageInput[] = images.map((x) => ({
    assetId: x.assetId,
    caption: x.caption
  }))
  return (
    <div className="cimgs">
      {images.map((im, i) => (
        <figure key={im.assetId}>
          <img src={`rb-asset://${im.assetId}`} alt={im.caption ?? ''} loading="lazy" />
          <input
            className="inp"
            defaultValue={im.caption ?? ''}
            placeholder={t('context.item.captionPh')}
            maxLength={80}
            onBlur={(e) => {
              const caption = e.target.value.trim() || null
              if (caption !== im.caption)
                onChange(current.map((x, j) => (j === i ? { ...x, caption } : x)))
            }}
          />
          <button className="lnk" onClick={() => onChange(current.filter((_, j) => j !== i))}>
            {t('context.remove')}
          </button>
        </figure>
      ))}
      <button className="btn sm" onClick={() => file.current?.click()}>
        {t('context.addImage')}
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={async (e) => {
          const added = e.target.files ? await uploadImages(e.target.files) : []
          if (added.length) onChange([...current, ...added])
          e.target.value = ''
        }}
      />
    </div>
  )
}

function ItemCard({
  item,
  onShare
}: {
  item: ContextItem
  onShare: (i: ContextItem) => void
}): React.JSX.Element {
  // правку из базы приносит новый key (id + время)
  const [title, setTitle] = useState(item.title ?? '')
  const [text, setText] = useState(item.text)
  const patch = (p: Parameters<typeof window.api.context.updateItem>[1]): Promise<unknown> =>
    act('context', 'update item', () => window.api.context.updateItem(item.id, p), {
      fields: Object.keys(p)
    })
  const saveText = async (): Promise<void> => {
    if (title.trim() === (item.title ?? '') && text.trim() === item.text) return
    if (!text.trim() && !item.images.length) return setText(item.text)
    await patch({ title: title.trim() || null, text })
  }
  return (
    <article className={`citem${item.active ? '' : ' dim'}`}>
      <input
        className="ctitle"
        value={title}
        placeholder={t('context.item.titlePh')}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveText}
      />
      <textarea
        className="lrule"
        rows={3}
        value={text}
        placeholder={t('context.item.textPh')}
        onChange={(e) => setText(e.target.value)}
        onBlur={saveText}
      />
      <ImageStrip images={item.images} onChange={(images) => patch({ images })} />
      <div className="lacts mono">
        <label title={t('context.item.activeTitle')}>
          <input
            type="checkbox"
            checked={item.active}
            onChange={(e) => patch({ active: e.target.checked })}
          />
          {t('context.active')}
        </label>
        {item.images.length > 0 && (
          <label title={t('context.item.visionTitle')}>
            <input
              type="checkbox"
              checked={item.vision}
              onChange={(e) => patch({ vision: e.target.checked })}
            />
            {t('context.item.vision')}
          </label>
        )}
        <span className="sp" />
        {item.sourceLabel && <span className="muted">{item.sourceLabel}</span>}
        <span className="muted">{shortTime(item.updatedAt)}</span>
        <button className="lnk" onClick={() => onShare(item)}>
          {t('context.toProject')}
        </button>
        <button
          className="lnk"
          onClick={() => {
            if (window.confirm(t('context.item.confirmRemove')))
              act('context', 'remove item', () => window.api.context.removeItem(item.id))
          }}
        >
          {t('context.delete')}
        </button>
      </div>
    </article>
  )
}

function SetCard({
  set,
  boardId,
  off,
  onAdd,
  onShare,
  onShareItem
}: {
  set: ContextSet
  boardId: string | null
  off: boolean
  onAdd: (s: ContextSet) => void
  onShare: (s: ContextSet) => void
  onShareItem: (i: ContextItem) => void
}): React.JSX.Element {
  const [name, setName] = useState(set.name)
  const rename = (): void => {
    const n = name.trim()
    if (n === set.name) return
    if (!n) return setName(set.name)
    act('context', 'rename set', () => window.api.context.updateSet(set.id, { name: n }))
  }
  return (
    <section className={`cset ${set.kind}${!set.active || off ? ' dim' : ''}`}>
      <header className="lhead mono">
        {set.kind === 'design' ? (
          <input
            className="cname"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <b className="cname-static">{t('context.main')}</b>
        )}
        <i className="lscope">{set.scopeLabel}</i>
        <i className="rkind">
          {set.kind === 'design' ? t('context.set.kindDesign') : t('context.set.kindThesis')}
        </i>
        <span className="sp" />
        <label title={t('context.set.activeTitle')}>
          <input
            type="checkbox"
            checked={set.active}
            onChange={(e) =>
              act('context', 'set active', () =>
                window.api.context.updateSet(set.id, { active: e.target.checked })
              )
            }
          />
          {t('context.active')}
        </label>
        {boardId && (
          <label title={t('context.boardOnly')}>
            <input
              type="checkbox"
              checked={off}
              onChange={(e) =>
                act('context', 'board off', () =>
                  window.api.context.setBoardOff(boardId, set.id, e.target.checked)
                )
              }
            />
            {t('context.set.boardOff')}
          </label>
        )}
        <button className="lnk" onClick={() => onShare(set)}>
          {t('context.toProject')}
        </button>
        {set.kind === 'design' && (
          <button
            className="lnk"
            onClick={() => {
              if (
                window.confirm(
                  t('context.set.confirmRemove', { name: set.name, count: set.items.length })
                )
              )
                act('context', 'remove set', () => window.api.context.removeSet(set.id))
            }}
          >
            {t('context.delete')}
          </button>
        )}
      </header>
      <div className="citems">
        {set.items.map((i) => (
          <ItemCard key={`${i.id}|${i.updatedAt}`} item={i} onShare={onShareItem} />
        ))}
        {!set.items.length && <p className="muted mono">{t('context.set.empty')}</p>}
      </div>
      <button className="btn sm cadd" onClick={() => onAdd(set)}>
        {t('context.set.add')}
      </button>
    </section>
  )
}

// Вкладка «Контекст»: наборы тезисов и дизайн-системы. В проекте и на доске — общие и проекта.
export function ContextView({ view, tree }: { view: Level; tree: Project[] }): React.JSX.Element {
  const scope = scopeOf(view)
  const boardId = view.kind === 'board' ? view.boardId : null
  const sets = useContextSets(scope)
  const board = useBoardContext(boardId)
  const [adding, setAdding] = useState<{ setId: string | null } | null>(null)
  const [creating, setCreating] = useState(false)
  const [sharing, setSharing] = useState<ShareTarget | null>(null)
  const closeAdd = useCallback(() => setAdding(null), [])
  const closeShare = useCallback(() => setSharing(null), [])

  const project = view.kind === 'org' ? undefined : tree.find((p) => p.id === view.projectId)
  // куда пополняется контекст с этого экрана: проект уровня или «Общее»
  const ownScope: Scope = project ? { level: 'project', id: project.id } : ORG
  const off = new Set((board?.sets ?? []).filter((x) => x.off).map((x) => x.set.id))
  const items = sets ?? []
  const chars = board?.chars

  const createSet = async (): Promise<void> => {
    const name = window.prompt(t('context.view.newSetPrompt'))?.trim()
    if (!name) return
    setCreating(true)
    await act('context', 'create set', () =>
      window.api.context.createSet({ projectId: project?.id ?? null, name })
    )
    setCreating(false)
  }

  return (
    <section className="panel solo know">
      <div className="panel-h">
        <span className="idx">{t('context.view.idx')}</span>
        <b>{project ? project.name : t('context.general')}</b>
        <span className="mono muted">
          {t('context.view.sets', { count: items.length })}
          {chars !== undefined && t('context.view.promptChars', { chars })}
          {board && board.dropped > 0 && t('context.dropped', { count: board.dropped })}
        </span>
        <span className="sp" />
        <button className="btn sm" onClick={() => setAdding({ setId: null })}>
          {t('context.view.add')}
        </button>
        <button className="btn sm" disabled={creating} onClick={createSet}>
          {t('context.view.addSet')}
        </button>
      </div>
      {sets && !items.length ? (
        <Empty
          index={t('context.view.idx')}
          title={t('context.view.emptyTitle')}
          text={t('context.view.emptyText')}
        />
      ) : (
        <div className="cgrid">
          {items.map((s) => (
            <SetCard
              key={`${s.id}|${s.name}`}
              set={s}
              boardId={boardId}
              off={off.has(s.id)}
              onAdd={(x) => setAdding({ setId: x.id })}
              onShare={(x) => setSharing({ kind: 'set', set: x })}
              onShareItem={(i) => setSharing({ kind: 'item', item: i })}
            />
          ))}
        </div>
      )}
      {adding && (
        <ThesisDialog
          source={{ text: '', images: [], sourceLabel: null, boardId }}
          scope={ownScope}
          setId={adding.setId}
          onClose={closeAdd}
        />
      )}
      {sharing && <ShareDialog target={sharing} tree={tree} onClose={closeShare} />}
    </section>
  )
}

// ---- полоса над чатом ----

// Какие наборы контекста сейчас уходят в промпт доски, каждый можно выключить для доски.
export function ContextBar({ boardId }: { boardId: string }): React.JSX.Element | null {
  const info = useBoardContext(boardId)
  const [open, setOpen] = useState(false)
  if (!info || !info.sets.length) return null
  const live = info.sets.filter(
    ({ set, off }) => !off && set.active && set.items.some((i) => i.active)
  ).length
  return (
    <div className={`lbar${open ? ' open' : ''}`}>
      <button className="lbar-h mono" title={t('context.bar.title')} onClick={() => setOpen(!open)}>
        {t('context.bar.head', { live, total: info.sets.length, chars: info.chars })}
        {info.visionImages > 0 && t('context.bar.vision', { count: info.visionImages })}
        {info.dropped > 0 && t('context.dropped', { count: info.dropped })} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul>
          {info.sets.map(({ set, off }) => (
            <li key={set.id} className={off || !set.active ? 'dim' : ''}>
              <input
                type="checkbox"
                checked={!off}
                disabled={!set.active}
                title={off ? t('context.boardOn') : t('context.boardOff')}
                onChange={(e) =>
                  act('context', 'board off', () =>
                    window.api.context.setBoardOff(boardId, set.id, !e.target.checked)
                  )
                }
              />
              <span className="rkind mono">
                {set.kind === 'design' ? t('context.bar.kindDesign') : t('context.bar.kindThesis')}
              </span>
              <span className="t">
                {setLabel(set)}
                <small className="mono">
                  {t('context.bar.items', {
                    count: set.items.filter((i) => i.active).length,
                    scope: set.scopeLabel
                  })}
                  {!set.active && t('context.bar.offEverywhere')}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
