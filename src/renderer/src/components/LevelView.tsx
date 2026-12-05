import type { Board, GenStats, Project } from '../../../shared/types'
import { locale, t } from '../i18n'
import { money } from '../lib/format'
import { scopeOf, type Tab, type View } from '../lib/nav'
import { AssetsView } from './Assets'
import { BankView } from './Bank'
import { BoardWorkspace } from './Board'
import { ContextView } from './Context'
import { Feed } from './Feed'
import { KnowledgeView } from './Knowledge'
import { RulesView } from './Rules'
import { Empty } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

// Сводка уровня: сколько готовых картинок и сколько потрачено на генерации.
const spent = (s: { count: number; costUsd: number } | undefined): string =>
  s && s.count
    ? t('context.level.spent', { count: s.count, usd: money(s.costUsd) })
    : t('context.level.noGens')

function sum(boards: Board[], stats: GenStats): { count: number; costUsd: number } {
  return boards.reduce(
    (acc, b) => ({
      count: acc.count + (stats.boards[b.id]?.count ?? 0),
      costUsd: acc.costUsd + (stats.boards[b.id]?.costUsd ?? 0)
    }),
    { count: 0, costUsd: 0 }
  )
}

function Overview({
  view,
  tree,
  stats,
  onNavigate
}: {
  view: Exclude<Level, { kind: 'board' }>
  tree: Project[]
  stats: GenStats
  onNavigate: (v: View) => void
}): React.JSX.Element {
  if (view.kind === 'org')
    return (
      <div className="overview">
        <div className="ov-h">
          <span className="idx">{t('context.level.projectsIdx')}</span>
          <span className="muted">{tree.length}</span>
          <span className="muted">
            ·{' '}
            {spent(
              sum(
                tree.flatMap((p) => p.boards),
                stats
              )
            )}
          </span>
        </div>
        <div className="tiles">
          {tree.map((p) => (
            <button
              key={p.id}
              className="tile"
              style={{ '--c': p.color } as React.CSSProperties}
              onClick={() => onNavigate({ kind: 'project', projectId: p.id })}
            >
              <span className="tile-bar" />
              <b>{p.name}</b>
              <span className="mono muted">
                {t('context.level.boards', { count: p.boards.length })} ·{' '}
                {spent(sum(p.boards, stats))}
              </span>
              <span className="tile-boards">
                {p.boards.slice(0, 4).map((b) => (
                  <i key={b.id}>{b.name}</i>
                ))}
                {p.boards.length > 4 && <i>+{p.boards.length - 4}</i>}
              </span>
            </button>
          ))}
        </div>
      </div>
    )

  const project = tree.find((p) => p.id === view.projectId)
  if (!project) return <></>
  return (
    <div className="overview">
      <div className="ov-h">
        <span className="idx">{t('context.level.boardsIdx')}</span>
        <span className="muted">{project.boards.length}</span>
        <span className="muted">· {spent(sum(project.boards, stats))}</span>
      </div>
      <div className="tiles">
        {project.boards.map((b) => (
          <button
            key={b.id}
            className="tile"
            style={{ '--c': project.color } as React.CSSProperties}
            onClick={() => onNavigate({ kind: 'board', projectId: project.id, boardId: b.id })}
          >
            <span className="tile-bar" />
            <b>{b.name}</b>
            <span className="mono muted">{spent(stats.boards[b.id])}</span>
            <span className="mono muted">
              {t('context.level.since', {
                date: new Date(b.createdAt).toLocaleDateString(locale())
              })}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

// «Общее» и проект: плитки сверху, под ними общая лента генераций с плашкой проекта или доски.
function LevelFeed({
  view,
  tree,
  stats,
  onNavigate
}: {
  view: Exclude<Level, { kind: 'board' }>
  tree: Project[]
  stats: GenStats
  onNavigate: (v: View) => void
}): React.JSX.Element {
  if (view.kind === 'org' && !tree.length)
    return (
      <section className="panel solo">
        <Empty
          index="/01"
          title={t('context.level.startTitle')}
          text={t('context.level.startText')}
        />
      </section>
    )
  const project = view.kind === 'project' ? tree.find((p) => p.id === view.projectId) : undefined
  if (view.kind === 'project' && !project?.boards.length)
    return (
      <section className="panel solo">
        <Empty
          index={t('context.level.boardsIdx')}
          title={t('context.level.noBoardsTitle')}
          text={t('context.level.noBoardsText')}
        />
      </section>
    )
  return (
    <div className="stack">
      <section className="panel strip">
        <Overview view={view} tree={tree} stats={stats} onNavigate={onNavigate} />
      </section>
      <section className="canvas">
        <Feed
          scope={scopeOf(view)}
          toolbar={
            <span className="mono">
              {view.kind === 'org' ? t('context.level.feedAll') : t('context.level.feedProject')}
            </span>
          }
          onNavigate={onNavigate}
          empty={
            <Empty
              dark
              index={t('context.level.feedIdx')}
              title={t('context.level.feedEmptyTitle')}
              text={t('context.level.feedEmptyText')}
            />
          }
        />
      </section>
    </div>
  )
}

export function LevelView({
  view,
  tab,
  tree,
  stats,
  onNavigate,
  onTab,
  onTreeChanged
}: {
  view: Level
  tab: Tab
  tree: Project[]
  stats: GenStats
  onNavigate: (v: View) => void
  onTab: (t: Tab) => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  if (tab === 'bank' || tab === 'work')
    return (
      <BankView
        key={tab}
        view={view}
        mode={tab}
        tree={tree}
        // из банка на доску — сразу к её генерациям
        onNavigate={(v) => {
          onNavigate(v)
          if (v.kind === 'board') onTab('generations')
        }}
        onTreeChanged={onTreeChanged}
      />
    )
  if (tab === 'pinned' || tab === 'refs')
    return <AssetsView view={view} mode={tab} tree={tree} onNavigate={onNavigate} onTab={onTab} />
  if (tab === 'context') return <ContextView view={view} tree={tree} />
  if (tab === 'knowledge') return <KnowledgeView view={view} onTab={onTab} />
  if (tab === 'rules') return <RulesView view={view} tree={tree} onTab={onTab} />
  if (view.kind !== 'board')
    return <LevelFeed view={view} tree={tree} stats={stats} onNavigate={onNavigate} />
  const project = tree.find((p) => p.id === view.projectId)
  const board = project?.boards.find((b: Board) => b.id === view.boardId)
  if (!project || !board) return <></>
  return (
    <BoardWorkspace
      key={board.id}
      board={board}
      projectName={project.name}
      onBench={() => onNavigate({ kind: 'bench' })}
      onTreeChanged={onTreeChanged}
    />
  )
}
