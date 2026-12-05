import { useCallback, useEffect, useState } from 'react'
import type { SpendReport, SpendRow } from '../../../shared/types'
import { t } from '../i18n'
import { rich } from '../i18n/rich'
import { money } from '../lib/format'
import { Empty, Seg } from './ui'

type Period = 'today' | 'week' | 'month' | 'all'

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: t('tools.spend.periods.today') },
  { value: 'week', label: t('tools.spend.periods.week') },
  { value: 'month', label: t('tools.spend.periods.month') },
  { value: 'all', label: t('tools.spend.periods.all') }
]

const SLOT_LABEL: Record<string, string> = {
  chat: t('tools.spend.slots.chat'),
  image: t('tools.spend.slots.image'),
  meta: t('tools.spend.slots.meta')
}

const KEY = 'rb.spend.period'
const readPeriod = (): Period => {
  try {
    const v = localStorage.getItem(KEY)
    return PERIODS.some((p) => p.value === v) ? (v as Period) : 'week'
  } catch {
    return 'week'
  }
}

// Начало периода по местному времени: «7 дней» — это сегодня и 6 предыдущих дней.
function sinceOf(p: Period): number | null {
  if (p === 'all') return null
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  if (p === 'week') d.setDate(d.getDate() - 6)
  if (p === 'month') d.setDate(d.getDate() - 29)
  return d.getTime()
}

// Строки с полосой, пропорциональной самой дорогой.
function Rows({
  rows,
  show = (r) => r.label
}: {
  rows: SpendRow[]
  show?: (r: SpendRow) => string
}): React.JSX.Element {
  const max = Math.max(...rows.map((r) => r.costUsd), 0.000001)
  if (!rows.length) return <p className="muted mono">{t('tools.spend.noData')}</p>
  return (
    <ul className="srows">
      {rows.map((r) => (
        <li key={`${r.key}|${r.label}`} title={r.sub ? `${r.label} · ${r.sub}` : r.label}>
          <i style={{ width: `${Math.max((r.costUsd / max) * 100, 1.5)}%` }} />
          <span className="n">
            {show(r)}
            {r.sub && <small className="mono"> {r.sub}</small>}
          </span>
          <span className="c mono">{money(r.costUsd)}</span>
          <span className="k mono">{t('tools.spend.rowCalls', { count: r.count })}</span>
        </li>
      ))}
    </ul>
  )
}

function Days({ days }: { days: SpendReport['byDay'] }): React.JSX.Element {
  const max = Math.max(...days.map((d) => d.costUsd), 0.000001)
  if (!days.length) return <p className="muted mono">{t('tools.spend.noData')}</p>
  return (
    <div className="sdays">
      {days.map((d) => (
        <div key={d.day} className="sday" title={`${d.day}: ${money(d.costUsd)}`}>
          <i style={{ height: `${Math.max((d.costUsd / max) * 100, 2)}%` }} />
          <small className="mono">{d.day.slice(5)}</small>
        </div>
      ))}
    </div>
  )
}

// Расходы из журнала: по ключам, проектам, доскам, моделям и дням. Журнал переживает удаление досок.
export function Spend(): React.JSX.Element {
  const [period, setPeriod] = useState(readPeriod)
  const [report, setReport] = useState<SpendReport | null>(null)

  const load = useCallback(() => {
    window.api.spend.report(sinceOf(period)).then(setReport)
  }, [period])

  useEffect(() => {
    load()
    // генерации и ответы чата пишут расход: обновляемся не чаще раза в секунду
    let timer: ReturnType<typeof setTimeout> | null = null
    const bump = (): void => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          load()
        }, 1000)
    }
    const offGen = window.api.gen.onUpdate(bump)
    const offChat = window.api.chat.onUpdate(bump)
    const offBench = window.api.bench.onUpdate(bump)
    // разбор референсов и сборка промптов агентов
    const offAgents = window.api.agents.onUpdate(bump)
    return () => {
      offGen()
      offChat()
      offBench()
      offAgents()
      if (timer) clearTimeout(timer)
    }
  }, [load])

  useEffect(() => {
    try {
      localStorage.setItem(KEY, period)
    } catch {
      // не запоминаем
    }
  }, [period])

  return (
    <section className="panel solo know">
      <div className="panel-h">
        <span className="idx">{t('tools.spend.idx')}</span>
        <Seg options={PERIODS} value={period} onChange={setPeriod} />
        <span className="sp" />
        {report && (
          <span className="mono">
            {rich(
              t('tools.spend.total', {
                calls: t('tools.spend.calls', { count: report.count })
              }),
              { usd: <b>{money(report.totalUsd)}</b> }
            )}
          </span>
        )}
      </div>
      {report && !report.count ? (
        <Empty
          index={t('tools.spend.idx')}
          title={t('tools.spend.emptyTitle')}
          text={t('tools.spend.emptyText')}
        />
      ) : (
        report && (
          <div className="spend-b">
            <section>
              <h3>{t('tools.spend.bySlot')}</h3>
              <Rows rows={report.bySlot} show={(r) => SLOT_LABEL[r.label] ?? r.label} />
            </section>
            <section>
              <h3>{t('tools.spend.byDay')}</h3>
              <Days days={report.byDay} />
            </section>
            <section>
              <h3>{t('tools.spend.byProject')}</h3>
              <Rows rows={report.byProject} />
            </section>
            <section>
              <h3>{t('tools.spend.byModel')}</h3>
              <Rows rows={report.byModel} />
            </section>
            <section className="wide">
              <h3>{t('tools.spend.byBoard')}</h3>
              <Rows rows={report.byBoard} />
            </section>
          </div>
        )
      )}
    </section>
  )
}
