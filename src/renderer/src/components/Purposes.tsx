import { useEffect, useMemo, useState } from 'react'
import {
  GEN_ASPECTS,
  overlayOnImage,
  type Purpose,
  type PurposeAxis,
  type Zone
} from '../../../shared/purposes'
import { t } from '../i18n'
import { act } from '../lib/log'
import { sizeOf, usePurposes } from '../lib/purposes'
import { Overlay } from './ui'

const AXIS_WORD: Record<PurposeAxis, string> = {
  goal: t('tools.purposes.axis.goal'),
  placement: t('tools.purposes.axis.placement')
}

// Плашки назначений: цели — контуром, площадки — заливкой.
export function PurposeChips({
  ids,
  purposes,
  max = 4
}: {
  ids: string[]
  purposes: Map<string, Purpose>
  max?: number
}): React.JSX.Element | null {
  const list = ids.map((id) => purposes.get(id)).filter((p): p is Purpose => !!p)
  if (!list.length) return null
  return (
    <span className="pchips">
      {list.slice(0, max).map((p) => (
        <i key={p.id} className={`pchip ${p.axis}`} title={`${p.label} ${sizeOf(p)}`.trim()}>
          {p.label}
        </i>
      ))}
      {list.length > max && <i className="pchip more">+{list.length - max}</i>}
    </span>
  )
}

// Комбобокс назначений одной оси: подсказки из справочника, своё значение — «Добавить "…"».
export function PurposePicker({
  axis,
  value,
  onChange,
  autoFocus
}: {
  axis: PurposeAxis
  value: string[]
  onChange: (ids: string[]) => void
  autoFocus?: boolean
}): React.JSX.Element {
  const all = usePurposes()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const own = all.filter((p) => p.axis === axis)
  const picked = value.map((id) => own.find((p) => p.id === id)).filter((p): p is Purpose => !!p)
  const needle = q.trim().toLowerCase()
  const matches = own.filter((p) => !value.includes(p.id) && p.label.toLowerCase().includes(needle))
  const exact = own.some((p) => p.label.toLowerCase() === needle)
  const canAdd = !!needle && !exact

  const pick = (p: Purpose): void => {
    onChange([...value, p.id])
    setQ('')
    setHi(0)
  }
  const add = async (): Promise<void> => {
    const label = q.trim()
    const p = await act('purposes', 'add', () =>
      window.api.purposes.save({ axis, label, w: null, h: null, genAspect: null, zones: [] })
    )
    if (p) pick(p)
  }

  return (
    <div className="ppick">
      {picked.map((p) => (
        <span key={p.id} className={`pchip ${p.axis} on`}>
          {p.label}
          {sizeOf(p) && <small>{sizeOf(p)}</small>}
          <button
            title={t('tools.purposes.remove')}
            onClick={() => onChange(value.filter((id) => id !== p.id))}
          >
            ×
          </button>
        </span>
      ))}
      <span className="ppick-in">
        <input
          value={q}
          autoFocus={autoFocus}
          placeholder={`+ ${AXIS_WORD[axis]}`}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setQ(e.target.value)
            setHi(0)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setHi((h) => Math.min(h + 1, matches.length))
            if (e.key === 'ArrowUp') setHi((h) => Math.max(h - 1, 0))
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              if (matches[hi]) pick(matches[hi])
              else if (canAdd) add()
            }
            if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1))
          }}
        />
        {open && (matches.length > 0 || canAdd) && (
          <ul className="ppick-list">
            {matches.map((p, i) => (
              <li
                key={p.id}
                className={i === hi ? 'hi' : ''}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(p)
                }}
              >
                {p.label}
                {sizeOf(p) && <small>{sizeOf(p)}</small>}
              </li>
            ))}
            {canAdd && (
              <li
                className={`add${hi === matches.length ? ' hi' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  add()
                }}
              >
                {t('tools.purposes.add', { label: q.trim() })}
              </li>
            )}
          </ul>
        )}
      </span>
    </div>
  )
}

// Кадр площадки и опасные зоны поверх картинки. Родитель — position: relative по размеру картинки.
export function ZoneOverlay({
  purpose,
  width,
  height,
  offset = 0.5,
  label = false
}: {
  purpose: Purpose
  width: number
  height: number
  offset?: number
  label?: boolean
}): React.JSX.Element | null {
  const o = overlayOnImage(purpose, width, height, offset)
  if (!o) return null
  const { crop } = o
  const pct = (v: number): string => `${v}%`
  const box = (x: number, y: number, w: number, h: number): React.CSSProperties => ({
    left: pct(x),
    top: pct(y),
    width: pct(w),
    height: pct(h)
  })
  return (
    <div className="zov" aria-hidden>
      {/* то, что уйдёт в кроп, притемнено */}
      <i className="zov-out" style={box(0, 0, 100, crop.y)} />
      <i className="zov-out" style={box(0, crop.y + crop.h, 100, 100 - crop.y - crop.h)} />
      <i className="zov-out" style={box(0, crop.y, crop.x, crop.h)} />
      <i className="zov-out" style={box(crop.x + crop.w, crop.y, 100 - crop.x - crop.w, crop.h)} />
      {o.zones.map((z, i) => (
        <i key={i} className="zone" title={z.note} style={box(z.x, z.y, z.w, z.h)} />
      ))}
      <i className="zov-crop" style={box(crop.x, crop.y, crop.w, crop.h)}>
        {label && <b>{purpose.label}</b>}
      </i>
    </div>
  )
}

const emptyZone = (): Zone => ({ x: 0, y: 0, w: 100, h: 10, note: '' })

type Edit = Omit<Purpose, 'builtin'> & { builtin: boolean; isNew?: boolean }

// Справочник площадок: размер, кадр генерации, опасные зоны. Встроенные правятся и сбрасываются.
export function PlacementsEditor({ onClose }: { onClose: () => void }): React.JSX.Element {
  const all = usePurposes()
  const placements = useMemo(() => all.filter((p) => p.axis === 'placement'), [all])
  const [sel, setSel] = useState<string | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const choose = (p: Purpose): void => {
    setSel(p.id)
    setEdit({ ...p, zones: p.zones.map((z) => ({ ...z })) })
  }
  const current = edit ?? null
  const setZone = (i: number, patch: Partial<Zone>): void => {
    if (current)
      setEdit({
        ...current,
        zones: current.zones.map((z, j) => (j === i ? { ...z, ...patch } : z))
      })
  }

  const save = async (): Promise<void> => {
    if (!current) return
    const saved = await act('purposes', 'save placement', () =>
      window.api.purposes.save({
        id: current.isNew ? undefined : current.id,
        axis: 'placement',
        label: current.label,
        w: current.w,
        h: current.h,
        genAspect: current.genAspect,
        zones: current.zones
      })
    )
    if (saved) choose(saved)
  }
  const remove = async (): Promise<void> => {
    if (!current || current.builtin || current.isNew) return
    if (!window.confirm(t('tools.purposes.confirmRemove', { label: current.label }))) return
    await act('purposes', 'remove', () => window.api.purposes.remove(current.id))
    setEdit(null)
    setSel(null)
  }
  const reset = async (): Promise<void> => {
    if (!current?.builtin) return
    await act('purposes', 'reset', () => window.api.purposes.reset(current.id))
    setEdit(null)
    setSel(null)
  }

  const ratio = current?.w && current?.h ? current.w / current.h : 1

  return (
    <Overlay onClose={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('tools.purposes.idx')}</span>
          <b>{t('tools.purposes.title')}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="pe">
          <div className="pe-list">
            {placements.map((p) => (
              <button
                key={p.id}
                className={`row${sel === p.id ? ' on' : ''}`}
                onClick={() => choose(p)}
              >
                <span className="name">{p.label}</span>
                <em>{sizeOf(p) || t('tools.purposes.noSize')}</em>
              </button>
            ))}
            <button
              className="row add"
              onClick={() => {
                setSel(null)
                setEdit({
                  id: 'new',
                  isNew: true,
                  axis: 'placement',
                  label: '',
                  w: 1080,
                  h: 1080,
                  genAspect: '1:1',
                  zones: [],
                  builtin: false
                })
              }}
            >
              {t('tools.purposes.addPlacement')}
            </button>
          </div>
          {current ? (
            <div className="pe-form">
              <div className="pe-fields">
                <label>
                  {t('tools.purposes.name')}
                  <input
                    value={current.label}
                    onChange={(e) => setEdit({ ...current, label: e.target.value })}
                  />
                </label>
                <label>
                  {t('tools.purposes.width')}
                  <input
                    type="number"
                    value={current.w ?? ''}
                    onChange={(e) =>
                      setEdit({ ...current, w: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </label>
                <label>
                  {t('tools.purposes.height')}
                  <input
                    type="number"
                    value={current.h ?? ''}
                    onChange={(e) =>
                      setEdit({ ...current, h: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </label>
                <label title={t('tools.purposes.genAspectHint')}>
                  {t('tools.purposes.genAspect')}
                  <select
                    value={current.genAspect ?? ''}
                    onChange={(e) => setEdit({ ...current, genAspect: e.target.value || null })}
                  >
                    <option value="">—</option>
                    {GEN_ASPECTS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="pe-body">
                <div className="pe-zones">
                  <div className="fld-l">
                    {t('tools.purposes.zones')}
                    <small>{t('tools.purposes.zonesCols')}</small>
                  </div>
                  {current.zones.map((z, i) => (
                    <div key={i} className="pe-zone">
                      {(['x', 'y', 'w', 'h'] as const).map((k) => (
                        <input
                          key={k}
                          type="number"
                          step={0.1}
                          min={0}
                          max={100}
                          value={z[k]}
                          onChange={(e) => setZone(i, { [k]: Number(e.target.value) })}
                        />
                      ))}
                      <input
                        className="note"
                        value={z.note}
                        placeholder={t('tools.purposes.zonePlaceholder')}
                        onChange={(e) => setZone(i, { note: e.target.value })}
                      />
                      <button
                        title={t('tools.purposes.remove')}
                        onClick={() =>
                          setEdit({ ...current, zones: current.zones.filter((_, j) => j !== i) })
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    className="icon-btn"
                    onClick={() => setEdit({ ...current, zones: [...current.zones, emptyZone()] })}
                  >
                    {t('tools.purposes.addZone')}
                  </button>
                </div>
                <div className="pe-preview">
                  <div
                    className="pe-frame"
                    style={{ aspectRatio: String(ratio), width: ratio >= 1 ? 220 : 220 * ratio }}
                  >
                    <ZoneOverlay
                      purpose={{ ...current, axis: 'placement' }}
                      width={current.w ?? 1}
                      height={current.h ?? 1}
                    />
                  </div>
                </div>
              </div>
              <div className="pe-f">
                {current.builtin && (
                  <button className="btn sm" title={t('tools.purposes.resetHint')} onClick={reset}>
                    {t('tools.purposes.reset')}
                  </button>
                )}
                {!current.builtin && !current.isNew && (
                  <button className="btn sm" onClick={remove}>
                    {t('tools.purposes.delete')}
                  </button>
                )}
                <span className="sp" />
                <button className="btn sm primary" onClick={save}>
                  {t('tools.purposes.save')}
                </button>
              </div>
            </div>
          ) : (
            <p className="pe-empty muted">{t('tools.purposes.empty')}</p>
          )}
        </div>
      </div>
    </Overlay>
  )
}
