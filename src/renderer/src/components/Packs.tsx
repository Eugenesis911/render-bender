import { useCallback, useEffect, useState } from 'react'
import type { Purpose } from '../../../shared/purposes'
import type { BankEntry, PackResult, Scope, WorkPack } from '../../../shared/types'
import { t } from '../i18n'
import { useDialogKeys } from '../lib/dialog'
import { act } from '../lib/log'
import { usePacks } from '../lib/packs'
import { byId, usePurposes } from '../lib/purposes'
import { PurposeChips, PurposePicker } from './Purposes'
import { Overlay, Seg } from './ui'

const ORG: Scope = { level: 'org', id: null }

export interface PackSource {
  generationIds: string[]
  entryIds: string[]
  // превью выбранного
  assetIds: string[]
  // назначение по умолчанию (доски)
  defaults: string[]
  // подсказка названия новой подборки
  suggest: string
}

function Strip({ assetIds }: { assetIds: string[] }): React.JSX.Element {
  const max = 14
  return (
    <div className="pack-strip">
      {assetIds.slice(0, max).map((id, i) => (
        <img key={id + i} src={`rb-asset://${id}`} alt="" loading="lazy" />
      ))}
      {assetIds.length > max && <em className="mono">+{assetIds.length - max}</em>}
    </div>
  )
}

function PurposeFields({
  ids,
  onChange
}: {
  ids: string[]
  onChange: (ids: string[]) => void
}): React.JSX.Element {
  const purposes = byId(usePurposes())
  const goals = ids.filter((id) => purposes.get(id)?.axis === 'goal')
  const places = ids.filter((id) => purposes.get(id)?.axis === 'placement')
  return (
    <>
      <div className="fld">
        <span className="fld-l">
          {t('bank.packs.placements')}
          <small>{t('bank.packs.placementsHint')}</small>
        </span>
        <PurposePicker
          axis="placement"
          value={places}
          onChange={(p) => onChange([...goals, ...p])}
        />
      </div>
      <div className="fld">
        <span className="fld-l">{t('bank.packs.goals')}</span>
        <PurposePicker axis="goal" value={goals} onChange={(g) => onChange([...g, ...places])} />
      </div>
    </>
  )
}

// Выбранные картинки → подборка «В работе»: новая или существующая. Готово — сразу открыть папку.
export function PackDialog({
  source,
  onClose,
  onDone
}: {
  source: PackSource
  onClose: () => void
  onDone?: () => void
}): React.JSX.Element {
  const packs = usePacks(ORG)
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [packId, setPackId] = useState('')
  const [name, setName] = useState(source.suggest)
  const [note, setNote] = useState('')
  const [ids, setIds] = useState(source.defaults)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<PackResult | null>(null)
  const purposes = byId(usePurposes())
  const count = source.generationIds.length + source.entryIds.length

  const existing = packs?.find((p) => p.id === (packId || packs[0]?.id))
  const canSubmit = !busy && (mode === 'new' ? !!name.trim() : !!existing)

  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    const res =
      mode === 'new'
        ? await act(
            'packs',
            'create',
            () =>
              window.api.packs.create({
                name,
                note: note.trim() || null,
                purposeIds: ids,
                generationIds: source.generationIds,
                entryIds: source.entryIds
              }),
            { count, purposes: ids }
          )
        : await act(
            'packs',
            'add',
            () =>
              window.api.packs.add({
                packId: existing!.id,
                generationIds: source.generationIds,
                entryIds: source.entryIds
              }),
            { count }
          )
    setBusy(false)
    if (!res) return
    if (!res.ok) return setError(res.error)
    setResult(res.value)
    onDone?.()
  }

  const open = async (): Promise<void> => {
    if (!result) return
    const res = await act('packs', 'open', () => window.api.packs.open(result.pack.id))
    if (res && !res.ok) setError(res.error)
  }

  useDialogKeys(onClose, result ? undefined : submit)

  return (
    <Overlay onClose={onClose}>
      <div className="modal pack" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('bank.packs.dialog.index')}</span>
          <b>{result ? t('bank.packs.dialog.ready') : t('bank.packs.dialog.title', { count })}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          <Strip assetIds={result ? result.pack.covers : source.assetIds} />
          {result ? (
            <>
              <p className="pack-done">
                {t('bank.packs.dialog.done', {
                  name: result.pack.name,
                  count: result.pack.count
                })}
                <br />
                <span className="mono muted">{result.pack.dir}</span>
              </p>
              <PurposeChips ids={result.pack.purposeIds} purposes={purposes} max={8} />
              {result.errors.length > 0 && (
                <div className="bad">
                  {result.errors.map((e) => (
                    <div key={e}>{e}</div>
                  ))}
                </div>
              )}
              {error && <div className="bad">{error}</div>}
              <div className="row-btns">
                <button className="btn" onClick={onClose}>
                  {t('bank.packs.dialog.close')}
                </button>
                <button className="btn primary" onClick={open}>
                  {t('bank.packs.dialog.openDir')}
                </button>
              </div>
            </>
          ) : (
            <>
              <Seg
                options={[
                  { value: 'new' as const, label: t('bank.packs.dialog.new') },
                  {
                    value: 'existing' as const,
                    label: packs
                      ? t('bank.packs.dialog.existingCount', { count: packs.length })
                      : t('bank.packs.dialog.existing')
                  }
                ]}
                value={mode}
                onChange={(m) => (m === 'existing' && !packs?.length ? undefined : setMode(m))}
              />
              {mode === 'new' ? (
                <>
                  <label className="fld">
                    <span className="fld-l">{t('bank.packs.dialog.name')}</span>
                    <input
                      className="inp"
                      autoFocus
                      value={name}
                      maxLength={80}
                      placeholder={t('bank.packs.dialog.namePlaceholder')}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="fld">
                    <span className="fld-l">
                      {t('bank.packs.dialog.note')}
                      <small>{t('bank.packs.dialog.optional')}</small>
                    </span>
                    <input className="inp" value={note} onChange={(e) => setNote(e.target.value)} />
                  </label>
                  <PurposeFields ids={ids} onChange={setIds} />
                </>
              ) : (
                <>
                  <label className="fld">
                    <span className="fld-l">{t('bank.packs.dialog.pack')}</span>
                    <select
                      className="inp"
                      value={existing?.id ?? ''}
                      onChange={(e) => setPackId(e.target.value)}
                    >
                      {(packs ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.projectName ? ` · ${p.projectName}` : ''} · {p.count}
                        </option>
                      ))}
                    </select>
                  </label>
                  {existing && (
                    <div className="fld">
                      <span className="fld-l">{t('bank.packs.dialog.purpose')}</span>
                      {existing.purposeIds.length ? (
                        <PurposeChips ids={existing.purposeIds} purposes={purposes} max={8} />
                      ) : (
                        <span className="mono muted">{t('bank.packs.dialog.noPurpose')}</span>
                      )}
                    </div>
                  )}
                </>
              )}
              <p className="mono muted pack-hint">{t('bank.packs.dialog.hint')}</p>
              {error && <div className="bad">{error}</div>}
              <div className="row-btns">
                <span />
                <button className="btn primary" disabled={!canSubmit} onClick={submit}>
                  {busy
                    ? t('bank.packs.dialog.exporting')
                    : mode === 'new'
                      ? t('bank.packs.dialog.create')
                      : t('bank.packs.dialog.add')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Overlay>
  )
}

// Название, заметка и назначение подборки; смена назначения перевыгружает файлы.
function PackEditDialog({
  pack,
  onClose
}: {
  pack: WorkPack
  onClose: () => void
}): React.JSX.Element {
  const [name, setName] = useState(pack.name)
  const [note, setNote] = useState(pack.note ?? '')
  const [ids, setIds] = useState(pack.purposeIds)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  const submit = async (): Promise<void> => {
    if (!name.trim() || busy) return
    setBusy(true)
    const res = await act('packs', 'update', () =>
      window.api.packs.update(pack.id, { name, note: note.trim() || null, purposeIds: ids })
    )
    setBusy(false)
    if (!res) return
    if (!res.ok) return setErrors([res.error])
    if (res.value.errors.length) setErrors(res.value.errors)
    else onClose()
  }
  useDialogKeys(onClose, submit)

  return (
    <Overlay onClose={onClose}>
      <div className="modal pack" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('bank.packs.edit.index')}</span>
          <b>{pack.name}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          <label className="fld">
            <span className="fld-l">
              {t('bank.packs.edit.name')}
              <small>{t('bank.packs.edit.folderHint', { folder: pack.folder })}</small>
            </span>
            <input
              className="inp"
              autoFocus
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="fld">
            <span className="fld-l">{t('bank.packs.edit.note')}</span>
            <input className="inp" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <PurposeFields ids={ids} onChange={setIds} />
          {errors.length > 0 && (
            <div className="bad">
              {errors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
          <div className="row-btns">
            <span />
            <button className="btn primary" disabled={!name.trim() || busy} onClick={submit}>
              {busy ? t('bank.packs.dialog.exporting') : t('bank.packs.edit.save')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

// Состав подборки: записи с кнопкой «убрать» (остаются в работе, но без подборки).
function PackEntries({
  packId,
  onOpenEntry
}: {
  packId: string
  onOpenEntry: (id: string) => void
}): React.JSX.Element {
  const [list, setList] = useState<BankEntry[] | null>(null)
  useEffect(() => {
    const load = (): void => {
      window.api.bank.list({ scope: ORG, status: 'work', pack: packId }).then(setList)
    }
    load()
    return window.api.bank.onUpdate(load)
  }, [packId])
  if (!list) return <></>
  return (
    <div className="pents">
      {list.map((e) => (
        <figure key={e.id}>
          <img
            src={`rb-asset://${e.assetId}`}
            alt={e.title ?? e.fileName}
            loading="lazy"
            onClick={() => onOpenEntry(e.id)}
          />
          <figcaption className="mono" title={e.fileName}>
            {e.title ?? e.fileName}
          </figcaption>
          <button
            className="lnk"
            title={t('bank.packs.entries.removeTitle')}
            onClick={() => act('packs', 'remove entry', () => window.api.packs.removeEntry(e.id))}
          >
            {t('bank.packs.entries.remove')}
          </button>
        </figure>
      ))}
    </div>
  )
}

function PackCard({
  pack,
  purposes,
  onEdit,
  onOpenEntry
}: {
  pack: WorkPack
  purposes: Map<string, Purpose>
  onEdit: (p: WorkPack) => void
  onOpenEntry: (id: string) => void
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const open = async (): Promise<void> => {
    setError(null)
    const res = await act('packs', 'open', () => window.api.packs.open(pack.id))
    if (res && !res.ok) setError(res.error)
  }
  const remove = (): void => {
    if (!window.confirm(t('bank.packs.card.removeConfirm', { name: pack.name }))) return
    act('packs', 'remove', () => window.api.packs.remove(pack.id), { id: pack.id })
  }

  return (
    <article className="packcard">
      <div
        className={`pcover n${Math.min(pack.covers.length, 4)}`}
        title={t('bank.packs.card.contents')}
        onClick={() => setExpanded(!expanded)}
      >
        {pack.covers.map((id) => (
          <img key={id} src={`rb-asset://${id}`} alt="" loading="lazy" />
        ))}
        {!pack.covers.length && <span className="mono muted">{t('bank.packs.card.empty')}</span>}
      </div>
      <div className="pbody">
        <div className="pname">
          <b>{pack.name}</b>
          <span className="mono muted">
            {pack.projectColor && <i className="dot" style={{ background: pack.projectColor }} />}
            {pack.projectName ? `${pack.projectName} · ` : ''}
            {t('bank.packs.card.count', { count: pack.count })}
          </span>
        </div>
        {pack.note && <p className="pnote">{pack.note}</p>}
        <PurposeChips ids={pack.purposeIds} purposes={purposes} max={5} />
        <span className="mono pdir" title={pack.dir}>
          {pack.dir}
        </span>
        {error && <span className="bad">{error}</span>}
        <div className="pacts">
          <button className="btn sm primary" onClick={open}>
            {t('bank.packs.card.openDir')}
          </button>
          <button className="btn sm" onClick={() => setExpanded(!expanded)}>
            {expanded ? t('bank.packs.card.collapse') : t('bank.packs.card.expand')}
          </button>
          <button className="btn sm" onClick={() => onEdit(pack)}>
            {t('bank.packs.card.edit')}
          </button>
          <button className="btn sm" onClick={remove}>
            {t('bank.packs.card.remove')}
          </button>
        </div>
      </div>
      {expanded && <PackEntries packId={pack.id} onOpenEntry={onOpenEntry} />}
    </article>
  )
}

// Подборки уровня над лентой «В работе».
export function PacksSection({
  packs,
  purposes,
  onOpenEntry
}: {
  packs: WorkPack[] | null
  purposes: Map<string, Purpose>
  onOpenEntry: (id: string) => void
}): React.JSX.Element | null {
  const [edit, setEdit] = useState<WorkPack | null>(null)
  const close = useCallback(() => setEdit(null), [])
  if (!packs?.length) return null
  return (
    <div className="packs">
      <div className="packs-h mono">{t('bank.packs.section', { count: packs.length })}</div>
      <div className="pgrid">
        {packs.map((p) => (
          <PackCard
            key={p.id}
            pack={p}
            purposes={purposes}
            onEdit={setEdit}
            onOpenEntry={onOpenEntry}
          />
        ))}
      </div>
      {edit && <PackEditDialog key={edit.id} pack={edit} onClose={close} />}
    </div>
  )
}
