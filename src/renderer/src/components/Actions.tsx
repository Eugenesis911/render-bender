import { useEffect, useRef, useState } from 'react'
import { modelShort } from '../../../shared/naming'
import {
  cropAxis,
  cropLoss,
  overlayOnImage,
  type Purpose,
  type Rect
} from '../../../shared/purposes'
import type {
  BankEntry,
  Distilled,
  Generation,
  Scope,
  Sentiment,
  WorkResult
} from '../../../shared/types'
import { t } from '../i18n'
import { money } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { useDialogKeys } from '../lib/dialog'
import { byId, usePurposes } from '../lib/purposes'
import { PurposePicker, ZoneOverlay } from './Purposes'
import { Overlay, Seg } from './ui'

// Превью площадки: картинка, кадр и зоны; кадр двигается мышью вдоль свободной оси.
function CropPreview({
  assetId,
  width,
  height,
  purpose,
  offset,
  onOffset
}: {
  assetId: string
  width: number
  height: number
  purpose: Purpose
  offset: number
  onOffset: (v: number) => void
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ start: number; offset: number } | null>(null)
  const sized = !!purpose.w && !!purpose.h
  const axis = sized ? cropAxis(width, height, purpose.w!, purpose.h!) : null
  const loss = sized ? cropLoss(width, height, purpose.w!, purpose.h!) : 0
  const o = overlayOnImage(purpose, width, height, offset)
  // свободная доля по оси, в процентах картинки
  const free = o ? (axis === 'x' ? 100 - o.crop.w : axis === 'y' ? 100 - o.crop.h : 0) : 0

  const move = (e: React.PointerEvent): void => {
    if (!drag.current || !box.current || !free) return
    const r = box.current.getBoundingClientRect()
    const d =
      axis === 'x'
        ? ((e.clientX - drag.current.start) / r.width) * 100
        : ((e.clientY - drag.current.start) / r.height) * 100
    onOffset(Math.min(1, Math.max(0, drag.current.offset + d / free)))
  }

  return (
    <figure className="cprev">
      <div
        ref={box}
        className={`cprev-img${axis ? ` drag-${axis}` : ''}`}
        // высота около 300px; узкая колонка ужимает ширину, высота следует за пропорцией
        style={{
          aspectRatio: `${width} / ${height}`,
          width: Math.round((300 * width) / height)
        }}
        onPointerDown={(e) => {
          if (!axis) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { start: axis === 'x' ? e.clientX : e.clientY, offset }
        }}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => onOffset(0.5)}
      >
        <img src={`rb-asset://${assetId}`} alt="" draggable={false} />
        {sized && <ZoneOverlay purpose={purpose} width={width} height={height} offset={offset} />}
      </div>
      <figcaption className="mono">
        <b>{purpose.label}</b>
        {sized ? (
          <span>
            {purpose.w}×{purpose.h}
            {loss > 0.005 && t('feed.crop.loss', { pct: Math.round(loss * 100) })}
            {axis && t('feed.crop.drag')}
          </span>
        ) : (
          <span className="bad">{t('feed.crop.noSize')}</span>
        )}
        {loss > 0.26 && (
          <span className="bad">{t('feed.crop.heavy', { aspect: purpose.genAspect ?? '' })}</span>
        )}
      </figcaption>
    </figure>
  )
}

type WorkSource = { kind: 'gen'; g: Generation } | { kind: 'entry'; e: BankEntry }

// «В работу»: назначение обязательно (хотя бы одна площадка), по площадкам выгружаются файлы.
export function WorkDialog({
  source,
  defaults,
  onClose,
  onDone
}: {
  source: WorkSource
  // назначения доски по умолчанию — для картинки, которой ещё нет в банке
  defaults: string[]
  onClose: () => void
  onDone?: (res: WorkResult) => void
}): React.JSX.Element {
  const purposes = byId(usePurposes())
  const [entry, setEntry] = useState<BankEntry | null>(source.kind === 'entry' ? source.e : null)
  const [loaded, setLoaded] = useState(source.kind === 'entry' || !source.g.bank)
  const [title, setTitle] = useState(source.kind === 'entry' ? (source.e.title ?? '') : '')
  const [ids, setIds] = useState<string[]>(source.kind === 'entry' ? source.e.purposeIds : defaults)
  const [crops, setCrops] = useState<Record<string, number>>(
    source.kind === 'entry' ? source.e.crops : {}
  )
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<WorkResult | null>(null)
  const [exportDir, setExportDir] = useState('')

  // картинка уже в банке: подставляем её назначения и кадры
  const bankId = source.kind === 'gen' ? source.g.bank?.id : undefined
  useEffect(() => {
    window.api.settings.get().then((s) => setExportDir(s.exportDir))
    if (!bankId) return
    window.api.bank.get(bankId).then((e) => {
      if (e) {
        setEntry(e)
        setTitle(e.title ?? '')
        if (e.purposeIds.length) setIds(e.purposeIds)
        setCrops(e.crops)
      }
      setLoaded(true)
    })
  }, [bankId])

  const assetId = source.kind === 'gen' ? source.g.assetId! : source.e.assetId
  const width = (source.kind === 'gen' ? source.g.width : source.e.width) ?? 1
  const height = (source.kind === 'gen' ? source.g.height : source.e.height) ?? 1
  const goals = ids.filter((id) => purposes.get(id)?.axis === 'goal')
  const places = ids.filter((id) => purposes.get(id)?.axis === 'placement')
  const sized = places.filter((id) => purposes.get(id)?.w)

  const submit = async (): Promise<void> => {
    if (!places.length || busy) return
    setBusy(true)
    const res = await act(
      'bank',
      'to work',
      () =>
        window.api.bank.toWork({
          ...(entry
            ? { entryId: entry.id }
            : { generationId: source.kind === 'gen' ? source.g.id : undefined }),
          title: title.trim() || null,
          purposeIds: ids,
          crops
        }),
      { purposes: ids }
    )
    setBusy(false)
    if (!res) return
    if (!res.ok) return void window.alert(res.error)
    onDone?.(res.value)
    if (res.value.errors.length) setResult(res.value)
    else onClose()
  }

  useDialogKeys(onClose, submit)

  return (
    <Overlay onClose={onClose}>
      <div className="modal wide work" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('feed.work.idx')}</span>
          <b>{entry?.status === 'work' ? t('feed.work.update') : t('feed.work.take')}</b>
          <span className="mono muted">
            {source.kind === 'gen' ? source.g.fileName : source.e.fileName}
          </span>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="work-b">
          <div className="work-prev">
            {places.length === 0 ? (
              <div className="work-none">
                <img src={`rb-asset://${assetId}`} alt="" />
                <p className="muted">{t('feed.work.hint')}</p>
              </div>
            ) : (
              places.map((id) => (
                <CropPreview
                  key={id}
                  assetId={assetId}
                  width={width}
                  height={height}
                  purpose={purposes.get(id)!}
                  offset={crops[id] ?? 0.5}
                  onOffset={(v) => setCrops((c) => ({ ...c, [id]: Math.round(v * 1000) / 1000 }))}
                />
              ))
            )}
          </div>
          <aside className="work-side">
            <label className="fld">
              <span className="fld-l">{t('feed.work.fileName')}</span>
              <input
                className="inp"
                value={title}
                placeholder={t('feed.work.fileNamePlaceholder')}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="fld">
              <span className="fld-l">
                {t('feed.work.placements')}
                <small>{t('feed.work.required')}</small>
              </span>
              {loaded && (
                <PurposePicker
                  axis="placement"
                  value={places}
                  onChange={(p) => setIds([...goals, ...p])}
                  autoFocus={!places.length}
                />
              )}
            </div>
            <div className="fld">
              <span className="fld-l">{t('feed.work.goals')}</span>
              {loaded && (
                <PurposePicker
                  axis="goal"
                  value={goals}
                  onChange={(g) => setIds([...g, ...places])}
                />
              )}
            </div>
            <p className="mono muted work-dir" title={exportDir}>
              → {exportDir || '…'}
              <br />
              {t('feed.work.path')}
            </p>
            {result && result.errors.length > 0 && (
              <div className="bad">
                {result.errors.map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </div>
            )}
            <span className="sp" />
            <button
              className="btn primary big"
              disabled={!places.length || busy}
              onClick={submit}
              title="Ctrl+Enter"
            >
              {busy
                ? t('feed.work.exporting')
                : sized.length
                  ? t('feed.work.submitFiles', { count: sized.length })
                  : t('feed.work.submit')}
            </button>
          </aside>
        </div>
      </div>
    </Overlay>
  )
}

// Картинка с обведённой областью для LLM: светлая рамка с тёмным ореолом, как в пометках чата.
async function drawRegion(assetId: string, region: Rect): Promise<string | null> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = `rb-asset://${assetId}`
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  const x = (region.x / 100) * c.width
  const y = (region.y / 100) * c.height
  const w = (region.w / 100) * c.width
  const h = (region.h / 100) * c.height
  const lw = Math.max(3, c.width / 300)
  ctx.lineWidth = lw * 2.6
  ctx.strokeStyle = 'rgba(16, 20, 24, 0.7)'
  ctx.strokeRect(x, y, w, h)
  ctx.lineWidth = lw
  ctx.strokeStyle = '#fff4e0'
  ctx.strokeRect(x, y, w, h)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  if (!blob) return null
  const res = await window.api.assets.upload(new Uint8Array(await blob.arrayBuffer()), 'annotation')
  return res.ok ? res.value.id : null
}

type Levels = { board: boolean; project: boolean; org: boolean }

// «Внимание»: оценка, комментарий, область; LLM выводит правило, его можно поправить.
export function AttentionDialog({
  g,
  onClose
}: {
  g: Generation
  onClose: () => void
}): React.JSX.Element {
  const [sentiment, setSentiment] = useState<Sentiment | null>(null)
  const [comment, setComment] = useState('')
  const [region, setRegion] = useState<Rect | null>(null)
  const [draft, setDraft] = useState<Rect | null>(null)
  const [levels, setLevels] = useState<Levels>({ board: true, project: false, org: false })
  const [rule, setRule] = useState<string | null>(null)
  const [modelOnly, setModelOnly] = useState(false)
  const [distilled, setDistilled] = useState<Distilled | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  const scopes: Scope[] = [
    ...(levels.board ? [{ level: 'board' as const, id: g.boardId }] : []),
    ...(levels.project ? [{ level: 'project' as const, id: g.projectId }] : []),
    ...(levels.org ? [{ level: 'org' as const, id: null }] : [])
  ]
  const ready = !!sentiment && !!comment.trim() && scopes.length > 0

  const pos = (e: React.PointerEvent): { x: number; y: number } => {
    const r = box.current!.getBoundingClientRect()
    const cl = (v: number): number => Math.min(100, Math.max(0, v))
    return {
      x: cl(((e.clientX - r.left) / r.width) * 100),
      y: cl(((e.clientY - r.top) / r.height) * 100)
    }
  }
  const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y)
  })

  const runDistill = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const regionAssetId = region ? await drawRegion(g.assetId!, region) : null
      const res = await window.api.lessons.distill({
        generationId: g.id,
        sentiment: sentiment!,
        comment,
        region,
        regionAssetId,
        scopes
      })
      if (res.ok) {
        setDistilled(res.value)
        setRule(res.value.rule)
        setModelOnly(res.value.modelSpecific)
      } else {
        setError(res.error)
        uiLog('warn', 'lessons', 'distill failed', { err: res.error })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }

  const save = async (): Promise<void> => {
    if (!ready || !rule?.trim() || busy) return
    setBusy(true)
    const lesson = await act('lessons', 'create', () =>
      window.api.lessons.create({
        generationId: g.id,
        sentiment: sentiment!,
        comment,
        rule: rule!,
        model: modelOnly ? g.model : null,
        region,
        scopes,
        keywords: distilled?.keywords
      })
    )
    setBusy(false)
    if (lesson) onClose()
  }

  useDialogKeys(onClose, rule === null ? runDistill : save)

  const level = (k: keyof Levels, label: string, hint: string): React.JSX.Element => (
    <label className={levels[k] ? 'on' : ''} title={hint}>
      <input
        type="checkbox"
        checked={levels[k]}
        onChange={(e) => setLevels({ ...levels, [k]: e.target.checked })}
      />
      {label}
      <small>{hint}</small>
    </label>
  )

  return (
    <Overlay onClose={onClose}>
      <div className="modal wide attn" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('feed.attention.idx')}</span>
          <b>{t('feed.attention.title')}</b>
          <span className="mono muted">{g.fileName}</span>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="work-b">
          <div className="attn-img">
            <div
              ref={box}
              className="attn-box"
              style={{
                aspectRatio: `${g.width ?? 1} / ${g.height ?? 1}`,
                width: Math.round((520 * (g.width ?? 1)) / (g.height ?? 1))
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                start.current = pos(e)
                setDraft(null)
              }}
              onPointerMove={(e) => start.current && setDraft(norm(start.current, pos(e)))}
              onPointerUp={(e) => {
                if (!start.current) return
                const r = norm(start.current, pos(e))
                start.current = null
                setDraft(null)
                if (r.w > 2 && r.h > 2) setRegion(r)
              }}
            >
              <img src={`rb-asset://${g.assetId}`} alt="" draggable={false} />
              {(draft ?? region) && (
                <i
                  className={`attn-rect${draft ? ' draft' : ''}`}
                  style={{
                    left: `${(draft ?? region)!.x}%`,
                    top: `${(draft ?? region)!.y}%`,
                    width: `${(draft ?? region)!.w}%`,
                    height: `${(draft ?? region)!.h}%`
                  }}
                />
              )}
            </div>
            <p className="mono muted">
              {region ? (
                <>
                  {t('feed.attention.regionSet')}{' '}
                  <button className="lnk" onClick={() => setRegion(null)}>
                    {t('feed.attention.regionClear')}
                  </button>
                </>
              ) : (
                t('feed.attention.regionHint')
              )}
            </p>
          </div>
          <aside className="work-side">
            <div className="fld">
              <span className="fld-l">{t('feed.attention.rating')}</span>
              <Seg
                options={[
                  { value: 'plus' as const, label: t('feed.attention.plus') },
                  { value: 'minus' as const, label: t('feed.attention.minus') }
                ]}
                value={sentiment ?? ('' as Sentiment)}
                onChange={setSentiment}
              />
            </div>
            <label className="fld">
              <span className="fld-l">{t('feed.attention.comment')}</span>
              <textarea
                className="inp"
                rows={4}
                autoFocus
                value={comment}
                placeholder={t('feed.attention.commentPlaceholder')}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            <div className="fld">
              <span className="fld-l">
                {t('feed.attention.where')}
                <small>{t('feed.attention.several')}</small>
              </span>
              <div className="checks">
                {level(
                  'board',
                  t('feed.attention.board', { name: g.boardName }),
                  t('feed.attention.boardHint')
                )}
                {level(
                  'project',
                  t('feed.attention.project', { name: g.projectName }),
                  t('feed.attention.projectHint')
                )}
                {level('org', t('feed.attention.org'), t('feed.attention.orgHint'))}
              </div>
            </div>
            {rule === null ? (
              <>
                {error && (
                  <div className="bad">
                    {error}{' '}
                    <button className="lnk" onClick={() => setRule(comment.trim())}>
                      {t('feed.attention.writeRule')}
                    </button>
                  </div>
                )}
                <span className="sp" />
                <button
                  className="btn primary big"
                  disabled={!ready || busy}
                  onClick={runDistill}
                  title={t('feed.attention.distillTitle')}
                >
                  {busy ? t('feed.attention.distilling') : t('feed.attention.distill')}
                </button>
              </>
            ) : (
              <>
                <label className="fld">
                  <span className="fld-l">
                    {t('feed.attention.rule')}
                    <small>
                      {distilled
                        ? `LLM${distilled.costUsd !== null ? ` · ${money(distilled.costUsd)}` : ''}`
                        : t('feed.attention.manual')}
                    </small>
                  </span>
                  <textarea
                    className="inp"
                    rows={5}
                    value={rule}
                    onChange={(e) => setRule(e.target.value)}
                  />
                </label>
                <label className="check-line" title={t('feed.attention.modelOnlyTitle')}>
                  <input
                    type="checkbox"
                    checked={modelOnly}
                    onChange={(e) => setModelOnly(e.target.checked)}
                  />
                  {t('feed.attention.modelOnly', { model: modelShort(g.model) })}
                </label>
                <span className="sp" />
                <div className="row-btns">
                  <button className="btn sm" disabled={busy} onClick={() => setRule(null)}>
                    {t('feed.attention.back')}
                  </button>
                  <button
                    className="btn primary"
                    disabled={!rule.trim() || !ready || busy}
                    onClick={save}
                    title="Ctrl+Enter"
                  >
                    {t('feed.attention.save')}
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    </Overlay>
  )
}
