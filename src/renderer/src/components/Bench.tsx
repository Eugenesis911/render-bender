import { useCallback, useEffect, useMemo, useState } from 'react'
import { benchFileName, modelShort } from '../../../shared/naming'
import type { BenchBatch, BenchCell, BenchRun, ImageModel } from '../../../shared/types'
import { DEFAULT_PROMPT } from '../defaultPrompt'
import { locale, t } from '../i18n'
import { META_916_ZONES, secs } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { Badges, Empty, Field, Seg } from './ui'

const DEFAULT_MODELS = ['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5-sunburst']
const QUALITIES = ['low', 'medium', 'high', 'xhigh', 'max']
const RESOLUTIONS = ['1K', '2K', '4K']
const ASPECTS = ['1:1', '4:5', '3:4', '2:3', '9:16', '16:9', '4:3', '3:2', '21:9']
const BACKGROUNDS = ['auto', 'opaque', 'transparent'] as const

const money = (v: number | null): string => (v === null ? '—' : `$${v.toFixed(3)}`)
const enumValues = (m: ImageModel, key: string): string[] => {
  const p = m.params[key]
  return p?.type === 'enum' ? p.values : []
}
const ratio = (ar: string): number => {
  const [w, h] = ar.split(':').map(Number)
  return w && h ? w / h : 1
}

const ZOOM_KEY = 'rb.bench.zoom'
const readZoom = (): number => {
  try {
    return Number(localStorage.getItem(ZOOM_KEY)) || 1
  } catch {
    return 1
  }
}

function buildCells(
  models: ImageModel[],
  picked: string[],
  qualities: string[],
  resolutions: string[],
  aspect: string,
  background: string
): { cells: BenchCell[]; skipped: string[] } {
  const cells: BenchCell[] = []
  const skipped: string[] = []
  for (const m of models.filter((x) => picked.includes(x.id))) {
    if (!enumValues(m, 'aspect_ratio').includes(aspect)) {
      skipped.push(t('tools.bench.noAspect', { model: m.name, aspect }))
      continue
    }
    const bg =
      background !== 'auto' && enumValues(m, 'background').includes(background)
        ? background
        : undefined
    const q = enumValues(m, 'quality').filter((v) => qualities.includes(v))
    const r = enumValues(m, 'resolution').filter((v) => resolutions.includes(v))
    if (q.length) q.forEach((quality) => cells.push({ model: m.id, quality, background: bg }))
    else if (r.length)
      r.forEach((resolution) => cells.push({ model: m.id, resolution, background: bg }))
    else cells.push({ model: m.id, background: bg })
  }
  return { cells, skipped }
}

function toMarkdown(batch: BenchBatch): string {
  const rows = batch.runs.map(
    (r) =>
      `| ${r.model} | ${r.quality ?? r.resolution ?? '—'} | ${r.width ? `${r.width}×${r.height}` : '—'} | ${money(r.costUsd)} | ${secs(r.latencyMs) || '—'} | ${r.status}${r.error ? ': ' + r.error : ''} |`
  )
  return [
    `Aspect ${batch.aspectRatio}`,
    '',
    t('tools.bench.mdHeader'),
    '|---|---|---|---|---|---|',
    ...rows
  ].join('\n')
}

const fileName = (run: BenchRun, batch: BenchBatch): string =>
  benchFileName(run, batch, batch.runs.indexOf(run) + 1)

async function save(run: BenchRun, batch: BenchBatch): Promise<void> {
  if (!run.assetId) return
  const res = await act('bench', 'save', () =>
    window.api.assets.save(run.assetId!, fileName(run, batch))
  )
  if (res && !res.ok) window.alert(res.error)
}

function RunCard({
  run,
  batch,
  onOpen
}: {
  run: BenchRun
  batch: BenchBatch
  onOpen: () => void
}): React.JSX.Element {
  return (
    <article className={`card ${run.status}`}>
      <div className="thumb" onClick={run.assetId ? onOpen : undefined}>
        {run.assetId ? (
          <img
            src={`rb-asset://${run.assetId}`}
            alt={fileName(run, batch)}
            draggable
            onDragStart={(e) => {
              e.preventDefault()
              window.api.assets.startDrag(run.assetId!, fileName(run, batch))
            }}
          />
        ) : run.status === 'failed' ? (
          <span className="err">{run.error ?? t('tools.bench.error')}</span>
        ) : (
          <div className="prog">
            <i />
            <span>
              {run.status === 'running' ? t('tools.bench.running') : t('tools.bench.queued')}
            </span>
          </div>
        )}
        <Badges run={run} />
        {/* кнопки поверх картинки при наведении: футер узких карточек 9:16 остаётся читаемым */}
        {run.assetId && (
          <div className="acts" onClick={(e) => e.stopPropagation()}>
            <button title={t('tools.bench.saveAs')} onClick={() => save(run, batch)}>
              ↓
            </button>
            <button title={t('tools.bench.open')} onClick={onOpen}>
              ⤢
            </button>
          </div>
        )}
      </div>
      <div
        className="card-f mono"
        title={run.background ? t('tools.bench.background', { bg: run.background }) : undefined}
      >
        <span>{money(run.costUsd)}</span>
        <span>{secs(run.latencyMs)}</span>
      </div>
    </article>
  )
}

function Viewer({
  run,
  batch,
  onClose
}: {
  run: BenchRun
  batch: BenchBatch
  onClose: () => void
}): React.JSX.Element {
  const [zones, setZones] = useState(true)
  const vertical = batch.aspectRatio === '9:16'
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
        <Badges run={run} />
        <span className="mono">{fileName(run, batch)}</span>
        <span className="sp" />
        {vertical && (
          <button className={`btn sm${zones ? ' on' : ''}`} onClick={() => setZones(!zones)}>
            {t('tools.bench.zones')}
          </button>
        )}
        <button className="btn sm" onClick={() => save(run, batch)}>
          {t('tools.bench.save')}
        </button>
        <button className="btn sm" onClick={onClose}>
          Esc
        </button>
      </div>
      <div className="frame" onClick={(e) => e.stopPropagation()}>
        <img src={`rb-asset://${run.assetId}`} alt={fileName(run, batch)} />
        {zones &&
          vertical &&
          META_916_ZONES.map((z, i) => (
            <div
              key={i}
              className="zone"
              style={{
                top: `${z.top}%`,
                left: `${z.left}%`,
                width: `${z.width}%`,
                height: `${z.height}%`
              }}
            />
          ))}
      </div>
    </div>
  )
}

function Batch({
  batch,
  zoom,
  onOpen
}: {
  batch: BenchBatch
  zoom: number
  onOpen: (run: BenchRun) => void
}): React.JSX.Element {
  const total = batch.runs.reduce((s, r) => s + (r.costUsd ?? 0), 0)
  const done = batch.runs.filter((r) => r.status === 'done').length
  // Площадь карточки постоянна: 1:1 ≈ 200px, 9:16 ≈ 150px, 16:9 ≈ 267px при масштабе 1.
  const cw = Math.round(200 * zoom * Math.sqrt(ratio(batch.aspectRatio)))
  const [copied, setCopied] = useState(false)
  return (
    <section
      className="group"
      style={
        { '--cw': `${cw}px`, '--ar': batch.aspectRatio.replace(':', '/') } as React.CSSProperties
      }
    >
      <div className="group-h">
        <b>{batch.aspectRatio}</b>
        <span className="mono">
          {new Date(batch.createdAt).toLocaleString(locale(), {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
          })}{' '}
          · {done}/{batch.runs.length} · {t('tools.bench.total', { usd: money(total) })}
        </span>
        <span className="prompt-peek mono" title={batch.prompt}>
          {batch.prompt.replace(/\s+/g, ' ').slice(0, 90)}
        </span>
        <button
          className="btn sm"
          onClick={() => {
            navigator.clipboard.writeText(toMarkdown(batch))
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? t('tools.bench.copied') : t('tools.bench.copyMd')}
        </button>
      </div>
      <div className="grid">
        {batch.runs.map((r) => (
          <RunCard key={r.id} run={r} batch={batch} onOpen={() => onOpen(r)} />
        ))}
      </div>
    </section>
  )
}

export function Bench(): React.JSX.Element {
  const [models, setModels] = useState<ImageModel[]>([])
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>(DEFAULT_MODELS)
  const [qualities, setQualities] = useState<string[]>(['low', 'medium', 'high'])
  const [resolutions, setResolutions] = useState<string[]>(['1K', '2K'])
  const [aspect, setAspect] = useState('1:1')
  const [background, setBackground] = useState<string>('auto')
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [batches, setBatches] = useState<BenchBatch[]>([])
  const [error, setError] = useState<string | null>(null)
  const [viewer, setViewer] = useState<{ runId: number; batchId: string } | null>(null)
  const [zoom, setZoom] = useState(readZoom)

  const refresh = useCallback(() => {
    window.api.bench.list().then(setBatches)
  }, [])

  useEffect(() => {
    window.api.models.list().then((res) => {
      if (res.ok) setModels(res.value.filter((m) => m.params.aspect_ratio))
      else {
        setModelsError(res.error)
        uiLog('warn', 'bench', 'models list failed', { err: res.error })
      }
    })
    refresh()
    return window.api.bench.onUpdate(refresh)
  }, [refresh])

  useEffect(() => {
    try {
      localStorage.setItem(ZOOM_KEY, String(zoom))
    } catch {
      // не запоминаем
    }
  }, [zoom])

  const { cells, skipped } = useMemo(
    () => buildCells(models, picked, qualities, resolutions, aspect, background),
    [models, picked, qualities, resolutions, aspect, background]
  )

  const toggle = (list: string[], set: (v: string[]) => void, v: string): void =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const start = async (): Promise<void> => {
    if (!window.confirm(t('tools.bench.confirmStart', { count: cells.length }))) return
    setError(null)
    const res = await act(
      'bench',
      'start',
      () => window.api.bench.start({ prompt, aspectRatio: aspect, cells }),
      {
        cells: cells.length,
        aspect
      }
    )
    if (res && !res.ok) setError(res.error)
  }

  const shownModels = models.filter(
    (m) => picked.includes(m.id) || /gpt-image-2\.5|nano-banana|gemini-3/.test(m.id)
  )
  const open = viewer && batches.find((b) => b.id === viewer.batchId)
  const openRun = open && open.runs.find((r) => r.id === viewer.runId)

  return (
    <div className="split">
      <aside className="panel form">
        <div className="panel-h">
          <span className="idx">/bench</span>
          <b>{t('tools.bench.title')}</b>
        </div>
        <div className="panel-b">
          <Field
            label={t('tools.bench.prompt')}
            hint={t('tools.bench.chars', { n: prompt.length })}
          >
            <textarea
              className="code"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={12}
              spellCheck={false}
            />
          </Field>
          <Field label={t('tools.bench.models')}>
            {modelsError && <div className="bad">{modelsError}</div>}
            {!models.length && !modelsError && (
              <div className="muted">{t('tools.bench.loadingModels')}</div>
            )}
            <div className="checks">
              {shownModels.map((m) => (
                <label key={m.id} className={picked.includes(m.id) ? 'on' : ''}>
                  <input
                    type="checkbox"
                    checked={picked.includes(m.id)}
                    onChange={() => toggle(picked, setPicked, m.id)}
                  />
                  <span>{modelShort(m.id)}</span>
                  <small>{m.id.split('/')[0]}</small>
                </label>
              ))}
            </div>
          </Field>
          <Field label="quality" hint="GPT Image">
            <Seg
              options={QUALITIES.map((value) => ({ value }))}
              value={qualities}
              onChange={(v) => toggle(qualities, setQualities, v)}
            />
          </Field>
          <Field label="resolution" hint="Nano Banana">
            <Seg
              options={RESOLUTIONS.map((value) => ({ value }))}
              value={resolutions}
              onChange={(v) => toggle(resolutions, setResolutions, v)}
            />
          </Field>
          <Field label={t('tools.bench.frame')}>
            <div className="ars">
              {ASPECTS.map((a) => {
                const r = ratio(a)
                return (
                  <button
                    key={a}
                    type="button"
                    className={a === aspect ? 'on' : ''}
                    onClick={() => setAspect(a)}
                  >
                    <i
                      style={{
                        width: r >= 1 ? 18 : Math.round(18 * r),
                        height: r >= 1 ? Math.round(18 / r) : 18
                      }}
                    />
                    {a}
                  </button>
                )
              })}
            </div>
          </Field>
          <Field label={t('tools.bench.bg')}>
            <Seg
              options={BACKGROUNDS.map((value) => ({ value }))}
              value={background}
              onChange={setBackground}
            />
          </Field>
          {skipped.map((s) => (
            <div key={s} className="muted small">
              {t('tools.bench.skipped', { item: s })}
            </div>
          ))}
          {error && <div className="bad">{error}</div>}
        </div>
        <div className="panel-f">
          <button className="btn primary big" disabled={!cells.length} onClick={start}>
            {t('tools.bench.start', { n: cells.length })}
          </button>
        </div>
      </aside>

      <section className="canvas">
        <div className="canvas-h">
          <span className="mono">{t('tools.bench.batches', { n: batches.length })}</span>
          <span className="sp" />
          <label className="zoom mono">
            {t('tools.bench.zoom')}
            <input
              type="range"
              min={0.6}
              max={1.8}
              step={0.1}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
          </label>
        </div>
        <div className="canvas-b">
          {batches.length === 0 && (
            <Empty
              dark
              index={t('tools.bench.emptyIdx')}
              title={t('tools.bench.emptyTitle')}
              text={t('tools.bench.emptyText')}
            />
          )}
          {batches.map((b) => (
            <Batch
              key={b.id}
              batch={b}
              zoom={zoom}
              onOpen={(r) => setViewer({ runId: r.id, batchId: b.id })}
            />
          ))}
        </div>
      </section>

      {open && openRun && <Viewer run={openRun} batch={open} onClose={() => setViewer(null)} />}
    </div>
  )
}
