import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ratio } from '../../../shared/gen'
import { modelShort } from '../../../shared/naming'
import { fitsImage, type Purpose } from '../../../shared/purposes'
import type { GenFeed, Generation, PromptVersion, Scope, Verdict } from '../../../shared/types'
import { getLang, locale, t } from '../i18n'
import { clock, money, secs, shortTime } from '../lib/format'
import { act, uiLog } from '../lib/log'
import type { View } from '../lib/nav'
import { byId, usePurposes } from '../lib/purposes'
import { versionLabel } from '../lib/versions'
import { AttentionDialog, WorkDialog } from './Actions'
import { FeedbackDialog } from './AgentFeedback'
import { PinDialog } from './Assets'
import { ThesisDialog } from './Context'
import { PackDialog, type PackSource } from './Packs'
import { PurposeChips, ZoneOverlay } from './Purposes'
import { Badges } from './ui'

// Действия, которые есть только на доске: картинка в панель генерации и в чат.
export interface BoardActions {
  // версия, параметры и референсы генерации — в панель
  toPanel: (g: Generation, v: PromptVersion) => void
  // картинку — в референсы панели
  toRefs: (g: Generation) => void
  // картинку — в чат на разбор, ответ продолжит её версию
  toChat: (g: Generation, v: PromptVersion) => void
  // версию — в панель без запуска
  loadVersion: (v: PromptVersion) => void
  // прокрутить чат к карточке версии
  focusVersion: (v: PromptVersion) => void
}

type Group = {
  key: string
  version: PromptVersion | undefined
  aspect: string
  items: Generation[]
}

const ZOOM_KEY = 'rb.feed.zoom'
const ZONES_KEY = 'rb.feed.zones'
const readZones = (): boolean => {
  try {
    return localStorage.getItem(ZONES_KEY) === '1'
  } catch {
    return false
  }
}

// Действия над креативом: в банк, в работу, внимание. Есть на всех уровнях ленты.
interface CreativeActions {
  bank: (g: Generation) => void
  work: (g: Generation) => void
  attention: (g: Generation) => void
  pin: (g: Generation) => void
  context: (g: Generation) => void
  // оценка картинки по промпту агента: засчитано или нет, с комментарием
  rate: (g: Generation, verdict: Verdict) => void
}

// Площадки для оверлея: из записи банка, иначе назначение доски; только подходящие по кадру.
function placementsFor(
  g: Generation,
  purposes: Map<string, Purpose>,
  defaults: string[]
): Purpose[] {
  const own = g.bank?.purposeIds ?? []
  const ids = own.some((id) => purposes.get(id)?.axis === 'placement') ? own : defaults
  return ids
    .map((id) => purposes.get(id))
    .filter(
      (p): p is Purpose =>
        !!p && p.axis === 'placement' && !!g.width && !!g.height && fitsImage(p, g.width, g.height)
    )
}

// Хоткеи не срабатывают, пока пользователь печатает.
const typing = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null
  return !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)
}
const readZoom = (): number => {
  try {
    return Number(localStorage.getItem(ZOOM_KEY)) || 1
  } catch {
    return 1
  }
}

// Фильтры ленты: модель, кадр, статус. null — без фильтра.
type StatusFilter = 'done' | 'active' | 'failed'
type Filter = { model: string | null; aspect: string | null; status: StatusFilter | null }
const NO_FILTER: Filter = { model: null, aspect: null, status: null }
const statusLabel = (s: StatusFilter): string => t(`feed.status.${s}`)
const statusOf = (g: Generation): StatusFilter =>
  g.status === 'done' ? 'done' : g.status === 'failed' ? 'failed' : 'active'

const passes = (g: Generation, f: Filter): boolean =>
  (!f.model || g.model === f.model) &&
  (!f.aspect || g.aspectRatio === f.aspect) &&
  (!f.status || statusOf(g) === f.status)

// Варианты фильтра с количеством, в порядке первого появления в ленте (свежие сверху).
function options(gens: Generation[], pick: (g: Generation) => string): Map<string, number> {
  const out = new Map<string, number>()
  for (const g of gens) out.set(pick(g), (out.get(pick(g)) ?? 0) + 1)
  return out
}

function Chips({
  label,
  values,
  value,
  show = (v) => v,
  onChange
}: {
  label: string
  values: Map<string, number>
  value: string | null
  show?: (v: string) => string
  onChange: (v: string | null) => void
}): React.JSX.Element | null {
  // один вариант — фильтровать нечего, если он не выбран
  if (values.size < 2 && !value) return null
  return (
    <span className="fgroup">
      <i>{label}</i>
      {[...values].map(([v, n]) => (
        <button
          key={v}
          className={`fchip${v === value ? ' on' : ''}`}
          title={v}
          onClick={() => onChange(v === value ? null : v)}
        >
          {show(v)} <small>{n}</small>
        </button>
      ))}
    </span>
  )
}

// Группы по версии промпта и кадру; первой идёт группа с самой свежей генерацией.
function groupFeed(feed: GenFeed, gens: Generation[]): Group[] {
  const versions = new Map(feed.versions.map((v) => [v.id, v]))
  const groups = new Map<string, Group>()
  for (const g of gens) {
    const key = `${g.versionId}|${g.aspectRatio}`
    let group = groups.get(key)
    if (!group) {
      group = { key, version: versions.get(g.versionId), aspect: g.aspectRatio, items: [] }
      groups.set(key, group)
    }
    group.items.push(g)
  }
  return [...groups.values()]
}

async function save(g: Generation): Promise<void> {
  if (!g.assetId || !g.fileName) return
  const res = await act('feed', 'save', () => window.api.assets.save(g.assetId!, g.fileName!))
  if (res && !res.ok) window.alert(res.error)
}

// Готовую — с подтверждением: файл удаляется, если картинка больше нигде не нужна.
async function removeDone(g: Generation): Promise<boolean> {
  const bank = g.bank ? t('feed.remove.bankStays') : ''
  const msg = t('feed.remove.confirm', { name: g.fileName ?? t('feed.remove.image'), bank })
  if (!window.confirm(msg)) return false
  await act('feed', 'remove done', () => window.api.gen.remove(g.id), { id: g.id })
  return true
}

// Пока что-то идёт, футер карточек показывает живое время.
function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

function Card({
  g,
  version,
  now,
  board,
  actions,
  zones,
  purposes,
  agentName,
  selected,
  selecting,
  onSelect,
  onOpen,
  onHover
}: {
  g: Generation
  version: PromptVersion | undefined
  now: number
  board?: BoardActions
  actions: CreativeActions
  // подписывать на карточке, чей это промпт (в ленте самого агента не нужно)
  agentName: boolean
  // площадка, зоны которой показать поверх картинки
  zones: Purpose | null
  purposes: Map<string, Purpose>
  // выбрана для подборки; в режиме выбора и с Ctrl/Shift клик по картинке переключает выбор
  selected: boolean
  selecting: boolean
  onSelect: (g: Generation) => void
  onOpen: () => void
  onHover: (id: string | null) => void
}): React.JSX.Element {
  const done = g.status === 'done' && !!g.assetId
  return (
    <article
      className={`card ${g.status}${g.bank ? ` in-${g.bank.status}` : ''}${selected ? ' sel' : ''}${g.agent?.verdict ? ` v-${g.agent.verdict}` : ''}`}
      onMouseEnter={() => onHover(g.id)}
      onMouseLeave={() => onHover(null)}
    >
      <div
        className="thumb"
        onClick={
          done
            ? (e) => (selecting || e.ctrlKey || e.metaKey || e.shiftKey ? onSelect(g) : onOpen())
            : undefined
        }
      >
        {done && (
          <button
            className="selmark"
            role="checkbox"
            aria-checked={selected}
            title={selected ? t('feed.card.unselect') : t('feed.card.select')}
            onClick={(e) => {
              e.stopPropagation()
              onSelect(g)
            }}
          >
            {selected ? '✓' : ''}
          </button>
        )}
        {done ? (
          <img
            src={`rb-asset://${g.assetId}`}
            alt={g.fileName ?? ''}
            loading="lazy"
            draggable
            onDragStart={(e) => {
              // настоящий файл: можно бросить в Telegram, Figma, папку или в чат
              e.preventDefault()
              window.api.assets.startDrag(g.assetId!, g.fileName!)
            }}
          />
        ) : g.status === 'failed' ? (
          <span className="err">{g.error ?? t('feed.card.error')}</span>
        ) : g.status === 'running' && g.partial ? (
          <img
            className="partial"
            src={`rb-partial://${g.id}?v=${g.partial}`}
            alt={t('feed.card.preview')}
          />
        ) : (
          <div className="prog">
            <i />
            <span>
              {g.status === 'running' ? t('feed.card.generating') : t('feed.card.queued')}
            </span>
          </div>
        )}
        {done && zones && g.width && g.height && (
          <ZoneOverlay purpose={zones} width={g.width} height={g.height} />
        )}
        <Badges run={g} />
        {done && (g.bank || !!g.lessons || (g.agent && (g.agent.verdict || agentName))) && (
          <div className="marks mono">
            {g.agent?.verdict && (
              <i
                className={`mk v-${g.agent.verdict}`}
                title={
                  g.agent.comment
                    ? t('feed.card.rateForComment', {
                        agent: g.agent.agentName,
                        comment: g.agent.comment
                      })
                    : t('feed.card.rateFor', { agent: g.agent.agentName })
                }
              >
                {g.agent.verdict === 'good' ? t('feed.card.approved') : t('feed.card.rejected')}
              </i>
            )}
            {g.agent && !g.agent.verdict && agentName && (
              <i
                className="mk agent"
                title={t('feed.card.agentPrompt', { agent: g.agent.agentName })}
              >
                ◈ {g.agent.agentName}
              </i>
            )}
            {g.bank && (
              <i className={`mk ${g.bank.status}`}>
                {g.bank.status === 'work' ? t('feed.card.inWork') : t('feed.card.inBank')}
              </i>
            )}
            {!!g.lessons && (
              <i className="mk lesson" title={t('feed.card.lessons')}>
                ! {g.lessons}
              </i>
            )}
          </div>
        )}
        <div className="acts" onClick={(e) => e.stopPropagation()}>
          {done && (
            <>
              {g.agent && (
                <>
                  <button
                    className={g.agent.verdict === 'good' ? 'on' : ''}
                    title={t('feed.card.approve')}
                    onClick={() => actions.rate(g, 'good')}
                  >
                    ✓
                  </button>
                  <button
                    className={g.agent.verdict === 'bad' ? 'on' : ''}
                    title={t('feed.card.reject')}
                    onClick={() => actions.rate(g, 'bad')}
                  >
                    ✗
                  </button>
                </>
              )}
              <button title={t('feed.card.selectPack')} onClick={() => onSelect(g)}>
                ☐
              </button>
              <button
                className={g.bank ? 'on' : ''}
                title={g.bank ? t('feed.card.alreadyBank') : t('feed.card.toBank')}
                onClick={() => actions.bank(g)}
              >
                ★
              </button>
              <button title={t('feed.card.toWork')} onClick={() => actions.work(g)}>
                ▶
              </button>
              <button title={t('feed.card.attention')} onClick={() => actions.attention(g)}>
                !
              </button>
              <button title={t('feed.card.pin')} onClick={() => actions.pin(g)}>
                ⚲
              </button>
              <button title={t('feed.card.toContext')} onClick={() => actions.context(g)}>
                ◎
              </button>
              {board && version && (
                <>
                  <button title={t('feed.card.toChat')} onClick={() => board.toChat(g, version)}>
                    →
                  </button>
                  <button title={t('feed.card.toRefs')} onClick={() => board.toRefs(g)}>
                    ⊕
                  </button>
                  <button title={t('feed.card.toPanel')} onClick={() => board.toPanel(g, version)}>
                    ⟲
                  </button>
                </>
              )}
              <button title={t('feed.card.saveAs')} onClick={() => save(g)}>
                ↓
              </button>
              <button title={t('feed.card.open')} onClick={onOpen}>
                ⤢
              </button>
              <button title={t('feed.card.delete')} onClick={() => removeDone(g)}>
                ×
              </button>
            </>
          )}
          {g.status === 'failed' && (
            <>
              <button
                title={t('feed.card.retry')}
                onClick={() => act('feed', 'retry', () => window.api.gen.retry(g.id))}
              >
                ↻
              </button>
              <button
                title={t('feed.card.removeFailed')}
                onClick={() => act('feed', 'remove', () => window.api.gen.remove(g.id))}
              >
                ×
              </button>
            </>
          )}
          {(g.status === 'queued' || g.status === 'running') && (
            <button
              title={g.status === 'running' ? t('feed.card.abort') : t('feed.card.unqueue')}
              onClick={() =>
                act('feed', 'cancel', () => window.api.gen.cancel(g.id), { status: g.status })
              }
            >
              ×
            </button>
          )}
        </div>
        {g.status === 'running' && g.partial && (
          <span className="partial-tag mono">{t('feed.card.previewN', { n: g.partial })}</span>
        )}
      </div>
      <div
        className="card-f mono"
        title={g.background ? t('feed.card.background', { bg: g.background }) : undefined}
      >
        {g.status === 'done' ? (
          <>
            <span>{money(g.costUsd)}</span>
            <span>
              {g.rules.length > 0 && (
                <i title={t('feed.card.rules', { names: g.rules.map((r) => r.name).join(', ') })}>
                  ⚙{g.rules.length} ·{' '}
                </i>
              )}
              {g.refs.length > 0 && <i title={t('feed.card.refs')}>⧉{g.refs.length} · </i>}
              {secs(g.latencyMs)}
            </span>
          </>
        ) : g.status === 'running' ? (
          <span>
            {t('feed.card.running', { time: g.startedAt ? clock(now - g.startedAt) : '' })}
          </span>
        ) : g.status === 'queued' ? (
          <span>{t('feed.card.queued')}</span>
        ) : (
          <span>
            {t('feed.card.failedCost', { cost: g.costUsd !== null ? money(g.costUsd) : '$0' })}
          </span>
        )}
      </div>
      {g.bank && g.bank.purposeIds.length > 0 && (
        <div className="card-p">
          <PurposeChips ids={g.bank.purposeIds} purposes={purposes} max={3} />
        </div>
      )}
    </article>
  )
}

function Viewer({
  items,
  index,
  versions,
  board,
  actions,
  purposes,
  defaults,
  paused,
  onIndex,
  onRemove,
  onClose
}: {
  items: Generation[]
  index: number
  versions: Map<string, PromptVersion>
  board?: BoardActions
  actions: CreativeActions
  purposes: Map<string, Purpose>
  defaults: string[]
  paused: boolean
  onIndex: (i: number) => void
  onRemove: (g: Generation) => void
  onClose: () => void
}): React.JSX.Element {
  // выбранная площадка для оверлея; undefined — первая из назначения картинки или доски
  const [zonePick, setZonePick] = useState<string | null | undefined>(undefined)
  const g = items[index]
  const version = versions.get(g.versionId)
  const own = placementsFor(g, purposes, defaults)
  // остальные площадки, которые подходят картинке по кадру
  const fitting = [...purposes.values()].filter(
    (p) =>
      p.axis === 'placement' &&
      !own.includes(p) &&
      !!g.width &&
      !!g.height &&
      fitsImage(p, g.width, g.height)
  )
  const zoneId = zonePick === undefined ? (own[0]?.id ?? null) : zonePick
  const zone = zoneId ? purposes.get(zoneId) : undefined
  useEffect(() => {
    // поверх открыт диалог «В работу» / «Внимание»: клавиши его, а не просмотрщика
    if (paused) return
    const onKey = (e: KeyboardEvent): void => {
      if (typing(e)) return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1)
      if (e.key === 'Delete') onRemove(items[index])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onIndex, onRemove, index, items, paused])
  return (
    <div className="viewer" onClick={onClose}>
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <Badges run={g} />
        <span className="mono">{g.fileName}</span>
        <span className="mono">
          {money(g.costUsd)} · {secs(g.latencyMs)} · {index + 1}/{items.length} ←→
        </span>
        <span className="sp" />
        {(own.length > 0 || fitting.length > 0) && (
          <select
            className="bsel mono"
            title={t('feed.viewer.zonesTitle')}
            value={zoneId ?? ''}
            onChange={(e) => setZonePick(e.target.value || null)}
          >
            <option value="">{t('feed.viewer.zonesNone')}</option>
            {own.length > 0 && (
              <optgroup label={t('feed.viewer.purpose')}>
                {own.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            )}
            {fitting.length > 0 && (
              <optgroup label={t('feed.viewer.fitting')}>
                {fitting.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        {g.agent && (
          <>
            <button
              className={`btn sm${g.agent.verdict === 'good' ? ' on' : ''}`}
              title={t('feed.viewer.rateFor', { agent: g.agent.agentName, key: 'G' })}
              onClick={() => actions.rate(g, 'good')}
            >
              {t('feed.viewer.approve')}
            </button>
            <button
              className={`btn sm${g.agent.verdict === 'bad' ? ' on' : ''}`}
              title={t('feed.viewer.rateFor', { agent: g.agent.agentName, key: 'X' })}
              onClick={() => actions.rate(g, 'bad')}
            >
              {t('feed.viewer.reject')}
            </button>
          </>
        )}
        <button
          className={`btn sm${g.bank ? ' on' : ''}`}
          title="B"
          onClick={() => actions.bank(g)}
        >
          {g.bank ? t('feed.viewer.inBank') : t('feed.viewer.toBank')}
        </button>
        <button className="btn sm" title="W" onClick={() => actions.work(g)}>
          {t('feed.viewer.toWork')}
        </button>
        <button className="btn sm" title="A" onClick={() => actions.attention(g)}>
          {t('feed.viewer.attention')}
        </button>
        <button className="btn sm" onClick={() => actions.pin(g)}>
          {t('feed.viewer.pin')}
        </button>
        {board && version && (
          <>
            <button className="btn sm" onClick={() => board.toChat(g, version)}>
              {t('feed.viewer.toChat')}
            </button>
            <button className="btn sm" onClick={() => board.toRefs(g)}>
              {t('feed.viewer.toRefs')}
            </button>
            <button
              className="btn sm"
              onClick={() => {
                board.toPanel(g, version)
                onClose()
              }}
            >
              {t('feed.viewer.toPanel')}
            </button>
          </>
        )}
        <button className="btn sm" onClick={() => save(g)}>
          {t('feed.viewer.save')}
        </button>
        <button className="btn sm" title={t('feed.viewer.deleteTitle')} onClick={() => onRemove(g)}>
          {t('feed.viewer.delete')}
        </button>
        <button className="btn sm" onClick={onClose}>
          Esc
        </button>
      </div>
      <div className="frame" onClick={(e) => e.stopPropagation()}>
        <img src={`rb-asset://${g.assetId}`} alt={g.fileName ?? ''} />
        {zone && g.width && g.height && (
          <ZoneOverlay purpose={zone} width={g.width} height={g.height} label />
        )}
      </div>
    </div>
  )
}

function GroupHead({
  group,
  scope,
  board,
  onNavigate
}: {
  group: Group
  scope: Scope
  board?: BoardActions
  onNavigate?: (v: View) => void
}): React.JSX.Element {
  const first = group.items[0]
  const v = group.version
  const cost = group.items.reduce((s, g) => s + (g.costUsd ?? 0), 0)
  const done = group.items.filter((g) => g.status === 'done').length
  const label = v ? (versionLabel(v) ?? '') : ''
  return (
    <div className="group-h">
      {scope.level !== 'board' && (
        <button
          className="lnk mono group-where"
          title={t('feed.group.openBoard')}
          onClick={() =>
            onNavigate?.({ kind: 'board', projectId: first.projectId, boardId: first.boardId })
          }
        >
          {scope.level === 'org' && (
            <>
              <i className="dot" style={{ background: first.projectColor }} />
              {first.projectName} /{' '}
            </>
          )}
          {first.boardName}
        </button>
      )}
      <b>v{first.versionNumber}</b>
      <span className="ar mono">{group.aspect}</span>
      <span className="mono">
        {done}/{group.items.length} · {money(cost)} · {shortTime(first.createdAt)}
      </span>
      <span className="prompt-peek mono" title={v?.prompt}>
        {label || v?.prompt.replace(/\s+/g, ' ').slice(0, 90)}
      </span>
      {board && v && (
        <>
          {v.messageId && (
            <button
              className="btn sm"
              title={t('feed.group.toCard')}
              onClick={() => board.focusVersion(v)}
            >
              {t('feed.group.inChat')}
            </button>
          )}
          <button
            className="btn sm"
            title={t('feed.group.toPanelTitle')}
            onClick={() => board.loadVersion(v)}
          >
            {t('feed.group.toPanel')}
          </button>
        </>
      )}
    </div>
  )
}

// Лента генераций уровня: доска, проект или вся система. Обновляется по событиям очереди.
export function Feed({
  scope,
  agentId,
  toolbar,
  board,
  defaults = [],
  empty,
  onNavigate
}: {
  scope: Scope
  // лента агента: все картинки по его промптам, с любых досок (scope тогда — «Общее»)
  agentId?: string
  toolbar?: ReactNode
  board?: BoardActions
  // назначение доски: площадки для оверлея и «В работу»
  defaults?: string[]
  empty: ReactNode
  onNavigate?: (v: View) => void
}): React.JSX.Element {
  const [feed, setFeed] = useState<GenFeed | null>(null)
  const [zoom, setZoom] = useState(readZoom)
  const [zonesOn, setZonesOn] = useState(readZones)
  const [open, setOpen] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>(NO_FILTER)
  const [hover, setHover] = useState<string | null>(null)
  const [work, setWork] = useState<Generation | null>(null)
  const [attention, setAttention] = useState<Generation | null>(null)
  const [pinning, setPinning] = useState<Generation | null>(null)
  // выбор картинок для подборки «В работе»
  const [pickMode, setPickMode] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [packing, setPacking] = useState(false)
  // картинка, которую кладём в контекст проекта
  const [ctxGen, setCtxGen] = useState<Generation | null>(null)
  // картинка агента, которую оцениваем, и выбранный вердикт
  const [rating, setRating] = useState<{ g: Generation; verdict: Verdict } | null>(null)
  const purposeList = usePurposes()
  const purposes = useMemo(() => byId(purposeList), [purposeList])
  // scope сравниваем по значению: объект пересоздаётся при каждом рендере родителя
  const { level, id } = scope

  const refresh = useCallback(() => {
    const load = agentId ? window.api.agents.feed(agentId) : window.api.gen.list({ level, id })
    load.then(setFeed)
  }, [level, id, agentId])

  useEffect(() => {
    refresh()
    // события идут пачками (старт, превью, финиш): перечитываем не чаще раза в 150 мс
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.api.gen.onUpdate(() => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          refresh()
        }, 150)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [refresh])

  useEffect(() => {
    try {
      localStorage.setItem(ZOOM_KEY, String(zoom))
      localStorage.setItem(ZONES_KEY, zonesOn ? '1' : '0')
    } catch {
      // не запоминаем
    }
  }, [zoom, zonesOn])

  const actions: CreativeActions = useMemo(
    () => ({
      bank: async (g) => {
        if (g.bank) return
        const res = await act('feed', 'to bank', () => window.api.bank.add(g.id), { id: g.id })
        if (res && !res.ok) window.alert(res.error)
      },
      work: (g) => setWork(g),
      attention: (g) => setAttention(g),
      pin: (g) => setPinning(g),
      context: (g) => setCtxGen(g),
      rate: (g, verdict) => setRating({ g, verdict })
    }),
    []
  )

  const all = useMemo(() => feed?.generations ?? [], [feed])
  const gens = useMemo(() => all.filter((g) => passes(g, filter)), [all, filter])
  const groups = useMemo(() => (feed ? groupFeed(feed, gens) : []), [feed, gens])
  const versions = useMemo(() => new Map((feed?.versions ?? []).map((v) => [v.id, v])), [feed])
  // очередь — по всей ленте, итоги — по отфильтрованному
  const running = all.filter((g) => g.status === 'running').length
  const queued = all.filter((g) => g.status === 'queued').length
  const now = useNow(running > 0)
  const total = gens.reduce((s, g) => s + (g.costUsd ?? 0), 0)
  const done = gens.filter((g) => g.status === 'done').length
  const filtered = filter.model !== null || filter.aspect !== null || filter.status !== null
  // просмотрщик листает готовые в порядке ленты
  const viewable = groups.flatMap((gr) => gr.items.filter((g) => g.status === 'done' && g.assetId))
  const openIndex = open ? viewable.findIndex((g) => g.id === open) : -1

  // выбранное: только готовые; удалённые из ленты выпадают сами
  const picked = useMemo(
    () => all.filter((g) => selected.has(g.id) && g.status === 'done' && g.assetId),
    [all, selected]
  )
  const selecting = pickMode || picked.length > 0
  const toggleSelect = useCallback((g: Generation): void => {
    setSelected((cur) => {
      const next = new Set(cur)
      if (!next.delete(g.id)) next.add(g.id)
      return next
    })
  }, [])
  const clearSelection = useCallback((): void => {
    setSelected(new Set())
    setPickMode(false)
  }, [])
  const packSource = (): PackSource => {
    const boards = [...new Set(picked.map((g) => g.boardName))]
    const projects = [...new Set(picked.map((g) => g.projectName))]
    // дата в имени подборки станет частью имени папки: в английском без «/» (12/4/2026 → Dec 4, 2026)
    const today = new Date().toLocaleDateString(
      locale(),
      getLang() === 'ru' ? undefined : { month: 'short', day: 'numeric', year: 'numeric' }
    )
    return {
      generationIds: picked.map((g) => g.id),
      entryIds: [],
      assetIds: picked.map((g) => g.assetId!),
      defaults,
      suggest:
        boards.length === 1
          ? boards[0]
          : projects.length === 1
            ? `${projects[0]} ${today}`
            : t('feed.selection.packName', { date: today })
    }
  }
  const bankPicked = async (): Promise<void> => {
    for (const g of picked.filter((x) => !x.bank))
      await act('feed', 'to bank', () => window.api.bank.add(g.id), { id: g.id })
  }

  // Esc снимает выбор, если поверх ничего не открыто
  const dialog = !!work || !!attention || !!pinning || !!ctxGen || !!rating || packing
  const overlaid = dialog || openIndex >= 0
  useEffect(() => {
    if (!selecting || overlaid) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !typing(e)) clearSelection()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting, overlaid, clearSelection])

  // B — в банк, W — в работу, A — внимание, G / X — оценка для агента:
  // для открытой в просмотрщике или под курсором
  const target = openIndex >= 0 ? viewable[openIndex] : viewable.find((g) => g.id === hover)
  useEffect(() => {
    if (dialog) return
    const onKey = (e: KeyboardEvent): void => {
      if (!target || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return
      const verdict = { KeyG: 'good' as const, KeyX: 'bad' as const }[e.code]
      const fn =
        verdict && target.agent
          ? (g: Generation) => actions.rate(g, verdict)
          : { KeyB: actions.bank, KeyW: actions.work, KeyA: actions.attention }[e.code]
      if (!fn) return
      e.preventDefault()
      uiLog('debug', 'feed', 'hotkey', { key: e.code, id: target.id })
      fn(target)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, actions, dialog])

  const setF = (patch: Partial<Filter>): void => {
    const next = { ...filter, ...patch }
    uiLog('debug', 'feed', 'filter', next)
    setFilter(next)
  }

  // удалили открытую — показываем соседнюю
  const removeOpen = async (g: Generation): Promise<void> => {
    const i = viewable.indexOf(g)
    const neighbour = viewable[i + 1] ?? viewable[i - 1]
    if (await removeDone(g)) setOpen(neighbour?.id ?? null)
  }

  const cancelQueue = async (): Promise<void> => {
    if (scope.level !== 'board' || !scope.id) return
    if (!window.confirm(t('feed.toolbar.cancelQueued', { count: queued }))) return
    await act('feed', 'cancel queued', () => window.api.gen.cancelQueued(scope.id!))
  }

  return (
    <>
      <div className="canvas-h">
        {toolbar}
        <span className="mono feed-sum" title={t('feed.toolbar.sumTitle')}>
          {t('feed.toolbar.sum', { count: done, usd: money(total) })}
          {filtered && t('feed.toolbar.shown', { shown: gens.length, total: all.length })}
        </span>
        {(running > 0 || queued > 0) && (
          <span className="mono queue-st">
            <i className="pulse" />
            {t('feed.toolbar.running', { count: running })}
            {queued > 0 && t('feed.toolbar.waiting', { count: queued })}
            {queued > 0 && scope.level === 'board' && (
              <button className="lnk" onClick={cancelQueue}>
                {t('feed.toolbar.clearQueue')}
              </button>
            )}
          </span>
        )}
        <span className="sp" />
        <button
          className={`btn sm${selecting ? ' on' : ''}`}
          title={t('feed.toolbar.selectTitle')}
          onClick={() => (selecting ? clearSelection() : setPickMode(true))}
        >
          {t('feed.toolbar.select')}
        </button>
        <button
          className={`btn sm${zonesOn ? ' on' : ''}`}
          title={t('feed.toolbar.zonesTitle')}
          onClick={() => setZonesOn(!zonesOn)}
        >
          {t('feed.toolbar.zones')}
        </button>
        <label className="zoom mono">
          {t('feed.toolbar.zoom')}
          <input
            type="range"
            min={0.6}
            max={1.8}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>
      {all.length > 0 && (
        <div className="filters mono">
          <Chips
            label={t('feed.filter.model')}
            values={options(all, (g) => g.model)}
            value={filter.model}
            show={modelShort}
            onChange={(model) => setF({ model })}
          />
          <Chips
            label={t('feed.filter.aspect')}
            values={options(all, (g) => g.aspectRatio)}
            value={filter.aspect}
            onChange={(aspect) => setF({ aspect })}
          />
          <Chips
            label={t('feed.filter.status')}
            values={options(all, statusOf)}
            value={filter.status}
            show={(v) => statusLabel(v as StatusFilter)}
            onChange={(status) => setF({ status: status as StatusFilter | null })}
          />
          {filtered && (
            <button className="lnk" onClick={() => setF(NO_FILTER)}>
              {t('feed.filter.reset')}
            </button>
          )}
        </div>
      )}
      <div className="canvas-b">
        {feed && !all.length && empty}
        {all.length > 0 && !gens.length && (
          <p className="ov-note mono">{t('feed.filter.nothing')}</p>
        )}
        {groups.map((gr) => {
          // площадь карточки постоянна: 1:1 ≈ 200px, 9:16 ≈ 150px, 16:9 ≈ 267px при масштабе 1
          const cw = Math.round(200 * zoom * Math.sqrt(ratio(gr.aspect)))
          return (
            <section
              key={gr.key}
              className="group"
              style={
                { '--cw': `${cw}px`, '--ar': gr.aspect.replace(':', '/') } as React.CSSProperties
              }
            >
              <GroupHead group={gr} scope={scope} board={board} onNavigate={onNavigate} />
              <div className={`grid${selecting ? ' selecting' : ''}`}>
                {gr.items.map((g) => (
                  <Card
                    key={g.id}
                    g={g}
                    version={gr.version}
                    now={now}
                    board={board}
                    actions={actions}
                    zones={zonesOn ? (placementsFor(g, purposes, defaults)[0] ?? null) : null}
                    purposes={purposes}
                    agentName={!agentId}
                    selected={selected.has(g.id)}
                    selecting={selecting}
                    onSelect={toggleSelect}
                    onOpen={() => {
                      uiLog('debug', 'feed', 'open', { id: g.id })
                      setOpen(g.id)
                    }}
                    onHover={setHover}
                  />
                ))}
              </div>
            </section>
          )
        })}
        {feed?.truncated && (
          <p className="ov-note mono">{t('feed.truncated', { count: gens.length })}</p>
        )}
        {selecting && (
          <div className="selbar">
            <b className="mono">{t('feed.selection.count', { count: picked.length })}</b>
            <button
              className="lnk mono"
              onClick={() => setSelected(new Set(viewable.map((g) => g.id)))}
            >
              {t('feed.selection.allShown', { count: viewable.length })}
            </button>
            <span className="sp" />
            <button className="btn sm" disabled={!picked.length} onClick={bankPicked}>
              {t('feed.selection.toBank')}
            </button>
            <button
              className="btn sm primary"
              disabled={!picked.length}
              title={t('feed.selection.toPackTitle')}
              onClick={() => setPacking(true)}
            >
              {t('feed.selection.toPack')}
            </button>
            <button className="btn sm" onClick={clearSelection}>
              {t('feed.selection.clear')}
            </button>
          </div>
        )}
      </div>
      {openIndex >= 0 && (
        <Viewer
          items={viewable}
          index={openIndex}
          versions={versions}
          board={board}
          actions={actions}
          purposes={purposes}
          defaults={defaults}
          paused={dialog}
          onIndex={(i) => setOpen(viewable[i].id)}
          onRemove={removeOpen}
          onClose={() => setOpen(null)}
        />
      )}
      {work && (
        <WorkDialog
          source={{ kind: 'gen', g: work }}
          defaults={defaults}
          onClose={() => setWork(null)}
        />
      )}
      {attention && <AttentionDialog g={attention} onClose={() => setAttention(null)} />}
      {rating?.g.agent && (
        <FeedbackDialog
          target={{
            generationId: rating.g.id,
            assetId: rating.g.assetId,
            agentName: rating.g.agent.agentName,
            comment: rating.g.agent.comment
          }}
          initial={rating.verdict}
          onClose={() => setRating(null)}
        />
      )}
      {ctxGen && (
        <ThesisDialog
          source={{
            text: '',
            images: [{ assetId: ctxGen.assetId!, caption: '' }],
            sourceLabel: `${ctxGen.boardName} · v${ctxGen.versionNumber}`,
            boardId: ctxGen.boardId
          }}
          scope={{ level: 'project', id: ctxGen.projectId }}
          onClose={() => setCtxGen(null)}
        />
      )}
      {packing && (
        <PackDialog
          source={packSource()}
          onClose={() => setPacking(false)}
          onDone={clearSelection}
        />
      )}
      {pinning && (
        <PinDialog
          assetId={pinning.assetId!}
          info={{
            boardId: pinning.boardId,
            boardName: pinning.boardName,
            projectId: pinning.projectId,
            projectName: pinning.projectName
          }}
          onClose={() => setPinning(null)}
        />
      )}
    </>
  )
}
