import { useState } from 'react'
import type { Agent, GenStats, Project } from '../../../shared/types'
import { t } from '../i18n'
import { act } from '../lib/log'
import type { Tab, View } from '../lib/nav'
import { InlineInput } from './ui'

type Editing =
  | { kind: 'new-project' }
  | { kind: 'new-board'; projectId: string }
  | { kind: 'rename-project'; id: string }
  | { kind: 'rename-board'; id: string }
  | { kind: 'new-agent' }
  | null

export function Sidebar({
  tree,
  agents,
  view,
  benchCount,
  stats,
  onNavigate,
  onTab,
  onChanged
}: {
  tree: Project[]
  agents: Agent[]
  view: View
  benchCount: number
  stats: GenStats
  onNavigate: (v: View) => void
  // вкладка текущего уровня (из бенчмарка — «Общее»)
  onTab: (t: Tab) => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const [editing, setEditing] = useState<Editing>(null)
  const close = (): void => setEditing(null)
  const count = (boardId: string): number => stats.boards[boardId]?.count ?? 0
  // при удалении генерации и их файлы удаляются (кроме нужных другим доскам, банку и урокам),
  // учёт расходов остаётся
  const gens = (n: number): string => (n ? t('shell.side.gens', { count: n }) : '')

  const createProject = async (name: string): Promise<void> => {
    close()
    const p = await act('tree', 'create project', () => window.api.tree.createProject(name))
    await onChanged()
    if (p) onNavigate({ kind: 'project', projectId: p.id })
  }
  const createBoard = async (projectId: string, name: string): Promise<void> => {
    close()
    const b = await act('tree', 'create board', () => window.api.tree.createBoard(projectId, name))
    await onChanged()
    if (b) onNavigate({ kind: 'board', projectId, boardId: b.id })
  }
  const createAgent = async (name: string): Promise<void> => {
    close()
    const a = await act('agents', 'create', () => window.api.agents.create({ name }))
    if (a) onNavigate({ kind: 'agents', agentId: a.id })
  }
  const rename = async (fn: () => Promise<void>): Promise<void> => {
    close()
    await act('tree', 'rename', fn)
    await onChanged()
  }
  const removeProject = async (p: Project): Promise<void> => {
    const n = p.boards.reduce((s, b) => s + count(b.id), 0)
    const msg = t('shell.side.confirmRemoveProject', {
      name: p.name,
      boards: t('shell.side.boards', { count: p.boards.length }),
      gens: gens(n)
    })
    if (!window.confirm(msg)) return
    await act('tree', 'delete project', () => window.api.tree.deleteProject(p.id), { id: p.id })
    await onChanged()
  }
  const removeBoard = async (id: string, name: string): Promise<void> => {
    if (!window.confirm(t('shell.side.confirmRemoveBoard', { name, gens: gens(count(id)) }))) return
    await act('tree', 'delete board', () => window.api.tree.deleteBoard(id), { id })
    await onChanged()
  }

  return (
    <aside className="side">
      <div className="side-sec">
        <div className="side-h">{t('shell.side.spaces')}</div>
        <button
          className={`row${view.kind === 'org' ? ' on' : ''}`}
          onClick={() => onNavigate({ kind: 'org' })}
        >
          {t('shell.general')}
          <em>{t('shell.side.projects', { n: tree.length })}</em>
        </button>

        {tree.map((p) => (
          <div key={p.id} className="proj">
            {editing?.kind === 'rename-project' && editing.id === p.id ? (
              <InlineInput
                initial={p.name}
                onSubmit={(name) => rename(() => window.api.tree.renameProject(p.id, name))}
                onCancel={close}
              />
            ) : (
              <div
                className={`row proj-row${view.kind === 'project' && view.projectId === p.id ? ' on' : ''}`}
                onClick={() => onNavigate({ kind: 'project', projectId: p.id })}
                onDoubleClick={() => setEditing({ kind: 'rename-project', id: p.id })}
                role="button"
              >
                <i className="dot" style={{ background: p.color }} />
                <span className="name">{p.name}</span>
                <span className="row-acts" onClick={(e) => e.stopPropagation()}>
                  <button
                    title={t('shell.side.newBoard')}
                    onClick={() => setEditing({ kind: 'new-board', projectId: p.id })}
                  >
                    +
                  </button>
                  <button
                    title={t('shell.side.rename')}
                    onClick={() => setEditing({ kind: 'rename-project', id: p.id })}
                  >
                    ✎
                  </button>
                  <button title={t('shell.side.removeProject')} onClick={() => removeProject(p)}>
                    ×
                  </button>
                </span>
              </div>
            )}

            {p.boards.map((b) =>
              editing?.kind === 'rename-board' && editing.id === b.id ? (
                <InlineInput
                  key={b.id}
                  initial={b.name}
                  onSubmit={(name) => rename(() => window.api.tree.renameBoard(b.id, name))}
                  onCancel={close}
                />
              ) : (
                <div
                  key={b.id}
                  className={`row board${view.kind === 'board' && view.boardId === b.id ? ' on' : ''}`}
                  onClick={() => onNavigate({ kind: 'board', projectId: p.id, boardId: b.id })}
                  onDoubleClick={() => setEditing({ kind: 'rename-board', id: b.id })}
                  role="button"
                >
                  <span className="name">{b.name}</span>
                  {count(b.id) > 0 && <em title={t('shell.side.readyImages')}>{count(b.id)}</em>}
                  <span className="row-acts" onClick={(e) => e.stopPropagation()}>
                    <button
                      title={t('shell.side.rename')}
                      onClick={() => setEditing({ kind: 'rename-board', id: b.id })}
                    >
                      ✎
                    </button>
                    <button
                      title={t('shell.side.removeBoard')}
                      onClick={() => removeBoard(b.id, b.name)}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )
            )}

            {editing?.kind === 'new-board' && editing.projectId === p.id ? (
              <InlineInput
                placeholder={t('shell.side.boardName')}
                onSubmit={(name) => createBoard(p.id, name)}
                onCancel={close}
              />
            ) : (
              <button
                className="row add board"
                onClick={() => setEditing({ kind: 'new-board', projectId: p.id })}
              >
                {t('shell.side.addBoard')}
              </button>
            )}
          </div>
        ))}

        {editing?.kind === 'new-project' ? (
          <InlineInput
            placeholder={t('shell.side.projectName')}
            onSubmit={createProject}
            onCancel={close}
          />
        ) : (
          <button className="row add" onClick={() => setEditing({ kind: 'new-project' })}>
            {t('shell.side.addProject')}
          </button>
        )}
      </div>

      <div className="side-sec">
        <div className="side-h">{t('shell.side.agents')}</div>
        <button
          className={`row${view.kind === 'agents' && !view.agentId ? ' on' : ''}`}
          title={t('shell.side.allAgentsHint')}
          onClick={() => onNavigate({ kind: 'agents' })}
        >
          {t('shell.side.allAgents')}
          <em>{agents.length}</em>
        </button>
        {agents.map((a) => (
          <button
            key={a.id}
            className={`row board${view.kind === 'agents' && view.agentId === a.id ? ' on' : ''}`}
            title={a.brief || a.name}
            onClick={() => onNavigate({ kind: 'agents', agentId: a.id })}
          >
            <span className="name">{a.name}</span>
            <em title={t('shell.side.agentStats')}>
              {a.refsReady} · {a.good}/{a.bad}
            </em>
          </button>
        ))}
        {editing?.kind === 'new-agent' ? (
          <InlineInput
            placeholder={t('shell.side.agentName')}
            onSubmit={createAgent}
            onCancel={close}
          />
        ) : (
          <button className="row add" onClick={() => setEditing({ kind: 'new-agent' })}>
            {t('shell.side.addAgent')}
          </button>
        )}
      </div>

      <div className="side-sec">
        <div className="side-h">{t('shell.side.banks')}</div>
        <button className="row" title={t('shell.side.bankHint')} onClick={() => onTab('bank')}>
          {t('shell.side.bank')}
        </button>
        <button className="row" title={t('shell.side.workHint')} onClick={() => onTab('work')}>
          {t('shell.side.work')}
        </button>
        <button className="row" title={t('shell.side.pinnedHint')} onClick={() => onTab('pinned')}>
          {t('shell.side.pinned')}
        </button>
        <button className="row" title={t('shell.side.refsHint')} onClick={() => onTab('refs')}>
          {t('shell.side.refs')}
        </button>
      </div>

      <div className="side-sec">
        <div className="side-h">{t('shell.side.context')}</div>
        <button
          className="row"
          title={t('shell.side.contextHint')}
          onClick={() => onTab('context')}
        >
          {t('shell.side.contextLabel')}
        </button>
        <button className="row" title={t('shell.side.rulesHint')} onClick={() => onTab('rules')}>
          {t('shell.side.rules')}
        </button>
      </div>

      <div className="side-sec">
        <div className="side-h">{t('shell.side.tools')}</div>
        <button
          className={`row${view.kind === 'bench' ? ' on' : ''}`}
          onClick={() => onNavigate({ kind: 'bench' })}
        >
          {t('shell.side.bench')}
          <em>{benchCount}</em>
        </button>
        <button
          className={`row${view.kind === 'spend' ? ' on' : ''}`}
          title={t('shell.side.spendHint')}
          onClick={() => onNavigate({ kind: 'spend' })}
        >
          {t('shell.side.spend')}
        </button>
        <button
          className={`row${view.kind === 'settings' ? ' on' : ''}`}
          title={t('shell.side.settingsHint')}
          onClick={() => onNavigate({ kind: 'settings' })}
        >
          {t('shell.side.settings')}
        </button>
      </div>
    </aside>
  )
}
