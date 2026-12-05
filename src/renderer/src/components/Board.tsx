import { useCallback, useEffect, useRef, useState } from 'react'
import { fitParams } from '../../../shared/gen'
import { modelShort } from '../../../shared/naming'
import type {
  Agent,
  BankEntry,
  Board,
  ChatMessage,
  ChatModel,
  GenParams,
  GenRef,
  Generation,
  ImageModel,
  PromptVersion
} from '../../../shared/types'
import { loadDraft, rememberLast, saveDraft, type Draft } from '../lib/draft'
import { t } from '../i18n'
import { money } from '../lib/format'
import { clearHandoff, peekHandoff } from '../lib/handoff'
import { act, uiLog } from '../lib/log'
import { byId, usePurposes } from '../lib/purposes'
import { Chat, type Pending, type Streaming } from './Chat'
import { Feed, type BoardActions } from './Feed'
import { GenPanel } from './GenPanel'
import { ContextBar, ThesisDialog, type ThesisSource } from './Context'
import { LessonsBar } from './Knowledge'
import { PurposeChips, PurposePicker } from './Purposes'
import { RuleDialog, RulesBar } from './Rules'
import { Empty, Seg } from './ui'
import { DiffModal, VersionsTree } from './Versions'

// Модель чата хранится в настройках (общая для всех досок). Раньше она жила в localStorage:
// такой выбор переносится в настройки один раз.
const LEGACY_MODEL_KEY = 'rb.chat.model'
const takeLegacyModel = (): string | null => {
  try {
    const v = localStorage.getItem(LEGACY_MODEL_KEY)
    localStorage.removeItem(LEGACY_MODEL_KEY)
    return v || null
  } catch {
    return null
  }
}

// Кто отвечает в чате доски: агент или общий арт-директор. Запоминается по доске.
const agentKey = (boardId: string): string => `rb.chat.agent.${boardId}`
const readAgent = (boardId: string): string | null => {
  try {
    return localStorage.getItem(agentKey(boardId)) || null
  } catch {
    return null
  }
}

type CanvasView = 'feed' | 'tree'
const VIEW_KEY = 'rb.board.view'
const readView = (): CanvasView => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'tree' ? 'tree' : 'feed'
  } catch {
    return 'feed'
  }
}

// Подтверждение перед дорогим запуском.
const CONFIRM_FROM_USD = 1

// Картинки, на которые ссылается промпт версии: из последнего сообщения пользователя с картинками
// до ответа, создавшего версию (LLM нумерует их «image 1, image 2…»). null — в чате картинок не было.
function refsFromChat(messages: ChatMessage[], v: PromptVersion): GenRef[] | null {
  const idx = v.messageId ? messages.findIndex((m) => m.id === v.messageId) : -1
  for (let i = idx; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user') continue
    const images = m.parts.filter(
      (p): p is { type: 'image'; assetId: string; label: string | null } => p.type === 'image'
    )
    if (images.length) return images.map((p) => ({ assetId: p.assetId, role: p.label ?? '' }))
  }
  return null
}

// Над чатом: назначение доски (уходит в компоновку для LLM и в «В работу»), старт от банка, уроки.
function BoardBar({
  board,
  imageModel,
  onChanged
}: {
  board: Board
  imageModel: string
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const purposes = byId(usePurposes())
  const [edit, setEdit] = useState(false)
  const [start, setStart] = useState<BankEntry | null>(null)
  const ids = board.defaultPurposeIds
  const goals = ids.filter((id) => purposes.get(id)?.axis === 'goal')
  const places = ids.filter((id) => purposes.get(id)?.axis === 'placement')

  useEffect(() => {
    if (board.startBankId) window.api.bank.get(board.startBankId).then(setStart)
  }, [board.startBankId])

  const set = async (next: string[]): Promise<void> => {
    await act('board', 'purposes', () => window.api.purposes.setBoardDefaults(board.id, next), {
      ids: next
    })
    await onChanged()
  }

  return (
    <div className="bbar">
      <div className="bbar-row">
        <span className="mono muted" title={t('board.bar.purposeTitle')}>
          {t('board.bar.purpose')}
        </span>
        {ids.length ? (
          <PurposeChips ids={ids} purposes={purposes} max={6} />
        ) : (
          <span className="mono muted">{t('board.bar.notSet')}</span>
        )}
        <button className="lnk mono" onClick={() => setEdit(!edit)}>
          {edit ? t('board.bar.done') : t('board.bar.edit')}
        </button>
      </div>
      {edit && (
        <div className="bbar-edit">
          <PurposePicker axis="placement" value={places} onChange={(p) => set([...goals, ...p])} />
          <PurposePicker axis="goal" value={goals} onChange={(g) => set([...g, ...places])} />
        </div>
      )}
      {start && (
        <div className="bbar-start mono" title={start.prompt}>
          <img src={`rb-asset://${start.assetId}`} alt="" />
          <span>{t('board.bar.startFromBank', { title: start.title ?? start.fileName })}</span>
        </div>
      )}
      <ContextBar boardId={board.id} />
      <RulesBar boardId={board.id} />
      <LessonsBar boardId={board.id} imageModel={imageModel} />
    </div>
  )
}

// Рабочее место доски: слева чат (хром), в центре тёмный холст с лентой генераций или деревом
// версий, справа панель генерации.
export function BoardWorkspace({
  board,
  projectName,
  onBench,
  onTreeChanged
}: {
  board: Board
  projectName: string
  onBench: () => void
  onTreeChanged: () => Promise<void>
}): React.JSX.Element {
  const boardId = board.id
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [versions, setVersions] = useState<PromptVersion[]>([])
  const [streaming, setStreaming] = useState<Record<string, Streaming>>({})
  const [models, setModels] = useState<ChatModel[]>([])
  // '' — настройки ещё не прочитаны (доли миллисекунды): отправка ждёт
  const [model, setModelState] = useState('')
  const setModel = (m: string): void => {
    setModelState(m)
    act('chat', 'model', () => window.api.settings.setChatModel(m), { model: m })
  }
  const [agents, setAgents] = useState<Agent[]>([])
  const [agentId, setAgentId] = useState(() => readAgent(boardId))
  // удалённый агент не остаётся выбранным
  const agent = agents.find((a) => a.id === agentId) ?? null
  const [fromVersion, setFromVersion] = useState<PromptVersion | null>(null)
  const [diff, setDiff] = useState<{ a: PromptVersion; b: PromptVersion } | null>(null)
  const [view, setView] = useState<CanvasView>(readView)
  // картинки, переданные с вкладки «Ассеты», пока доска не была открыта
  const [draft, setDraft] = useState<Draft>(() => {
    const d = loadDraft(boardId)
    const added = peekHandoff(boardId, 'refs').map((x) => ({ assetId: x.assetId, role: x.label }))
    return added.length ? { ...d, refs: [...d.refs, ...added] } : d
  })
  const [chatInitial] = useState<Pending[]>(() =>
    peekHandoff(boardId, 'chat').map(({ assetId, label, width, height }) => ({
      assetId,
      label,
      width,
      height
    }))
  )
  const [ruleFrom, setRuleFrom] = useState<PromptVersion | null>(null)
  // сообщение чата, которое кладём в контекст проекта
  const [ctxFrom, setCtxFrom] = useState<ThesisSource | null>(null)
  const closeCtx = useCallback(() => setCtxFrom(null), [])
  const closeRule = useCallback(() => setRuleFrom(null), [])
  useEffect(() => clearHandoff(boardId), [boardId])
  const [imageModels, setImageModels] = useState<ImageModel[] | null>(null)
  const [imageModelsError, setImageModelsError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)
  // чат сам держит свои вложения; лента кладёт туда картинку через эту функцию
  const chatAttach = useRef<((p: Pending) => void) | null>(null)

  // Компонент монтируется заново на каждую доску (key={boardId} в LevelView),
  // поэтому boardId внутри эффектов не меняется.
  const reload = useCallback(() => {
    Promise.all([window.api.chat.list(boardId), window.api.chat.versions(boardId)]).then(
      ([m, v]) => {
        setMessages(m)
        setVersions(v)
        // текст завершённых ответов теперь в базе
        setStreaming((s) => {
          const live = new Set(m.filter((x) => x.status === 'streaming').map((x) => x.id))
          const next: Record<string, Streaming> = {}
          for (const [k, val] of Object.entries(s)) if (live.has(k)) next[k] = val
          return next
        })
      }
    )
  }, [boardId])

  useEffect(() => {
    reload()
  }, [reload])

  useEffect(() => {
    window.api.chat.models().then((res) => {
      if (res.ok) setModels(res.value)
      else uiLog('warn', 'chat', 'models list failed', { err: res.error })
    })
    window.api.models.list().then((res) => {
      if (!res.ok) {
        setImageModelsError(res.error)
        uiLog('warn', 'gen', 'image models list failed', { err: res.error })
        return
      }
      setImageModels(res.value)
      // сохранённые параметры могли устареть: подгоняем под модель
      setDraft((d) => {
        const m = res.value.find((x) => x.id === d.params.model)
        return m ? { ...d, params: fitParams(m, d.params) } : d
      })
    })
  }, [])

  useEffect(() => {
    const offDelta = window.api.chat.onDelta((d) => {
      if (d.boardId !== boardId) return
      setStreaming((s) => {
        const cur = s[d.messageId] ?? { text: '' }
        return {
          ...s,
          [d.messageId]: {
            text: cur.text + (d.text ?? ''),
            tool: d.tool ?? cur.tool,
            toolChars: d.toolChars ?? cur.toolChars
          }
        }
      })
    })
    const offUpdate = window.api.chat.onUpdate((id) => {
      if (id === boardId) reload()
    })
    return () => {
      offDelta()
      offUpdate()
    }
  }, [boardId, reload])

  useEffect(() => {
    const legacy = takeLegacyModel()
    const settings = legacy ? window.api.settings.setChatModel(legacy) : window.api.settings.get()
    settings.then((s) => setModelState(s.chatModel))
  }, [])

  useEffect(() => {
    const load = (): void => {
      window.api.agents.list().then(setAgents)
    }
    load()
    return window.api.agents.onUpdate(load)
  }, [])

  useEffect(() => {
    try {
      if (agentId) localStorage.setItem(agentKey(boardId), agentId)
      else localStorage.removeItem(agentKey(boardId))
    } catch {
      // не запоминаем
    }
  }, [boardId, agentId])

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      // не запоминаем
    }
  }, [view])

  useEffect(() => {
    saveDraft(boardId, draft)
  }, [boardId, draft])

  const busy = (messages ?? []).some((m) => m.status === 'streaming')

  const send = async (text: string, attachments: Pending[]): Promise<boolean> => {
    if (!model) return false
    const res = await act(
      'chat',
      'send',
      () =>
        window.api.chat.send({
          boardId,
          text,
          attachments: attachments.map((a) => ({ assetId: a.assetId, label: a.label || null })),
          model,
          fromVersionId: fromVersion?.id ?? null,
          imageModel: draft.params.model,
          agentId: agent?.id ?? null
        }),
      { chars: text.length, attachments: attachments.length, model, agent: agent?.name }
    )
    if (!res) return false
    if (!res.ok) {
      window.alert(res.error)
      return false
    }
    setMessages((m) => [...(m ?? []), res.value.user, res.value.assistant])
    setFromVersion(null)
    return true
  }

  const retry = async (id: string): Promise<void> => {
    const res = await act(
      'chat',
      'retry',
      () => window.api.chat.retry(id, model, draft.params.model),
      { id }
    )
    if (!res) return
    if (!res.ok) return void window.alert(res.error)
    setMessages((m) => (m ?? []).map((x) => (x.id === id ? res.value : x)))
  }

  const focus = (v: PromptVersion): void => {
    const el = document.getElementById(`pv-${v.id}`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash')
    requestAnimationFrame(() => el.classList.add('flash'))
  }

  const fork = (v: PromptVersion): void => {
    uiLog('info', 'chat', 'fork', { version: v.number })
    setFromVersion(v)
  }

  // ---- генерация ----

  const fit = (p: GenParams): GenParams => {
    const m = imageModels?.find((x) => x.id === p.model)
    return m ? fitParams(m, p) : p
  }

  // Что генерировать — из версии (текст, кадр, фон, n, картинки из чата);
  // чем — из панели (модель и уровень, то есть пресет). Тратой управляет пользователь, не LLM.
  const fromVersionDraft = (v: PromptVersion, base: Draft): Draft => ({
    ...base,
    versionId: v.id,
    prompt: v.prompt,
    n: v.params.n ?? base.n,
    refs: refsFromChat(messages ?? [], v) ?? base.refs,
    params: fit({
      ...base.params,
      aspectRatio: v.params.aspect_ratio ?? base.params.aspectRatio,
      background: v.params.background && v.params.background !== 'auto' ? v.params.background : null
    })
  })

  const start = async (d: Draft): Promise<void> => {
    const est = await window.api.gen.estimate(d.params)
    const total = est.avgUsd !== null ? est.avgUsd * d.n : null
    if (
      total !== null &&
      total >= CONFIRM_FROM_USD &&
      !window.confirm(t('board.run.confirm', { usd: money(total), count: d.n }))
    )
      return
    setStarting(true)
    setGenError(null)
    const res = await act(
      'gen',
      'start',
      () =>
        window.api.gen.start({
          boardId,
          versionId: d.versionId,
          prompt: d.prompt,
          params: d.params,
          n: d.n,
          refs: d.refs
        }),
      { ...d.params, n: d.n, refs: d.refs.length, versionId: d.versionId }
    )
    setStarting(false)
    if (!res) return
    if (!res.ok) return setGenError(res.error)
    const v = res.value.version
    const next = { ...d, versionId: v.id, prompt: v.prompt }
    setDraft(next)
    rememberLast(next)
    // правка в панели могла создать версию: дерево и номера в чате должны её видеть
    if (!versions.some((x) => x.id === v.id)) reload()
  }

  const generateVersion = (v: PromptVersion): void => {
    const d = fromVersionDraft(v, draft)
    setDraft(d)
    start(d)
  }

  const boardActions: BoardActions = {
    toPanel: (g: Generation, v: PromptVersion) =>
      setDraft({
        ...draft,
        versionId: v.id,
        prompt: v.prompt,
        refs: g.refs,
        params: fit({
          model: g.model,
          aspectRatio: g.aspectRatio,
          quality: g.quality,
          resolution: g.resolution,
          background: g.background
        })
      }),
    toRefs: (g) => {
      uiLog('info', 'gen', 'feed → refs', { id: g.id })
      setDraft({ ...draft, refs: [...draft.refs, { assetId: g.assetId!, role: '' }] })
    },
    toChat: (g, v) => {
      uiLog('info', 'gen', 'feed → chat', { id: g.id, version: v.number })
      chatAttach.current?.({
        assetId: g.assetId!,
        label: t('board.run.resultLabel', {
          n: v.number,
          model: modelShort(g.model),
          level: g.quality ?? g.resolution ?? ''
        }).trim(),
        width: g.width ?? 0,
        height: g.height ?? 0
      })
      setFromVersion(v)
    },
    loadVersion: (v) => setDraft(fromVersionDraft(v, draft)),
    focusVersion: focus
  }

  const genHint = `${modelShort(draft.params.model)} · ${draft.params.quality ?? draft.params.resolution ?? '—'}`

  if (!messages) return <div className="split board" />

  const toggle = (
    <Seg
      options={[
        { value: 'feed' as const, label: t('board.view.feed') },
        { value: 'tree' as const, label: t('board.view.tree', { count: versions.length }) }
      ]}
      value={view}
      onChange={setView}
    />
  )

  return (
    <div className="split board">
      <section className="panel chat">
        <Chat
          boardId={boardId}
          projectId={board.projectId}
          initialPending={chatInitial}
          messages={messages}
          versions={versions}
          streaming={streaming}
          busy={busy}
          fromVersion={fromVersion}
          onClearFrom={() => setFromVersion(null)}
          models={models}
          model={model}
          onModel={setModel}
          imageModel={draft.params.model}
          agents={agents}
          agentId={agent?.id ?? null}
          onAgent={setAgentId}
          onSend={send}
          onStop={(id) => window.api.chat.stop(id)}
          onRetry={retry}
          onDiff={(a, b) => setDiff({ a, b })}
          onFork={fork}
          onGenerate={generateVersion}
          genHint={genHint}
          attachRef={chatAttach}
          onContext={(m) => {
            const text = m.parts
              .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
              .map((p) => p.text)
              .join(' ')
              .trim()
            setCtxFrom({
              text,
              images: m.parts
                .filter(
                  (p): p is { type: 'image'; assetId: string; label: string | null } =>
                    p.type === 'image'
                )
                .map((p) => ({ assetId: p.assetId, caption: p.label ?? '' })),
              sourceLabel: `${board.name}: ${m.role === 'user' ? t('board.ctxSource.mine') : t('board.ctxSource.director')}`,
              boardId
            })
          }}
          bar={<BoardBar board={board} imageModel={draft.params.model} onChanged={onTreeChanged} />}
        />
      </section>
      <section className="canvas">
        {view === 'feed' ? (
          <Feed
            scope={{ level: 'board', id: boardId }}
            toolbar={toggle}
            board={boardActions}
            defaults={board.defaultPurposeIds}
            empty={
              <Empty
                dark
                index={t('board.empty.index')}
                title={t('board.empty.title')}
                text={t('board.empty.text')}
                action={
                  <button className="btn sm" onClick={onBench}>
                    {t('board.empty.bench')}
                  </button>
                }
              />
            }
          />
        ) : (
          <VersionsTree
            versions={versions}
            toolbar={toggle}
            onFocus={focus}
            onDiff={(a, b) => setDiff({ a, b })}
            onFork={fork}
            onRule={setRuleFrom}
            onBench={onBench}
          />
        )}
      </section>
      <GenPanel
        boardId={boardId}
        projectId={board.projectId}
        draft={draft}
        onDraft={setDraft}
        versions={versions}
        models={imageModels}
        modelsError={imageModelsError}
        starting={starting}
        error={genError}
        onStart={() => start(draft)}
      />
      {diff && <DiffModal a={diff.a} b={diff.b} onClose={() => setDiff(null)} />}
      {ctxFrom && (
        <ThesisDialog
          source={ctxFrom}
          scope={{ level: 'project', id: board.projectId }}
          onClose={closeCtx}
        />
      )}
      {ruleFrom && (
        <RuleDialog
          source={{
            versionId: ruleFrom.id,
            title: `v${ruleFrom.number}${ruleFrom.title ? ` ${ruleFrom.title}` : ''}`
          }}
          info={{
            boardId,
            boardName: board.name,
            projectId: board.projectId,
            projectName
          }}
          onClose={closeRule}
        />
      )}
    </div>
  )
}
