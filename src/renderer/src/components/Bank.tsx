import { useCallback, useEffect, useMemo, useState } from 'react'
import { modelShort } from '../../../shared/naming'
import type { Purpose } from '../../../shared/purposes'
import type {
  AppSettings,
  BankEntry,
  BankPatch,
  BankStatus,
  ChatModel,
  Project
} from '../../../shared/types'
import { t } from '../i18n'
import { saveDraft } from '../lib/draft'
import { shortTime } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { scopeOf, type View } from '../lib/nav'
import { byId, usePurposes } from '../lib/purposes'
import { WorkDialog } from './Actions'
import { PinDialog } from './Assets'
import { usePacks } from '../lib/packs'
import { PacksSection } from './Packs'
import { PlacementsEditor, PurposeChips, PurposePicker, ZoneOverlay } from './Purposes'
import { RuleDialog } from './Rules'
import { Badges, Empty, Overlay, Seg } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

const analysisLabel = (a: BankEntry['analysis']): string =>
  a === 'done' ? '' : t(`bank.analysis.${a}`)

// Список из строки «a, b, c» и обратно — для тегов и ключевых слов.
const splitList = (s: string): string[] =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean)

function useBankList(
  view: Level,
  q: {
    text: string
    status: BankStatus | null
    purposeId: string | null
    model: string | null
    // 'none' — только записи без подборки
    pack: string | null
  }
): BankEntry[] | null {
  const [list, setList] = useState<BankEntry[] | null>(null)
  const { level, id } = scopeOf(view)
  const { text, status, purposeId, model, pack } = q
  const load = useCallback(() => {
    window.api.bank
      .list({ scope: { level, id }, text, status, purposeId, model, pack })
      .then(setList)
  }, [level, id, text, status, purposeId, model, pack])
  useEffect(() => {
    // ввод в поиск: не чаще раза в 200 мс
    const t = setTimeout(load, text ? 200 : 0)
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.api.bank.onUpdate(() => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          load()
        }, 200)
    })
    return () => {
      clearTimeout(t)
      off()
      if (timer) clearTimeout(timer)
    }
  }, [load, text])
  return list
}

function EntryCard({
  e,
  purposes,
  mode,
  showWhere,
  onOpen
}: {
  e: BankEntry
  purposes: Map<string, Purpose>
  mode: 'bank' | 'work'
  showWhere: boolean
  onOpen: () => void
}): React.JSX.Element {
  const missing = e.exports.filter((x) => !x.exists).length
  return (
    <article className={`bcard${e.status === 'work' ? ' work' : ''}`} onClick={onOpen}>
      <div className="bthumb" style={{ aspectRatio: `${e.width} / ${e.height}` }}>
        <img src={`rb-asset://${e.assetId}`} alt={e.title ?? e.fileName} loading="lazy" />
        <div className="btags-top">
          {e.status === 'work' && mode === 'bank' && (
            <i className="st work">{t('bank.card.work')}</i>
          )}
          {e.analysis !== 'done' && (
            <i className={`st ${e.analysis}`} title={e.analysisError ?? undefined}>
              {analysisLabel(e.analysis)}
            </i>
          )}
        </div>
      </div>
      <div className="bbody">
        <b className={e.title ? '' : 'muted'}>{e.title ?? e.fileName}</b>
        {showWhere && (
          <span className="mono bwhere">
            {e.projectColor && <i className="dot" style={{ background: e.projectColor }} />}
            {e.projectName} / {e.boardName}
            {e.versionNumber !== null && ` · v${e.versionNumber}`}
          </span>
        )}
        <PurposeChips ids={e.purposeIds} purposes={purposes} max={3} />
        {e.tags.length > 0 && (
          <span className="btags mono">
            {e.tags.slice(0, 5).map((tag) => (
              <i key={tag}>#{tag}</i>
            ))}
          </span>
        )}
        {mode === 'work' && (
          <span className={`mono bfiles${missing ? ' bad' : ''}`}>
            {t('bank.card.files', { count: e.exports.length })}
            {missing > 0 && t('bank.card.missing', { missing })}
          </span>
        )}
      </div>
    </article>
  )
}

// Банк уровня (mode bank) или креативы в работе (mode work): поиск, фильтры, карточки.
export function BankView({
  view,
  mode,
  tree,
  onNavigate,
  onTreeChanged
}: {
  view: Level
  mode: 'bank' | 'work'
  tree: Project[]
  onNavigate: (v: View) => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const purposeList = usePurposes()
  const purposes = useMemo(() => byId(purposeList), [purposeList])
  const [text, setText] = useState('')
  const [status, setStatus] = useState<BankStatus | 'all'>('all')
  const [purposeId, setPurposeId] = useState<string | null>(null)
  const [model, setModel] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const close = useCallback(() => setOpen(null), [])
  const [editor, setEditor] = useState(false)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [chatModels, setChatModels] = useState<ChatModel[]>([])

  const filtered = !!text || status !== 'all' || !!purposeId || !!model
  const packs = usePacks(scopeOf(view))
  // без фильтров «В работе» — подборки сверху и записи без подборки; с фильтром — всё подряд
  const grouped = mode === 'work' && !filtered

  const list = useBankList(view, {
    text,
    status: mode === 'work' ? 'work' : status === 'all' ? null : status,
    purposeId,
    model,
    pack: grouped ? 'none' : null
  })

  useEffect(() => {
    window.api.settings.get().then(setSettings)
    if (mode === 'bank')
      window.api.chat.models().then((r) => {
        if (r.ok) setChatModels(r.value)
      })
  }, [mode])

  const entries = list ?? []
  // модели — из того, что есть в выдаче, плюс выбранная
  const models = [...new Set([...entries.map((e) => e.params.model), ...(model ? [model] : [])])]
  const placements = purposeList.filter((p) => p.axis === 'placement')
  const goals = purposeList.filter((p) => p.axis === 'goal')

  const chooseDir = async (): Promise<void> => {
    const s = await act('settings', 'choose export dir', () =>
      window.api.settings.chooseExportDir()
    )
    if (s) setSettings(s)
  }
  const setMeta = async (m: string): Promise<void> => {
    const s = await act('settings', 'meta model', () => window.api.settings.setMetaModel(m))
    if (s) setSettings(s)
  }

  return (
    <section className="canvas bank">
      <div className="canvas-h">
        <span className="mono">
          {mode === 'work' ? t('bank.list.titleWork') : t('bank.list.titleBank')}
        </span>
        <input
          className="bsearch"
          value={text}
          placeholder={t('bank.list.search')}
          onChange={(e) => setText(e.target.value)}
        />
        {mode === 'bank' && (
          <Seg
            options={[
              { value: 'all' as const, label: t('bank.list.status.all') },
              { value: 'bank' as const, label: t('bank.list.status.bank') },
              { value: 'work' as const, label: t('bank.list.status.work') }
            ]}
            value={status}
            onChange={setStatus}
          />
        )}
        <select
          className="bsel mono"
          value={purposeId ?? ''}
          onChange={(e) => setPurposeId(e.target.value || null)}
        >
          <option value="">{t('bank.list.purposeAny')}</option>
          <optgroup label={t('bank.list.placements')}>
            {placements.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </optgroup>
          <optgroup label={t('bank.list.goals')}>
            {goals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </optgroup>
        </select>
        {models.length > 1 || model ? (
          <select
            className="bsel mono"
            value={model ?? ''}
            onChange={(e) => setModel(e.target.value || null)}
          >
            <option value="">{t('bank.list.modelAny')}</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {modelShort(m)}
              </option>
            ))}
          </select>
        ) : null}
        {filtered && (
          <button
            className="lnk mono"
            onClick={() => {
              setText('')
              setStatus('all')
              setPurposeId(null)
              setModel(null)
            }}
          >
            {t('bank.list.reset')}
          </button>
        )}
        <span className="mono">
          {!list
            ? '…'
            : grouped && packs?.length
              ? t('bank.list.noPackCount', { count: entries.length })
              : entries.length}
        </span>
        <span className="sp" />
        {mode === 'work' && settings && (
          <span className="mono bdir">
            <span className="bdir-p" title={settings.exportDir}>
              {t('bank.list.dir', { dir: settings.exportDir })}
            </span>
            <button className="lnk" onClick={() => window.api.settings.openExportDir()}>
              {t('bank.list.openDir')}
            </button>
            <button className="lnk" onClick={chooseDir}>
              {t('bank.list.changeDir')}
            </button>
          </span>
        )}
        {mode === 'bank' && settings && (
          <label className="mono bmeta" title={t('bank.list.metaTitle')}>
            {t('bank.list.meta')}
            <select
              className="bsel mono"
              value={settings.metaModel}
              onChange={(e) => setMeta(e.target.value)}
            >
              {!chatModels.some((m) => m.id === settings.metaModel) && (
                <option value={settings.metaModel}>{modelShort(settings.metaModel)}</option>
              )}
              {chatModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.promptPerM !== null ? ` · $${m.promptPerM}/$${m.completionPerM}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn sm" onClick={() => setEditor(true)}>
          {t('bank.list.placementsBtn')}
        </button>
      </div>
      <div className="canvas-b">
        {grouped && (
          <PacksSection
            packs={packs}
            purposes={purposes}
            onOpenEntry={(id) => {
              uiLog('debug', 'bank', 'open', { id })
              setOpen(id)
            }}
          />
        )}
        {list && !entries.length && !(grouped && packs?.length) && (
          <Empty
            dark
            index={mode === 'work' ? t('bank.empty.indexWork') : t('bank.empty.indexBank')}
            title={
              filtered
                ? t('bank.empty.notFound')
                : mode === 'work'
                  ? t('bank.empty.work')
                  : t('bank.empty.bank')
            }
            text={
              filtered
                ? t('bank.empty.searchText')
                : mode === 'work'
                  ? t('bank.empty.workText')
                  : t('bank.empty.bankText')
            }
          />
        )}
        {grouped && packs && packs.length > 0 && entries.length > 0 && (
          <div className="packs-h mono">
            {t('bank.list.noPackHeader', { count: entries.length })}
          </div>
        )}
        <div className="bgrid">
          {entries.map((e) => (
            <EntryCard
              key={e.id}
              e={e}
              purposes={purposes}
              mode={mode}
              showWhere={view.kind !== 'board'}
              onOpen={() => {
                uiLog('debug', 'bank', 'open', { id: e.id })
                setOpen(e.id)
              }}
            />
          ))}
        </div>
      </div>
      {open && (
        <BankDetail
          id={open}
          view={view}
          tree={tree}
          purposes={purposes}
          onClose={close}
          onNavigate={onNavigate}
          onTreeChanged={onTreeChanged}
        />
      )}
      {editor && <PlacementsEditor onClose={() => setEditor(false)} />}
    </section>
  )
}

function Field({
  label,
  value,
  rows = 1,
  placeholder,
  onSave
}: {
  label: string
  value: string
  rows?: number
  placeholder?: string
  onSave: (v: string) => void
}): React.JSX.Element {
  // новое значение из базы приходит новым key: поле монтируется заново
  const [v, setV] = useState(value)
  const commit = (): void => {
    if (v !== value) onSave(v)
  }
  return (
    <label className="fld">
      <span className="fld-l">{label}</span>
      {rows > 1 ? (
        <textarea
          className="inp"
          rows={rows}
          value={v}
          placeholder={placeholder}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
        />
      ) : (
        <input
          className="inp"
          value={v}
          placeholder={placeholder}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      )}
    </label>
  )
}

// Карточка записи: картинка с зонами площадок, анализ (правится руками), назначение, файлы, промпт.
function BankDetail({
  id,
  view,
  tree,
  purposes,
  onClose,
  onNavigate,
  onTreeChanged
}: {
  id: string
  view: Level
  tree: Project[]
  purposes: Map<string, Purpose>
  onClose: () => void
  onNavigate: (v: View) => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const [e, setE] = useState<BankEntry | null>(null)
  const [zones, setZones] = useState<string | null>(null)
  const [work, setWork] = useState(false)
  const [pin, setPin] = useState(false)
  const [rule, setRule] = useState(false)
  const dialogOpen = work || pin || rule
  const closePin = useCallback(() => setPin(false), [])
  const closeRule = useCallback(() => setRule(false), [])
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const load = (): void => {
      window.api.bank.get(id).then((x) => (x ? setE(x) : onClose()))
    }
    load()
    return window.api.bank.onUpdate(load)
  }, [id, onClose])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape' || dialogOpen) return
      // первый Esc уводит из поля и сохраняет правку (onBlur), второй закрывает
      const el = document.activeElement as HTMLElement | null
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) el.blur()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, dialogOpen])

  if (!e) return <></>

  const update = async (patch: BankPatch): Promise<void> => {
    const next = await act('bank', 'update', () => window.api.bank.update(e.id, patch), {
      fields: Object.keys(patch)
    })
    if (next) setE(next)
  }
  const placements = e.purposeIds.filter((pid) => purposes.get(pid)?.axis === 'placement')
  const goals = e.purposeIds.filter((pid) => purposes.get(pid)?.axis === 'goal')
  const zonePurpose = zones ? purposes.get(zones) : undefined
  const projectId =
    e.projectId ?? (view.kind !== 'org' ? view.projectId : null) ?? tree[0]?.id ?? null

  const startBoard = async (): Promise<void> => {
    if (!projectId) return
    const board = await act('bank', 'start board', () =>
      window.api.bank.startBoard(e.id, projectId)
    )
    if (!board) return
    // панель генерации новой доски сразу с промптом, параметрами и референсами записи
    saveDraft(board.id, {
      versionId: null,
      prompt: e.prompt,
      params: e.params,
      n: 1,
      refs: e.genRefs
    })
    await onTreeChanged()
    onNavigate({ kind: 'board', projectId, boardId: board.id })
  }
  const remove = async (): Promise<void> => {
    const title = e.title ?? e.fileName
    const ask = e.exports.length
      ? t('bank.detail.removeConfirmFiles', { title })
      : t('bank.detail.removeConfirm', { title })
    if (!window.confirm(ask)) return
    await act('bank', 'remove', () => window.api.bank.remove(e.id))
    onClose()
  }
  const copy = (): void => {
    navigator.clipboard.writeText(e.prompt)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Overlay className="viewer bdetail" onClose={onClose}>
      <div className="viewer-bar" onClick={(ev) => ev.stopPropagation()}>
        <Badges run={{ ...e.params, width: e.width, height: e.height }} />
        <span className="mono">{e.fileName}</span>
        <span className="sp" />
        <button className="btn sm primary" onClick={() => setWork(true)}>
          {e.status === 'work' ? t('bank.detail.placementsFiles') : t('bank.detail.toWork')}
        </button>
        {e.status === 'work' && (
          <button
            className="btn sm"
            title={t('bank.detail.unworkTitle')}
            onClick={() => act('bank', 'unwork', () => window.api.bank.unwork(e.id))}
          >
            {t('bank.detail.unwork')}
          </button>
        )}
        <button
          className="btn sm"
          title={projectId ? t('bank.detail.startTitle') : t('bank.detail.noProject')}
          disabled={!projectId}
          onClick={startBoard}
        >
          {t('bank.detail.start')}
        </button>
        <button className="btn sm" title={t('bank.detail.pinTitle')} onClick={() => setPin(true)}>
          {t('bank.detail.pin')}
        </button>
        <button className="btn sm" title={t('bank.detail.ruleTitle')} onClick={() => setRule(true)}>
          {t('bank.detail.rule')}
        </button>
        {e.boardId && e.projectId && (
          <button
            className="btn sm"
            onClick={() => {
              onClose()
              onNavigate({ kind: 'board', projectId: e.projectId!, boardId: e.boardId! })
            }}
          >
            {t('bank.detail.toBoard')}
          </button>
        )}
        <button className="btn sm" onClick={remove}>
          {t('bank.detail.remove')}
        </button>
        <button className="btn sm" onClick={onClose}>
          Esc
        </button>
      </div>
      <div className="bd" onClick={(ev) => ev.stopPropagation()}>
        <div className="bd-img">
          <div className="frame">
            <img src={`rb-asset://${e.assetId}`} alt={e.title ?? ''} />
            {zonePurpose && (
              <ZoneOverlay
                purpose={zonePurpose}
                width={e.width}
                height={e.height}
                offset={e.crops[zonePurpose.id] ?? 0.5}
                label
              />
            )}
          </div>
          {placements.length > 0 && (
            <div className="bd-zones mono">
              {t('bank.detail.zones')}
              {placements.map((pid) => (
                <button
                  key={pid}
                  className={`fchip${zones === pid ? ' on' : ''}`}
                  onClick={() => setZones(zones === pid ? null : pid)}
                >
                  {purposes.get(pid)?.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <aside className="bd-side">
          <div className="bd-meta mono">
            {e.projectColor && <i className="dot" style={{ background: e.projectColor }} />}
            {e.projectName} / {e.boardName}
            {e.versionNumber !== null && ` · v${e.versionNumber}`} · {shortTime(e.createdAt)}
            {e.status === 'work' && e.takenToWorkAt && (
              <> · {t('bank.detail.workSince', { time: shortTime(e.takenToWorkAt) })}</>
            )}
          </div>
          {e.analysis !== 'done' && (
            <div className={`bd-an mono ${e.analysis}`}>
              {e.analysis === 'failed'
                ? t('bank.analysis.failedWith', { error: e.analysisError ?? '' })
                : analysisLabel(e.analysis)}
              {e.analysis === 'failed' && (
                <button
                  className="lnk"
                  onClick={() => act('bank', 'reanalyze', () => window.api.bank.reanalyze(e.id))}
                >
                  {t('bank.analysis.retry')}
                </button>
              )}
            </div>
          )}
          <Field
            key={`t|${e.title}`}
            label={t('bank.detail.title')}
            value={e.title ?? ''}
            placeholder={e.fileName}
            onSave={(v) => update({ title: v })}
          />
          <Field
            key={`d|${e.description}`}
            label={t('bank.detail.description')}
            rows={3}
            value={e.description ?? ''}
            onSave={(v) => update({ description: v })}
          />
          <Field
            key={`g|${e.tags.join()}`}
            label={t('bank.detail.tags')}
            value={e.tags.join(', ')}
            placeholder={t('bank.detail.commaSeparated')}
            onSave={(v) => update({ tags: splitList(v) })}
          />
          <Field
            key={`k|${e.keywords.join()}`}
            label={t('bank.detail.keywords')}
            value={e.keywords.join(', ')}
            placeholder={t('bank.detail.commaSeparated')}
            onSave={(v) => update({ keywords: splitList(v) })}
          />
          <Field
            key={`j|${e.journey}`}
            label={t('bank.detail.journey')}
            rows={5}
            value={e.journey ?? ''}
            placeholder={t('bank.detail.journeyPlaceholder')}
            onSave={(v) => update({ journey: v })}
          />
          {e.analysis === 'done' && (
            <button
              className="lnk mono bd-re"
              title={t('bank.detail.reanalyzeTitle')}
              onClick={() => act('bank', 'reanalyze', () => window.api.bank.reanalyze(e.id))}
            >
              {t('bank.detail.reanalyze')}
            </button>
          )}
          <div className="fld">
            <span className="fld-l">{t('bank.detail.placements')}</span>
            <PurposePicker
              axis="placement"
              value={placements}
              onChange={(p) => update({ purposeIds: [...goals, ...p] })}
            />
          </div>
          <div className="fld">
            <span className="fld-l">{t('bank.detail.goals')}</span>
            <PurposePicker
              axis="goal"
              value={goals}
              onChange={(g) => update({ purposeIds: [...g, ...placements] })}
            />
          </div>
          {e.exports.length > 0 && (
            <div className="fld">
              <span className="fld-l">{t('bank.detail.files')}</span>
              <ul className="bfl">
                {e.exports.map((x) => (
                  <li key={x.purposeId} className={x.exists ? '' : 'gone'}>
                    <span className="mono">
                      {purposes.get(x.purposeId)?.label ?? x.purposeId} · {x.w}×{x.h}
                    </span>
                    <span className="mono path" title={x.path}>
                      {x.exists ? x.path : t('bank.detail.missingFile', { path: x.path })}
                    </span>
                    {x.exists && (
                      <button className="lnk mono" onClick={() => window.api.bank.showFile(x.path)}>
                        {t('bank.detail.show')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="fld">
            <span className="fld-l">
              {t('bank.detail.prompt')}
              <small>
                <button className="lnk" onClick={copy}>
                  {copied ? t('bank.detail.copied') : t('bank.detail.copy')}
                </button>
              </small>
            </span>
            <pre className="bd-prompt">{e.prompt}</pre>
          </div>
          {(e.genRefs.length > 0 || e.chatRefs.length > 0) && (
            <div className="fld">
              <span className="fld-l">{t('bank.detail.refs')}</span>
              <div className="bd-refs">
                {e.genRefs.map((r, i) => (
                  <figure key={`g${i}`} title={r.role || undefined}>
                    <img src={`rb-asset://${r.assetId}`} alt="" />
                    <figcaption className="mono">
                      {t('bank.detail.genRef', { n: i + 1 })}
                      {r.role && <em>{r.role}</em>}
                    </figcaption>
                  </figure>
                ))}
                {e.chatRefs.map((r, i) => (
                  <figure key={`c${i}`} title={r.label ?? undefined}>
                    <img src={`rb-asset://${r.assetId}`} alt="" />
                    <figcaption className="mono">
                      {t('bank.detail.chatRef')}
                      {r.label && <em>{r.label}</em>}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
      {work && (
        <WorkDialog
          source={{ kind: 'entry', e }}
          defaults={[]}
          onClose={() => setWork(false)}
          onDone={(res) => setE(res.entry)}
        />
      )}
      {pin && (
        <PinDialog
          assetId={e.assetId}
          label={e.title ?? ''}
          info={{
            boardId: e.boardId,
            boardName: e.boardName,
            projectId: e.projectId,
            projectName: e.projectName
          }}
          onClose={closePin}
        />
      )}
      {rule && (
        <RuleDialog
          source={{ entryId: e.id, title: e.title ?? e.fileName }}
          info={{
            boardId: e.boardId,
            boardName: e.boardName,
            projectId: e.projectId,
            projectName: e.projectName
          }}
          onClose={closeRule}
        />
      )}
    </Overlay>
  )
}
