import { useCallback, useEffect, useState } from 'react'
import { modelShort } from '../../../shared/naming'
import type { BoardLesson, Lesson } from '../../../shared/types'
import { t } from '../i18n'
import { shortTime } from '../lib/format'
import { act } from '../lib/log'
import { scopeOf, type Tab, type View } from '../lib/nav'
import { KnowTabs } from './Rules'
import { Empty } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

// Уроки доски с флагами «выключен здесь» и «действует при выбранной модели».
function useBoardLessons(boardId: string | null, imageModel: string | null): BoardLesson[] {
  const [list, setList] = useState<BoardLesson[]>([])
  const load = useCallback(() => {
    if (boardId) window.api.lessons.forBoard(boardId, imageModel).then(setList)
  }, [boardId, imageModel])
  useEffect(() => {
    load()
    const offLessons = window.api.lessons.onUpdate(load)
    // подбор зависит от брифа: новое сообщение может поменять, какие уроки идут в промпт
    const offChat = window.api.chat.onUpdate((id) => {
      if (id === boardId) load()
    })
    return () => {
      offLessons()
      offChat()
    }
  }, [load, boardId])
  return list
}

const SENT = { plus: '➕', minus: '➖' } as const

function LessonCard({
  l,
  boardId,
  off,
  onChanged
}: {
  l: Lesson
  boardId: string | null
  off: boolean
  onChanged: () => void
}): React.JSX.Element {
  // правку из базы приносит новый key (id + правило)
  const [rule, setRule] = useState(l.rule)
  const save = async (): Promise<void> => {
    if (rule.trim() === l.rule) return
    if (!rule.trim()) return setRule(l.rule)
    await act('lessons', 'edit rule', () => window.api.lessons.update(l.id, { rule }))
    onChanged()
  }
  return (
    <article className={`lcard ${l.sentiment}${!l.active || off ? ' dim' : ''}`}>
      {l.assetId && (
        <div className="lthumb">
          <img src={`rb-asset://${l.assetId}`} alt="" loading="lazy" />
          {l.region && (
            <i
              style={{
                left: `${l.region.x}%`,
                top: `${l.region.y}%`,
                width: `${l.region.w}%`,
                height: `${l.region.h}%`
              }}
            />
          )}
        </div>
      )}
      <div className="lbody">
        <div className="lhead mono">
          <b className={`lsent ${l.sentiment}`}>
            {SENT[l.sentiment]}{' '}
            {l.sentiment === 'plus' ? t('context.lessons.plus') : t('context.lessons.minus')}
          </b>
          {l.scopeLabels.map((s) => (
            <i key={s} className="lscope">
              {s}
            </i>
          ))}
          {l.model && (
            <i className="lmodel">{t('context.lessons.only', { model: modelShort(l.model) })}</i>
          )}
          <span className="sp" />
          <span className="muted">{shortTime(l.createdAt)}</span>
        </div>
        <textarea
          className="lrule"
          rows={2}
          value={rule}
          onChange={(e) => setRule(e.target.value)}
          onBlur={save}
        />
        <p className="lcomment">{t('context.quote', { text: l.comment })}</p>
        <div className="lacts mono">
          <label title={t('context.lessons.activeTitle')}>
            <input
              type="checkbox"
              checked={l.active}
              onChange={async (e) => {
                await act('lessons', 'active', () =>
                  window.api.lessons.update(l.id, { active: e.target.checked })
                )
                onChanged()
              }}
            />
            {t('context.active')}
          </label>
          <label title={t('context.lessons.alwaysTitle')}>
            <input
              type="checkbox"
              checked={l.always}
              onChange={async (e) => {
                await act('lessons', 'always', () =>
                  window.api.lessons.update(l.id, { always: e.target.checked })
                )
                onChanged()
              }}
            />
            {t('context.lessons.always')}
          </label>
          {boardId && (
            <label title={t('context.boardOnly')}>
              <input
                type="checkbox"
                checked={off}
                onChange={(e) =>
                  act('lessons', 'board off', () =>
                    window.api.lessons.setBoardOff(boardId, l.id, e.target.checked)
                  )
                }
              />
              {t('context.lessons.boardOff')}
            </label>
          )}
          <span className="sp" />
          <button
            className="lnk"
            onClick={async () => {
              if (!window.confirm(t('context.lessons.confirmRemove'))) return
              await act('lessons', 'remove', () => window.api.lessons.remove(l.id))
              onChanged()
            }}
          >
            {t('context.delete')}
          </button>
        </div>
      </div>
    </article>
  )
}

// Вкладка «Знания»: уроки, действующие на уровне (на доске — общие, проекта и доски).
export function KnowledgeView({
  view,
  onTab
}: {
  view: Level
  onTab: (t: Tab) => void
}): React.JSX.Element {
  const [list, setList] = useState<Lesson[] | null>(null)
  const { level, id } = scopeOf(view)
  const boardId = view.kind === 'board' ? view.boardId : null
  const board = useBoardLessons(boardId, null)
  const off = new Set(board.filter((x) => x.off).map((x) => x.lesson.id))

  const load = useCallback(() => {
    window.api.lessons.list({ level, id }).then(setList)
  }, [level, id])
  useEffect(() => {
    load()
    return window.api.lessons.onUpdate(load)
  }, [load])

  const items = list ?? []
  const active = items.filter((l) => l.active && !off.has(l.id)).length
  return (
    <section className="panel solo know">
      <div className="panel-h">
        <span className="idx">{t('context.lessons.view.idx')}</span>
        <KnowTabs tab="knowledge" onTab={onTab} lessons={items.length} />
        <span className="mono muted">{t('context.lessons.view.active', { count: active })}</span>
      </div>
      {list && !items.length ? (
        <Empty
          index={t('context.lessons.view.idx')}
          title={t('context.lessons.view.emptyTitle')}
          text={t('context.lessons.view.emptyText')}
        />
      ) : (
        <div className="lgrid">
          {items.map((l) => (
            <LessonCard
              key={`${l.id}|${l.rule}`}
              l={l}
              boardId={boardId}
              off={off.has(l.id)}
              onChanged={load}
            />
          ))}
        </div>
      )}
    </section>
  )
}

// Полоса над чатом: какие уроки сейчас уходят в промпт, каждый можно выключить для доски.
export function LessonsBar({
  boardId,
  imageModel
}: {
  boardId: string
  imageModel: string
}): React.JSX.Element | null {
  const list = useBoardLessons(boardId, imageModel)
  const [open, setOpen] = useState(false)
  if (!list.length) return null
  const inPrompt = list.filter((x) => x.picked).length
  const selective = list.some((x) => !x.off && x.applies && !x.picked)
  return (
    <div className={`lbar${open ? ' open' : ''}`}>
      <button
        className="lbar-h mono"
        title={selective ? t('context.lessons.bar.selectiveTitle') : undefined}
        onClick={() => setOpen(!open)}
      >
        {t('context.lessons.bar.head', { picked: inPrompt, total: list.length })}
        {selective && t('context.lessons.bar.selective')} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul>
          {list.map(({ lesson: l, off, applies, picked }) => (
            <li key={l.id} className={picked ? '' : 'dim'}>
              <input
                type="checkbox"
                checked={!off}
                title={off ? t('context.boardOn') : t('context.boardOff')}
                onChange={(e) =>
                  act('lessons', 'board off', () =>
                    window.api.lessons.setBoardOff(boardId, l.id, !e.target.checked)
                  )
                }
              />
              <span className={`lsent ${l.sentiment}`}>{SENT[l.sentiment]}</span>
              <span className="t">
                {l.rule}
                <small className="mono">
                  {l.scopeLabels.join(' · ')}
                  {l.model &&
                    t('context.lessons.bar.onlyModel', { model: modelShort(l.model) }) +
                      (applies ? '' : t('context.lessons.bar.otherModel'))}
                  {!off && applies && !picked && t('context.lessons.bar.notPicked')}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
