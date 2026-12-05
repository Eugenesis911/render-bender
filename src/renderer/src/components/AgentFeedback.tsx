import { useCallback, useState } from 'react'
import type { Verdict } from '../../../shared/types'
import { useDialogKeys } from '../lib/dialog'
import { t } from '../i18n'
import { act } from '../lib/log'
import { Overlay, Seg } from './ui'

// Что оцениваем: картинка по промпту агента (из ленты) или уже сохранённая оценка (правка).
export interface RateTarget {
  generationId: string | null
  feedbackId?: string
  assetId: string | null
  agentName: string
  comment: string | null
}

const VERDICTS: { value: Verdict; label: string }[] = [
  { value: 'good', label: t('agents.approved') },
  { value: 'bad', label: t('agents.rejected') }
]

// Оценка картинки агента: вердикт и комментарий. Идёт в следующую сборку промптов этого агента.
export function FeedbackDialog({
  target,
  initial,
  onClose
}: {
  target: RateTarget
  initial: Verdict
  onClose: () => void
}): React.JSX.Element {
  const [verdict, setVerdict] = useState<Verdict>(initial)
  const [comment, setComment] = useState(target.comment ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    if (target.feedbackId) {
      const id = target.feedbackId
      const ok = await act('agents', 'feedback edit', async () => {
        await window.api.agents.updateFeedback(id, { verdict, comment })
        return true
      })
      setBusy(false)
      if (ok) onClose()
      return
    }
    const generationId = target.generationId
    if (!generationId) return
    const res = await act(
      'agents',
      'rate',
      () => window.api.agents.rate({ generationId, verdict, comment }),
      { verdict, chars: comment.length }
    )
    setBusy(false)
    if (!res) return
    if (!res.ok) return setError(res.error)
    onClose()
  }, [busy, target, verdict, comment, onClose])

  useDialogKeys(onClose, save)

  return (
    <Overlay onClose={onClose}>
      <div className="modal pin" onClick={(e) => e.stopPropagation()}>
        <div className="modal-h">
          <span className="idx">{t('agents.rate.idx')}</span>
          <b>{t('agents.rate.title', { name: target.agentName })}</b>
          <span className="sp" />
          <button className="btn sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="pin-b">
          {target.assetId ? <img src={`rb-asset://${target.assetId}`} alt="" /> : <span />}
          <div className="pin-f">
            <div className="fld">
              <span className="fld-l">{t('agents.rate.work')}</span>
              <Seg options={VERDICTS} value={verdict} onChange={setVerdict} />
            </div>
            <label className="fld">
              <span className="fld-l">
                {verdict === 'good' ? t('agents.rate.whatWorked') : t('agents.rate.whatWrong')}
                <small>{t('agents.rate.hint')}</small>
              </span>
              <textarea
                className="inp"
                rows={4}
                autoFocus
                value={comment}
                maxLength={1000}
                placeholder={
                  verdict === 'good'
                    ? t('agents.rate.goodPlaceholder')
                    : t('agents.rate.badPlaceholder')
                }
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => {
                  // Enter сохраняет, Shift+Enter — новая строка: оценки ставятся пачкой
                  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault()
                    save()
                  }
                }}
              />
            </label>
            {error && <div className="bad">{error}</div>}
            <button className="btn primary" disabled={busy} onClick={save}>
              {t('agents.save')}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  )
}
