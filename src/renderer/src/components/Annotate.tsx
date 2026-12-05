import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { act, uiLog } from '../lib/log'

type Rect = { x: number; y: number; w: number; h: number; note: string }

export interface Annotated {
  assetId: string
  width: number
  height: number
  label: string
}

const STROKE = '#fff4e0'
const HALO = 'rgba(16, 20, 24, 0.7)'
const BADGE = '#101418'
const BADGE_FG = '#d9a558'

function draw(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  rects: Rect[],
  draft: Rect | null,
  scale: number
): void {
  ctx.canvas.width = Math.round(img.naturalWidth * scale)
  ctx.canvas.height = Math.round(img.naturalHeight * scale)
  ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
  const lw = Math.max(2, ctx.canvas.width / 320)
  const all = draft ? [...rects, draft] : rects
  all.forEach((r, i) => {
    const x = r.x * scale
    const y = r.y * scale
    const w = r.w * scale
    const h = r.h * scale
    // тёмный ореол + светлая линия: рамка видна и на светлой, и на тёмной, и на цветной картинке
    ctx.lineWidth = lw * 2.6
    ctx.strokeStyle = HALO
    ctx.strokeRect(x, y, w, h)
    ctx.lineWidth = lw
    ctx.strokeStyle = STROKE
    if (r === draft) ctx.setLineDash([lw * 3, lw * 2])
    ctx.strokeRect(x, y, w, h)
    ctx.setLineDash([])
    if (r === draft) return
    const size = Math.max(14, ctx.canvas.width / 40)
    // номер над рамкой, а если рамка у верхнего края — внутри
    const by = y - size >= 0 ? y - size : y
    ctx.fillStyle = BADGE
    ctx.fillRect(x, by, size * 1.4, size)
    ctx.fillStyle = BADGE_FG
    ctx.font = `700 ${size * 0.72}px Geist Mono Variable, Consolas, monospace`
    ctx.textBaseline = 'middle'
    ctx.fillText(String(i + 1), x + size * 0.35, by + size / 2)
  })
}

// Пометки на картинке: обвести области и подписать. Результат — новая картинка в хранилище
// с подписями в роли вложения, чтобы LLM видела и рамки, и текст.
export function Annotate({
  assetId,
  onDone,
  onCancel
}: {
  assetId: string
  onDone: (a: Annotated) => void
  onCancel: () => void
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const [rects, setRects] = useState<Rect[]>([])
  const [draft, setDraft] = useState<Rect | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [scale, setScale] = useState(1)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const im = new Image()
    // rb-asset отдаёт CORS-заголовок, иначе canvas станет «грязным» и toBlob откажет
    im.crossOrigin = 'anonymous'
    im.onload = () => {
      img.current = im
      setReady(true)
    }
    im.onerror = () => uiLog('error', 'annotate', 'image load failed', { assetId })
    im.src = `rb-asset://${assetId}`
  }, [assetId])

  // масштаб под размер окна
  useEffect(() => {
    if (!ready || !img.current || !box.current) return
    const fit = (): void => {
      const b = box.current!.getBoundingClientRect()
      const im = img.current!
      setScale(Math.min(1, (b.width - 8) / im.naturalWidth, (b.height - 8) / im.naturalHeight))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [ready])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx && img.current && ready) draw(ctx, img.current, rects, draft, scale)
  }, [rects, draft, scale, ready])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const pos = (e: React.MouseEvent): { x: number; y: number } => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }
  const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
    note: ''
  })

  const finish = async (): Promise<void> => {
    if (!img.current || !rects.length) return
    setBusy(true)
    const off = document.createElement('canvas')
    const ctx = off.getContext('2d')!
    draw(ctx, img.current, rects, null, 1)
    const blob = await new Promise<Blob | null>((r) => off.toBlob(r, 'image/png'))
    if (!blob) {
      setBusy(false)
      return
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const res = await act('annotate', 'save', () => window.api.assets.upload(bytes, 'annotation'), {
      rects: rects.length
    })
    setBusy(false)
    if (!res) return
    if (!res.ok) return void window.alert(res.error)
    const notes = rects.map((r, i) => `${i + 1} — ${r.note.trim() || t('feed.annotate.seeFrame')}`)
    onDone({
      assetId: res.value.id,
      width: res.value.width,
      height: res.value.height,
      label: t('feed.annotate.label', { notes: notes.join('; ') })
    })
  }

  return (
    <div className="anno" onClick={onCancel}>
      <div className="anno-box" onClick={(e) => e.stopPropagation()}>
        <div className="anno-h">
          <b>{t('feed.annotate.title')}</b>
          <span className="mono muted">{t('feed.annotate.hint')}</span>
          <span className="sp" />
          <button className="btn sm" onClick={onCancel}>
            {t('feed.annotate.cancel')}
          </button>
          <button className="btn sm primary" disabled={!rects.length || busy} onClick={finish}>
            {busy ? t('feed.annotate.saving') : t('feed.annotate.done')}
          </button>
        </div>
        <div className="anno-b">
          <div className="anno-canvas" ref={box}>
            {!ready && <span className="mono muted">{t('feed.annotate.loading')}</span>}
            <canvas
              ref={canvas}
              onMouseDown={(e) => {
                start.current = pos(e)
                setDraft({ ...start.current, w: 0, h: 0, note: '' })
              }}
              onMouseMove={(e) => {
                if (start.current) setDraft(norm(start.current, pos(e)))
              }}
              onMouseUp={(e) => {
                if (!start.current) return
                const r = norm(start.current, pos(e))
                start.current = null
                setDraft(null)
                if (r.w > 6 && r.h > 6) setRects((rs) => [...rs, r])
              }}
              onMouseLeave={() => {
                start.current = null
                setDraft(null)
              }}
            />
          </div>
          <aside className="anno-side">
            {rects.length === 0 && <p className="muted">{t('feed.annotate.empty')}</p>}
            {rects.map((r, i) => (
              <div key={i} className="anno-item">
                <i>{i + 1}</i>
                <input
                  autoFocus={i === rects.length - 1}
                  value={r.note}
                  placeholder={t('feed.annotate.notePlaceholder')}
                  onChange={(e) =>
                    setRects(rects.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))
                  }
                />
                <button
                  title={t('feed.annotate.remove')}
                  onClick={() => setRects(rects.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
          </aside>
        </div>
      </div>
    </div>
  )
}
