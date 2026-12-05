import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Scope } from '../shared/types'
import { removeUnreferenced } from './assets'
import type { MetaRequest } from './bank'
import { createChatService } from './chat'
import { boardContext } from './context'
import { openDb, type Db } from './db'
import { enqueue, remove as removeGeneration } from './generations'
import { setLang } from './i18n'
import {
  createLesson,
  distill,
  LESSONS_IN_PROMPT,
  lessonsForBoard,
  listLessons,
  parseDistill,
  relevanceQuery,
  removeLesson,
  setBoardOff,
  updateLesson
} from './lessons'
import type { ChatRequest } from './openrouter'
import { createGenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let projectId: string
let boardId: string
let otherBoard: string
let genId: string

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rb-lessons-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Маскот').id
  otherBoard = createBoard(db, projectId, 'Обложка').id
  const q = createGenQueue({
    db,
    assetsDir,
    generate: async () => ({
      images: [{ data: fakePng(1024, 1024, 7), mediaType: 'image/png' }],
      costUsd: 0.01
    }),
    loadRef: async () => '',
    onUpdate: () => {}
  })
  genId = enqueue(db, {
    boardId,
    versionId: null,
    prompt: '{"task":"mascot with headset"}',
    params: {
      model: 'openai/gpt-image-2.5-flare',
      aspectRatio: '1:1',
      quality: 'low',
      resolution: null,
      background: null
    },
    n: 1,
    refs: []
  }).ids[0]
  await q.idle()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const board = (id: string): Scope => ({ level: 'board', id })
const lesson = (
  rule: string,
  scopes: Scope[],
  over: Partial<Parameters<typeof createLesson>[1]> = {}
): ReturnType<typeof createLesson> =>
  createLesson(db, {
    generationId: genId,
    sentiment: 'minus',
    comment: 'микрофон сливается со щекой',
    rule,
    model: null,
    region: { x: 40, y: 50, w: 20, h: 15 },
    scopes,
    ...over
  })

describe('уроки по уровням', () => {
  it('доска видит общие, своего проекта и свои; соседняя доска — без чужих досочных', () => {
    lesson('гарнитура: указывать, где кончается микрофон', [board(boardId)])
    lesson('фон всегда тёмный графит', [{ level: 'project', id: projectId }])
    lesson('без мелкого текста', [{ level: 'org', id: null }])
    const other = createProject(db, 'Steady Miles')
    lesson('чужой проект', [{ level: 'project', id: other.id }])

    const rules = (s: Scope): string[] => listLessons(db, s).map((l) => l.rule)
    expect(rules(board(boardId)).sort()).toEqual([
      'без мелкого текста',
      'гарнитура: указывать, где кончается микрофон',
      'фон всегда тёмный графит'
    ])
    expect(rules(board(otherBoard)).sort()).toEqual([
      'без мелкого текста',
      'фон всегда тёмный графит'
    ])
    // в проекте видны и уроки его досок
    expect(rules({ level: 'project', id: projectId })).toHaveLength(3)
    expect(rules({ level: 'org', id: null })).toHaveLength(4)
    expect(
      listLessons(db, board(boardId)).find((l) => l.rule.startsWith('гарнитура'))
    ).toMatchObject({
      scopeLabels: ['ACME / Маскот'],
      region: { x: 40, y: 50, w: 20, h: 15 },
      generationId: genId
    })
  })

  it('урок без уровня не сохраняется; несуществующая доска в уровнях отбрасывается', () => {
    expect(() => lesson('правило', [])).toThrow('уровень')
    expect(() => lesson('правило', [board('nope')])).toThrow('уровень')
    expect(() => lesson('  ', [board(boardId)])).toThrow('Пустое правило')
  })

  it('в системный промпт чата идут включённые уроки; выключенные на доске и чужой модели — нет', async () => {
    const off = lesson('урок, выключенный на доске', [{ level: 'org', id: null }])
    lesson('Flare коверкает текст: текст накладывать отдельно', [board(boardId)], {
      model: 'openai/gpt-image-2.5-flare'
    })
    lesson('➕ контурная линия 3px', [board(boardId)], { sentiment: 'plus' })
    const inactive = lesson('выключен совсем', [board(boardId)])
    updateLesson(db, inactive.id, { active: false })
    setBoardOff(db, boardId, off.id, true)

    expect(
      lessonsForBoard(db, boardId, 'openai/gpt-image-2.5-sunburst').map((x) => [
        x.lesson.rule,
        x.off,
        x.applies
      ])
    ).toEqual([
      ['➕ контурная линия 3px', false, true],
      ['Flare коверкает текст: текст накладывать отдельно', false, false],
      ['урок, выключенный на доске', true, true]
    ])

    const requests: ChatRequest[] = []
    const chat = createChatService({
      db,
      stream: async (req) => {
        requests.push(req)
        return { content: 'ок', toolCalls: [], usage: null, finishReason: 'stop' }
      },
      loadImage: async () => null,
      onDelta: () => {},
      onUpdate: () => {},
      context: (b, m) => boardContext(db, b, m),
      flushMs: 1,
      persistMs: 1
    })
    const send = (imageModel: string): Promise<void> =>
      chat.send({
        boardId,
        text: 'дальше',
        attachments: [],
        model: 'anthropic/claude-opus-5.5',
        fromVersionId: null,
        imageModel
      }).done
    await send('openai/gpt-image-2.5-sunburst')
    await send('openai/gpt-image-2.5-flare')
    const system = requests.map((r) => (r.messages[0] as { content: string }).content)
    expect(system[0]).toContain('➕ так держать: ➕ контурная линия 3px')
    expect(system[0]).not.toContain('Flare коверкает')
    expect(system[0]).not.toContain('выключенный на доске')
    expect(system[0]).not.toContain('выключен совсем')
    expect(system[1]).toContain(
      '➖ так не надо: Flare коверкает текст: текст накладывать отдельно (только для flare)'
    )
  })

  it('удаление доски поднимает её уроки в проект, проекта — в «Общее», без дублей', () => {
    const l = lesson('правило доски', [board(boardId), { level: 'project', id: projectId }])
    deleteBoard(db, boardId)
    expect(listLessons(db, { level: 'org', id: null })[0]).toMatchObject({
      id: l.id,
      scopeLabels: ['ACME']
    })
    deleteProject(db, projectId)
    expect(listLessons(db, { level: 'org', id: null })[0].scopeLabels).toEqual(['Общее'])
  })

  it('картинка урока не чистится вместе с генерацией, пока урок есть', () => {
    const l = lesson('правило', [board(boardId)])
    const assetId = removeGeneration(db, genId)!
    const clean = (ids: string[]): string[] =>
      removeUnreferenced(db, assetsDir, join(dir, 'exports'), ids)
    expect(clean([assetId])).toEqual([])
    expect(clean(removeLesson(db, l.id))).toEqual([assetId])
  })
})

describe('дистилляция правила', () => {
  it('правило и признак модели из ответа инструмента; расход meta с доской и проектом', async () => {
    const reqs: MetaRequest[] = []
    const res = await distill(
      db,
      {
        generationId: genId,
        sentiment: 'minus',
        comment: 'микрофон сливается со щекой, не видно где конец',
        region: { x: 40, y: 50, w: 20, h: 15 },
        regionAssetId: null,
        scopes: [{ level: 'project', id: projectId }]
      },
      {
        model: 'anthropic/claude-haiku-5.5',
        loadImage: async (id) => `data:image/png;base64,${id.slice(0, 4)}`,
        call: async (req) => {
          reqs.push(req)
          return {
            content: '',
            toolCalls: [
              {
                id: 'x',
                name: 'save_lesson',
                arguments: JSON.stringify({
                  rule: 'Маскот с гарнитурой: явно указывать, где кончается микрофон.',
                  model_specific: false,
                  keywords: ['микрофон', 'headset', 'микрофон', 7]
                })
              }
            ],
            usage: { cost: 0.0011, promptTokens: 1, completionTokens: 1 },
            finishReason: 'tool_calls'
          }
        }
      }
    )
    expect(res).toEqual({
      rule: 'Маскот с гарнитурой: явно указывать, где кончается микрофон.',
      modelSpecific: false,
      keywords: ['микрофон', 'headset'],
      costUsd: 0.0011
    })
    const text = (reqs[0].messages[1] as { content: { text?: string }[] }).content[0].text
    expect(text).toContain('➖ так не надо')
    expect(text).toContain('x 40–60%, y 50–65%')
    expect(text).toContain('mascot with headset')
    expect(
      db
        .prepare(`SELECT ref_type, board_id, project_id FROM usage_log WHERE key_slot = 'meta'`)
        .all()
    ).toEqual([{ ref_type: 'lesson', board_id: boardId, project_id: projectId }])
  })

  it('оценку из начала правила срезает; ответ текстом без инструмента — это правило', () => {
    const res = (toolArgs: string | null, content = ''): Parameters<typeof parseDistill>[0] => ({
      content,
      toolCalls: toolArgs ? [{ id: 'x', name: 'save_lesson', arguments: toolArgs }] : [],
      usage: null,
      finishReason: 'stop'
    })
    expect(
      parseDistill(res('{"rule":"➖ Для гарнитуры задавать контур","model_specific":false}'))
    ).toEqual({
      rule: 'Для гарнитуры задавать контур',
      modelSpecific: false,
      keywords: []
    })
    expect(parseDistill(res(null, 'Текст на Flare накладывать отдельно'))).toEqual({
      rule: 'Текст на Flare накладывать отдельно',
      modelSpecific: false,
      keywords: []
    })
    expect(() => parseDistill(res('{"rule":"  "}'))).toThrow('не вернула правило')
  })
})

describe('подбор уроков под бриф', () => {
  const org: Scope = { level: 'org', id: null }
  const filler = (n: number): void => {
    // старые уроки про постороннее: занимают общий уровень
    for (let i = 0; i < n; i++)
      lesson(`посторонний совет номер ${i} про акварельный фон`, [org], { keywords: ['акварель'] })
  }
  const say = (text: string): void => {
    db.prepare(
      `INSERT INTO messages (id, board_id, role, parts, status, created_at)
       VALUES (?, ?, 'user', ?, 'done', ?)`
    ).run(randomUUID(), boardId, JSON.stringify([{ type: 'text', text }]), Date.now())
  }
  const picked = (model: string | null = null): string[] =>
    lessonsForBoard(db, boardId, model)
      .filter((x) => x.picked)
      .map((x) => x.lesson.rule)

  it('пока уроков не больше лимита, в промпт идут все', () => {
    filler(LESSONS_IN_PROMPT)
    say('совсем про другое')
    expect(picked()).toHaveLength(LESSONS_IN_PROMPT)
  })

  it('когда уроков много, подбирает по брифу с учётом окончаний и ключевых слов, места не больше лимита', () => {
    lesson('гарнитура: указывать, где кончается микрофон', [org])
    lesson('на тёмном фоне поднимать контраст логотипа', [org], { keywords: ['headset', 'dark'] })
    filler(LESSONS_IN_PROMPT + 8)

    // другая форма слова и английское ключевое слово
    say('нужен маскот в гарнитуре, headset крупно')
    const list = picked()
    expect(list).toHaveLength(LESSONS_IN_PROMPT)
    expect(list).toContain('гарнитура: указывать, где кончается микрофон')
    expect(list).toContain('на тёмном фоне поднимать контраст логотипа')

    // бриф сменился — подбор другой
    say('акварельный фон')
    say('акварельный фон')
    say('акварельный фон')
    expect(picked()).not.toContain('гарнитура: указывать, где кончается микрофон')
  })

  it('«всегда», уроки самой доски и привязанные к выбранной модели не вытесняются брифом', () => {
    const always = lesson('всегда проверять читаемость на 100px', [org])
    updateLesson(db, always.id, { always: true })
    lesson('правило этой доски', [{ level: 'board', id: boardId }])
    lesson('Flare коверкает текст', [org], { model: 'openai/gpt-image-2.5-flare' })
    filler(LESSONS_IN_PROMPT + 5)
    say('акварельный фон')

    const flare = picked('openai/gpt-image-2.5-flare')
    expect(flare).toHaveLength(LESSONS_IN_PROMPT)
    expect(flare).toEqual(
      expect.arrayContaining([
        'всегда проверять читаемость на 100px',
        'правило этой доски',
        'Flare коверкает текст'
      ])
    )
    // при другой модели привязанный урок не действует и места не занимает
    expect(picked('openai/gpt-image-2.5-sunburst')).not.toContain('Flare коверкает текст')
  })

  it('без совпадений берёт свежие; выключенный на доске места не занимает; в чат уходят только подобранные', async () => {
    const oldest = lesson('самый старый урок про текстуру', [org])
    filler(LESSONS_IN_PROMPT + 2)
    const fresh = lesson('самый свежий урок про свет', [org])
    say('зебра')
    expect(picked()).toContain(fresh.rule)
    expect(picked()).not.toContain(oldest.rule)

    setBoardOff(db, boardId, fresh.id, true)
    expect(picked()).not.toContain(fresh.rule)
    expect(picked()).toHaveLength(LESSONS_IN_PROMPT)

    const system = boardContext(db, boardId, null).join('\n')
    expect(system).not.toContain(oldest.rule)
    expect(system).not.toContain(fresh.rule)
  })

  it('правка правила обновляет поиск; запрос из одних служебных слов не ломает подбор', () => {
    const l = lesson('про кепку', [org])
    filler(LESSONS_IN_PROMPT + 3)
    updateLesson(db, l.id, { rule: 'про овчарку и её уши' })
    say('овчарки')
    expect(picked()).toContain('про овчарку и её уши')
    expect(relevanceQuery('для что как')).toBeNull()
    // кавычки и слова языка запросов FTS в брифе не ломают поиск
    say('кепка "qu"ote AND (NOT) OR * ^ овчарка:')
    expect(picked()).toContain('про овчарку и её уши')
  })
})
