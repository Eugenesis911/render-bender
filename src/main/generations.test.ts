import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GenStartInput, Scope } from '../shared/types'
import { removeUnreferenced, saveAsset } from './assets'
import { createBatch } from './bench'
import { listVersions } from './chat'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import {
  boardAssets,
  createPreset,
  deletePreset,
  enqueue,
  estimate,
  failInterruptedGenerations,
  listFeed,
  listPresets,
  remove,
  retry,
  stats
} from './generations'
import { OpenRouterError, type ImageRequest } from './openrouter'
import { createGenQueue, type GenerateImage, type GenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let projectId: string
let boardId: string

beforeEach(() => {
  // тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-gen-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Логотип').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const input = (over: Partial<GenStartInput> = {}): GenStartInput => ({
  boardId,
  versionId: null,
  prompt: '{"task":"logo"}',
  params: {
    model: 'openai/gpt-image-2.5-flare',
    aspectRatio: '1:1',
    quality: 'medium',
    resolution: null,
    background: null
  },
  n: 1,
  refs: [],
  ...over
})

// Фальшивый OpenRouter: каждая картинка своя (seed), цена фиксированная.
let seed = 0
const ok =
  (cost = 0.04): GenerateImage =>
  async () => ({
    images: [{ data: fakePng(1024, 1024, ++seed), mediaType: 'image/png' }],
    costUsd: cost
  })

function queue(generate: GenerateImage, concurrency = 3): GenQueue {
  return createGenQueue({
    db,
    assetsDir,
    generate,
    loadRef: async (id) => `data:image/png;base64,${id.slice(0, 6)}`,
    onUpdate: () => {},
    concurrency
  })
}

const board: Scope = { level: 'board', id: '' }
const feedOf = (id = boardId): ReturnType<typeof listFeed> => listFeed(db, { ...board, id })
const usage = (): { cost_usd: number; ref_type: string; board_id: string; project_id: string }[] =>
  db.prepare(`SELECT * FROM usage_log WHERE key_slot = 'image' ORDER BY id`).all() as never

describe('генерации', () => {
  it('партия ×2: одна версия, картинки с ценой, расход с доской и проектом, информативные имена', async () => {
    const q = queue(ok(0.04))
    const started = enqueue(db, input({ n: 2 }))
    expect(started.version.number).toBe(1)
    await q.idle()

    const feed = feedOf()
    expect(feed.generations.map((g) => [g.status, g.seq, g.costUsd, g.width])).toEqual([
      ['done', 1, 0.04, 1024],
      ['done', 2, 0.04, 1024]
    ])
    expect(feed.generations.map((g) => g.fileName)).toEqual([
      'acme_logotip_v1_flare-medium_1x1_01.png',
      'acme_logotip_v1_flare-medium_1x1_02.png'
    ])
    expect(feed.versions.map((v) => v.number)).toEqual([1])
    expect(usage()).toEqual([
      expect.objectContaining({
        cost_usd: 0.04,
        ref_type: 'generation',
        board_id: boardId,
        project_id: projectId
      }),
      expect.objectContaining({ cost_usd: 0.04, board_id: boardId, project_id: projectId })
    ])
    expect(stats(db).boards[boardId]).toEqual({ count: 2, costUsd: 0.08 })
  })

  it('тот же текст — та же версия; правка в панели — новая версия от источника, видна в дереве чата', () => {
    const a = enqueue(db, input(), 1000)
    // тот же JSON, записанный иначе, — не новая версия
    const b = enqueue(db, input({ prompt: '{\n    "task": "logo"\n}\n' }), 2000)
    expect(b.version.id).toBe(a.version.id)
    const c = enqueue(
      db,
      input({ prompt: '{"task":"logo","bg":"dark"}', versionId: a.version.id, n: 2 }),
      3000
    )
    expect(c.version).toMatchObject({ number: 2, parentId: a.version.id, messageId: null })
    expect(c.version.params).toEqual({ aspect_ratio: '1:1', quality: 'medium', n: 2 })
    expect(listVersions(db, boardId).map((v) => v.number)).toEqual([1, 2])
    // номер картинки продолжается внутри версии и кадра
    expect(
      feedOf()
        .generations.filter((g) => g.versionId === a.version.id)
        .map((g) => g.seq)
    ).toEqual([2, 1])
  })

  it('не принимает пустой промпт, n вне 1–10 и референс, которого нет в хранилище', () => {
    expect(() => enqueue(db, input({ prompt: '   ' }))).toThrow('Пустой промпт')
    expect(() => enqueue(db, input({ n: 0 }))).toThrow()
    expect(() => enqueue(db, input({ refs: [{ assetId: 'nope', role: '' }] }))).toThrow('Референс')
    expect(feedOf().generations).toEqual([])
  })

  it('очередь держит не больше 3 запросов на все партии и доски сразу', async () => {
    const other = createBoard(db, projectId, 'Обложка').id
    let active = 0
    let peak = 0
    const q = queue(async () => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return { images: [{ data: fakePng(8, 8, ++seed), mediaType: null }], costUsd: null }
    })
    enqueue(db, input({ n: 4 }))
    enqueue(db, input({ boardId: other, n: 3 }))
    q.kick()
    await q.idle()
    expect(peak).toBe(3)
    expect(
      listFeed(db, { level: 'org', id: null }).generations.every((g) => g.status === 'done')
    ).toBe(true)
  })

  it('упавшая не роняет остальные и не пишет расход; ↻ возвращает её в очередь', async () => {
    let calls = 0
    const q = queue(async (req) => {
      if (++calls === 1) throw new OpenRouterError('Content policy violation', 400)
      return ok(0.04)(req, {}, 'gen')
    })
    enqueue(db, input({ n: 2 }))
    await q.idle()
    const [first, second] = feedOf().generations
    expect(first).toMatchObject({
      status: 'failed',
      error: 'Content policy violation',
      assetId: null
    })
    expect(second.status).toBe('done')
    expect(usage()).toHaveLength(1)

    retry(db, first.id)
    await q.idle()
    expect(feedOf().generations.map((g) => g.status)).toEqual(['done', 'done'])
  })

  it('отмена: ждущая убирается, идущая обрывается без расхода; удаление доски обрывает её генерации', async () => {
    const aborted: string[] = []
    // как fetch: уже оборванный сигнал отклоняет сразу
    const hang: GenerateImage = (req, { signal }) =>
      new Promise((_, reject) => {
        const stop = (): void => {
          aborted.push(req.model)
          reject(new DOMException('aborted', 'AbortError'))
        }
        if (signal?.aborted) return stop()
        signal?.addEventListener('abort', stop)
      })
    const q = queue(hang, 1)
    const { ids } = enqueue(db, input({ n: 2 }))
    q.kick()
    expect(feedOf().generations.map((g) => g.status)).toEqual(['running', 'queued'])

    q.cancel(ids[1])
    q.cancel(ids[0])
    await q.idle()
    expect(feedOf().generations).toEqual([])
    expect(aborted).toHaveLength(1)
    expect(usage()).toEqual([])

    enqueue(db, input())
    q.kick()
    q.abortBoards([boardId])
    deleteBoard(db, boardId)
    await q.idle()
    expect(aborted).toHaveLength(2)
    expect(listFeed(db, { level: 'org', id: null }).generations).toEqual([])
  })

  it('оборванные закрытием приложения после рестарта — упавшие, их можно повторить', async () => {
    enqueue(db, input({ n: 2 }))
    db.prepare(`UPDATE generations SET status = 'running' WHERE seq = 1`).run()
    failInterruptedGenerations(db)
    const gens = feedOf().generations
    expect(gens.map((g) => [g.status, g.error])).toEqual([
      ['failed', 'Прервано закрытием приложения'],
      ['failed', 'Прервано закрытием приложения']
    ])
    const q = queue(ok())
    gens.forEach((g) => retry(db, g.id))
    await q.idle()
    expect(feedOf().generations.every((g) => g.status === 'done')).toBe(true)
  })

  it('референсы уходят в API по порядку, роли — в промпт; частичное превью доступно, пока идёт', async () => {
    const a = saveAsset(db, assetsDir, fakePng(10, 10, 101), 'upload')
    const b = saveAsset(db, assetsDir, fakePng(10, 10, 102), 'generation')
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const sent: ImageRequest[] = []
    const q = queue(async (req, { onPartial }) => {
      sent.push(req)
      onPartial?.(fakePng(4, 4, 1))
      onPartial?.(fakePng(4, 4, 2))
      await gate
      return ok()(req, {}, 'gen')
    })
    const { ids } = enqueue(
      db,
      input({
        refs: [
          { assetId: a.id, role: ' очки ' },
          { assetId: b.id, role: '' }
        ]
      })
    )
    q.kick()
    await new Promise((r) => setTimeout(r, 0))
    expect(q.partial(ids[0])?.index).toBe(2)

    release()
    await q.idle()
    expect(q.partial(ids[0])).toBeUndefined()
    expect(sent[0].input_references).toEqual([
      `data:image/png;base64,${a.id.slice(0, 6)}`,
      `data:image/png;base64,${b.id.slice(0, 6)}`
    ])
    expect(JSON.parse(sent[0].prompt)).toEqual({
      task: 'logo',
      reference_images: { 'image 1': 'очки' }
    })
    expect(sent[0]).toMatchObject({ n: 1, aspect_ratio: '1:1', quality: 'medium' })
    expect(feedOf().generations[0].refs).toEqual([
      { assetId: a.id, role: 'очки' },
      { assetId: b.id, role: '' }
    ])
  })

  it('лента по уровням: доска — своя, проект — его доски, общее — всё; расход переживает удаление доски', async () => {
    const other = createProject(db, 'Steady Miles')
    const cab = createBoard(db, other.id, 'Знак для кабины').id
    const cover = createBoard(db, projectId, 'Обложка').id
    const q = queue(ok(0.1))
    enqueue(db, input())
    enqueue(db, input({ boardId: cover }))
    enqueue(db, input({ boardId: cab }))
    await q.idle()

    const names = (s: Scope): string[] =>
      listFeed(db, s)
        .generations.map((g) => `${g.projectName}/${g.boardName}`)
        .sort()
    expect(names({ level: 'board', id: cover })).toEqual(['ACME/Обложка'])
    expect(names({ level: 'project', id: projectId })).toEqual(['ACME/Логотип', 'ACME/Обложка'])
    expect(names({ level: 'org', id: null })).toEqual([
      'ACME/Логотип',
      'ACME/Обложка',
      'Steady Miles/Знак для кабины'
    ])

    deleteBoard(db, cover)
    expect(names({ level: 'project', id: projectId })).toEqual(['ACME/Логотип'])
    expect(usage()).toHaveLength(3)
  })

  it('оценка цены — среднее по последним генерациям и бенчмарку той же модели и уровня', async () => {
    const costs = [0.03, 0.05]
    const q = queue(async (req) => ok(costs.shift())(req, {}, 'gen'))
    enqueue(db, input({ n: 2 }))
    await q.idle()
    const batch = createBatch(db, {
      prompt: 'p',
      aspectRatio: '1:1',
      cells: [{ model: 'openai/gpt-image-2.5-sunburst', quality: 'xhigh' }]
    })
    db.prepare(
      `UPDATE bench_runs SET status = 'done', cost_usd = 0.2, finished_at = 1 WHERE batch_id = ?`
    ).run(batch)

    const flare = estimate(db, {
      model: 'openai/gpt-image-2.5-flare',
      quality: 'medium',
      resolution: null
    })
    expect(flare.samples).toBe(2)
    expect(flare.avgUsd).toBeCloseTo(0.04)
    expect(
      estimate(db, { model: 'openai/gpt-image-2.5-sunburst', quality: 'xhigh', resolution: null })
    ).toEqual({
      avgUsd: 0.2,
      samples: 1
    })
    expect(
      estimate(db, { model: 'openai/gpt-image-2.5-flare', quality: 'max', resolution: null })
    ).toEqual({
      avgUsd: null,
      samples: 0
    })
  })
})

describe('удаление и файлы', () => {
  const file = (assetId: string | null): string => join(assetsDir, `${assetId}.png`)

  it('готовую можно удалить: файл и копия для перетаскивания уходят, если картинка больше нигде не нужна', async () => {
    const exportsDir = join(dir, 'exports')
    const q = queue(ok(0.04))
    enqueue(db, input({ n: 2 }))
    await q.idle()
    const [a, b] = feedOf().generations
    mkdirSync(join(exportsDir, a.assetId!.slice(0, 12)), { recursive: true })
    writeFileSync(join(exportsDir, a.assetId!.slice(0, 12), a.fileName!), 'copy')
    // b уже ушла референсом в следующую генерацию: её файл нужен
    const { ids } = enqueue(db, input({ refs: [{ assetId: b.assetId!, role: '' }] }))

    for (const g of [a, b]) removeUnreferenced(db, assetsDir, exportsDir, [remove(db, g.id)!])
    expect(existsSync(file(a.assetId))).toBe(false)
    expect(existsSync(join(exportsDir, a.assetId!.slice(0, 12)))).toBe(false)
    expect(existsSync(file(b.assetId))).toBe(true)
    // ждущую так не удалить, расход за удалённые остаётся
    expect(remove(db, ids[0])).toBeNull()
    expect(feedOf().generations.map((g) => g.status)).toEqual(['queued'])
    expect(usage()).toHaveLength(2)
  })

  it('удаление доски чистит её файлы: результаты, референсы, вложения чата; общие с другой доской остаются', async () => {
    const other = createBoard(db, projectId, 'Обложка').id
    const attached = saveAsset(db, assetsDir, fakePng(10, 10, 201), 'upload')
    const shared = saveAsset(db, assetsDir, fakePng(10, 10, 202), 'upload')
    db.prepare(
      `INSERT INTO messages (id, board_id, role, parts, status, created_at)
       VALUES ('m1', ?, 'user', ?, 'done', 1)`
    ).run(boardId, JSON.stringify([{ type: 'image', assetId: attached.id, label: 'очки' }]))
    const q = queue(ok())
    enqueue(db, input({ refs: [{ assetId: shared.id, role: '' }] }))
    enqueue(db, input({ boardId: other, refs: [{ assetId: shared.id, role: '' }] }))
    await q.idle()
    const own = feedOf().generations[0].assetId!

    const candidates = boardAssets(db, [boardId])
    expect(new Set(candidates)).toEqual(new Set([own, shared.id, attached.id]))
    deleteBoard(db, boardId)
    const removed = removeUnreferenced(db, assetsDir, join(dir, 'exports'), candidates)
    expect(new Set(removed)).toEqual(new Set([own, attached.id]))
    expect([own, attached.id, shared.id].map((id) => existsSync(file(id)))).toEqual([
      false,
      false,
      true
    ])
  })
})

describe('пресеты', () => {
  it('Draft и Final встроены и не удаляются, свои создаются и удаляются', () => {
    expect(listPresets(db).map((p) => [p.name, p.model, p.quality, p.n, p.builtin])).toEqual([
      ['Draft', 'openai/gpt-image-2.5-flare', 'medium', 2, true],
      ['Final', 'openai/gpt-image-2.5-sunburst', 'xhigh', 1, true]
    ])
    const nb = createPreset(db, {
      name: ' NB 4K ',
      model: 'google/gemini-nano-banana-2.1',
      quality: null,
      resolution: '4K',
      n: 1
    })
    expect(nb).toMatchObject({ name: 'NB 4K', resolution: '4K', builtin: false })
    deletePreset(db, 'draft')
    deletePreset(db, nb.id)
    expect(listPresets(db).map((p) => p.name)).toEqual(['Draft', 'Final'])
    expect(() => createPreset(db, { ...nb, name: '  ' })).toThrow()
  })
})
