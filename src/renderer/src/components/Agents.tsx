import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { enumValues, fitParams, ratio } from '../../../shared/gen'
import { modelShort } from '../../../shared/naming'
import type {
  Agent,
  AgentFeedback,
  AgentMode,
  AgentRunInput,
  CostEstimate,
  AgentRef,
  AgentRun,
  ChatModel,
  Estimate,
  GenParams,
  ImageModel,
  Preset,
  Project,
  Verdict
} from '../../../shared/types'
import { t } from '../i18n'
import { DEFAULT_PARAMS, FAVORITE_MODELS, usableModels } from '../lib/draft'
import { useDialogKeys } from '../lib/dialog'
import { clock, money, shortTime } from '../lib/format'
import { act, uiLog } from '../lib/log'
import type { View } from '../lib/nav'
import { byId, usePurposes } from '../lib/purposes'
import { FeedbackDialog } from './AgentFeedback'
import { EstimateChip } from './Chat'
import { Feed } from './Feed'
import { PurposeChips, PurposePicker } from './Purposes'
import { Empty, Field, Overlay, Seg } from './ui'

// Примерная стоимость сборки промптов LLM: пересчёт через 500 мс после правки формы.
function useComposeEstimate(input: AgentRunInput | null, llm: string): CostEstimate | null {
  const [value, setValue] = useState<CostEstimate | null>(null)
  const key = input ? JSON.stringify([input, llm]) : ''
  useEffect(() => {
    if (!key) return
    const [req] = JSON.parse(key) as [AgentRunInput, string]
    let alive = true
    const timer = setTimeout(() => {
      window.api.agents.estimate(req).then((res) => {
        if (!alive) return
        if (!res.ok) uiLog('debug', 'agents', 'no estimate', { reason: res.error })
        setValue(res.ok ? res.value : null)
      })
    }, 500)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [key])
  return key ? value : null
}

// Подтверждение перед дорогим запуском, как на доске.
const CONFIRM_FROM_USD = 1
const VARIANTS = [1, 2, 3, 4, 5, 6]
const COUNTS = [1, 2, 3, 4]

const MODES: { value: AgentMode; label: string; hint: string }[] = [
  { value: 'mix', label: t('agents.modes.mix.label'), hint: t('agents.modes.mix.hint') },
  { value: 'style', label: t('agents.modes.style.label'), hint: t('agents.modes.style.hint') },
  { value: 'auto', label: t('agents.modes.auto.label'), hint: t('agents.modes.auto.hint') }
]

type CanvasTab = 'feed' | 'refs' | 'feedback' | 'playbook'
const TAB_KEY = 'rb.agent.tab'
const readTab = (): CanvasTab => {
  try {
    const v = localStorage.getItem(TAB_KEY)
    return v === 'refs' || v === 'feedback' || v === 'playbook' ? v : 'feed'
  } catch {
    return 'feed'
  }
}

// Что и чем запускаем. Живёт в localStorage по агенту: задача и режим переживают перезапуск.
interface RunForm {
  task: string
  mode: AgentMode
  refIds: string[]
  variants: number
  n: number
  params: GenParams
  // кадр ещё не выбирали руками: берётся из первой площадки агента
  aspectAuto: boolean
  withImages: boolean
  // доска, либо new:<id проекта> — новая доска в проекте, либо new: — новый проект
  target: string
}

const formKey = (agentId: string): string => `rb.agent.form.${agentId}`

function loadForm(agent: Agent): RunForm {
  const base: RunForm = {
    task: '',
    mode: 'mix',
    refIds: [],
    variants: 3,
    n: 1,
    params: DEFAULT_PARAMS,
    aspectAuto: true,
    withImages: false,
    target: agent.boardId ?? ''
  }
  try {
    const saved = JSON.parse(localStorage.getItem(formKey(agent.id)) ?? 'null') as RunForm | null
    if (saved?.params?.model) return { ...base, ...saved }
    // у нового агента — модель и уровень последней генерации на досках
    const last = JSON.parse(localStorage.getItem('rb.gen.last') ?? 'null') as {
      params: GenParams
    } | null
    if (last?.params?.model) return { ...base, params: last.params }
  } catch {
    // нет сохранённого
  }
  return base
}

// Данные агента: перечитываются по событию agents:update, не чаще раза в 200 мс
// (разбор референсов и сборка промптов шлют события пачками).
function useAgentData<T>(load: () => Promise<T>): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const run = (): void => {
      load().then((x) => {
        if (alive) setData(x)
      })
    }
    run()
    const off = window.api.agents.onUpdate(() => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          run()
        }, 200)
    })
    return () => {
      alive = false
      off()
      if (timer) clearTimeout(timer)
    }
  }, [load])
  return data
}

async function uploadImages(files: Iterable<File>): Promise<string[]> {
  const ids: string[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const bytes = new Uint8Array(await f.arrayBuffer())
    const res = await act('agents', 'ref upload', () => window.api.assets.upload(bytes, 'upload'), {
      name: f.name,
      bytes: bytes.byteLength
    })
    if (res && !res.ok) window.alert(res.error)
    if (res?.ok) ids.push(res.value.id)
  }
  return ids
}

const typing = (e: Event): boolean => {
  const el = e.target as HTMLElement | null
  return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
}

// ---- профиль агента ----

function ProfileDialog({
  agent,
  onClose,
  onRemoved
}: {
  agent: Agent
  onClose: () => void
  onRemoved: () => void
}): React.JSX.Element {
  const purposes = usePurposes()
  const [name, setName] = useState(agent.name)
  const [brief, setBrief] = useState(agent.brief)
  const [ids, setIds] = useState(agent.purposeIds)
  const [busy, setBusy] = useState(false)
  const axis = byId(purposes)
  const goals = ids.filter((id) => axis.get(id)?.axis === 'goal')
  const places = ids.filter((id) => axis.get(id)?.axis === 'placement')

  const save = useCallback(async (): Promise<void> => {
    if (!name.trim() || busy) return
    setBusy(true)
    const ok = await act('agents', 'update', () =>
      window.api.agents.update(agent.id, { name, brief, purposeIds: ids })
    )
    setBusy(false)
    if (ok) onClose()
  }, [agent.id, name, brief, ids, busy, onClose])

  const remove = async (): Promise<void> => {
    const msg = t('agents.profile.removeConfirm', {
      name: agent.name,
      refs: agent.refs,
      ratings: agent.good + agent.bad
    })
    if (!window.confirm(msg)) return
    await act('agents', 'remove', () => window.api.agents.remove(agent.id), { id: agent.id })
    onRemoved()
  }

  useDialogKeys(onClose, save)

  return (
    <Overlay onClose={onClose}>
      <div className="modal rule" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('agents.profile.idx')}</span>
          <b>{t('agents.profile.title')}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          <label className="fld">
            <span className="fld-l">{t('agents.profile.name')}</span>
            <input
              className="inp"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="fld">
            <span className="fld-l">
              {t('agents.profile.brief')}
              <small>{t('agents.profile.briefHint')}</small>
            </span>
            <textarea
              className="inp"
              rows={6}
              value={brief}
              maxLength={4000}
              placeholder={t('agents.profile.briefPlaceholder')}
              onChange={(e) => setBrief(e.target.value)}
            />
          </label>
          <div className="fld">
            <span className="fld-l">
              {t('agents.profile.purpose')}
              <small>{t('agents.profile.purposeHint')}</small>
            </span>
            <PurposePicker
              axis="placement"
              value={places}
              onChange={(p) => setIds([...goals, ...p])}
            />
            <PurposePicker axis="goal" value={goals} onChange={(g) => setIds([...g, ...places])} />
          </div>
          <div className="row-btns">
            <button className="lnk mono" onClick={remove}>
              {t('agents.profile.remove')}
            </button>
            <button className="btn primary" disabled={!name.trim() || busy} onClick={save}>
              {t('agents.save')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

// ---- панель запуска ----

function RunItem({ run, now }: { run: AgentRun; now: number }): React.JSX.Element {
  const mode = MODES.find((m) => m.value === run.mode)?.label ?? run.mode
  return (
    <li className={`arun ${run.status}`}>
      <div className="arun-h mono">
        {run.status === 'composing' && <i className="pulse" />}
        <b>
          {run.status === 'composing'
            ? t('agents.run.composing', { time: clock(now - run.createdAt) })
            : run.status === 'failed'
              ? t('agents.run.failed')
              : t('agents.run.concepts', { count: run.versions.length })}
        </b>
        <span>
          {mode} · {shortTime(run.createdAt)}
          {run.costUsd !== null && ` · ${money(run.costUsd)}`}
        </span>
        <span className="sp" />
        {run.status === 'failed' && (
          <>
            <button
              className="lnk"
              title={t('agents.run.retryTitle')}
              onClick={async () => {
                const res = await act('agents', 'retry run', () =>
                  window.api.agents.retryRun(run.id)
                )
                if (res && !res.ok) window.alert(res.error)
              }}
            >
              {t('agents.run.retry')}
            </button>
            <button
              className="lnk"
              title={t('agents.run.removeTitle')}
              onClick={() => act('agents', 'remove run', () => window.api.agents.removeRun(run.id))}
            >
              ×
            </button>
          </>
        )}
      </div>
      {run.task && <div className="arun-t">{run.task}</div>}
      {run.error && <div className="bad">{run.error}</div>}
      {run.versions.length > 0 && (
        <ul className="arun-v">
          {run.versions.map((v) => (
            <li key={v.id} title={v.idea ?? undefined}>
              <i className="mono">v{v.number}</i> {v.title ?? t('agents.untitled')}
              {v.idea && <small>{v.idea}</small>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function RunPanel({
  agent,
  refs,
  runs,
  tree,
  onProfile,
  onStarted,
  onTreeChanged
}: {
  agent: Agent
  refs: AgentRef[]
  runs: AgentRun[]
  tree: Project[]
  onProfile: () => void
  onStarted: () => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const [form, setForm] = useState(() => loadForm(agent))
  const [models, setModels] = useState<ImageModel[] | null>(null)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [presets, setPresets] = useState<Preset[]>([])
  const [chatModels, setChatModels] = useState<ChatModel[]>([])
  const [llm, setLlm] = useState('')
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  const purposes = byId(usePurposes())
  const list = usableModels(models ?? [])
  const model = list.find((m) => m.id === form.params.model)
  const aspects = model ? enumValues(model, 'aspect_ratio') : []
  // кадр первой площадки из назначения агента
  const suggested = agent.purposeIds
    .map((id) => purposes.get(id))
    .find((p) => p?.axis === 'placement' && p.genAspect)?.genAspect
  // пока кадр не выбран руками, он берётся из площадки агента
  const params: GenParams =
    form.aspectAuto && suggested && aspects.includes(suggested)
      ? { ...form.params, aspectRatio: suggested }
      : form.params

  useEffect(() => {
    window.api.models.list().then((res) => {
      if (!res.ok) return setModelsError(res.error)
      setModels(res.value)
      // сохранённые параметры могли устареть: подгоняем под модель
      setForm((f) => {
        const m = res.value.find((x) => x.id === f.params.model)
        return m ? { ...f, params: fitParams(m, f.params) } : f
      })
    })
    window.api.presets.list().then(setPresets)
    window.api.chat.models().then((res) => {
      if (res.ok) setChatModels(res.value)
    })
    window.api.settings.get().then((s) => setLlm(s.agentModel))
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(formKey(agent.id), JSON.stringify(form))
    } catch {
      // не запоминаем
    }
  }, [agent.id, form])

  useEffect(() => {
    window.api.gen
      .estimate({ model: params.model, quality: params.quality, resolution: params.resolution })
      .then(setEstimate)
  }, [params.model, params.quality, params.resolution, runs.length])

  // пока идёт сборка промптов, тикает её время
  const composing = runs.some((r) => r.status === 'composing')
  useEffect(() => {
    if (!composing) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [composing])

  const set = (p: Partial<GenParams>): void =>
    setForm((f) => ({ ...f, params: { ...f.params, ...p } }))
  const setAspect = (aspectRatio: string): void =>
    setForm((f) => ({ ...f, aspectAuto: false, params: { ...f.params, aspectRatio } }))
  const setModel = (id: string): void => {
    const m = list.find((x) => x.id === id)
    if (m) setForm((f) => ({ ...f, params: fitParams(m, { ...f.params, model: id }) }))
  }
  const applyPreset = (p: Preset): void => {
    const next = { ...params, model: p.model, quality: p.quality, resolution: p.resolution }
    const m = list.find((x) => x.id === p.model)
    setForm((f) => ({ ...f, params: m ? fitParams(m, next) : next }))
  }

  const ready = refs.filter((r) => r.analysis === 'done')
  const picked = form.refIds.filter((id) => ready.some((r) => r.id === id))
  const boards = tree.flatMap((p) => p.boards.map((b) => b.id))
  // запомненная доска могла быть удалена
  const target =
    form.target.startsWith('new:') || boards.includes(form.target)
      ? form.target
      : (boards[0] ?? 'new:')

  const qualities = model ? enumValues(model, 'quality') : []
  const resolutions = model ? enumValues(model, 'resolution') : []
  const images = form.variants * form.n
  const total = estimate && estimate.avgUsd !== null ? estimate.avgUsd * images : null
  const fav = FAVORITE_MODELS.map((id) => list.find((m) => m.id === id)).filter(
    (m): m is ImageModel => !!m
  )
  const rest = list.filter((m) => !FAVORITE_MODELS.includes(m.id))
  const problem =
    form.mode === 'style' && !picked.length
      ? t('agents.run.styleNoRefs')
      : !model
        ? t('agents.run.noModel')
        : null
  const canStart = !problem && !starting
  const llmCost = useComposeEstimate(
    model
      ? {
          agentId: agent.id,
          // новая доска ещё не создана: контекст доски в оценку не входит
          boardId: target.startsWith('new:') ? '' : target,
          task: form.task,
          mode: form.mode,
          refIds: form.mode === 'style' ? picked : [],
          variants: form.variants,
          n: form.n,
          params,
          withImages: form.withImages
        }
      : null,
    llm
  )

  // Доска запуска: существующая или новая, названная по агенту.
  const resolveBoard = async (): Promise<string | null> => {
    if (!target.startsWith('new:')) return target
    let projectId = target.slice(4)
    if (!projectId) {
      const p = await act('agents', 'create project', () =>
        window.api.tree.createProject(t('agents.run.projectName'))
      )
      if (!p) return null
      projectId = p.id
    }
    const b = await act('agents', 'create board', () =>
      window.api.tree.createBoard(projectId, agent.name)
    )
    await onTreeChanged()
    if (!b) return null
    setForm((f) => ({ ...f, target: b.id }))
    return b.id
  }

  const start = async (): Promise<void> => {
    if (!canStart) return
    if (
      total !== null &&
      total >= CONFIRM_FROM_USD &&
      !window.confirm(t('agents.run.confirm', { usd: money(total), count: images }))
    )
      return
    setStarting(true)
    setError(null)
    const boardId = await resolveBoard()
    if (!boardId) return setStarting(false)
    const res = await act(
      'agents',
      'run',
      () =>
        window.api.agents.run({
          agentId: agent.id,
          boardId,
          task: form.task,
          mode: form.mode,
          refIds: form.mode === 'style' ? picked : [],
          variants: form.variants,
          n: form.n,
          params,
          withImages: form.withImages
        }),
      { mode: form.mode, variants: form.variants, n: form.n, model: params.model }
    )
    setStarting(false)
    if (!res) return
    if (!res.ok) return setError(res.error)
    onStarted()
  }

  const changeLlm = async (id: string): Promise<void> => {
    setLlm(id)
    const s = await act('agents', 'llm', () => window.api.settings.setAgentModel(id), { id })
    if (s) setLlm(s.agentModel)
  }

  const mode = MODES.find((m) => m.value === form.mode)!

  return (
    <aside className="panel arun-panel">
      <div className="panel-h">
        <span className="idx">{t('agents.profile.idx')}</span>
        <b className="arun-name" title={agent.brief || undefined}>
          {agent.name}
        </b>
        <span className="sp" />
        <button className="icon-btn" title={t('agents.run.profileTitle')} onClick={onProfile}>
          {t('agents.run.profile')}
        </button>
      </div>
      <div className="panel-b">
        {!agent.brief && (
          <button className="ahint" onClick={onProfile}>
            {t('agents.run.briefHint')}
          </button>
        )}
        {agent.purposeIds.length > 0 && (
          <PurposeChips ids={agent.purposeIds} purposes={purposes} max={6} />
        )}
        <Field label={t('agents.run.task')} hint={t('agents.run.taskHint')}>
          <textarea
            className="inp"
            rows={4}
            value={form.task}
            maxLength={4000}
            placeholder={t('agents.run.taskPlaceholder')}
            onChange={(e) => setForm({ ...form, task: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                start()
              }
            }}
          />
        </Field>

        <Field
          label={t('agents.run.mode')}
          hint={t('agents.run.readyRefs', { count: ready.length })}
        >
          <Seg
            options={MODES.map((m) => ({ value: m.value, label: m.label, title: m.hint }))}
            value={form.mode}
            onChange={(v) => setForm({ ...form, mode: v })}
          />
          <small className="muted">{mode.hint}</small>
          {form.mode === 'style' && (
            <>
              {ready.length ? (
                <div className="astyles">
                  {ready.map((r) => {
                    const on = picked.includes(r.id)
                    return (
                      <button
                        key={r.id}
                        className={on ? 'on' : ''}
                        aria-pressed={on}
                        title={r.title ?? t('agents.reference')}
                        onClick={() =>
                          setForm({
                            ...form,
                            refIds: on ? picked.filter((id) => id !== r.id) : [...picked, r.id]
                          })
                        }
                      >
                        <img src={`rb-asset://${r.assetId}`} alt={r.title ?? ''} loading="lazy" />
                      </button>
                    )
                  })}
                </div>
              ) : (
                <small className="bad">{t('agents.run.noReadyRefs')}</small>
              )}
              <label className="acheck">
                <input
                  type="checkbox"
                  checked={form.withImages}
                  onChange={(e) => setForm({ ...form, withImages: e.target.checked })}
                />
                {t('agents.run.withImages')}
                <small title={t('agents.run.withImagesTitle')}>?</small>
              </label>
            </>
          )}
        </Field>

        <Field label={t('agents.run.variants')} hint={t('agents.run.variantsHint')}>
          <Seg
            options={VARIANTS.map((c) => ({ value: String(c) }))}
            value={String(form.variants)}
            onChange={(v) => setForm({ ...form, variants: Number(v) })}
          />
        </Field>
        <Field label={t('agents.run.images')} hint={t('agents.run.imagesHint')}>
          <Seg
            options={COUNTS.map((c) => ({ value: String(c) }))}
            value={String(form.n)}
            onChange={(v) => setForm({ ...form, n: Number(v) })}
          />
        </Field>

        <Field label={t('agents.run.target')} hint={t('agents.run.targetHint')}>
          <select
            className="model-sel wide mono"
            value={target}
            onChange={(e) => setForm({ ...form, target: e.target.value })}
          >
            {tree.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {p.boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
                <option value={`new:${p.id}`}>
                  {t('agents.run.newBoard', { board: agent.name })}
                </option>
              </optgroup>
            ))}
            {!tree.length && (
              <option value="new:">
                {t('agents.run.newProject', {
                  project: t('agents.run.projectName'),
                  board: agent.name
                })}
              </option>
            )}
          </select>
        </Field>

        <Field
          label={t('agents.run.model')}
          hint={
            presets.length > 0 && (
              <span className="presets">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    className={`preset${
                      p.model === params.model &&
                      p.quality === params.quality &&
                      p.resolution === params.resolution
                        ? ' on'
                        : ''
                    }`}
                    title={`${modelShort(p.model)} · ${p.quality ?? p.resolution ?? '—'}`}
                    onClick={() => applyPreset(p)}
                  >
                    {p.name}
                  </button>
                ))}
              </span>
            )
          }
        >
          {modelsError && <div className="bad">{modelsError}</div>}
          {models && (
            <select
              className="model-sel wide mono"
              value={params.model}
              onChange={(e) => setModel(e.target.value)}
            >
              {!model && (
                <option value={params.model}>
                  {t('agents.run.modelMissing', { model: params.model })}
                </option>
              )}
              <optgroup label={t('agents.run.modelsMain')}>
                {fav.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('agents.run.modelsAll')}>
                {rest.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
          {qualities.length > 0 && (
            <Seg
              options={qualities.map((value) => ({ value }))}
              value={params.quality ?? ''}
              onChange={(quality) => set({ quality })}
            />
          )}
          {resolutions.length > 0 && (
            <Seg
              options={resolutions.map((value) => ({ value }))}
              value={params.resolution ?? ''}
              onChange={(resolution) => set({ resolution })}
            />
          )}
        </Field>

        {aspects.length > 0 && (
          <Field
            label={t('agents.run.aspect')}
            hint={
              suggested && suggested !== params.aspectRatio && aspects.includes(suggested) ? (
                <button
                  className="lnk"
                  title={t('agents.run.aspectSuggestTitle')}
                  onClick={() => setAspect(suggested)}
                >
                  {t('agents.run.aspectSuggest', { aspect: suggested })}
                </button>
              ) : undefined
            }
          >
            <div className="ars">
              {aspects.map((a) => {
                const r = ratio(a)
                return (
                  <button
                    key={a}
                    type="button"
                    className={a === params.aspectRatio ? 'on' : ''}
                    onClick={() => setAspect(a)}
                  >
                    <i
                      style={{
                        width: r >= 1 ? 18 : Math.round(18 * r),
                        height: r >= 1 ? Math.round(18 / r) : 18
                      }}
                    />
                    {a}
                  </button>
                )
              })}
            </div>
          </Field>
        )}

        <Field label={t('agents.run.llm')} hint={t('agents.run.llmHint')}>
          <select
            className="model-sel wide mono"
            value={llm}
            onChange={(e) => changeLlm(e.target.value)}
          >
            {!chatModels.some((m) => m.id === llm) && <option value={llm}>{llm}</option>}
            {chatModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
                {m.promptPerM !== null ? ` · $${m.promptPerM}/${m.completionPerM ?? '?'}` : ''}
              </option>
            ))}
          </select>
        </Field>

        {runs.length > 0 && (
          <div className="fld">
            <span className="fld-l">{t('agents.run.runs')}</span>
            <ul className="aruns">
              {runs.slice(0, 8).map((r) => (
                <RunItem key={r.id} run={r} now={now} />
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="panel-f gen-f">
        <div className="est mono">
          {total !== null ? (
            <>
              <span>
                ≈ {money(estimate!.avgUsd)} × {images}
              </span>
              <b>{money(total)}</b>
              {llmCost ? (
                <EstimateChip e={llmCost} prefix="+ LLM" />
              ) : (
                <small title={t('agents.run.llmUnknownTitle')}>+ LLM</small>
              )}
            </>
          ) : (
            <span>
              {t('agents.run.noPrice', {
                model: modelShort(params.model),
                level: params.quality ?? params.resolution ?? '—'
              })}
            </span>
          )}
        </div>
        {(error || problem) && <div className="bad">{error ?? problem}</div>}
        <button className="btn primary big" disabled={!canStart} onClick={start}>
          {starting ? t('agents.run.starting') : t('agents.run.start', { count: images })}
        </button>
      </div>
    </aside>
  )
}

// ---- референсы ----

// Дерево разбора: блоки верхнего уровня раскрыты, вложенные — по клику.
function JsonTree({ value, depth = 0 }: { value: unknown; depth?: number }): React.JSX.Element {
  if (value === null || value === undefined || value === '')
    return <span className="jt-null">—</span>
  if (typeof value !== 'object') return <span className="jt-v">{String(value)}</span>
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((v, i) => [String(i + 1), v])
    : Object.entries(value)
  if (!entries.length) return <span className="jt-null">—</span>
  return (
    <div className="jt">
      {entries.map(([k, v]) =>
        v !== null && typeof v === 'object' ? (
          <details key={k} open={depth < 1}>
            <summary>
              {k}
              <small>{Array.isArray(v) ? v.length : Object.keys(v).length}</small>
            </summary>
            <JsonTree value={v} depth={depth + 1} />
          </details>
        ) : (
          <div key={k} className="jt-row">
            <i>{k}</i>
            <JsonTree value={v} depth={depth + 1} />
          </div>
        )
      )}
    </div>
  )
}

const ANALYSIS_LABEL: Record<AgentRef['analysis'], string> = {
  pending: t('agents.analysis.pending'),
  running: t('agents.analysis.running'),
  done: t('agents.analysis.done'),
  failed: t('agents.analysis.failed')
}

function RefDialog({ r, onClose }: { r: AgentRef; onClose: () => void }): React.JSX.Element {
  const [title, setTitle] = useState(r.title ?? '')
  const [note, setNote] = useState(r.note ?? '')
  const [raw, setRaw] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useDialogKeys(onClose)

  const patch = (p: Parameters<typeof window.api.agents.updateRef>[1]): void => {
    act('agents', 'ref update', () => window.api.agents.updateRef(r.id, p))
  }
  const saveRaw = async (): Promise<void> => {
    if (raw === null) return
    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch (e) {
      return setError(e instanceof Error ? e.message : t('agents.ref.notJson'))
    }
    if (typeof json !== 'object' || json === null || Array.isArray(json))
      return setError(t('agents.ref.needObject'))
    setError(null)
    const ok = await act('agents', 'ref breakdown', async () => {
      await window.api.agents.updateRef(r.id, { breakdown: json as Record<string, unknown> })
      return true
    })
    if (ok) setRaw(null)
  }
  const reanalyze = async (): Promise<void> => {
    // заметка уходит в разбор: сначала сохраняем её
    if (note.trim() !== (r.note ?? ''))
      await act('agents', 'ref note', () => window.api.agents.updateRef(r.id, { note }))
    await act('agents', 'ref reanalyze', () => window.api.agents.reanalyzeRef(r.id))
  }

  return (
    <Overlay onClose={onClose}>
      <div className="modal wide aref" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('agents.ref.idx')}</span>
          <b>{r.title ?? t('agents.untitledCap')}</b>
          <span className="mono muted">
            {ANALYSIS_LABEL[r.analysis]}
            {r.model ? ` · ${r.model}` : ''}
            {r.costUsd !== null ? ` · ${money(r.costUsd)}` : ''}
            {r.good || r.bad ? t('agents.ref.ratings', { good: r.good, bad: r.bad }) : ''}
          </span>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="aref-b">
          <div className="aref-img">
            <img src={`rb-asset://${r.assetId}`} alt={r.title ?? ''} />
          </div>
          <div className="aref-f">
            <label className="fld">
              <span className="fld-l">{t('agents.ref.styleName')}</span>
              <input
                className="inp"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => title.trim() !== (r.title ?? '') && patch({ title })}
              />
            </label>
            <label className="fld">
              <span className="fld-l">
                {t('agents.ref.note')}
                <small>{t('agents.ref.noteHint')}</small>
              </span>
              <textarea
                className="inp"
                rows={2}
                value={note}
                maxLength={1000}
                placeholder={t('agents.ref.notePlaceholder')}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => note.trim() !== (r.note ?? '') && patch({ note })}
              />
            </label>
            {r.summary && (
              <div className="fld">
                <span className="fld-l">{t('agents.ref.summary')}</span>
                <p className="aref-sum">{r.summary}</p>
              </div>
            )}
            {r.analysisError && <div className="bad">{r.analysisError}</div>}
            <div className="fld aref-tree">
              <span className="fld-l">
                {t('agents.ref.breakdown')}
                <small>
                  <button
                    className="lnk"
                    onClick={() =>
                      setRaw(raw === null ? JSON.stringify(r.breakdown ?? {}, null, 2) : null)
                    }
                  >
                    {raw === null ? t('agents.ref.editJson') : t('agents.ref.toTree')}
                  </button>
                </small>
              </span>
              {raw !== null ? (
                <>
                  <textarea
                    className="code"
                    spellCheck={false}
                    value={raw}
                    onChange={(e) => setRaw(e.target.value)}
                  />
                  {error && <span className="bad">{error}</span>}
                </>
              ) : r.breakdown ? (
                <JsonTree value={r.breakdown} />
              ) : (
                <p className="muted mono">
                  {r.analysis === 'failed'
                    ? t('agents.ref.noBreakdown')
                    : t('agents.ref.inProgress')}
                </p>
              )}
            </div>
            <div className="row-btns">
              <button
                className="btn sm"
                disabled={r.analysis === 'running' || r.analysis === 'pending'}
                title={t('agents.ref.reanalyzeTitle')}
                onClick={reanalyze}
              >
                {t('agents.ref.reanalyze')}
              </button>
              {raw !== null && (
                <button className="btn primary" onClick={saveRaw}>
                  {t('agents.ref.saveJson')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Overlay>
  )
}

function RefCard({ r, onOpen }: { r: AgentRef; onOpen: () => void }): React.JSX.Element {
  // новое название из базы приносит новый key
  const [title, setTitle] = useState(r.title ?? '')
  const busy = r.analysis === 'pending' || r.analysis === 'running'
  return (
    <article className={`acard aref-card ${r.analysis}${r.active ? '' : ' off'}`}>
      <div className="athumb" onClick={onOpen}>
        <img src={`rb-asset://${r.assetId}`} alt={r.title ?? ''} loading="lazy" />
        {r.analysis !== 'done' ? (
          <i className={`aorigin ${r.analysis}`} title={r.analysisError ?? undefined}>
            {busy && <span className="pulse" />}
            {ANALYSIS_LABEL[r.analysis]}
          </i>
        ) : (
          (r.good > 0 || r.bad > 0) && (
            <i className="aorigin" title={t('agents.ref.ratingsTitle')}>
              ✓{r.good} ✗{r.bad}
            </i>
          )
        )}
        <div className="acts" onClick={(e) => e.stopPropagation()}>
          <button
            className={r.active ? 'on' : ''}
            title={r.active ? t('agents.ref.activeOn') : t('agents.ref.activeOff')}
            onClick={() =>
              act('agents', 'ref active', () =>
                window.api.agents.updateRef(r.id, { active: !r.active })
              )
            }
          >
            {r.active ? '●' : '○'}
          </button>
          <button
            title={t('agents.ref.reanalyzeShort')}
            disabled={busy}
            onClick={() =>
              act('agents', 'ref reanalyze', () => window.api.agents.reanalyzeRef(r.id))
            }
          >
            ↻
          </button>
          <button title={t('agents.ref.open')} onClick={onOpen}>
            ⤢
          </button>
          <button
            title={t('agents.ref.remove')}
            onClick={() => {
              if (
                window.confirm(
                  t('agents.ref.removeConfirm', { title: r.title ?? t('agents.untitled') })
                )
              )
                act('agents', 'ref remove', () => window.api.agents.removeRef(r.id))
            }}
          >
            ×
          </button>
        </div>
      </div>
      <input
        className="alabel"
        value={title}
        placeholder={busy ? t('agents.ref.titlePending') : t('agents.ref.styleName')}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          if (title.trim() !== (r.title ?? ''))
            act('agents', 'ref title', () => window.api.agents.updateRef(r.id, { title }))
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <div className="afoot mono">
        <span title={r.analysisError ?? r.summary ?? undefined}>
          {r.analysisError ?? r.summary ?? (busy ? t('agents.ref.waiting') : '—')}
        </span>
      </div>
    </article>
  )
}

function RefsCanvas({
  agent,
  refs,
  toolbar
}: {
  agent: Agent
  refs: AgentRef[] | null
  toolbar: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const add = useCallback(
    async (files: Iterable<File>): Promise<void> => {
      setUploading(true)
      const ids = await uploadImages(files)
      if (ids.length)
        await act('agents', 'add refs', () => window.api.agents.addRefs(agent.id, ids), {
          n: ids.length
        })
      setUploading(false)
    },
    [agent.id]
  )

  // Ctrl+V на всём экране референсов, кроме полей ввода
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      if (typing(e) || open) return
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (!files.length) return
      e.preventDefault()
      add(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [add, open])

  const list = refs ?? []
  const done = list.filter((r) => r.analysis === 'done').length
  const busy = list.filter((r) => r.analysis === 'pending' || r.analysis === 'running').length
  const failed = list.filter((r) => r.analysis === 'failed')
  const spent = list.reduce((s, r) => s + (r.costUsd ?? 0), 0)
  const current = open ? list.find((r) => r.id === open) : undefined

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
        add(e.dataTransfer.files)
      }}
    >
      <div className="canvas-h">
        {toolbar}
        <span className="mono">
          {t('agents.refs.done', { done, total: list.length })}
          {spent > 0 && ` · ${money(spent)}`}
        </span>
        {busy > 0 && (
          <span className="mono queue-st">
            <i className="pulse" />
            {t('agents.refs.busy', { count: busy })}
          </span>
        )}
        {failed.length > 0 && (
          <button
            className="lnk mono"
            title={t('agents.refs.retryFailedTitle')}
            onClick={async () => {
              for (const r of failed)
                await act('agents', 'ref reanalyze', () => window.api.agents.reanalyzeRef(r.id))
            }}
          >
            {t('agents.refs.retryFailed', { count: failed.length })}
          </button>
        )}
        <span className="sp" />
        <span className="mono">
          {uploading ? t('agents.refs.uploading') : t('agents.refs.dropHint')}
        </span>
        <button className="btn sm" onClick={() => fileInput.current?.click()}>
          {t('agents.refs.addFiles')}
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
            add(files)
          }}
        />
      </div>
      <div className="canvas-b">
        {refs && !list.length && (
          <Empty
            dark
            index={t('agents.refs.emptyIdx')}
            title={t('agents.refs.emptyTitle')}
            text={t('agents.refs.emptyText')}
            action={
              <button className="btn sm" onClick={() => fileInput.current?.click()}>
                {t('agents.refs.addFiles')}
              </button>
            }
          />
        )}
        {list.length > 0 && (
          <div className="agrid">
            {list.map((r) => (
              <RefCard key={`${r.id}:${r.title ?? ''}`} r={r} onOpen={() => setOpen(r.id)} />
            ))}
          </div>
        )}
      </div>
      {current && (
        <RefDialog
          // готовый разбор приносит новое название и приём: поля читаются заново
          key={`${current.id}:${current.analysis}`}
          r={current}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}

// ---- оценки ----

type VerdictFilter = 'all' | Verdict

function FeedbackCanvas({
  agent,
  refs,
  toolbar
}: {
  agent: Agent
  refs: AgentRef[]
  toolbar: React.ReactNode
}): React.JSX.Element {
  const load = useCallback(() => window.api.agents.feedback(agent.id), [agent.id])
  const items = useAgentData(load)
  const [filter, setFilter] = useState<VerdictFilter>('all')
  const [edit, setEdit] = useState<AgentFeedback | null>(null)
  const titles = useMemo(
    () => new Map(refs.map((r) => [r.id, r.title ?? t('agents.reference')])),
    [refs]
  )
  const shown = (items ?? []).filter((f) => filter === 'all' || f.verdict === filter)

  return (
    <section className="canvas">
      <div className="canvas-h">
        {toolbar}
        <Seg
          options={[
            {
              value: 'all' as const,
              label: t('agents.ratings.all', { count: agent.good + agent.bad })
            },
            { value: 'good' as const, label: `✓ ${agent.good}` },
            { value: 'bad' as const, label: `✗ ${agent.bad}` }
          ]}
          value={filter}
          onChange={setFilter}
        />
        <span className="sp" />
        <span className="mono">{t('agents.ratings.note')}</span>
      </div>
      <div className="canvas-b">
        {items && !items.length && (
          <Empty
            dark
            index={t('agents.ratings.emptyIdx')}
            title={t('agents.ratings.emptyTitle')}
            text={t('agents.ratings.emptyText')}
          />
        )}
        {shown.length > 0 && (
          <ul className="afb-list">
            {shown.map((f) => {
              const used = f.usedRefs.map((id) => titles.get(id)).filter(Boolean)
              return (
                <li key={f.id} className={`afb v-${f.verdict}`}>
                  {f.assetId && <img src={`rb-asset://${f.assetId}`} alt="" loading="lazy" />}
                  <div className="afb-b">
                    <div className="afb-h">
                      <b>{f.verdict === 'good' ? t('agents.approved') : t('agents.rejected')}</b>
                      <span>{f.title ?? t('agents.untitled')}</span>
                      <span className="sp" />
                      <button className="lnk mono" onClick={() => setEdit(f)}>
                        {t('agents.ratings.edit')}
                      </button>
                      <button
                        className="lnk mono"
                        title={t('agents.ratings.removeTitle')}
                        onClick={() => {
                          if (window.confirm(t('agents.ratings.removeConfirm')))
                            act('agents', 'feedback remove', () =>
                              window.api.agents.removeFeedback(f.id)
                            )
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <p className={f.comment ? '' : 'muted'}>
                      {f.comment || t('agents.ratings.noComment')}
                    </p>
                    {f.idea && <p className="afb-idea">{f.idea}</p>}
                    <div className="mono">
                      {shortTime(f.updatedAt)}
                      {` · ${f.mode ? (MODES.find((m) => m.value === f.mode)?.label ?? f.mode) : t('agents.ratings.boardChat')}`}
                      {used.length > 0 && ` · ${used.join(' + ')}`}
                      {f.model && ` · ${modelShort(f.model)}`}
                      {!f.generationId && t('agents.ratings.imageRemoved')}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {edit && (
        <FeedbackDialog
          target={{
            generationId: edit.generationId,
            feedbackId: edit.id,
            assetId: edit.assetId,
            agentName: agent.name,
            comment: edit.comment
          }}
          initial={edit.verdict}
          onClose={() => setEdit(null)}
        />
      )}
    </section>
  )
}

// ---- выводы ----

function PlaybookCanvas({
  agent,
  toolbar
}: {
  agent: Agent
  toolbar: React.ReactNode
}): React.JSX.Element {
  // null — показываем сохранённое; строка — несохранённая правка или сборка LLM
  const [draft, setDraft] = useState<string | null>(null)
  // false — выводы не собирались в этой правке; иначе цена сборки (null — провайдер не прислал)
  const [distilled, setDistilled] = useState<number | null | false>(false)
  const [busy, setBusy] = useState<'distill' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const text = draft ?? agent.playbook ?? ''
  const dirty = draft !== null && draft !== (agent.playbook ?? '')
  const canDistill = agent.refsReady > 0 || agent.good + agent.bad > 0

  const distill = async (): Promise<void> => {
    setBusy('distill')
    setError(null)
    const res = await act('agents', 'distill', () => window.api.agents.distill(agent.id))
    setBusy(null)
    if (!res) return
    if (!res.ok) {
      setError(res.error)
      uiLog('warn', 'agents', 'distill failed', { err: res.error })
      return
    }
    setDraft(res.value.playbook)
    setDistilled(res.value.costUsd)
  }
  const save = async (): Promise<void> => {
    if (draft === null) return
    setBusy('save')
    const ok = await act('agents', 'playbook save', () =>
      window.api.agents.update(agent.id, {
        playbook: draft,
        playbookDistilled: distilled !== false
      })
    )
    setBusy(null)
    if (!ok) return
    setDraft(null)
    setDistilled(false)
  }

  return (
    <section className="canvas">
      <div className="canvas-h">
        {toolbar}
        <span className="mono">
          {agent.playbookAt
            ? t('agents.playbook.compiledAt', { time: shortTime(agent.playbookAt) })
            : t('agents.playbook.notCompiled')}
          {agent.freshFeedback > 0 && t('agents.newRatings', { count: agent.freshFeedback })}
        </span>
        <span className="sp" />
        {dirty && (
          <button
            className="btn sm"
            onClick={() => {
              setDraft(null)
              setDistilled(false)
            }}
          >
            {t('agents.playbook.discard')}
          </button>
        )}
        <button
          className="btn sm"
          disabled={!!busy || !canDistill}
          title={t('agents.playbook.distillTitle')}
          onClick={distill}
        >
          {busy === 'distill' ? t('agents.playbook.distilling') : t('agents.playbook.distill')}
        </button>
        <button className="btn sm primary" disabled={!dirty || !!busy} onClick={save}>
          {t('agents.save')}
        </button>
      </div>
      <div className="canvas-b aplay">
        <p className="mono">
          {t('agents.playbook.intro')}
          {distilled !== false &&
            (distilled !== null
              ? t('agents.playbook.distilledCost', { usd: money(distilled) })
              : t('agents.playbook.distilled'))}
        </p>
        {error && <div className="bad">{error}</div>}
        <textarea
          className="code"
          spellCheck={false}
          value={text}
          maxLength={8000}
          placeholder={
            canDistill ? t('agents.playbook.emptyCanDistill') : t('agents.playbook.emptyNoData')
          }
          onChange={(e) => setDraft(e.target.value)}
        />
      </div>
    </section>
  )
}

// ---- экран агента ----

function AgentWorkspace({
  agent,
  tree,
  onNavigate,
  onTreeChanged
}: {
  agent: Agent
  tree: Project[]
  onNavigate: (v: View) => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const [tab, setTab] = useState<CanvasTab>(readTab)
  const [profile, setProfile] = useState(false)
  const loadRefs = useCallback(() => window.api.agents.refs(agent.id), [agent.id])
  const loadRuns = useCallback(() => window.api.agents.runs(agent.id), [agent.id])
  const refs = useAgentData(loadRefs)
  const runs = useAgentData(loadRuns)

  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab)
    } catch {
      // не запоминаем
    }
  }, [tab])

  const toggle = (
    <Seg
      options={[
        { value: 'feed' as const, label: t('agents.tabs.feed') },
        { value: 'refs' as const, label: t('agents.tabs.refs', { count: agent.refs }) },
        {
          value: 'feedback' as const,
          label: t('agents.tabs.ratings', { count: agent.good + agent.bad })
        },
        {
          value: 'playbook' as const,
          label: `${t('agents.tabs.playbook')}${agent.freshFeedback > 0 ? ` · +${agent.freshFeedback}` : ''}`
        }
      ]}
      value={tab}
      onChange={setTab}
    />
  )

  return (
    <div className="split agent">
      <RunPanel
        agent={agent}
        refs={refs ?? []}
        runs={runs ?? []}
        tree={tree}
        onProfile={() => setProfile(true)}
        onStarted={() => setTab('feed')}
        onTreeChanged={onTreeChanged}
      />
      {tab === 'feed' ? (
        <section className="canvas">
          <Feed
            scope={{ level: 'org', id: null }}
            agentId={agent.id}
            toolbar={toggle}
            defaults={agent.purposeIds}
            onNavigate={onNavigate}
            empty={
              <Empty
                dark
                index={t('agents.work.emptyIdx')}
                title={t('agents.work.emptyTitle')}
                text={agent.refs ? t('agents.work.emptyWithRefs') : t('agents.work.emptyNoRefs')}
                action={
                  !agent.refs && (
                    <button className="btn sm" onClick={() => setTab('refs')}>
                      {t('agents.work.toRefs')}
                    </button>
                  )
                }
              />
            }
          />
        </section>
      ) : tab === 'refs' ? (
        <RefsCanvas agent={agent} refs={refs} toolbar={toggle} />
      ) : tab === 'feedback' ? (
        <FeedbackCanvas agent={agent} refs={refs ?? []} toolbar={toggle} />
      ) : (
        <PlaybookCanvas agent={agent} toolbar={toggle} />
      )}
      {profile && (
        <ProfileDialog
          agent={agent}
          onClose={() => setProfile(false)}
          onRemoved={() => onNavigate({ kind: 'agents' })}
        />
      )}
    </div>
  )
}

// ---- список агентов ----

function AgentsHome({
  agents,
  onNavigate
}: {
  agents: Agent[]
  onNavigate: (v: View) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [brief, setBrief] = useState('')
  const [busy, setBusy] = useState(false)

  const create = async (): Promise<void> => {
    if (!name.trim() || busy) return
    setBusy(true)
    const a = await act('agents', 'create', () => window.api.agents.create({ name, brief }))
    setBusy(false)
    if (a) onNavigate({ kind: 'agents', agentId: a.id })
  }

  return (
    <section className="panel solo">
      <div className="panel-h">
        <span className="idx">{t('agents.home.idx')}</span>
        <span className="mono muted">{agents.length}</span>
      </div>
      <div className="ahome">
        <div className="ahome-how">
          <h2>{t('agents.home.title')}</h2>
          <ol>
            <li>
              <b>{t('agents.home.refsTitle')}</b> {t('agents.home.refsText')}
            </li>
            <li>
              <b>{t('agents.home.runTitle')}</b> {t('agents.home.runText')}
            </li>
            <li>
              <b>{t('agents.home.ratingsTitle')}</b> {t('agents.home.ratingsText')}
            </li>
          </ol>
        </div>
        <div className="ahome-new">
          <label className="fld">
            <span className="fld-l">{t('agents.home.newAgent')}</span>
            <input
              className="inp"
              value={name}
              maxLength={80}
              placeholder={t('agents.home.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
            />
          </label>
          <label className="fld">
            <span className="fld-l">
              {t('agents.home.brief')}
              <small>{t('agents.home.briefHint')}</small>
            </span>
            <textarea
              className="inp"
              rows={3}
              value={brief}
              maxLength={4000}
              placeholder={t('agents.home.briefPlaceholder')}
              onChange={(e) => setBrief(e.target.value)}
            />
          </label>
          <button className="btn primary" disabled={!name.trim() || busy} onClick={create}>
            {t('agents.home.create')}
          </button>
        </div>
        {agents.length > 0 && (
          <div className="tiles ahome-tiles">
            {agents.map((a) => (
              <button
                key={a.id}
                className="tile agtile"
                style={{ '--c': 'var(--accent)' } as React.CSSProperties}
                onClick={() => onNavigate({ kind: 'agents', agentId: a.id })}
              >
                <span className="tile-bar" />
                <b>{a.name}</b>
                <span className="agtile-brief">{a.brief || t('agents.home.noBrief')}</span>
                {a.covers.length > 0 && (
                  <span className="agtile-covers">
                    {a.covers.map((id) => (
                      <img key={id} src={`rb-asset://${id}`} alt="" loading="lazy" />
                    ))}
                  </span>
                )}
                <span className="mono muted">
                  {t('agents.home.tileStats', {
                    ready: a.refsReady,
                    total: a.refs,
                    good: a.good,
                    bad: a.bad
                  })}
                  {a.freshFeedback > 0 && t('agents.newRatings', { count: a.freshFeedback })}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

// Модуль «Агенты»: список или рабочее место одного агента.
export function AgentsView({
  agentId,
  agents,
  tree,
  onNavigate,
  onTreeChanged
}: {
  agentId: string | null
  agents: Agent[]
  tree: Project[]
  onNavigate: (v: View) => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const agent = agentId ? agents.find((a) => a.id === agentId) : undefined
  if (!agent) return <AgentsHome agents={agents} onNavigate={onNavigate} />
  return (
    <AgentWorkspace
      key={agent.id}
      agent={agent}
      tree={tree}
      onNavigate={onNavigate}
      onTreeChanged={onTreeChanged}
    />
  )
}
