import { useEffect, useRef, useState, type ReactNode } from 'react'
import { modelShort } from '../../../shared/naming'
import type {
  Agent,
  ChatMessage,
  ChatModel,
  ChatPreviewInput,
  CostEstimate,
  PromptVersion
} from '../../../shared/types'
import { locale, t } from '../i18n'
import { act, uiLog } from '../lib/log'
import { Markdown } from '../lib/markdown'
import { Annotate, type Annotated } from './Annotate'
import { AssetPicker } from './Assets'
import { PromptCard } from './PromptCard'

export type Pending = { assetId: string; label: string; width: number; height: number }
export type Streaming = { text: string; tool?: string; toolChars?: number }

const DRAG_TYPE = 'text/x-rb-asset'
const FAVORITES = [
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
  'openai/gpt-5.5',
  'google/gemini-3.5-flash'
]

const time = (ms: number): string =>
  new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
const money = (v: number | null): string =>
  v === null ? '' : v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`
const kTokens = (n: number | null): string =>
  n === null ? '' : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)

// Примерная стоимость следующего хода: пересчёт через 400 мс после последней правки.
// Если оценке нельзя верить (нет цены, цена плавающая), main отвечает ошибкой — чип не показываем.
function useEstimate(input: (ChatPreviewInput & { rev: number }) | null): CostEstimate | null {
  const [value, setValue] = useState<CostEstimate | null>(null)
  const key = input ? JSON.stringify(input) : ''
  useEffect(() => {
    if (!key) return
    // rev только меняет ключ: в запрос не идёт
    const req = JSON.parse(key) as ChatPreviewInput & { rev?: number }
    delete req.rev
    let alive = true
    const timer = setTimeout(() => {
      window.api.chat.estimate(req).then((res) => {
        if (!alive) return
        if (!res.ok) uiLog('debug', 'chat', 'no estimate', { reason: res.error })
        setValue(res.ok ? res.value : null)
      })
    }, 400)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [key])
  return key ? value : null
}

export function EstimateChip({
  e,
  prefix = ''
}: {
  e: CostEstimate
  prefix?: string
}): React.JSX.Element {
  const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
  return (
    <span
      className="mono muted llm-est"
      title={t('board.estimate.title', {
        inTokens: k(e.inputTokens),
        inUsd: money(e.inputUsd),
        outTokens: k(e.outputTokens),
        outUsd: money(e.outputUsd),
        tail: e.outputSamples
          ? t('board.estimate.samples', { count: e.outputSamples })
          : t('board.estimate.noSamples')
      })}
    >
      {prefix ? `${prefix} ` : ''}≈ {money(e.usd)}
    </span>
  )
}

// Картинки из файлов, буфера обмена или drop → хранилище.
async function uploadFiles(files: Iterable<File>): Promise<Pending[]> {
  const out: Pending[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const bytes = new Uint8Array(await f.arrayBuffer())
    const res = await act('chat', 'upload', () => window.api.assets.upload(bytes, 'upload'), {
      name: f.name,
      bytes: bytes.byteLength
    })
    if (!res) continue
    if (!res.ok) {
      window.alert(res.error)
      continue
    }
    out.push({
      assetId: res.value.id,
      label: '',
      width: res.value.width,
      height: res.value.height
    })
  }
  return out
}

function Lightbox({
  assetId,
  onClose
}: {
  assetId: string
  onClose: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="viewer" onClick={onClose}>
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span className="mono">{assetId.slice(0, 12)}</span>
        <span className="sp" />
        <button className="btn sm" onClick={onClose}>
          Esc
        </button>
      </div>
      <div className="frame" onClick={(e) => e.stopPropagation()}>
        <img src={`rb-asset://${assetId}`} alt="" />
      </div>
    </div>
  )
}

function Thumb({
  assetId,
  label,
  index,
  onOpen,
  children
}: {
  assetId: string
  label: string | null
  index: number
  onOpen: (id: string) => void
  children?: ReactNode
}): React.JSX.Element {
  return (
    <figure className="att">
      <img
        src={`rb-asset://${assetId}`}
        alt={label ?? ''}
        draggable
        onClick={() => onOpen(assetId)}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, assetId)
          e.dataTransfer.effectAllowed = 'copy'
        }}
      />
      <figcaption className="mono">
        image {index}
        {label && <em>{label}</em>}
      </figcaption>
      {children}
    </figure>
  )
}

function Message({
  m,
  versions,
  streaming,
  isLast,
  model,
  onDiff,
  onFork,
  onRetry,
  onStop,
  onOpen,
  onGenerate,
  genHint,
  onContext
}: {
  m: ChatMessage
  versions: Map<string, PromptVersion>
  streaming: Streaming | undefined
  isLast: boolean
  model: string
  onDiff: (a: PromptVersion, b: PromptVersion) => void
  onFork: (v: PromptVersion) => void
  onRetry: (id: string) => void
  onStop: (id: string) => void
  onOpen: (id: string) => void
  onGenerate?: (v: PromptVersion) => void
  genHint?: string
  onContext?: (m: ChatMessage) => void
}): React.JSX.Element {
  const live = m.status === 'streaming'
  const textParts = m.parts.filter((p): p is { type: 'text'; text: string } => p.type === 'text')
  const text = live ? (streaming?.text ?? '') : textParts.map((p) => p.text).join('\n\n')
  const images = m.parts.filter(
    (p): p is { type: 'image'; assetId: string; label: string | null } => p.type === 'image'
  )
  const ref = m.parts.find(
    (p): p is { type: 'version_ref'; versionId: string } => p.type === 'version_ref'
  )
  const refVersion = ref ? versions.get(ref.versionId) : undefined

  return (
    <div className={`msg ${m.role}${live ? ' live' : ''}${m.agentName ? ' by-agent' : ''}`}>
      <div className="who">
        {m.role === 'user' ? (
          <>
            <b>{t('board.chat.you')}</b>
            {m.agentName && (
              <span
                className="who-agent"
                title={t('board.chat.toAgentTitle', { name: m.agentName })}
              >
                → {m.agentName}
              </span>
            )}
          </>
        ) : m.agentName ? (
          <>
            <i className="who-mark agent" aria-hidden>
              ◈
            </i>
            {/* модель — в подсказке: в узком чате строка занята именем агента */}
            <b
              className="who-agent"
              title={t('board.chat.agentTitle', {
                name: m.agentName,
                model: modelShort(m.model ?? model)
              })}
            >
              {m.agentName}
            </b>
          </>
        ) : (
          <>
            <i className="who-mark" aria-hidden>
              AI
            </i>
            <b>{modelShort(m.model ?? model)}</b>
          </>
        )}
        {m.role === 'assistant' && m.costUsd !== null && (
          <span
            title={t('board.chat.tokensTitle', {
              prompt: m.promptTokens ?? '?',
              completion: m.completionTokens ?? '?'
            })}
          >
            {money(m.costUsd)} · {kTokens(m.promptTokens)}
          </span>
        )}
        <time>{time(m.createdAt)}</time>
        {onContext && !live && (text || images.length > 0) && (
          <button
            className="lnk ctx-btn"
            title={t('board.chat.ctxTitle')}
            onClick={() => onContext(m)}
          >
            {t('board.chat.ctx')}
          </button>
        )}
      </div>
      {refVersion && (
        <span className="vref mono" title={t('board.chat.vrefTitle')}>
          ↩ v{refVersion.number}
        </span>
      )}
      {text && <Markdown text={text} />}
      {live && (
        <div className="live-row mono">
          <i className="cursor" />
          {streaming?.tool
            ? streaming.toolChars
              ? t('board.chat.buildingChars', { count: streaming.toolChars })
              : t('board.chat.building')
            : text
              ? ''
              : t('board.chat.thinking')}
          <button className="lnk" onClick={() => onStop(m.id)}>
            {t('board.chat.stopLink')}
          </button>
        </div>
      )}
      {images.length > 0 && (
        <div className="atts">
          {images.map((p, i) => (
            <Thumb
              key={p.assetId + i}
              assetId={p.assetId}
              label={p.label}
              index={i + 1}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
      {m.parts.map((p) => {
        if (p.type !== 'prompt') return null
        const v = versions.get(p.versionId)
        if (!v) return null
        const parent = v.parentId ? (versions.get(v.parentId) ?? null) : null
        return (
          <PromptCard
            key={p.versionId}
            version={v}
            parent={parent}
            onDiff={onDiff}
            onFork={onFork}
            onGenerate={onGenerate}
            genHint={genHint}
          />
        )
      })}
      {(m.status === 'failed' || m.status === 'stopped') && (
        <div className={`msg-st ${m.status}`}>
          <span>
            {m.status === 'failed' ? (m.error ?? t('board.chat.error')) : t('board.chat.stopped')}
          </span>
          {isLast && (
            <button className="lnk" onClick={() => onRetry(m.id)}>
              {t('board.chat.retry')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function Chat({
  boardId,
  projectId,
  initialPending = [],
  messages,
  versions,
  streaming,
  busy,
  fromVersion,
  onClearFrom,
  models,
  model,
  onModel,
  agents = [],
  agentId = null,
  onAgent,
  onSend,
  onStop,
  onRetry,
  onDiff,
  onFork,
  onGenerate,
  genHint,
  attachRef,
  bar,
  onContext,
  imageModel = null
}: {
  boardId: string
  projectId: string
  // вложения, переданные с вкладки «Ассеты»
  initialPending?: Pending[]
  messages: ChatMessage[]
  versions: PromptVersion[]
  streaming: Record<string, Streaming>
  busy: boolean
  fromVersion: PromptVersion | null
  onClearFrom: () => void
  models: ChatModel[]
  model: string
  onModel: (id: string) => void
  // кто отвечает на следующее сообщение: агент или общий арт-директор (null)
  agents?: Agent[]
  agentId?: string | null
  onAgent?: (id: string | null) => void
  onSend: (text: string, attachments: Pending[]) => Promise<boolean>
  onStop: (id: string) => void
  onRetry: (id: string) => void
  onDiff: (a: PromptVersion, b: PromptVersion) => void
  onFork: (v: PromptVersion) => void
  onGenerate?: (v: PromptVersion) => void
  genHint?: string
  // снаружи (из ленты генераций) можно положить картинку во вложения
  attachRef?: React.RefObject<((p: Pending) => void) | null>
  // полоса под шапкой: назначение доски, уроки
  bar?: ReactNode
  // сообщение — в контекст проекта
  onContext?: (m: ChatMessage) => void
  // модель генерации из панели: от неё зависят уроки в системном промпте
  imageModel?: string | null
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Pending[]>(initialPending)
  const estimate = useEstimate(
    model && !busy
      ? {
          boardId,
          model,
          agentId,
          imageModel,
          text,
          images: pending.length,
          // история изменилась: новый ход дороже
          rev: messages.length
        }
      : null
  )
  const [picker, setPicker] = useState(false)
  const [annotate, setAnnotate] = useState<number | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    if (!attachRef) return
    attachRef.current = (p) => {
      setPending((cur) => [...cur, p])
      input.current?.focus()
    }
    return () => {
      attachRef.current = null
    }
  }, [attachRef])

  const vmap = new Map(versions.map((v) => [v.id, v]))

  // Автопрокрутка, пока пользователь сам не отмотал вверх.
  useEffect(() => {
    const el = list.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages, streaming])

  useEffect(() => {
    if (fromVersion) input.current?.focus()
  }, [fromVersion])

  const send = async (): Promise<void> => {
    if (busy || (!text.trim() && !pending.length)) return
    stick.current = true
    const ok = await onSend(text, pending)
    if (ok) {
      setText('')
      setPending([])
      if (input.current) input.current.style.height = ''
    }
  }

  const addFiles = async (files: Iterable<File>): Promise<void> => {
    const added = await uploadFiles(files)
    if (added.length) setPending((p) => [...p, ...added])
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const assetId = e.dataTransfer.getData(DRAG_TYPE)
    if (assetId) {
      uiLog('info', 'chat', 'attach from chat', { assetId })
      setPending((p) => [...p, { assetId, label: '', width: 0, height: 0 }])
      return
    }
    await addFiles(e.dataTransfer.files)
  }

  const onPaste = async (e: React.ClipboardEvent): Promise<void> => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    e.preventDefault()
    uiLog('info', 'chat', 'paste image', { n: files.length })
    await addFiles(files)
  }

  const autosize = (el: HTMLTextAreaElement): void => {
    el.style.height = ''
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }

  const activeAgent = agents.find((a) => a.id === agentId)
  const last = messages.at(-1)
  const lastCtx = [...messages].reverse().find((m) => m.promptTokens !== null)?.promptTokens ?? null
  const total = messages.reduce((s, m) => s + (m.costUsd ?? 0), 0)
  const current = models.find((m) => m.id === model)
  const fav = FAVORITES.map((id) => models.find((m) => m.id === id)).filter(
    (m): m is ChatModel => !!m
  )
  const rest = models.filter((m) => !FAVORITES.includes(m.id))
  const priceOf = (m: ChatModel): string =>
    m.promptPerM === null ? '' : ` · $${m.promptPerM}/$${m.completionPerM}`

  return (
    <>
      <div className="panel-h">
        <span className="idx">{t('board.chat.index')}</span>
        <b>{t('board.chat.title')}</b>
        <span className="sp" />
        <span className="mono muted">{t('board.chat.count', { count: messages.length })}</span>
      </div>
      {bar}

      <div
        className="msgs"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {messages.length === 0 && (
          <div className="chat-hello">
            <div className="empty-i">{t('board.chat.hello.index')}</div>
            <h2>{t('board.chat.hello.title')}</h2>
            <p>{t('board.chat.hello.text')}</p>
          </div>
        )}
        {messages.map((m) => (
          <Message
            key={m.id}
            m={m}
            versions={vmap}
            streaming={streaming[m.id]}
            isLast={m === last}
            model={model}
            onDiff={onDiff}
            onFork={onFork}
            onRetry={onRetry}
            onStop={onStop}
            onOpen={setOpen}
            onGenerate={onGenerate}
            genHint={genHint}
            onContext={onContext}
          />
        ))}
      </div>

      <div
        className={`composer${dragOver ? ' drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        {(pending.length > 0 || fromVersion) && (
          <div className="refs">
            {fromVersion && (
              <span className="ref vref-chip mono" title={t('board.chat.fromTitle')}>
                {t('board.chat.from', { n: fromVersion.number })}
                <button onClick={onClearFrom}>×</button>
              </span>
            )}
            {pending.map((p, i) => (
              <span key={p.assetId + i} className="ref">
                <img src={`rb-asset://${p.assetId}`} alt="" onClick={() => setOpen(p.assetId)} />
                <span className="ref-n mono">image {i + 1}</span>
                <input
                  value={p.label}
                  placeholder={t('board.chat.rolePlaceholder')}
                  onChange={(e) =>
                    setPending(
                      pending.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
                    )
                  }
                />
                <button title={t('board.chat.annotateTitle')} onClick={() => setAnnotate(i)}>
                  ✎
                </button>
                <button
                  title={t('board.chat.removeTitle')}
                  onClick={() => setPending(pending.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {onAgent && agents.length > 0 && (
          <div className="whom mono" role="group" aria-label={t('board.chat.whomAria')}>
            <span className="muted">{t('board.chat.whom')}</span>
            <button
              className={agentId ? '' : 'on'}
              aria-pressed={!agentId}
              title={t('board.chat.directorTitle')}
              onClick={() => onAgent(null)}
            >
              {t('board.chat.director')}
            </button>
            {agents.map((a) => (
              <button
                key={a.id}
                className={a.id === agentId ? 'on' : ''}
                aria-pressed={a.id === agentId}
                title={`${a.brief || t('board.chat.noBrief')}\n${t('board.chat.agentStats', { refs: a.refsReady, good: a.good, bad: a.bad })}`}
                onClick={() => onAgent(a.id)}
              >
                ◈ {a.name}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={input}
          rows={2}
          value={text}
          placeholder={
            dragOver
              ? t('board.chat.placeholder.drop')
              : activeAgent
                ? t('board.chat.placeholder.agent', { name: activeAgent.name })
                : t('board.chat.placeholder.default')
          }
          onChange={(e) => {
            setText(e.target.value)
            autosize(e.target)
          }}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="composer-f">
          <button
            className="icon-btn"
            title={t('board.chat.attachTitle')}
            onClick={() => fileInput.current?.click()}
          >
            {t('board.chat.file')}
          </button>
          <button
            className="icon-btn"
            title={t('board.chat.banksTitle')}
            onClick={() => setPicker(true)}
          >
            {t('board.chat.banks')}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <select
            className="model-sel mono"
            value={model}
            title={
              current
                ? t('board.chat.modelTitle', { name: current.name, price: priceOf(current) })
                : model
            }
            onChange={(e) => onModel(e.target.value)}
          >
            {!current && <option value={model}>{modelShort(model)}</option>}
            {fav.length > 0 && (
              <optgroup label={t('board.chat.recommended')}>
                {fav.map((m) => (
                  <option key={m.id} value={m.id}>
                    {modelShort(m.id)}
                    {priceOf(m)}
                  </option>
                ))}
              </optgroup>
            )}
            {rest.length > 0 && (
              <optgroup label={t('board.chat.allModels')}>
                {rest.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                    {priceOf(m)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <span className="mono muted stats">
            {lastCtx !== null && `ctx ${kTokens(lastCtx)} · `}
            {total > 0
              ? t('board.chat.spent', { usd: money(total) })
              : t('board.chat.nothingSpent')}
          </span>
          <span className="sp" />
          {estimate && <EstimateChip e={estimate} />}
          {busy ? (
            <button className="btn sm" onClick={() => last && onStop(last.id)}>
              {t('board.chat.stop')}
            </button>
          ) : (
            <button
              className="btn sm primary"
              disabled={!text.trim() && !pending.length}
              onClick={send}
            >
              {t('board.chat.send')}
            </button>
          )}
        </div>
      </div>

      {open && <Lightbox assetId={open} onClose={() => setOpen(null)} />}
      {picker && (
        <AssetPicker
          boardId={boardId}
          projectId={projectId}
          title={t('board.chat.pickerTitle')}
          onPick={(a) => setPending((p) => [...p, a])}
          onClose={() => setPicker(false)}
        />
      )}
      {annotate !== null && pending[annotate] && (
        <Annotate
          assetId={pending[annotate].assetId}
          onCancel={() => setAnnotate(null)}
          onDone={(a: Annotated) => {
            setPending(
              pending.map((p, i) =>
                i === annotate
                  ? { assetId: a.assetId, width: a.width, height: a.height, label: a.label }
                  : p
              )
            )
            setAnnotate(null)
          }}
        />
      )}
    </>
  )
}
