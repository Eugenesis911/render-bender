import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rect } from '../shared/purposes'
import type { GenStartInput } from '../shared/types'
import { removeUnreferenced, saveAsset } from './assets'
import {
  addToBank,
  createAnalyzer,
  exportEntry,
  feedMarks,
  getEntry,
  listBank,
  removeEntry,
  requestAnalysis,
  setWork,
  startBoardFrom,
  unwork,
  updateEntry,
  type MetaCall,
  type MetaRequest,
  type RenderCrop
} from './bank'
import { createChatService, listVersions } from './chat'
import { boardContext } from './context'
import { openDb, type Db } from './db'
import { boardAssets, enqueue, remove as removeGeneration } from './generations'
import { setLang } from './i18n'
import { setBoardDefaults } from './purposes'
import { createGenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard, deleteProject, listTree } from './workspace'

let dir: string
let assetsDir: string
let exportDir: string
let db: Db
let projectId: string
let boardId: string
let seed = 0

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-bank-'))
  assetsDir = join(dir, 'assets')
  exportDir = join(dir, 'work')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Обложка FB').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const input = (over: Partial<GenStartInput> = {}): GenStartInput => ({
  boardId,
  versionId: null,
  prompt: '{"task":"truck at dawn"}',
  params: {
    model: 'openai/gpt-image-2.5-sunburst',
    aspectRatio: '2:3',
    quality: 'xhigh',
    resolution: null,
    background: null
  },
  n: 1,
  refs: [],
  ...over
})

// Готовая генерация через настоящую очередь; OpenRouter подменён картинкой нужного размера.
async function generate(
  over: Partial<GenStartInput> = {},
  size: [number, number] = [1024, 1536]
): Promise<string> {
  const q = createGenQueue({
    db,
    assetsDir,
    generate: async () => ({
      images: [{ data: fakePng(size[0], size[1], ++seed), mediaType: 'image/png' }],
      costUsd: 0.2
    }),
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })
  const { ids } = enqueue(db, input(over))
  await q.idle()
  return ids[0]
}

// Служебная LLM: отвечает вызовом save_analysis, запросы запоминает.
let metaRequests: MetaRequest[]
const analysisCall =
  (args: object, cost = 0.002): MetaCall =>
  async (req) => {
    metaRequests.push(req)
    return {
      content: '',
      toolCalls: [{ id: 'c1', name: 'save_analysis', arguments: JSON.stringify(args) }],
      usage: { cost, promptTokens: 900, completionTokens: 120 },
      finishReason: 'tool_calls'
    }
  }

const analyzer = (call: MetaCall): ReturnType<typeof createAnalyzer> =>
  createAnalyzer({
    db,
    call,
    loadImage: async (id) => `data:image/png;base64,${id.slice(0, 6)}`,
    model: () => 'anthropic/claude-haiku-5.5',
    onUpdate: () => {}
  })

// Рендер кропа подменён: в файл пишется, что и как резали.
let renders: { crop: Rect; w: number; h: number }[]
const render: RenderCrop = (_src, crop, w, h) => {
  renders.push({ crop, w, h })
  return Buffer.from(JSON.stringify({ crop, w, h }))
}
const deps = (): Parameters<typeof exportEntry>[2] => ({ exportDir, assetsDir, render })

beforeEach(() => {
  metaRequests = []
  renders = []
})

describe('В банк', () => {
  it('снимок генерации с референсами из чата; повторный клик не дублирует; отметка в ленте', async () => {
    const photo = saveAsset(db, assetsDir, fakePng(10, 10, 900), 'upload')
    const chat = createChatService({
      db,
      stream: async () => ({
        content: 'Собрал.',
        toolCalls: [
          {
            id: 't1',
            name: 'propose_prompt',
            arguments: JSON.stringify({
              title: 'грузовик на рассвете',
              prompt: { task: 'truck at dawn' },
              params: { aspect_ratio: '2:3' }
            })
          }
        ],
        usage: null,
        finishReason: 'stop'
      }),
      loadImage: async () => null,
      onDelta: () => {},
      onUpdate: () => {},
      flushMs: 1,
      persistMs: 1
    })
    await chat.send({
      boardId,
      text: 'Обложка для найма водителей',
      attachments: [{ assetId: photo.id, label: 'стиль' }],
      model: 'anthropic/claude-opus-5.5',
      fromVersionId: null
    }).done
    const v1 = listVersions(db, boardId)[0]
    const genId = await generate({ versionId: v1.id, prompt: v1.prompt })

    const entry = addToBank(db, genId)
    expect(entry).toMatchObject({
      status: 'bank',
      analysis: 'pending',
      projectName: 'ACME',
      boardName: 'Обложка FB',
      versionNumber: 1,
      width: 1024,
      height: 1536,
      fileName: 'acme_oblozhka-fb_v1_sunburst-xhigh_2x3_01.png',
      chatRefs: [{ assetId: photo.id, label: 'стиль' }]
    })
    expect(entry.params).toMatchObject({ model: 'openai/gpt-image-2.5-sunburst', quality: 'xhigh' })
    expect(JSON.parse(entry.prompt)).toEqual({ task: 'truck at dawn' })
    expect(addToBank(db, genId).id).toBe(entry.id)
    expect(feedMarks(db, [genId]).bank.get(genId)).toEqual({
      id: entry.id,
      status: 'bank',
      purposeIds: []
    })
  })

  it('в банк — только готовые генерации', () => {
    const { ids } = enqueue(db, input())
    expect(() => addToBank(db, ids[0])).toThrow('только готовые')
  })
})

describe('автоанализ', () => {
  it('заполняет карточку, пишет расход meta с доской; название из «В работу» не затирает', async () => {
    const a = addToBank(db, await generate())
    const b = setWork(db, {
      generationId: await generate(),
      title: 'Мой заголовок',
      purposeIds: ['meta-916'],
      crops: {}
    })
    await analyzer(
      analysisCall({
        title: 'Грузовик на рассвете',
        description: 'Фура на пустой трассе.',
        tags: ['#Грузовик', 'рассвет', 'рассвет'],
        keywords: ['truck', 'найм'],
        journey: ['начали с ромба', 'убрали текст: модель коверкала']
      })
    ).idle()

    expect(getEntry(db, a.id)).toMatchObject({
      analysis: 'done',
      title: 'Грузовик на рассвете',
      description: 'Фура на пустой трассе.',
      tags: ['грузовик', 'рассвет'],
      keywords: ['truck', 'найм'],
      journey: '- начали с ромба\n- убрали текст: модель коверкала'
    })
    expect(getEntry(db, b.id)?.title).toBe('Мой заголовок')
    // в модель ушли картинка и финальный промпт
    const user = metaRequests[0].messages[1] as { content: { type: string; text?: string }[] }
    expect(user.content.map((c) => c.type)).toEqual(['text', 'image_url'])
    expect(user.content[0].text).toContain('truck at dawn')
    expect(metaRequests[0].tool_choice).toEqual({
      type: 'function',
      function: { name: 'save_analysis' }
    })
    const usage = db.prepare(`SELECT * FROM usage_log WHERE key_slot = 'meta'`).all() as {
      cost_usd: number
      ref_type: string
      board_id: string
      project_id: string
    }[]
    expect(usage).toHaveLength(2)
    expect(usage[0]).toMatchObject({
      cost_usd: 0.002,
      ref_type: 'bank',
      board_id: boardId,
      project_id: projectId
    })
  })

  it('ошибка модели — failed с текстом; повтор доводит до конца', async () => {
    const e = addToBank(db, await generate())
    await analyzer(async () => {
      throw new Error('402 Insufficient credits')
    }).idle()
    expect(getEntry(db, e.id)).toMatchObject({
      analysis: 'failed',
      analysisError: '402 Insufficient credits'
    })

    requestAnalysis(db, e.id)
    await analyzer(
      analysisCall({ title: 'Т', description: 'Д', tags: [], keywords: [], journey: [] })
    ).idle()
    expect(getEntry(db, e.id)).toMatchObject({ analysis: 'done', analysisError: null })
  })
})

describe('поиск и фильтры', () => {
  it('полнотекст по названию, тегам и промпту с префиксом и без регистра; фильтры уровня, статуса, площадки', async () => {
    const other = createBoard(db, projectId, 'Логотип').id
    const a = addToBank(db, await generate())
    const b = addToBank(db, await generate({ boardId: other, prompt: '{"task":"diamond logo"}' }))
    updateEntry(db, a.id, { title: 'Фура на рассвете', tags: ['найм', 'дорога'] })
    updateEntry(db, b.id, { title: 'Ромбовидный знак', tags: ['логотип'] })
    setWork(db, { entryId: b.id, title: null, purposeIds: ['logo-41', 'goal-b2b'], crops: {} })

    const titles = (q: Parameters<typeof listBank>[1]): (string | null)[] =>
      listBank(db, q).map((e) => e.title)
    const org = { level: 'org' as const, id: null }
    expect(titles({ scope: org, text: 'ромб' })).toEqual(['Ромбовидный знак'])
    expect(titles({ scope: org, text: 'ФУРА рассв' })).toEqual(['Фура на рассвете'])
    expect(titles({ scope: org, text: 'diamond' })).toEqual(['Ромбовидный знак'])
    expect(titles({ scope: org, text: 'найм' })).toEqual(['Фура на рассвете'])
    expect(titles({ scope: org, text: '"; DROP' })).toEqual([])
    expect(titles({ scope: { level: 'board', id: other } })).toEqual(['Ромбовидный знак'])
    expect(titles({ scope: { level: 'project', id: projectId } })).toHaveLength(2)
    expect(titles({ scope: org, status: 'work' })).toEqual(['Ромбовидный знак'])
    expect(titles({ scope: org, purposeId: 'goal-b2b' })).toEqual(['Ромбовидный знак'])
    expect(titles({ scope: org, model: 'openai/gpt-image-2.5-flare' })).toEqual([])
  })
})

describe('В работу', () => {
  it('нужна площадка; файлы по площадкам: кроп по сдвигу и ресайз, путь проект/площадка/название', async () => {
    const genId = await generate()
    expect(() =>
      setWork(db, { generationId: genId, title: null, purposeIds: ['goal-b2b'], crops: {} })
    ).toThrow('площадка')

    const entry = setWork(db, {
      generationId: genId,
      title: 'Найм: фура',
      purposeIds: ['ig-45', 'meta-916', 'goal-drivers'],
      crops: { 'ig-45': 0 }
    })
    expect(entry).toMatchObject({ status: 'work', title: 'Найм: фура', analysis: 'pending' })
    const { entry: done, errors } = exportEntry(db, entry.id, deps())
    expect(errors).toEqual([])

    // 1024×1536 (2:3) → 4:5 у верхнего края; → 9:16 по центру
    expect(renders).toEqual([
      { crop: { x: 0, y: 0, w: 1024, h: 1280 }, w: 1080, h: 1350 },
      { crop: { x: 80, y: 0, w: 864, h: 1536 }, w: 1080, h: 1920 }
    ])
    const ig = join(exportDir, 'acme', 'instagram-post-4-5', 'naym-fura.png')
    expect(done.exports.map((x) => [x.purposeId, x.path, x.w, x.h, x.exists])).toEqual([
      ['ig-45', ig, 1080, 1350, true],
      [
        'meta-916',
        join(exportDir, 'acme', 'instagram-fb-stories-i-reels', 'naym-fura.png'),
        1080,
        1920,
        true
      ]
    ])
    expect(JSON.parse(readFileSync(ig, 'utf8'))).toMatchObject({ w: 1080, h: 1350 })
  })

  it('чужая запись с тем же названием получает -2; повторная выгрузка пишет в тот же файл; снятая площадка и «из работы» файлы не трогают', async () => {
    const a = setWork(db, {
      generationId: await generate(),
      title: 'Фура',
      purposeIds: ['ig-11'],
      crops: {}
    })
    const b = setWork(db, {
      generationId: await generate(),
      title: 'Фура',
      purposeIds: ['ig-11'],
      crops: {}
    })
    const pa = exportEntry(db, a.id, deps()).entry.exports[0].path
    const pb = exportEntry(db, b.id, deps()).entry.exports[0].path
    expect(pa.endsWith('fura.png')).toBe(true)
    expect(pb.endsWith('fura-2.png')).toBe(true)
    expect(exportEntry(db, a.id, deps()).entry.exports[0].path).toBe(pa)

    setWork(db, { entryId: a.id, title: null, purposeIds: ['gads-sq'], crops: {} })
    const again = exportEntry(db, a.id, deps()).entry
    expect(again.exports.map((x) => x.purposeId)).toEqual(['gads-sq'])
    expect(existsSync(pa)).toBe(true)

    unwork(db, a.id)
    expect(getEntry(db, a.id)).toMatchObject({ status: 'bank', takenToWorkAt: null, exports: [] })
    expect(existsSync(again.exports[0].path)).toBe(true)
  })
})

describe('жизнь записи', () => {
  it('переживает удаление генерации, доски и проекта; файл картинки не чистится, пока запись есть', async () => {
    const genId = await generate()
    const entry = addToBank(db, genId)

    const assetId = removeGeneration(db, genId)
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), [assetId!])).toEqual([])
    expect(getEntry(db, entry.id)).toMatchObject({ generationId: null, boardId })

    const other = await generate()
    const second = addToBank(db, other)
    const candidates = boardAssets(db, [boardId])
    deleteBoard(db, boardId)
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), candidates)).toEqual([])
    expect(getEntry(db, second.id)).toMatchObject({
      boardId: null,
      projectId,
      boardName: 'Обложка FB'
    })
    expect(listBank(db, { scope: { level: 'project', id: projectId } })).toHaveLength(2)

    deleteProject(db, projectId)
    expect(getEntry(db, entry.id)).toMatchObject({ projectId: null, projectName: 'ACME' })
    expect(listBank(db, { scope: { level: 'org', id: null } })).toHaveLength(2)

    // последняя ссылка ушла — файл можно чистить
    const files = removeEntry(db, entry.id)
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), files)).toEqual([entry.assetId])
  })

  it('«Использовать как старт»: новая доска с назначениями записи, промпт записи в контексте чата', async () => {
    const e = setWork(db, {
      generationId: await generate(),
      title: 'Фура',
      purposeIds: ['meta-916', 'goal-drivers'],
      crops: {}
    })
    const board = startBoardFrom(db, e.id, projectId)
    const fromTree = listTree(db)[0].boards.find((b) => b.id === board.id)
    expect(fromTree).toMatchObject({
      name: 'Фура — от банка',
      startBankId: e.id,
      defaultPurposeIds: ['goal-drivers', 'meta-916']
    })
    const ctx = boardContext(db, board.id, null).join('\n')
    expect(ctx).toContain('Доска начата от записи банка «Фура»')
    expect(ctx).toContain('truck at dawn')
    expect(ctx).toContain('цели: Найм водителей')
  })
})

describe('назначение доски в контексте чата', () => {
  it('площадки с зонами в координатах холста генерации', () => {
    setBoardDefaults(db, boardId, ['meta-916', 'ig-45', 'nope'])
    const ctx = boardContext(db, boardId, null).join('\n')
    expect(ctx).toContain('Instagram / FB Stories и Reels (1080×1920) → холст 9:16')
    expect(ctx).toContain('x 0–100%, y 0–14% — шапка')
    // 4:5 из холста 3:4: полосы сверху и снизу уйдут в кроп
    expect(ctx).toContain('Instagram пост 4:5 (1080×1350) → холст 3:4')
    expect(ctx).toMatch(/срежется при кропе: y 0–3\.\d% и 96\.\d–100%/)
    expect(listTree(db)[0].boards[0].defaultPurposeIds).toEqual(['meta-916', 'ig-45'])
  })
})
