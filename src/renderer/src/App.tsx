import { useCallback, useEffect, useState } from 'react'
import type { Agent, GenStats, Project } from '../../shared/types'
import { AgentsView } from './components/Agents'
import { Bench } from './components/Bench'
import { LevelView } from './components/LevelView'
import { NotesWidget } from './components/NotesWidget'
import { Onboarding, SettingsView } from './components/Settings'
import { Spend } from './components/Spend'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { t } from './i18n'
import { uiLog } from './lib/log'
import { loadNav, saveNav, scopeOf, validView, type Tab, type View } from './lib/nav'

function scopeLabel(view: View, tree: Project[]): string {
  if (
    view.kind === 'org' ||
    view.kind === 'bench' ||
    view.kind === 'spend' ||
    view.kind === 'settings'
  )
    return t('shell.general')
  if (view.kind === 'agents') return t('shell.general')
  const p = tree.find((x) => x.id === view.projectId)
  if (view.kind === 'project') return p?.name ?? '?'
  return `${p?.name ?? '?'} / ${p?.boards.find((b) => b.id === view.boardId)?.name ?? '?'}`
}

function App(): React.JSX.Element {
  const [nav, setNav] = useState(loadNav)
  const [tree, setTree] = useState<Project[] | null>(null)
  const [benchCount, setBenchCount] = useState(0)
  const [stats, setStats] = useState<GenStats>({ boards: {} })
  // null — список ещё не загружен: экран агента не мигает списком при старте
  const [agentList, setAgents] = useState<Agent[] | null>(null)
  const agents = agentList ?? []
  // null — ещё не знаем; false — ключей нет ни в одном слоте: онбординг
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  // запрос не ушёл без ключа: плашка с переходом к настройкам
  const [keyMissing, setKeyMissing] = useState(false)

  useEffect(() => {
    const load = (): void => {
      window.api.keys.status().then((s) => setHasKey(s.some((k) => !!k.hint)))
    }
    load()
    const offUpdate = window.api.keys.onUpdate(load)
    const offMissing = window.api.keys.onMissing(() => setKeyMissing(true))
    return () => {
      offUpdate()
      offMissing()
    }
  }, [])

  const loadTree = useCallback(async () => {
    setTree(await window.api.tree.list())
  }, [])

  useEffect(() => {
    window.api.tree.list().then(setTree)
    const loadBench = (): void => {
      window.api.bench.list().then((b) => setBenchCount(b.length))
    }
    loadBench()
    return window.api.bench.onUpdate(loadBench)
  }, [])

  // Агенты: сайдбар, шапка и экран агента читают один список. Разбор референсов шлёт события пачками.
  useEffect(() => {
    const loadAgents = (): void => {
      window.api.agents.list().then(setAgents)
    }
    loadAgents()
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.api.agents.onUpdate(() => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          loadAgents()
        }, 200)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])

  // Счётчики генераций и расход по доскам: сайдбар и плитки. Очередь шлёт события пачками.
  useEffect(() => {
    const loadStats = (): void => {
      window.api.gen.stats().then(setStats)
    }
    loadStats()
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.api.gen.onUpdate(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(loadStats, 500)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])

  // Удалённый проект или доска не оставляют интерфейс на несуществующем уровне.
  const view = tree ? validView(nav.view, tree) : nav.view

  useEffect(() => {
    saveNav({ view, tab: nav.tab })
  }, [view, nav.tab])

  const navigate = (v: View): void => {
    uiLog('debug', 'nav', v.kind, v)
    setNav((s) => ({ ...s, view: v }))
  }
  const setTab = (tab: Tab): void => {
    uiLog('debug', 'nav', `tab ${tab}`)
    setNav((s) => ({ ...s, tab }))
  }

  if (!tree || hasKey === null) return <div className="boot mono">{t('shell.boot')}</div>
  if (!hasKey) return <Onboarding onDone={() => setHasKey(true)} />

  return (
    <div className="app">
      <TopBar
        view={view}
        tab={nav.tab}
        tree={tree}
        agents={agents}
        onNavigate={navigate}
        onTab={setTab}
      />
      <Sidebar
        tree={tree}
        agents={agents}
        view={view}
        benchCount={benchCount}
        stats={stats}
        onNavigate={navigate}
        onTab={(tab) => {
          // у инструментов и агентов вкладок нет: банк и работа — уровня «Общее»
          if (
            view.kind === 'bench' ||
            view.kind === 'spend' ||
            view.kind === 'settings' ||
            view.kind === 'agents'
          )
            navigate({ kind: 'org' })
          setTab(tab)
        }}
        onChanged={loadTree}
      />
      <main className="main">
        {view.kind === 'bench' ? (
          <Bench />
        ) : view.kind === 'spend' ? (
          <Spend />
        ) : view.kind === 'settings' ? (
          <SettingsView />
        ) : view.kind === 'agents' && !agentList ? (
          <div />
        ) : view.kind === 'agents' ? (
          <AgentsView
            agentId={view.agentId ?? null}
            agents={agents}
            tree={tree}
            // с доски агента — сразу к её генерациям
            onNavigate={(v) => {
              navigate(v)
              if (v.kind === 'board') setTab('generations')
            }}
            onTreeChanged={loadTree}
          />
        ) : (
          <LevelView
            view={view}
            tab={nav.tab}
            tree={tree}
            stats={stats}
            onNavigate={navigate}
            onTab={setTab}
            onTreeChanged={loadTree}
          />
        )}
      </main>
      {keyMissing && (
        <div className="key-missing" role="alert">
          <span>{t('shell.keyMissing.text')}</span>
          <button
            className="btn sm primary"
            onClick={() => {
              setKeyMissing(false)
              navigate({ kind: 'settings' })
            }}
          >
            {t('shell.keyMissing.open')}
          </button>
          <button className="btn sm" onClick={() => setKeyMissing(false)}>
            ×
          </button>
        </div>
      )}
      <NotesWidget scope={scopeOf(view)} scopeLabel={scopeLabel(view, tree)} />
    </div>
  )
}

export default App
