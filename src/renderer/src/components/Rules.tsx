import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DistilledRule, LlmRule, Project, RuleKind } from '../../../shared/types'
import { t } from '../i18n'
import { money, shortTime } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { sameScope, scopeOf, type Tab, type View } from '../lib/nav'
import { useBoardRules } from '../lib/rules'
import { levelOptions, type ScopeInfo } from '../lib/scopes'
import { Empty, Overlay, Seg } from './ui'

type Level = Exclude<View, { kind: 'bench' | 'spend' | 'settings' | 'agents' }>

const KIND_LABEL: Record<RuleKind, string> = {
  generation: t('context.rules.kind.generation'),
  chat: t('context.rules.kind.chat')
}

function parseBlocks(text: string): {
  value: Record<string, unknown> | null
  error: string | null
} {
  if (!text.trim()) return { value: null, error: t('context.rules.parse.empty') }
  try {
    const v: unknown = JSON.parse(text)
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      return { value: null, error: t('context.rules.parse.notObject') }
    return { value: v as Record<string, unknown>, error: null }
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : t('context.rules.parse.notJson') }
  }
}

// Правило из рабочего процесса: LLM собирает блоки из ветки версий, всё правится перед сохранением.
export function RuleDialog({
  source,
  edit,
  info,
  onClose
}: {
  // из чего собирать; нет источника — пишем руками
  source?: { versionId?: string; entryId?: string; title: string }
  edit?: LlmRule
  info: ScopeInfo
  onClose: () => void
}): React.JSX.Element {
  const levels = useMemo(() => levelOptions(info), [info])
  const [kind, setKind] = useState<RuleKind>(edit?.kind ?? 'generation')
  const [level, setLevel] = useState(
    edit
      ? (levels.find((l) => sameScope(l.scope, edit.scope))?.value ?? 'keep')
      : info.projectId
        ? 'project'
        : levels[0].value
  )
  const [hint, setHint] = useState('')
  const [name, setName] = useState(edit?.name ?? '')
  const [blocks, setBlocks] = useState(edit?.blocks ? JSON.stringify(edit.blocks, null, 2) : '')
  const [instruction, setInstruction] = useState(edit?.instruction ?? '')
  const [rationale, setRationale] = useState(edit?.rationale ?? '')
  const [distilled, setDistilled] = useState<DistilledRule | null>(null)
  // с источником сначала сборка, без него — сразу поля
  const [showFields, setShowFields] = useState(!source || !!edit)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const json = kind === 'generation' ? parseBlocks(blocks) : { value: null, error: null }
  const canSave =
    !!name.trim() && !busy && (kind === 'generation' ? !json.error : !!instruction.trim())

  const collect = async (): Promise<void> => {
    if (!source) return
    setBusy(true)
    setError(null)
    const res = await act('rules', 'distill', () =>
      window.api.rules.distill({
        kind,
        versionId: source.versionId ?? null,
        entryId: source.entryId ?? null,
        hint
      })
    )
    setBusy(false)
    if (!res) return
    if (!res.ok) {
      setError(res.error)
      uiLog('warn', 'rules', 'distill failed', { err: res.error })
      return
    }
    setDistilled(res.value)
    setName(res.value.name)
    setBlocks(res.value.blocks ? JSON.stringify(res.value.blocks, null, 2) : '')
    setInstruction(res.value.instruction ?? '')
    setRationale(res.value.rationale ?? '')
    setShowFields(true)
  }

  const save = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true)
    const scope = levels.find((l) => l.value === level)?.scope
    const ok = edit
      ? await act('rules', 'update', async () => {
          await window.api.rules.update(edit.id, {
            name,
            ...(kind === 'generation' ? { blocks: json.value } : { instruction }),
            rationale,
            ...(scope && { scope })
          })
          return true
        })
      : await act('rules', 'create', () =>
          window.api.rules.create({
            kind,
            name,
            blocks: json.value,
            instruction: kind === 'chat' ? instruction : null,
            rationale,
            sourceVersionIds: distilled?.sourceVersionIds,
            sourceLabel: distilled?.sourceLabel ?? (source ? source.title : null),
            scope: scope ?? { level: 'org', id: null }
          })
        )
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Overlay onClose={onClose}>
      <div className="modal rule" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('context.rules.dialog.idx')}</span>
          <b>
            {edit
              ? edit.name
              : source
                ? t('context.rules.dialog.from', { title: source.title })
                : t('context.rules.dialog.new')}
          </b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="rule-b">
          {!edit && (
            <div className="fld">
              <span className="fld-l">{t('context.rules.dialog.what')}</span>
              <Seg
                options={[
                  { value: 'generation' as const, label: t('context.rules.dialog.kindGeneration') },
                  { value: 'chat' as const, label: t('context.rules.dialog.kindChat') }
                ]}
                value={kind}
                onChange={setKind}
              />
            </div>
          )}
          <div className="fld">
            <span className="fld-l">{t('context.rules.dialog.where')}</span>
            <div className="checks">
              {levels.map((l) => (
                <label key={l.value} className={level === l.value ? 'on' : ''}>
                  <input
                    type="radio"
                    name="rule-level"
                    checked={level === l.value}
                    onChange={() => setLevel(l.value)}
                  />
                  {l.label}
                </label>
              ))}
            </div>
            {level === 'keep' && edit && (
              <small className="mono muted">
                {t('context.rules.dialog.now', { scope: edit.scopeLabel })}
              </small>
            )}
          </div>
          {source && !edit && (
            <label className="fld">
              <span className="fld-l">
                {t('context.rules.dialog.pattern')}
                <small>{t('context.optional')}</small>
              </span>
              <input
                className="inp"
                value={hint}
                placeholder={t('context.rules.dialog.patternPh')}
                onChange={(e) => setHint(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !showFields && collect()}
              />
            </label>
          )}
          {!showFields && (
            <>
              {error && <div className="bad">{error}</div>}
              <div className="row-btns">
                <button className="lnk mono" onClick={() => setShowFields(true)}>
                  {t('context.rules.dialog.manual')}
                </button>
                <button className="btn primary" disabled={busy} onClick={collect}>
                  {busy ? t('context.rules.dialog.building') : t('context.rules.dialog.build')}
                </button>
              </div>
            </>
          )}
          {showFields && (
            <>
              <label className="fld">
                <span className="fld-l">
                  {t('context.rules.dialog.name')}
                  {distilled && (
                    <small>
                      LLM{distilled.costUsd !== null ? ` · ${money(distilled.costUsd)}` : ''}
                      {distilled.sourceLabel ? ` · ${distilled.sourceLabel}` : ''}
                    </small>
                  )}
                </span>
                <input
                  className="inp"
                  autoFocus={!distilled}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {kind === 'generation' ? (
                <label className="fld">
                  <span className="fld-l">
                    {t('context.rules.dialog.blocks')}
                    <small>{t('context.rules.dialog.blocksHint')}</small>
                  </span>
                  <textarea
                    className="code"
                    rows={10}
                    spellCheck={false}
                    value={blocks}
                    placeholder={
                      '{\n  "style": { "genre": "flat vector" },\n  "negative_prompt": "gradients"\n}'
                    }
                    onChange={(e) => setBlocks(e.target.value)}
                  />
                  {blocks.trim() && json.error && <span className="bad">{json.error}</span>}
                </label>
              ) : (
                <label className="fld">
                  <span className="fld-l">{t('context.rules.dialog.instruction')}</span>
                  <textarea
                    className="inp"
                    rows={4}
                    value={instruction}
                    placeholder={t('context.rules.dialog.instructionPh')}
                    onChange={(e) => setInstruction(e.target.value)}
                  />
                </label>
              )}
              <label className="fld">
                <span className="fld-l">{t('context.rules.dialog.rationale')}</span>
                <textarea
                  className="inp"
                  rows={3}
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                />
              </label>
              <div className="row-btns">
                {source && !edit ? (
                  <button className="lnk mono" disabled={busy} onClick={collect}>
                    {busy
                      ? t('context.rules.dialog.buildingLower')
                      : distilled
                        ? t('context.rules.dialog.rebuild')
                        : t('context.rules.dialog.buildLlm')}
                  </button>
                ) : (
                  <span />
                )}
                <button className="btn primary" disabled={!canSave} onClick={save}>
                  {edit ? t('context.rules.dialog.save') : t('context.rules.dialog.saveRule')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Overlay>
  )
}

function RuleCard({
  r,
  boardId,
  off,
  onEdit
}: {
  r: LlmRule
  boardId: string | null
  off: boolean
  onEdit: (r: LlmRule) => void
}): React.JSX.Element {
  return (
    <article className={`rcard ${r.kind}${!r.active || off ? ' dim' : ''}`}>
      <div className="lhead mono">
        <b className="rkind">{KIND_LABEL[r.kind]}</b>
        <i className="lscope">{r.scopeLabel}</i>
        {r.sourceLabel && (
          <span className="muted">{t('context.rules.card.from', { source: r.sourceLabel })}</span>
        )}
        <span className="sp" />
        <span className="muted">{shortTime(r.updatedAt)}</span>
      </div>
      <h3>{r.name}</h3>
      {r.blocks && <pre>{JSON.stringify(r.blocks, null, 2)}</pre>}
      {r.instruction && <p className="rinstr">{r.instruction}</p>}
      {r.rationale && <p className="lcomment">{r.rationale}</p>}
      <div className="lacts mono">
        <label title={t('context.rules.card.activeTitle')}>
          <input
            type="checkbox"
            checked={r.active}
            onChange={(e) =>
              act('rules', 'active', () =>
                window.api.rules.update(r.id, { active: e.target.checked })
              )
            }
          />
          {t('context.active')}
        </label>
        {boardId && (
          <label title={t('context.boardOnly')}>
            <input
              type="checkbox"
              checked={off}
              onChange={(e) =>
                act('rules', 'board off', () =>
                  window.api.rules.setBoardOff(boardId, r.id, e.target.checked)
                )
              }
            />
            {t('context.rules.card.boardOff')}
          </label>
        )}
        <span className="sp" />
        <button className="lnk" onClick={() => onEdit(r)}>
          {t('context.rules.card.edit')}
        </button>
        <button
          className="lnk"
          onClick={() => {
            if (window.confirm(t('context.rules.card.confirmRemove', { name: r.name })))
              act('rules', 'remove', () => window.api.rules.remove(r.id))
          }}
        >
          {t('context.delete')}
        </button>
      </div>
    </article>
  )
}

// Подвкладки «Знаний»: уроки и правила.
export function KnowTabs({
  tab,
  onTab,
  lessons,
  rules
}: {
  tab: 'knowledge' | 'rules'
  onTab: (t: Tab) => void
  lessons?: number
  rules?: number
}): React.JSX.Element {
  return (
    <Seg
      options={[
        {
          value: 'knowledge' as const,
          label: `${t('context.rules.tabs.lessons')}${lessons !== undefined ? ` · ${lessons}` : ''}`
        },
        {
          value: 'rules' as const,
          label: `${t('context.rules.tabs.rules')}${rules !== undefined ? ` · ${rules}` : ''}`
        }
      ]}
      value={tab}
      onChange={onTab}
    />
  )
}

// Вкладка правил: действующие на уровне, стиль и общение.
export function RulesView({
  view,
  tree,
  onTab
}: {
  view: Level
  tree: Project[]
  onTab: (t: Tab) => void
}): React.JSX.Element {
  const { level, id } = scopeOf(view)
  const boardId = view.kind === 'board' ? view.boardId : null
  const [list, setList] = useState<LlmRule[] | null>(null)
  const [dialog, setDialog] = useState<{ edit?: LlmRule } | null>(null)
  const onBoard = useBoardRules(boardId)
  const off = new Set(onBoard.filter((x) => x.off).map((x) => x.rule.id))

  const load = useCallback(() => {
    window.api.rules.list({ level, id }).then(setList)
  }, [level, id])
  useEffect(() => {
    load()
    return window.api.rules.onUpdate(load)
  }, [load])

  const project = view.kind === 'org' ? undefined : tree.find((p) => p.id === view.projectId)
  const info: ScopeInfo = {
    projectId: project?.id,
    projectName: project?.name,
    boardId,
    boardName: boardId ? project?.boards.find((b) => b.id === boardId)?.name : null
  }
  const items = list ?? []
  const closeDialog = useCallback(() => setDialog(null), [])

  return (
    <section className="panel solo know">
      <div className="panel-h">
        <span className="idx">{t('context.rules.view.idx')}</span>
        <KnowTabs tab="rules" onTab={onTab} rules={items.length} />
        <span className="sp" />
        <button className="btn sm" onClick={() => setDialog({})}>
          {t('context.rules.view.add')}
        </button>
      </div>
      {list && !items.length ? (
        <Empty
          index={t('context.rules.view.emptyIdx')}
          title={t('context.rules.view.emptyTitle')}
          text={t('context.rules.view.emptyText')}
        />
      ) : (
        <div className="rgrid">
          {items.map((r) => (
            <RuleCard
              key={r.id}
              r={r}
              boardId={boardId}
              off={off.has(r.id)}
              onEdit={(edit) => setDialog({ edit })}
            />
          ))}
        </div>
      )}
      {dialog && <RuleDialog edit={dialog.edit} info={info} onClose={closeDialog} />}
    </section>
  )
}

// Полоса над чатом: какие правила действуют на доске, каждое можно выключить.
export function RulesBar({ boardId }: { boardId: string }): React.JSX.Element | null {
  const list = useBoardRules(boardId)
  const [open, setOpen] = useState(false)
  if (!list.length) return null
  const live = list.filter((x) => !x.off).length
  return (
    <div className={`lbar${open ? ' open' : ''}`}>
      <button className="lbar-h mono" onClick={() => setOpen(!open)}>
        {t('context.rules.bar', { live, total: list.length })} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul>
          {list.map(({ rule: r, off }) => (
            <li key={r.id} className={off ? 'dim' : ''}>
              <input
                type="checkbox"
                checked={!off}
                title={off ? t('context.boardOn') : t('context.boardOff')}
                onChange={(e) =>
                  act('rules', 'board off', () =>
                    window.api.rules.setBoardOff(boardId, r.id, !e.target.checked)
                  )
                }
              />
              <span className="rkind mono">{KIND_LABEL[r.kind]}</span>
              <span className="t">
                {r.name}
                <small className="mono">{r.scopeLabel}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
