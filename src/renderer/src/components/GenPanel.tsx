import { useCallback, useEffect, useRef, useState } from 'react'
import { enumValues, fitParams, normalizePrompt, ratio, ruleGaps } from '../../../shared/gen'
import { modelShort } from '../../../shared/naming'
import type { Estimate, GenParams, ImageModel, Preset, PromptVersion } from '../../../shared/types'
import { t } from '../i18n'
import { FAVORITE_MODELS, usableModels, type Draft } from '../lib/draft'
import { money } from '../lib/format'
import { act, uiLog } from '../lib/log'
import { useBoardRules } from '../lib/rules'
import { versionLabel } from '../lib/versions'
import { AssetPicker } from './Assets'
import { Field, InlineInput, Seg } from './ui'

// тот же тип, что у перетаскивания картинок из истории чата
const DRAG_TYPE = 'text/x-rb-asset'
const COUNTS = [1, 2, 3, 4]

const matches = (p: Preset, params: GenParams, n: number): boolean =>
  p.model === params.model &&
  p.quality === params.quality &&
  p.resolution === params.resolution &&
  p.n === n

// Картинки из файлов, буфера обмена или drop → хранилище → id для референсов.
async function uploadImages(files: Iterable<File>): Promise<string[]> {
  const ids: string[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const bytes = new Uint8Array(await f.arrayBuffer())
    const res = await act('gen', 'ref upload', () => window.api.assets.upload(bytes, 'upload'), {
      name: f.name,
      bytes: bytes.byteLength
    })
    if (!res) continue
    if (!res.ok) window.alert(res.error)
    else ids.push(res.value.id)
  }
  return ids
}

function Presets({
  draft,
  models,
  onDraft
}: {
  draft: Draft
  models: ImageModel[]
  onDraft: (d: Draft) => void
}): React.JSX.Element {
  const [presets, setPresets] = useState<Preset[]>([])
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => {
    window.api.presets.list().then(setPresets)
  }, [])
  useEffect(load, [load])

  const apply = (p: Preset): void => {
    uiLog('info', 'gen', 'preset', { name: p.name })
    const params = { ...draft.params, model: p.model, quality: p.quality, resolution: p.resolution }
    const m = models.find((x) => x.id === p.model)
    onDraft({ ...draft, params: m ? fitParams(m, params) : params, n: p.n })
  }
  const create = async (name: string): Promise<void> => {
    setAdding(false)
    const { model, quality, resolution } = draft.params
    await act('gen', 'preset create', () =>
      window.api.presets.create({ name, model, quality, resolution, n: draft.n })
    )
    load()
  }
  const remove = async (p: Preset): Promise<void> => {
    if (!window.confirm(t('board.gen.preset.removeConfirm', { name: p.name }))) return
    await act('gen', 'preset remove', () => window.api.presets.remove(p.id))
    load()
  }

  return (
    <div className="presets">
      {presets.map((p) => (
        <span key={p.id} className={`preset${matches(p, draft.params, draft.n) ? ' on' : ''}`}>
          <button
            title={`${modelShort(p.model)} · ${p.quality ?? p.resolution ?? '—'} · ×${p.n}`}
            onClick={() => apply(p)}
          >
            {p.name}
          </button>
          {!p.builtin && (
            <button
              className="x"
              title={t('board.gen.preset.removeTitle')}
              onClick={() => remove(p)}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {adding ? (
        <InlineInput
          placeholder={t('board.gen.preset.name')}
          onSubmit={create}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          className="preset add"
          title={t('board.gen.preset.addTitle')}
          onClick={() => setAdding(true)}
        >
          +
        </button>
      )}
    </div>
  )
}

// Панель генерации доски: промпт (обычно из карточки чата), чем генерировать, референсы, цена.
export function GenPanel({
  boardId,
  projectId,
  draft,
  onDraft,
  versions,
  models,
  modelsError,
  starting,
  error,
  onStart
}: {
  boardId: string
  projectId: string
  draft: Draft
  onDraft: (d: Draft) => void
  versions: PromptVersion[]
  models: ImageModel[] | null
  modelsError: string | null
  starting: boolean
  error: string | null
  onStart: () => void
}): React.JSX.Element {
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [picker, setPicker] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const boardRules = useBoardRules(boardId)
  const { params, n, refs } = draft
  const list = usableModels(models ?? [])
  const model = list.find((m) => m.id === params.model)

  useEffect(() => {
    window.api.gen
      .estimate({ model: params.model, quality: params.quality, resolution: params.resolution })
      .then(setEstimate)
  }, [params.model, params.quality, params.resolution, starting])

  const set = (p: Partial<GenParams>): void => onDraft({ ...draft, params: { ...params, ...p } })
  const setModel = (id: string): void => {
    const m = list.find((x) => x.id === id)
    if (m) onDraft({ ...draft, params: fitParams(m, { ...params, model: id }) })
  }
  const addRefs = (ids: string[]): void => {
    if (ids.length)
      onDraft({ ...draft, refs: [...refs, ...ids.map((assetId) => ({ assetId, role: '' }))] })
  }
  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const assetId = e.dataTransfer.getData(DRAG_TYPE)
    if (assetId) return addRefs([assetId])
    addRefs(await uploadImages(e.dataTransfer.files))
  }
  const onPaste = async (e: React.ClipboardEvent): Promise<void> => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    e.preventDefault()
    addRefs(await uploadImages(files))
  }

  // Какая версия получится: та же, правка источника или свой текст.
  const text = normalizePrompt(draft.prompt)
  const same = text ? versions.find((v) => v.prompt === text) : undefined
  const source = versions.find((v) => v.id === draft.versionId)
  const next = Math.max(0, ...versions.map((v) => v.number)) + 1
  const status = !text
    ? t('board.gen.status.empty')
    : same
      ? `v${same.number}${versionLabel(same) ? ` · ${versionLabel(same)}` : ''}`
      : source
        ? t('board.gen.status.edit', { from: source.number, next })
        : t('board.gen.status.own', { next })

  // что правила допишут в промпт при запуске: своё в промпте главнее
  const ruleKeys = text
    ? Object.keys(
        ruleGaps(
          text,
          boardRules
            .filter((x) => !x.off && x.rule.blocks)
            .map((x) => ({ id: x.rule.id, name: x.rule.name, blocks: x.rule.blocks! }))
        )
      )
    : []

  const refsSpec = model?.params.input_references
  const refsMax = refsSpec?.type === 'range' ? refsSpec.max : 0
  const refsMin = refsSpec?.type === 'range' ? refsSpec.min : 0
  const refsProblem =
    refs.length > refsMax
      ? t('board.gen.refsTooMany', { model: modelShort(params.model), count: refsMax })
      : refs.length < refsMin
        ? t('board.gen.refsTooFew', { model: modelShort(params.model), count: refsMin })
        : null
  const aspects = model ? enumValues(model, 'aspect_ratio') : []
  const qualities = model ? enumValues(model, 'quality') : []
  const resolutions = model ? enumValues(model, 'resolution') : []
  const backgrounds = model ? enumValues(model, 'background') : []
  const total = estimate && estimate.avgUsd !== null ? estimate.avgUsd * n : null
  const fav = FAVORITE_MODELS.map((id) => list.find((m) => m.id === id)).filter(
    (m): m is ImageModel => !!m
  )
  const rest = list.filter((m) => !FAVORITE_MODELS.includes(m.id))
  const canStart = !!text && !!model && !refsProblem && !starting

  return (
    <aside
      className={`panel gen${dragOver ? ' drag' : ''}`}
      onPaste={onPaste}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={onDrop}
    >
      <div className="panel-h">
        <span className="idx">{t('board.gen.index')}</span>
        <span className="sp" />
        {models && <Presets draft={draft} models={list} onDraft={onDraft} />}
      </div>
      <div className="panel-b">
        <Field
          label={t('board.gen.prompt')}
          hint={
            draft.prompt && (
              <button
                className="lnk"
                title={t('board.gen.clearTitle')}
                onClick={() => onDraft({ ...draft, prompt: '', versionId: null })}
              >
                {t('board.gen.clear')}
              </button>
            )
          }
        >
          <div className={`gen-src mono${same ? ' same' : ''}`}>{status}</div>
          {ruleKeys.length > 0 && (
            <div className="gen-rules mono" title={t('board.gen.rulesTitle')}>
              {t('board.gen.rulesAdded', { keys: ruleKeys.join(', ') })}
            </div>
          )}
          <textarea
            className="code"
            rows={7}
            value={draft.prompt}
            spellCheck={false}
            placeholder={t('board.gen.promptPlaceholder')}
            onChange={(e) => onDraft({ ...draft, prompt: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canStart) {
                e.preventDefault()
                onStart()
              }
            }}
          />
        </Field>

        <Field label={t('board.gen.model')}>
          {modelsError && <div className="bad">{modelsError}</div>}
          {!models && !modelsError && (
            <div className="muted small">{t('board.gen.modelsLoading')}</div>
          )}
          {models && (
            <select
              className="model-sel mono"
              value={params.model}
              onChange={(e) => setModel(e.target.value)}
            >
              {!model && (
                <option value={params.model}>
                  {t('board.gen.modelMissing', { model: params.model })}
                </option>
              )}
              <optgroup label={t('board.gen.groupMain')}>
                {fav.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('board.gen.groupAll')}>
                {rest.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
        </Field>

        {qualities.length > 0 && (
          <Field label="quality">
            <Seg
              options={qualities.map((value) => ({ value }))}
              value={params.quality ?? ''}
              onChange={(quality) => set({ quality })}
            />
          </Field>
        )}
        {resolutions.length > 0 && (
          <Field label="resolution">
            <Seg
              options={resolutions.map((value) => ({ value }))}
              value={params.resolution ?? ''}
              onChange={(resolution) => set({ resolution })}
            />
          </Field>
        )}

        {aspects.length > 0 && (
          <Field label={t('board.gen.aspect')}>
            <div className="ars">
              {aspects.map((a) => {
                const r = ratio(a)
                return (
                  <button
                    key={a}
                    type="button"
                    className={a === params.aspectRatio ? 'on' : ''}
                    onClick={() => set({ aspectRatio: a })}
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
        )}

        {backgrounds.length > 0 && (
          <Field label={t('board.gen.background')}>
            <Seg
              options={['auto', ...backgrounds].map((value) => ({ value }))}
              value={params.background ?? 'auto'}
              onChange={(v) => set({ background: v === 'auto' ? null : v })}
            />
          </Field>
        )}

        <Field label={t('board.gen.count')} hint={t('board.gen.countHint')}>
          <Seg
            options={COUNTS.map((c) => ({ value: String(c) }))}
            value={String(n)}
            onChange={(v) => onDraft({ ...draft, n: Number(v) })}
          />
        </Field>

        <Field
          label={t('board.gen.refs')}
          hint={model ? `${refs.length} / ${refsMax}` : String(refs.length)}
        >
          {refs.length > 0 && (
            <div className="gen-refs">
              {refs.map((r, i) => (
                <div key={r.assetId + i} className="gen-ref">
                  <img src={`rb-asset://${r.assetId}`} alt="" />
                  <span className="mono">image {i + 1}</span>
                  <input
                    value={r.role}
                    placeholder={t('board.gen.refRolePlaceholder')}
                    onChange={(e) =>
                      onDraft({
                        ...draft,
                        refs: refs.map((x, j) => (j === i ? { ...x, role: e.target.value } : x))
                      })
                    }
                  />
                  {i > 0 && (
                    <button
                      title={t('board.gen.upTitle')}
                      onClick={() => {
                        const next = [...refs]
                        ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                        onDraft({ ...draft, refs: next })
                      }}
                    >
                      ↑
                    </button>
                  )}
                  <button
                    title={t('board.gen.removeTitle')}
                    onClick={() => onDraft({ ...draft, refs: refs.filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="gen-drop mono">
            <button className="icon-btn" onClick={() => fileInput.current?.click()}>
              {t('board.gen.file')}
            </button>
            <button
              className="icon-btn"
              title={t('board.gen.banksTitle')}
              onClick={() => setPicker(true)}
            >
              {t('board.gen.banks')}
            </button>
            <span>{dragOver ? t('board.gen.dropHere') : t('board.gen.dropHint')}</span>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={async (e) => {
                const files = e.target.files ? [...e.target.files] : []
                e.target.value = ''
                addRefs(await uploadImages(files))
              }}
            />
          </div>
          {refsProblem && <div className="bad">{refsProblem}</div>}
        </Field>
      </div>
      <div className="panel-f gen-f">
        <div className="est mono">
          {total !== null ? (
            <>
              <span>
                ≈ {money(estimate!.avgUsd)} × {n}
              </span>
              <b>{money(total)}</b>
              <small title={t('board.gen.samplesTitle')}>
                {t('board.gen.samples', { count: estimate!.samples })}
              </small>
            </>
          ) : (
            <span>
              {t('board.gen.noHistory', {
                model: modelShort(params.model),
                level: params.quality ?? params.resolution ?? '—'
              })}
            </span>
          )}
        </div>
        {error && <div className="bad">{error}</div>}
        <button className="btn primary big" disabled={!canStart} onClick={onStart}>
          {starting ? t('board.gen.queuing') : t('board.gen.generate', { n })}
        </button>
      </div>
      {picker && (
        <AssetPicker
          boardId={boardId}
          projectId={projectId}
          title={t('board.gen.pickerTitle')}
          onPick={(a) => {
            if (!refs.some((r) => r.assetId === a.assetId))
              onDraft({ ...draft, refs: [...refs, { assetId: a.assetId, role: a.label }] })
          }}
          onClose={() => setPicker(false)}
        />
      )}
    </aside>
  )
}
