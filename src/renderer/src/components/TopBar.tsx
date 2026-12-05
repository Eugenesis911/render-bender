import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  Agent,
  KeyInfo,
  KeySlot,
  KeyStatus,
  Project,
  UpdateState
} from '../../../shared/types'
import { t } from '../i18n'
import { rich } from '../i18n/rich'
import { TABS, type Tab, type View } from '../lib/nav'
import { act, uiLog } from '../lib/log'
import logoMark from '../assets/logo-mark.png'

type Spend = { status: KeyStatus; info?: KeyInfo; error?: string; same?: boolean }

// ниже этого остатка на аккаунте чип баланса краснеет: запросы к LLM начинают отклоняться
const LOW_BALANCE = 1

const money = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : `$${v.toFixed(2)}`

async function fetchSpend(): Promise<Spend[]> {
  const status = await window.api.keys.status()
  const chatHint = status.find((s) => s.slot === 'chat')?.hint
  return Promise.all(
    status.map(async (s): Promise<Spend> => {
      // Служебный ключ без своего значения = ключ чата: второй раз его не запрашиваем.
      const same = !!s.sharedFrom || (s.slot === 'meta' && !!s.hint && s.hint === chatHint)
      if (!s.hint || same) return { status: s, same }
      const res = await window.api.keys.check(s.slot)
      if (!res.ok) uiLog('warn', 'keys', 'check failed', { slot: s.slot, err: res.error })
      return res.ok ? { status: s, info: res.value } : { status: s, error: res.error }
    })
  )
}

// Расход по ключам за сегодня (OpenRouter /key). Обновляется при старте, по клику и после генераций.
function SpendChips({ onKeys }: { onKeys: () => void }): React.JSX.Element {
  const [spend, setSpend] = useState<Spend[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(() => {
    fetchSpend().then(setSpend)
  }, [])

  useEffect(() => {
    fetchSpend().then(setSpend)
    const offKeys = window.api.keys.onUpdate(() => fetchSpend().then(setSpend))
    // Генерации идут пачками: обновляем не чаще раза в 4 секунды после последнего события.
    const bump = (): void => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(load, 4000)
    }
    const offBench = window.api.bench.onUpdate(bump)
    const offChat = window.api.chat.onUpdate(bump)
    const offGen = window.api.gen.onUpdate(bump)
    const offAgents = window.api.agents.onUpdate(bump)
    return () => {
      offKeys()
      offBench()
      offChat()
      offGen()
      offAgents()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [load])

  const today = spend.reduce((s, x) => s + (x.info?.usageDaily ?? 0), 0)
  // баланс аккаунта общий для всех ключей: берём у первого, кому его отдали
  const balance = spend.find((s) => typeof s.info?.balance === 'number')?.info?.balance ?? null
  const low = balance !== null && balance < LOW_BALANCE
  const label: Record<KeySlot, string> = { chat: 'chat', image: 'image', meta: 'meta' }

  return (
    <div className="spend" onClick={load} title={t('shell.top.spendHint')}>
      {spend.map((s) => (
        <span
          key={s.status.slot}
          className={`chip${!s.status.hint || s.error ? ' warn' : ''}`}
          onClick={(e) => {
            // нет ключа или он не работает: сразу к настройкам ключей
            if (s.status.hint && !s.error) return
            e.stopPropagation()
            onKeys()
          }}
          title={
            s.info
              ? t('shell.top.keyInfo', {
                  label: s.info.label ?? '',
                  hint: s.status.hint ?? '',
                  today: money(s.info.usageDaily),
                  month: money(s.info.usageMonthly),
                  total: money(s.info.usage),
                  limit: s.info.limit === null ? '∞' : money(s.info.limit)
                })
              : (s.error ??
                (s.same
                  ? t('shell.top.shared', { from: s.status.sharedFrom ?? 'chat' })
                  : t('shell.top.noKey')))
          }
        >
          <b>{label[s.status.slot]}</b>
          {!s.status.hint
            ? '—'
            : s.same
              ? `= ${s.status.sharedFrom ?? 'chat'}`
              : s.error
                ? t('shell.top.error')
                : money(s.info?.usageDaily)}
        </span>
      ))}
      {spend.length > 0 && (
        <span className="chip total">
          {rich(t('shell.top.today'), { usd: <b>{money(today)}</b> })}
        </span>
      )}
      {balance !== null && (
        <span
          className={`chip${low ? ' warn low' : ''}`}
          title={low ? t('shell.top.lowBalance') : t('shell.top.balanceHint')}
        >
          <b>{t('shell.top.balance')}</b>
          {balance < 0 ? '−' : ''}
          {money(Math.abs(balance))}
        </span>
      )}
    </div>
  )
}

// Обновление из GitHub Releases: чип появляется, только когда есть что ставить. Клик — загрузка,
// тихая установка и перезапуск. Идут генерации — сначала спрашиваем: перезапуск их оборвёт.
function UpdateChip(): React.JSX.Element | null {
  const [s, setS] = useState<UpdateState | null>(null)
  useEffect(() => {
    window.api.update.state().then(setS)
    return window.api.update.onState(setS)
  }, [])
  if (!s || !['available', 'downloading', 'ready'].includes(s.status)) return null
  const install = async (): Promise<void> => {
    if (s.status === 'downloading') return
    const res = await act('update', 'install', () => window.api.update.install(), {
      version: s.version
    })
    if (res?.busy && window.confirm(t('shell.update.confirm', { busy: res.busy })))
      await act('update', 'install forced', () => window.api.update.install(true))
  }
  return (
    <button
      className="chip update"
      title={t('shell.update.hint', { version: s.version ?? '' })}
      onClick={install}
    >
      {s.status === 'downloading'
        ? t('shell.update.downloading', { percent: s.percent ?? 0 })
        : s.status === 'ready'
          ? t('shell.update.ready', { version: s.version ?? '' })
          : t('shell.update.available', { version: s.version ?? '' })}
    </button>
  )
}

export function TopBar({
  view,
  tab,
  tree,
  agents,
  onNavigate,
  onTab
}: {
  view: View
  tab: Tab
  tree: Project[]
  agents: Agent[]
  onNavigate: (v: View) => void
  onTab: (t: Tab) => void
}): React.JSX.Element {
  const agent = view.kind === 'agents' ? agents.find((a) => a.id === view.agentId) : undefined
  const project =
    view.kind === 'project' || view.kind === 'board'
      ? tree.find((p) => p.id === view.projectId)
      : undefined
  const board =
    view.kind === 'board' ? project?.boards.find((b) => b.id === view.boardId) : undefined

  return (
    <header className="top">
      <div className="brand">
        <img className="brand-mark" src={logoMark} alt="" draggable={false} />
        <span className="brand-name">RENDER_BENDER</span>
      </div>
      <nav className="crumbs">
        {view.kind === 'agents' ? (
          agent ? (
            <>
              <a onClick={() => onNavigate({ kind: 'agents' })}>{t('shell.top.agents')}</a>
              <span className="sep">/</span>
              <b>{agent.name}</b>
            </>
          ) : (
            <b>{t('shell.top.agents')}</b>
          )
        ) : view.kind === 'bench' || view.kind === 'spend' || view.kind === 'settings' ? (
          <>
            <span className="muted">{t('shell.top.tools')}</span>
            <span className="sep">/</span>
            <b>
              {view.kind === 'bench'
                ? t('shell.top.bench')
                : view.kind === 'spend'
                  ? t('shell.top.spend')
                  : t('shell.top.settings')}
            </b>
          </>
        ) : (
          <>
            {view.kind === 'org' ? (
              <b>{t('shell.general')}</b>
            ) : (
              <a onClick={() => onNavigate({ kind: 'org' })}>{t('shell.general')}</a>
            )}
            {project && (
              <>
                <span className="sep">/</span>
                {board ? (
                  <a onClick={() => onNavigate({ kind: 'project', projectId: project.id })}>
                    <i className="dot" style={{ background: project.color }} />
                    {project.name}
                  </a>
                ) : (
                  <b>
                    <i className="dot" style={{ background: project.color }} />
                    {project.name}
                  </b>
                )}
              </>
            )}
            {board && (
              <>
                <span className="sep">/</span>
                <b>{board.name}</b>
              </>
            )}
          </>
        )}
      </nav>
      {view.kind !== 'bench' &&
        view.kind !== 'spend' &&
        view.kind !== 'settings' &&
        view.kind !== 'agents' && (
          <nav className="tabs">
            {TABS.map((x) => (
              <button
                key={x.id}
                className={x.id === tab || x.also === tab ? 'on' : ''}
                onClick={() => onTab(x.id)}
              >
                {x.label}
              </button>
            ))}
          </nav>
        )}
      <span className="sp" />
      <UpdateChip />
      <SpendChips onKeys={() => onNavigate({ kind: 'settings' })} />
      <button
        className="icon-btn"
        title={t('shell.top.logsHint')}
        onClick={() => window.api.log.openDir()}
      >
        logs
      </button>
      {/* место под системные кнопки окна (titleBarOverlay) */}
      <span className="wco" />
    </header>
  )
}
