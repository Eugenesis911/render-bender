import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { modelShort } from '../../../shared/naming'
import { t } from '../i18n'

// Фон модального окна в body: стили тёмного холста не протекают внутрь, клик по фону закрывает
// только это окно (в React-дереве клик всплыл бы в родительский просмотрщик).
export function Overlay({
  className = 'modal-bg',
  onClose,
  children
}: {
  className?: string
  onClose: () => void
  children: ReactNode
}): React.JSX.Element {
  return createPortal(
    <div
      className={className}
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      {children}
    </div>,
    document.body
  )
}

// Три плашки на каждой картинке: модель, quality, resolution (реальный размер + параметр модели).
export function Badges({
  run
}: {
  run: {
    model: string
    quality: string | null
    resolution: string | null
    width: number | null
    height: number | null
  }
}): React.JSX.Element {
  const size = run.width ? `${run.width}×${run.height}` : '…'
  return (
    <div className="badges">
      <span title={run.model}>{modelShort(run.model)}</span>
      <span title="quality">{run.quality ?? '—'}</span>
      <span title="resolution">{run.resolution ? `${run.resolution} · ${size}` : size}</span>
    </div>
  )
}

// Сегментный переключатель: одно значение или несколько (multi).
export function Seg<T extends string>({
  options,
  value,
  onChange,
  disabled
}: {
  options: { value: T; label?: ReactNode; title?: string }[]
  value: T | T[]
  onChange: (v: T) => void
  disabled?: boolean
}): React.JSX.Element {
  const on = (v: T): boolean => (Array.isArray(value) ? value.includes(v) : value === v)
  return (
    <div className={`seg${disabled ? ' dis' : ''}`} role="group">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={on(o.value) ? 'on' : ''}
          aria-pressed={on(o.value)}
          title={o.title}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label ?? o.value}
        </button>
      ))}
    </div>
  )
}

export function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="fld">
      <div className="fld-l">
        {label}
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  )
}

export function Empty({
  index,
  title,
  text,
  step,
  action,
  dark
}: {
  index: string
  title: string
  text: ReactNode
  step?: number
  action?: ReactNode
  dark?: boolean
}): React.JSX.Element {
  return (
    <div className={`empty${dark ? ' dark' : ''}`}>
      <div className="empty-i">{index}</div>
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="empty-f">
        {step && <span className="step">{t('shell.ui.step', { step })}</span>}
        {action}
      </div>
    </div>
  )
}

// Поле для создания и переименования прямо в дереве: Enter — сохранить, Esc — отмена.
export function InlineInput({
  initial = '',
  placeholder,
  onSubmit,
  onCancel
}: {
  initial?: string
  placeholder?: string
  onSubmit: (value: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  // Enter и последующий blur при размонтировании не должны создать запись дважды.
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = (fn: () => void): void => {
    if (done.current) return
    done.current = true
    fn()
  }
  const submit = (): void => {
    const v = value.trim()
    finish(v && v !== initial ? () => onSubmit(v) : onCancel)
  }
  return (
    <input
      ref={ref}
      className="inline-input"
      value={value}
      placeholder={placeholder}
      maxLength={80}
      onChange={(e) => setValue(e.target.value)}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') submit()
        if (e.key === 'Escape') finish(onCancel)
      }}
    />
  )
}
