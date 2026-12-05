import { useCallback, useEffect, useState } from 'react'
import { LANG_NAMES, LANGS, type Lang } from '../../../shared/i18n'
import type { AppSettings, KeyInfo, KeySlot, KeyStatus, Result } from '../../../shared/types'
import { getLang, setLang, t } from '../i18n'
import { rich } from '../i18n/rich'
import { act } from '../lib/log'

const KEYS_URL = 'https://openrouter.ai/settings/keys'
const CREDITS_URL = 'https://openrouter.ai/settings/credits'

const usd = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : `$${v.toFixed(2)}`

const slotInfo = (slot: KeySlot): { title: string; text: string } => ({
  title: t(`settings.slots.${slot}.title`),
  text: t(`settings.slots.${slot}.text`)
})

// Остаток: лимит ключа и баланс аккаунта (общий для всех ключей).
function InfoLine({ info }: { info: KeyInfo }): React.JSX.Element {
  return (
    <span className="mono key-info">
      {info.label ? `${info.label} · ` : ''}
      {t('settings.info.balance', { usd: usd(info.balance) })}
      {info.limit !== null &&
        t('settings.info.keyLimit', { left: usd(info.limitRemaining), limit: usd(info.limit) })}
      {t('settings.info.today', { usd: usd(info.usageDaily) })}
    </span>
  )
}

// Поле ввода ключа: проверка через OpenRouter /key, только потом сохранение.
function KeyInput({
  slot,
  placeholder,
  onSaved,
  autoFocus
}: {
  slot: KeySlot
  placeholder: string
  onSaved: (info: KeyInfo | null, warning: string | null) => void
  autoFocus?: boolean
}): React.JSX.Element {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (): Promise<void> => {
    if (!value.trim() || busy) return
    setBusy(true)
    setError(null)
    const res = await act('keys', 'set', () => window.api.keys.set(slot, value), { slot })
    setBusy(false)
    if (!res?.ok) return setError(res?.error ?? t('settings.input.saveFailed'))
    setValue('')
    onSaved(res.value.info, res.value.warning)
  }
  return (
    <div className="key-input">
      <div className="key-row">
        <input
          type="password"
          className="mono"
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
        <button className="btn primary" disabled={!value.trim() || busy} onClick={save}>
          {busy ? t('settings.input.checking') : t('settings.input.check')}
        </button>
      </div>
      {error && <p className="key-err">{error}</p>}
    </div>
  )
}

function SlotCard({
  status,
  onChanged
}: {
  status: KeyStatus
  onChanged: () => void
}): React.JSX.Element {
  const [info, setInfo] = useState<KeyInfo | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const own = !!status.hint && !status.sharedFrom
  const { title, text } = slotInfo(status.slot)

  const show = useCallback((res: Result<KeyInfo>) => {
    setInfo(res.ok ? res.value : null)
    setCheckError(res.ok ? null : res.error)
  }, [])
  const check = (): void => {
    window.api.keys.check(status.slot).then(show)
  }

  // ключ сменился: остаток показываем по новому
  useEffect(() => {
    if (own) window.api.keys.check(status.slot).then(show)
  }, [own, status.slot, status.hint, show])

  return (
    <section className="key-card">
      <div className="key-h">
        <b>{title}</b>
        <span className="muted">{text}</span>
        <span className="sp" />
        <code className="mono">{status.slot}</code>
      </div>
      {own ? (
        <div className="key-state">
          <span className="chip">{t('settings.key.hint', { hint: status.hint ?? '' })}</span>
          {status.fromEnv && <span className="chip">{t('settings.key.fromEnv')}</span>}
          {status.plain && (
            <span className="chip warn" title={t('settings.key.plainTitle')}>
              {t('settings.key.plain')}
            </span>
          )}
          {info && <InfoLine info={info} />}
          {checkError && <span className="key-err">{checkError}</span>}
          <span className="sp" />
          <button className="btn sm" onClick={check}>
            {t('settings.key.check')}
          </button>
          {!status.fromEnv && (
            <>
              <button className="btn sm" onClick={() => setEditing((v) => !v)}>
                {t('settings.key.replace')}
              </button>
              <button
                className="btn sm"
                onClick={async () => {
                  await act('keys', 'clear', () => window.api.keys.clear(status.slot))
                  onChanged()
                }}
              >
                {t('settings.key.remove')}
              </button>
            </>
          )}
        </div>
      ) : (
        <p className="muted key-shared">
          {status.sharedFrom
            ? t('settings.key.shared', {
                from: slotInfo(status.sharedFrom).title,
                hint: status.hint ?? ''
              })
            : t('settings.key.none')}
        </p>
      )}
      {(!own || editing) && (
        <KeyInput
          slot={status.slot}
          placeholder={own ? t('settings.input.newKey') : t('settings.input.extraKey')}
          onSaved={(i, w) => {
            setEditing(false)
            setWarning(w)
            if (i) setInfo(i)
            onChanged()
          }}
        />
      )}
      {warning && <p className="key-warn">{warning}</p>}
    </section>
  )
}

export function KeysSection(): React.JSX.Element {
  const [status, setStatus] = useState<KeyStatus[]>([])
  const load = useCallback(() => {
    window.api.keys.status().then(setStatus)
  }, [])
  useEffect(() => {
    load()
    return window.api.keys.onUpdate(load)
  }, [load])

  return (
    <section className="set-sec">
      <h3>{t('settings.keys.title')}</h3>
      <p className="muted">
        {rich(t('settings.keys.intro'), {
          file: <code className="mono">keys.json</code>,
          keys: (
            <a href={KEYS_URL} target="_blank" rel="noreferrer">
              openrouter.ai/settings/keys
            </a>
          ),
          credits: (
            <a href={CREDITS_URL} target="_blank" rel="noreferrer">
              openrouter.ai/settings/credits
            </a>
          )
        })}
      </p>
      <div className="key-list">
        {status.map((s) => (
          <SlotCard key={s.slot} status={s} onChanged={load} />
        ))}
      </div>
    </section>
  )
}

// Язык: как в системе или выбранный. Смена перезагружает окно.
function LangSection(): React.JSX.Element | null {
  const [s, setS] = useState<AppSettings | null>(null)
  useEffect(() => {
    window.api.settings.get().then(setS)
  }, [])
  if (!s) return null
  const choose = (next: Lang | null): void => {
    if (next === s.lang) return
    act('settings', 'lang', () => setLang(next), { lang: next })
  }
  const options: { value: Lang | null; label: string }[] = [
    { value: null, label: t('settings.lang.system', { lang: LANG_NAMES[s.systemLang] }) },
    ...LANGS.map((l) => ({ value: l, label: LANG_NAMES[l] }))
  ]
  return (
    <section className="set-sec">
      <h3>{t('settings.lang.title')}</h3>
      <p className="muted">
        {t('settings.lang.intro')} {t('settings.lang.reload')}
      </p>
      <div className="seg" role="radiogroup" aria-label={t('settings.lang.title')}>
        {options.map((o) => (
          <button
            key={o.value ?? 'system'}
            role="radio"
            aria-checked={o.value === s.lang}
            className={o.value === s.lang ? 'on' : undefined}
            lang={o.value ?? getLang()}
            onClick={() => choose(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </section>
  )
}

export function SettingsView(): React.JSX.Element {
  return (
    <section className="panel solo settings">
      <div className="panel-h">
        <span className="idx">{t('settings.title')}</span>
      </div>
      <div className="set-b">
        <LangSection />
        <KeysSection />
      </div>
    </section>
  )
}

// Первый запуск без ключей: что такое OpenRouter, где взять ключ, поле, проверка.
export function Onboarding({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [saved, setSaved] = useState<{ info: KeyInfo | null; warning: string | null } | null>(null)
  return (
    <div className="onboard">
      <div className="onboard-card">
        <div className="idx">{t('settings.onboard.idx')}</div>
        <h1>{t('settings.onboard.title')}</h1>
        <p>
          {rich(t('settings.onboard.intro'), {
            openrouter: (
              <a href="https://openrouter.ai" target="_blank" rel="noreferrer">
                OpenRouter
              </a>
            )
          })}
        </p>
        <ol>
          <li>
            {rich(t('settings.onboard.step1'), {
              link: (
                <a href={CREDITS_URL} target="_blank" rel="noreferrer">
                  openrouter.ai/settings/credits
                </a>
              )
            })}
          </li>
          <li>
            {rich(t('settings.onboard.step2'), {
              link: (
                <a href={KEYS_URL} target="_blank" rel="noreferrer">
                  openrouter.ai/settings/keys
                </a>
              )
            })}
          </li>
          <li>{t('settings.onboard.step3')}</li>
        </ol>
        {saved ? (
          <div className="onboard-ok">
            <p>
              <b>{t('settings.onboard.saved')}</b>{' '}
              {saved.info ? <InfoLine info={saved.info} /> : saved.warning}
            </p>
            <button className="btn primary big" onClick={onDone}>
              {t('settings.onboard.done')}
            </button>
          </div>
        ) : (
          <KeyInput
            slot="chat"
            placeholder="sk-or-v1-…"
            autoFocus
            onSaved={(info, warning) => setSaved({ info, warning })}
          />
        )}
      </div>
    </div>
  )
}
