import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunInput, GenParams } from '../shared/types'
import {
  addRefs,
  agentChatTurn,
  agentMarks,
  createAgent,
  createAgentRunner,
  createRefAnalyzer,
  distillPlaybook,
  failInterruptedRuns,
  getAgent,
  getRun,
  listAgentFeed,
  listAgents,
  listFeedback,
  listRefs,
  listRuns,
  parseBreakdown,
  parseVariants,
  rate,
  removeAgent,
  removeFeedback,
  removeRef,
  requestRefAnalysis,
  updateAgent,
  updateRef,
  withToolFallback,
  type AgentRunner,
  type RefAnalyzer
} from './agents'
import { assetPath, getAsset, removeUnreferenced, saveAsset } from './assets'
import type { MetaCall, MetaRequest } from './bank'
import { createChatService, listMessages, listVersions, type ChatService } from './chat'
import { openDb, type Db } from './db'
import { enqueue, listFeed, remove as removeGeneration } from './generations'
import { llmLang, setLang } from './i18n'
import { createOpenRouter, type ChatRequest, type ChatResult, type FetchLike } from './openrouter'
import { createGenQueue, type GenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard } from './workspace'

let dir: string
let assetsDir: string
let exportsDir: string
let db: Db
let projectId: string
let boardId: string
let seed = 5000
// запросы к LLM: внешняя граница, единственное, что здесь подменено
let reqs: MetaRequest[]
let reply: (req: MetaRequest) => ChatResult | Promise<ChatResult>
// референсы, ушедшие в модель генерации, по запросам
let genRefs: number[]

const PARAMS: GenParams = {
  model: 'openai/gpt-image-2.5-flare',
  aspectRatio: '4:5',
  quality: 'low',
  resolution: null,
  background: null
}

const tool = (name: string, args: unknown, cost: number | null = 0.02): ChatResult => ({
  content: '',
  toolCalls: [{ id: 'call_1', name, arguments: JSON.stringify(args) }],
  usage: { cost, promptTokens: 100, completionTokens: 50 },
  finishReason: 'tool_calls'
})

const breakdown = (word: string): ChatResult =>
  tool('save_breakdown', {
    title: `Стиль ${word}`,
    summary: `Приём ${word}`,
    breakdown: {
      composition: { layout: `${word}-layout` },
      color: { palette: [`${word}-hex`] },
      persuasion: `работает, потому что ${word}`
    }
  })

const variants = (n: number, used: string[] = ['R1']): ChatResult =>
  tool('propose_variants', {
    variants: Array.from({ length: n }, (_, i) => ({
      title: `Концепт ${i + 1}`,
      idea: `идея ${i + 1}`,
      used_references: used,
      prompt: { task: `creative ${i + 1}`, composition: { layout: 'split' } }
    }))
  })

const system = (req: MetaRequest): string => String(req.messages[0].content)
const toolName = (req: MetaRequest): string | undefined => req.tool_choice?.function.name

const call: MetaCall = async (req) => {
  reqs.push(req)
  return reply(req)
}

const analyzer = (): RefAnalyzer =>
  createRefAnalyzer({
    db,
    call,
    loadImage: async (id) => `data:image/png;base64,${id.slice(0, 6)}`,
    model: () => 'test/vision',
    onUpdate: () => {}
  })

const runner = (context?: (boardId: string, imageModel: string) => string[]): AgentRunner =>
  createAgentRunner({
    db,
    call,
    model: () => 'test/vision',
    context,
    onUpdate: () => {},
    onQueued: () => {}
  })

const queue = (): GenQueue =>
  createGenQueue({
    db,
    assetsDir,
    generate: async (req) => {
      genRefs.push(req.input_references?.length ?? 0)
      return { images: [{ data: fakePng(64, 80, ++seed), mediaType: 'image/png' }], costUsd: 0.01 }
    },
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })

const upload = (): string => saveAsset(db, assetsDir, fakePng(64, 80, ++seed), 'upload').id

// Агент с разобранными референсами: слова разбора позволяют узнать их в промпте сборки.
async function trained(
  words: string[],
  name = 'Водители',
  brief = 'найм CDL-водителей в США'
): Promise<{ agentId: string; refIds: string[] }> {
  const agent = createAgent(db, { name, brief })
  const queueOf = [...words]
  reply = (req) => (toolName(req) === 'save_breakdown' ? breakdown(queueOf.shift()!) : variants(1))
  const assets = words.map(upload)
  addRefs(db, agent.id, assets)
  // по одному: слова разбора достаются в порядке загрузки
  await createRefAnalyzer({
    db,
    call,
    loadImage: async () => 'data:image/png;base64,AA',
    model: () => 'test/vision',
    onUpdate: () => {},
    concurrency: 1
  }).idle()
  // listRefs отдаёт новые сверху: возвращаем в порядке загрузки
  const refs = listRefs(db, agent.id)
  return { agentId: agent.id, refIds: assets.map((a) => refs.find((r) => r.assetId === a)!.id) }
}

const runInput = (agentId: string, over: Partial<AgentRunInput> = {}): AgentRunInput => ({
  agentId,
  boardId,
  task: 'оффер $0.70 за милю',
  mode: 'mix',
  refIds: [],
  variants: 2,
  n: 1,
  params: PARAMS,
  withImages: false,
  ...over
})

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-agents-'))
  assetsDir = join(dir, 'assets')
  exportsDir = join(dir, 'exports')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Найм').id
  reqs = []
  genRefs = []
  reply = () => variants(1)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('разбор референсов', () => {
  it('картинки разбираются в JSON-дерево; в модель уходят картинка и специализация агента', async () => {
    const agent = createAgent(db, { name: 'Водители', brief: 'найм CDL-водителей' })
    reply = () => breakdown('контраст')
    addRefs(db, agent.id, [upload(), upload()])
    expect(listRefs(db, agent.id).map((r) => r.analysis)).toEqual(['pending', 'pending'])

    await analyzer().idle()

    const refs = listRefs(db, agent.id)
    expect(refs.map((r) => r.analysis)).toEqual(['done', 'done'])
    expect(refs[0].title).toBe('Стиль контраст')
    expect(refs[0].summary).toBe('Приём контраст')
    expect(refs[0].breakdown).toEqual({
      composition: { layout: 'контраст-layout' },
      color: { palette: ['контраст-hex'] },
      persuasion: 'работает, потому что контраст'
    })
    expect(refs[0].costUsd).toBe(0.02)
    expect(getAgent(db, agent.id)).toMatchObject({ refs: 2, refsReady: 2 })

    expect(system(reqs[0])).toContain('найм CDL-водителей')
    const user = reqs[0].messages[1].content
    expect(Array.isArray(user) && user.some((p) => p.type === 'image_url')).toBe(true)
    // запрос ограничивает ответ: без потолка OpenRouter резервирует 65k токенов модели и
    // отклоняет запрос при небольшом остатке на ключе
    expect(reqs[0].max_tokens).toBeLessThan(20_000)
    // расход разбора — в журнале, ключом чата
    const spent = db
      .prepare(`SELECT key_slot, SUM(cost_usd) AS c FROM usage_log WHERE ref_type = 'agent_ref'`)
      .get() as { key_slot: string; c: number }
    expect(spent).toEqual({ key_slot: 'chat', c: 0.04 })
  })

  it('упавший разбор виден с причиной и повторяется', async () => {
    const agent = createAgent(db, { name: 'B2B' })
    reply = () => {
      throw new Error('429 rate limit')
    }
    addRefs(db, agent.id, [upload()])
    await analyzer().idle()
    const [failed] = listRefs(db, agent.id)
    expect(failed).toMatchObject({ analysis: 'failed', analysisError: '429 rate limit' })
    expect(getAgent(db, agent.id)!.refsReady).toBe(0)

    reply = () => breakdown('сетка')
    requestRefAnalysis(db, failed.id)
    await analyzer().idle()
    expect(listRefs(db, agent.id)[0]).toMatchObject({ analysis: 'done', analysisError: null })
  })

  it('Opus 5.5 не принимает принудительный инструмент: разбор проходит без него, модель запоминается', async () => {
    const agent = createAgent(db, { name: 'B2B' })
    const forced: boolean[] = []
    // Ответы OpenRouter как в жизни (2026-11-20): на tool_choice — 400 с общим текстом и причиной
    // провайдера в metadata.raw; без него модель сама вызывает инструмент.
    const enc = new TextEncoder()
    const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(init.body ?? '{}') as { tool_choice?: unknown }
      forced.push(!!body.tool_choice)
      if (body.tool_choice) {
        const text = JSON.stringify({
          error: {
            message: 'Provider returned error',
            code: 400,
            metadata: {
              raw: '{"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}}',
              provider_name: 'Google'
            }
          }
        })
        return { ok: false, status: 400, text: async () => text }
      }
      const chunks = [
        sse({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    function: {
                      name: 'save_breakdown',
                      arguments:
                        '{"title":"Без принуждения","summary":"s","breakdown":{"style":{"rendering":"flat"}}}'
                    }
                  }
                ]
              },
              finish_reason: null
            }
          ]
        }),
        sse({
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          usage: { cost: 0.01, prompt_tokens: 1, completion_tokens: 1 }
        }),
        'data: [DONE]\n\n'
      ]
      return {
        ok: true,
        status: 200,
        text: async () => chunks.join(''),
        body: (async function* () {
          for (const c of chunks) yield enc.encode(c)
        })()
      }
    }
    const openrouter = createOpenRouter(fetchImpl)
    const fallbacks: string[] = []
    addRefs(db, agent.id, [upload(), upload()])
    await createRefAnalyzer({
      db,
      call: withToolFallback(
        (req) => openrouter.streamChat('k', req, () => {}),
        (model) => fallbacks.push(model)
      ),
      loadImage: async () => 'data:image/png;base64,AA',
      model: () => 'anthropic/claude-opus-5.5',
      onUpdate: () => {},
      concurrency: 1
    }).idle()

    // первый запрос отклонён, повтор без принуждения; второй референс сразу идёт без него
    expect(forced).toEqual([true, false, false])
    expect(fallbacks).toEqual(['anthropic/claude-opus-5.5'])
    expect(listRefs(db, agent.id).map((r) => r.analysis)).toEqual(['done', 'done'])
    expect(listRefs(db, agent.id)[0]).toMatchObject({
      title: 'Без принуждения',
      breakdown: { style: { rendering: 'flat' } },
      costUsd: 0.01
    })
  })

  it('ошибка провайдера, не связанная с инструментом, не глотается и видна с причиной', async () => {
    const agent = createAgent(db, { name: 'B2B' })
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls++
      const text = JSON.stringify({
        error: {
          message: 'Provider returned error',
          code: 400,
          metadata: { raw: '{"error":{"message":"image exceeds 5 MB maximum"}}' }
        }
      })
      return { ok: false, status: 400, text: async () => text }
    }
    const openrouter = createOpenRouter(fetchImpl)
    addRefs(db, agent.id, [upload()])
    await createRefAnalyzer({
      db,
      call: withToolFallback((req) => openrouter.streamChat('k', req, () => {})),
      loadImage: async () => 'data:image/png;base64,AA',
      model: () => 'anthropic/claude-opus-5.5',
      onUpdate: () => {}
    }).idle()
    expect(calls).toBe(1)
    expect(listRefs(db, agent.id)[0]).toMatchObject({
      analysis: 'failed',
      analysisError: 'Provider returned error: image exceeds 5 MB maximum'
    })
  })

  it('persuasion и weaknesses модель пишет на языке интерфейса; русский запрос без приписки', async () => {
    const agent = createAgent(db, { name: 'Водители' })
    reply = () => breakdown('контраст')
    const persuasion = (req: MetaRequest): string => {
      const params = req.tools![0].function.parameters as {
        properties: { breakdown: { properties: Record<string, { description: string }> } }
      }
      return params.properties.breakdown.properties.persuasion.description
    }

    setLang('en')
    const directive = llmLang().directive!
    addRefs(db, agent.id, [upload()])
    await analyzer().idle()
    setLang('ru')
    addRefs(db, agent.id, [upload()])
    await analyzer().idle()

    const [en, ru] = reqs
    expect(persuasion(en)).toMatch(/^на английском: /)
    expect(system(en)).toContain('persuasion и weaknesses — на английском')
    expect(system(en).endsWith(directive)).toBe(true)
    expect(persuasion(ru)).toMatch(/^по-русски: /)
    expect(system(ru)).toContain('persuasion и weaknesses — по-русски')
    expect(system(ru)).not.toContain(directive)
  })

  it('та же картинка не добавляется второй раз; название пользователя разбор не затирает', async () => {
    const agent = createAgent(db, { name: 'B2B' })
    const asset = upload()
    addRefs(db, agent.id, [asset])
    addRefs(db, agent.id, [asset])
    const [ref] = listRefs(db, agent.id)
    expect(listRefs(db, agent.id)).toHaveLength(1)

    updateRef(db, ref.id, { title: 'Мой любимый', note: 'сильный заголовок' })
    reply = () => breakdown('сетка')
    await analyzer().idle()
    expect(listRefs(db, agent.id)[0].title).toBe('Мой любимый')
    // заметка пользователя ушла в разбор
    const user = reqs[0].messages[1].content
    expect(JSON.stringify(user)).toContain('сильный заголовок')
  })

  it('разбор, который модель отдала строкой или без обёртки, читается; пустой — ошибка', () => {
    const asString = parseBreakdown({
      content: '',
      toolCalls: [
        {
          id: '1',
          name: 'save_breakdown',
          arguments: JSON.stringify({ title: 'T', breakdown: '{"color":{"dominant":"#111"}}' })
        }
      ]
    })
    expect(asString.breakdown).toEqual({ color: { dominant: '#111' } })

    const bare = parseBreakdown({
      content: '```json\n{"title":"T","composition":{"layout":"z"},"junk":1}\n```',
      toolCalls: []
    })
    expect(bare.breakdown).toEqual({ composition: { layout: 'z' } })

    expect(() =>
      parseBreakdown({ content: '{"title":"T","breakdown":{"color":null}}', toolCalls: [] })
    ).toThrow('пустой разбор')
    expect(() => parseBreakdown({ content: 'не знаю', toolCalls: [] })).toThrow()
  })
})

describe('запуск агента', () => {
  it('микс: промпты становятся версиями на доске, картинки идут общей очередью и видны в ленте агента', async () => {
    const { agentId } = await trained(['контраст', 'сетка'])
    reply = () => variants(2, ['R1', 'R2'])
    const r = runner()
    const started = r.start(runInput(agentId, { n: 2 }))
    expect(started.status).toBe('composing')
    await r.idle()

    const run = getRun(db, started.id)!
    expect(run).toMatchObject({ status: 'done', error: null, costUsd: 0.02 })
    expect(run.versions.map((v) => v.title)).toEqual(['Концепт 1', 'Концепт 2'])

    // версии — обычные версии доски, с объяснением, из чего собраны
    const versions = listVersions(db, boardId)
    expect(versions).toHaveLength(2)
    expect(versions[0].rationale).toContain('Агент «Водители», микс')
    // R1 — самый свежий референс
    expect(versions[0].rationale).toContain('Стиль сетка + Стиль контраст')
    expect(JSON.parse(versions[0].prompt)).toEqual({
      task: 'creative 1',
      composition: { layout: 'split' }
    })
    expect(versions[0].params.aspect_ratio).toBe('4:5')

    await queue().idle()
    const feed = listAgentFeed(db, agentId)
    expect(feed.generations).toHaveLength(4)
    expect(feed.generations.every((g) => g.status === 'done' && g.aspectRatio === '4:5')).toBe(true)
    // те же картинки — в ленте доски
    expect(listFeed(db, { level: 'board', id: boardId }).generations).toHaveLength(4)
    // агент запомнил доску, расход сборки записан на неё
    expect(getAgent(db, agentId)!.boardId).toBe(boardId)
    const spent = db
      .prepare(`SELECT board_id, project_id, cost_usd FROM usage_log WHERE ref_type = 'agent_run'`)
      .get()
    expect(spent).toEqual({ board_id: boardId, project_id: projectId, cost_usd: 0.02 })
  })

  it('в сборку идут разборы включённых референсов, задача и контекст доски', async () => {
    const { agentId, refIds } = await trained(['контраст', 'сетка', 'неон'])
    updateRef(db, refIds[2], { active: false })
    // ещё не разобранный референс в промпт не попадает
    addRefs(db, agentId, [upload()])

    const r = runner(() => ['Назначение доски:\n- Instagram пост 4:5'])
    r.start(runInput(agentId))
    await r.idle()

    const req = reqs.at(-1)!
    const text = system(req)
    expect(text).toContain('контраст-layout')
    expect(text).toContain('сетка-layout')
    expect(text).not.toContain('неон-layout')
    expect(text).toContain('Режим «микс»')
    expect(text).toContain('найм CDL-водителей в США')
    expect(text).toContain('Instagram пост 4:5')
    expect(text).toContain('Кадр генерации 4:5')
    expect(String(req.messages[1].content)).toContain('оффер $0.70 за милю')
  })

  it('стиль: в сборке только выбранный референс; его картинка по желанию идёт в модель генерации', async () => {
    const { agentId, refIds } = await trained(['контраст', 'сетка'])
    reply = () => variants(1)
    const r = runner()
    expect(() => r.start(runInput(agentId, { mode: 'style', refIds: [] }))).toThrow('Режим «стиль»')

    r.start(
      runInput(agentId, { mode: 'style', refIds: [refIds[1]], variants: 1, withImages: true })
    )
    await r.idle()
    const text = system(reqs.at(-1)!)
    expect(text).toContain('сетка-layout')
    expect(text).not.toContain('контраст-layout')
    expect(text).toContain('Режим «стиль»')

    await queue().idle()
    expect(genRefs).toEqual([1])
    const [g] = listAgentFeed(db, agentId).generations
    expect(g.refs[0].assetId).toBe(listRefs(db, agentId).find((x) => x.id === refIds[1])!.assetId)
  })

  it('без референсов агент работает по специализации', async () => {
    const agent = createAgent(db, { name: 'Карусели', brief: 'карусели для Instagram' })
    const r = runner()
    r.start(runInput(agent.id, { variants: 1 }))
    await r.idle()
    expect(listRuns(db, agent.id)[0].status).toBe('done')
    expect(system(reqs.at(-1)!)).toContain('Референсов пока нет')
    expect(listVersions(db, boardId)).toHaveLength(1)
  })

  it('упавшая сборка видна с причиной и повторяется; оборванная закрытием помечается', async () => {
    const { agentId } = await trained(['контраст'])
    reply = () => {
      throw new Error('503 overloaded')
    }
    const r = runner()
    const started = r.start(runInput(agentId))
    await r.idle()
    expect(getRun(db, started.id)).toMatchObject({ status: 'failed', error: '503 overloaded' })
    expect(listVersions(db, boardId)).toHaveLength(0)

    reply = () => variants(2)
    r.retry(started.id)
    await r.idle()
    expect(getRun(db, started.id)).toMatchObject({ status: 'done', error: null })
    expect(listVersions(db, boardId)).toHaveLength(2)
    expect(() => r.retry(started.id)).toThrow('только упавший')

    db.prepare(`UPDATE agent_runs SET status = 'composing' WHERE id = ?`).run(started.id)
    failInterruptedRuns(db)
    expect(getRun(db, started.id)!.status).toBe('failed')
  })

  it('доску удалили, пока модель думала: запуск падает, расход остаётся в учёте', async () => {
    const { agentId } = await trained(['контраст'])
    reply = () => {
      deleteBoard(db, boardId)
      return variants(1)
    }
    const r = runner()
    const started = r.start(runInput(agentId))
    await r.idle()
    expect(getRun(db, started.id)).toMatchObject({
      status: 'failed',
      error: 'Доска запуска удалена',
      boardId: null
    })
    const spent = db
      .prepare(`SELECT COUNT(*) AS n FROM usage_log WHERE ref_type = 'agent_run'`)
      .get()
    expect(spent).toEqual({ n: 1 })
  })

  it('проверяет вход: доска, количество, модель', async () => {
    const agent = createAgent(db, { name: 'B2B' })
    const r = runner()
    expect(() => r.start(runInput(agent.id, { boardId: 'нет' }))).toThrow('Доска не найдена')
    expect(() => r.start(runInput(agent.id, { variants: 7 }))).toThrow('Вариантов')
    expect(() => r.start(runInput(agent.id, { n: 0 }))).toThrow('Картинок')
    expect(() => r.start(runInput('нет'))).toThrow('Агент не найден')
    expect(listRuns(db, agent.id)).toHaveLength(0)
  })

  it('лишние варианты отбрасываются, номера референсов переводятся в id, мусор — ошибка', () => {
    const parsed = parseVariants(
      {
        content: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: '1',
            name: 'propose_variants',
            arguments: JSON.stringify({
              variants: [
                {
                  title: 'A',
                  idea: 'i',
                  used_references: ['R2', 'r1', 'R9'],
                  prompt: { task: 'a' }
                },
                { title: 'B', used_references: [2], prompt: '{"task":"b"}' },
                { title: 'без промпта' },
                { title: 'C', prompt: 'plain text prompt' }
              ]
            })
          }
        ]
      },
      2,
      ['ref-1', 'ref-2']
    )
    expect(parsed.map((v) => v.title)).toEqual(['A', 'B'])
    expect(parsed[0].usedRefs).toEqual(['ref-2', 'ref-1'])
    expect(parsed[1].usedRefs).toEqual(['ref-2'])
    expect(JSON.parse(parsed[1].prompt)).toEqual({ task: 'b' })

    expect(() =>
      parseVariants({ content: 'увы', toolCalls: [], finishReason: 'stop' }, 2, [])
    ).toThrow('не вернула промпты')
    expect(() =>
      parseVariants({ content: '{"variants":[{"ti', toolCalls: [], finishReason: 'length' }, 2, [])
    ).toThrow('оборван по длине')
  })
})

describe('оценки и дообучение', () => {
  // запуск агента до готовых картинок
  async function produced(words = ['контраст', 'сетка']): Promise<{
    agentId: string
    refIds: string[]
    r: AgentRunner
    genIds: string[]
  }> {
    const { agentId, refIds } = await trained(words)
    reply = () => variants(2, ['R1'])
    const r = runner()
    r.start(runInput(agentId))
    await r.idle()
    await queue().idle()
    // лента отдаёт новые сверху: приводим к порядку версий
    const gens = [...listAgentFeed(db, agentId).generations].sort(
      (a, b) => a.versionNumber - b.versionNumber
    )
    return { agentId, refIds, r, genIds: gens.map((g) => g.id) }
  }

  it('оценка с комментарием уходит в следующую сборку промптов', async () => {
    const { agentId, r, genIds } = await produced()
    rate(db, { generationId: genIds[0], verdict: 'bad', comment: 'грузовик слишком мелкий' })
    rate(db, { generationId: genIds[1], verdict: 'good', comment: 'жёлтая плашка с цифрой' })

    reply = () => variants(1)
    r.start(runInput(agentId, { variants: 1 }))
    await r.idle()

    const text = system(reqs.at(-1)!)
    expect(text).toContain('✘ не засчитано «Концепт 1»')
    expect(text).toContain('грузовик слишком мелкий')
    expect(text).toContain('✔ засчитано «Концепт 2»')
    expect(text).toContain('жёлтая плашка с цифрой')
    // оценка помнит, что было в картинке и из чего она собрана
    expect(text).toContain('референсы: Стиль сетка')
    expect(text).toContain('creative 1')
  })

  it('одна оценка на картинку; счётчики агента и референса считаются по оценкам', async () => {
    const { agentId, refIds, genIds } = await produced()
    rate(db, { generationId: genIds[0], verdict: 'bad', comment: 'мимо' })
    const again = rate(db, { generationId: genIds[0], verdict: 'good', comment: 'передумал' })
    rate(db, { generationId: genIds[1], verdict: 'bad', comment: '' })

    const all = listFeedback(db, agentId)
    expect(all).toHaveLength(2)
    expect(again).toMatchObject({ verdict: 'good', comment: 'передумал', title: 'Концепт 1' })
    expect(getAgent(db, agentId)).toMatchObject({ good: 1, bad: 1, freshFeedback: 2 })
    // оба варианта собраны из R1, самого свежего референса
    const refs = listRefs(db, agentId)
    expect(refs.find((x) => x.id === refIds[1])).toMatchObject({ good: 1, bad: 1 })
    expect(refs.find((x) => x.id === refIds[0])).toMatchObject({ good: 0, bad: 0 })

    const marks = agentMarks(db, genIds)
    expect(marks.get(genIds[0])).toEqual({
      agentId,
      agentName: 'Водители',
      verdict: 'good',
      comment: 'передумал'
    })
  })

  it('оценка переживает удаление картинки из ленты и держит её файл', async () => {
    const { agentId, genIds } = await produced()
    const fb = rate(db, { generationId: genIds[0], verdict: 'bad', comment: 'кривой текст' })
    const asset = getAsset(db, fb.assetId!)!

    const candidate = removeGeneration(db, genIds[0])
    expect(removeUnreferenced(db, assetsDir, exportsDir, [candidate!])).toEqual([])
    expect(existsSync(assetPath(assetsDir, asset))).toBe(true)
    expect(listFeedback(db, agentId)[0]).toMatchObject({
      generationId: null,
      assetId: asset.id,
      comment: 'кривой текст'
    })

    // оценку убрали — картинка больше никому не нужна
    expect(removeUnreferenced(db, assetsDir, exportsDir, removeFeedback(db, fb.id))).toEqual([
      asset.id
    ])
    expect(existsSync(assetPath(assetsDir, asset))).toBe(false)
  })

  it('картинку не от агента оценить нельзя', async () => {
    const { ids } = enqueue(db, {
      boardId,
      versionId: null,
      prompt: 'свой промпт',
      params: PARAMS,
      n: 1,
      refs: []
    })
    await queue().idle()
    expect(() => rate(db, { generationId: ids[0], verdict: 'good', comment: '' })).toThrow(
      'не агент'
    )
    expect(agentMarks(db, ids).size).toBe(0)
  })

  it('выводы собираются из референсов и оценок, сохраняет их пользователь; они идут в сборку', async () => {
    const { agentId, r, genIds } = await produced()
    rate(db, { generationId: genIds[0], verdict: 'bad', comment: 'мелкий текст' })

    reply = () => ({
      content: 'Что работает: крупная цифра.\nЧто не работает: мелкий текст.',
      toolCalls: [],
      usage: { cost: 0.03, promptTokens: 1, completionTokens: 1 },
      finishReason: 'stop'
    })
    const res = await distillPlaybook(db, agentId, { call, model: 'test/vision' })
    expect(res).toEqual({
      playbook: 'Что работает: крупная цифра.\nЧто не работает: мелкий текст.',
      costUsd: 0.03
    })
    // в модель ушли оценка и причина, почему референс работает
    const sent = String(reqs.at(-1)!.messages[1].content)
    expect(sent).toContain('мелкий текст')
    expect(sent).toContain('работает, потому что контраст')
    // сама сборка в базу не пишет
    expect(getAgent(db, agentId)!.playbook).toBeNull()

    updateAgent(db, agentId, { playbook: res.playbook, playbookDistilled: true })
    expect(getAgent(db, agentId)).toMatchObject({ playbook: res.playbook, freshFeedback: 0 })

    reply = () => variants(1)
    r.start(runInput(agentId, { variants: 1 }))
    await r.idle()
    expect(system(reqs.at(-1)!)).toContain('Что работает: крупная цифра.')
  })

  it('выводы не из чего собирать — понятная ошибка, без вызова модели', async () => {
    const agent = createAgent(db, { name: 'Пустой' })
    await expect(distillPlaybook(db, agent.id, { call, model: 'test/vision' })).rejects.toThrow(
      'не из чего'
    )
    expect(reqs).toHaveLength(0)
  })
})

describe('удаление', () => {
  it('агент удаляется с референсами и оценками, версии и картинки на доске остаются', async () => {
    const { agentId } = await trained(['контраст'])
    const r = runner()
    r.start(runInput(agentId, { variants: 1 }))
    await r.idle()
    await queue().idle()
    const [g] = listAgentFeed(db, agentId).generations
    rate(db, { generationId: g.id, verdict: 'good', comment: 'ок' })
    const refAsset = getAsset(db, listRefs(db, agentId)[0].assetId)!

    const candidates = removeAgent(db, agentId)
    expect(listAgents(db)).toHaveLength(0)
    expect(listVersions(db, boardId)).toHaveLength(1)
    const feed = listFeed(db, { level: 'board', id: boardId }).generations
    expect(feed).toHaveLength(1)
    expect(agentMarks(db, [g.id]).size).toBe(0)

    // референс больше никому не нужен, картинка генерации осталась в ленте
    expect(removeUnreferenced(db, assetsDir, exportsDir, candidates)).toEqual([refAsset.id])
    expect(existsSync(assetPath(assetsDir, refAsset))).toBe(false)
    expect(existsSync(assetPath(assetsDir, getAsset(db, feed[0].assetId!)!))).toBe(true)
  })

  it('референс держит свой файл, пока не удалён', async () => {
    const { agentId, refIds } = await trained(['контраст'])
    const asset = getAsset(db, listRefs(db, agentId)[0].assetId)!
    expect(removeUnreferenced(db, assetsDir, exportsDir, [asset.id])).toEqual([])
    expect(removeUnreferenced(db, assetsDir, exportsDir, removeRef(db, refIds[0]))).toEqual([
      asset.id
    ])
  })

  it('удаление доски оставляет агента, его запуски и оценки', async () => {
    const { agentId } = await trained(['контраст'])
    const r = runner()
    r.start(runInput(agentId, { variants: 1 }))
    await r.idle()
    await queue().idle()
    const [g] = listAgentFeed(db, agentId).generations
    rate(db, { generationId: g.id, verdict: 'bad', comment: 'серо' })

    deleteBoard(db, boardId)
    expect(listAgentFeed(db, agentId).generations).toHaveLength(0)
    expect(getAgent(db, agentId)).toMatchObject({ boardId: null, bad: 1 })
    expect(listRuns(db, agentId)[0]).toMatchObject({ boardId: null, versions: [] })
    expect(listFeedback(db, agentId)[0].comment).toBe('серо')
  })
})

describe('агент в чате доски', () => {
  let chatReqs: ChatRequest[]
  // что «модель» предложит в ответ: аргументы propose_prompt или ничего
  let propose: Record<string, unknown> | null

  const chat = (): ChatService =>
    createChatService({
      db,
      stream: async (req) => {
        chatReqs.push(req)
        return {
          content: 'Собрал.',
          toolCalls: propose
            ? [
                {
                  id: `c${chatReqs.length}`,
                  name: 'propose_prompt',
                  arguments: JSON.stringify(propose)
                }
              ]
            : [],
          usage: { cost: 0.01, promptTokens: 10, completionTokens: 5 },
          finishReason: 'stop'
        }
      },
      loadImage: async () => null,
      onDelta: () => {},
      onUpdate: () => {},
      context: () => ['Назначение доски:\n- Instagram пост 4:5'],
      agent: (id) => agentChatTurn(db, id),
      flushMs: 1,
      persistMs: 1
    })

  const say = async (svc: ChatService, text: string, agentId: string | null): Promise<void> => {
    await svc.send({
      boardId,
      text,
      attachments: [],
      model: 'test/chat',
      fromVersionId: null,
      agentId
    }).done
  }

  const sys = (i: number): string => String(chatReqs.at(i)!.messages[0].content)
  const toolProps = (i: number): string[] =>
    Object.keys(chatReqs.at(i)!.tools![0].function.parameters.properties as object)

  beforeEach(() => {
    chatReqs = []
    propose = null
  })

  it('агент отвечает со своей базой, а версия из его ответа становится его работой и получает оценку', async () => {
    const { agentId, refIds } = await trained(['контраст', 'сетка'])
    propose = {
      title: 'Плашка из чата',
      prompt: { task: 'chat creative' },
      params: { aspect_ratio: '4:5' },
      rationale: 'композиция от R1',
      used_references: ['R1']
    }
    const svc = chat()
    await say(svc, 'нужен баннер под $0.70 за милю', agentId)

    // в модель ушли специализация и разборы агента вместе с контекстом доски
    expect(sys(-1)).toContain('агент «Водители»')
    expect(sys(-1)).toContain('найм CDL-водителей в США')
    expect(sys(-1)).toContain('контраст-layout')
    expect(sys(-1)).toContain('сетка-layout')
    expect(sys(-1)).toContain('Instagram пост 4:5')
    expect(chatReqs.at(-1)!.tools![0].function.name).toBe('propose_prompt')
    expect(toolProps(-1)).toContain('used_references')

    // сообщения помнят, кому адресованы и кто ответил
    expect(listMessages(db, boardId).map((m) => [m.role, m.agentName])).toEqual([
      ['user', 'Водители'],
      ['assistant', 'Водители']
    ])

    // генерация по версии из чата — работа агента: видна в его ленте, оценивается
    const [version] = listVersions(db, boardId)
    const { ids } = enqueue(db, {
      boardId,
      versionId: version.id,
      prompt: version.prompt,
      params: PARAMS,
      n: 1,
      refs: []
    })
    await queue().idle()
    expect(listAgentFeed(db, agentId).generations.map((g) => g.id)).toEqual(ids)
    expect(agentMarks(db, ids).get(ids[0])).toMatchObject({ agentId, verdict: null })
    const fb = rate(db, { generationId: ids[0], verdict: 'bad', comment: 'плашка съела лицо' })
    // R1 — самый свежий референс
    expect(fb).toMatchObject({ title: 'Плашка из чата', mode: null, usedRefs: [refIds[1]] })

    // оценка возвращается к агенту уже в следующем сообщении чата
    propose = null
    await say(svc, 'ещё вариант', agentId)
    expect(sys(-1)).toContain('✘ не засчитано «Плашка из чата» [чат; референсы: Стиль сетка]')
    expect(sys(-1)).toContain('плашка съела лицо')
  })

  it('в одном чате по очереди отвечают разные агенты и общий арт-директор', async () => {
    const drivers = await trained(['контраст'])
    const b2b = await trained(['неон'], 'B2B', 'статика для логистических компаний')
    propose = { title: 'A', prompt: { task: 'a' }, params: { aspect_ratio: '1:1' } }
    const svc = chat()

    await say(svc, 'креатив для водителей', drivers.agentId)
    expect(sys(-1)).toContain('контраст-layout')
    expect(sys(-1)).not.toContain('неон-layout')

    propose = { title: 'B', prompt: { task: 'b' }, params: { aspect_ratio: '1:1' } }
    await say(svc, 'а теперь то же для отдела продаж', b2b.agentId)
    expect(sys(-1)).toContain('агент «B2B»')
    expect(sys(-1)).toContain('неон-layout')
    expect(sys(-1)).not.toContain('контраст-layout')
    // второй агент видит, о чём говорили с первым: диалог один
    expect(JSON.stringify(chatReqs.at(-1)!.messages)).toContain('креатив для водителей')

    propose = { title: 'C', prompt: { task: 'c' }, params: { aspect_ratio: '1:1' } }
    await say(svc, 'и нейтральный вариант', null)
    expect(sys(-1)).not.toContain('Сейчас в этом чате отвечаешь ты')
    expect(sys(-1)).not.toContain('неон-layout')
    expect(toolProps(-1)).not.toContain('used_references')

    expect(listMessages(db, boardId).map((m) => m.agentName)).toEqual([
      'Водители',
      'Водители',
      'B2B',
      'B2B',
      null,
      null
    ])
    // версии привязаны к своим авторам, версия арт-директора — ничья
    const owners = db
      .prepare(
        `SELECT v.title, a.name FROM prompt_versions v
         LEFT JOIN agent_variants av ON av.version_id = v.id
         LEFT JOIN agents a ON a.id = av.agent_id ORDER BY v.number`
      )
      .all()
    expect(owners).toEqual([
      { title: 'A', name: 'Водители' },
      { title: 'B', name: 'B2B' },
      { title: 'C', name: null }
    ])
  })

  it('несуществующий агент — ошибка без сообщений; удалённый после ответа — повтор идёт арт-директором', async () => {
    const { agentId } = await trained(['контраст'])
    const svc = chat()
    expect(() =>
      svc.send({
        boardId,
        text: 'привет',
        attachments: [],
        model: 'test/chat',
        fromVersionId: null,
        agentId: 'нет такого'
      })
    ).toThrow('Агент не найден')
    expect(listMessages(db, boardId)).toHaveLength(0)

    await say(svc, 'привет', agentId)
    const answer = listMessages(db, boardId)[1]
    db.prepare(`UPDATE messages SET status = 'failed' WHERE id = ?`).run(answer.id)
    removeAgent(db, agentId)
    await svc.retry(answer.id, 'test/chat').done
    expect(sys(-1)).not.toContain('Сейчас в этом чате отвечаешь ты')
    // в истории остаётся имя того, кому писали
    expect(listMessages(db, boardId)[1]).toMatchObject({ status: 'done', agentName: 'Водители' })
  })
})

describe('миграция', () => {
  it('база версии 9 обновляется: версии запусков остаются работами агента, агент отвечает в чате', async () => {
    db.close()
    const path = join(dir, 'v9.sqlite')
    db = openDb(path, 9)
    const p = createProject(db, 'Старый').id
    boardId = createBoard(db, p, 'Доска').id
    const agent = createAgent(db, { name: 'Старый агент' })
    reply = () => variants(2)
    const r = runner()
    const started = r.start(runInput(agent.id))
    await r.idle()
    await queue().idle()
    expect(listAgentFeed(db, agent.id).generations).toHaveLength(2)
    db.close()

    db = openDb(path)
    expect(listAgentFeed(db, agent.id).generations).toHaveLength(2)
    expect(getRun(db, started.id)!.versions.map((v) => v.title)).toEqual(['Концепт 1', 'Концепт 2'])
    const [g] = listAgentFeed(db, agent.id).generations
    expect(rate(db, { generationId: g.id, verdict: 'good', comment: 'ок' }).mode).toBe('mix')

    // после миграции версия может принадлежать агенту и без запуска — из чата
    const svc = createChatService({
      db,
      stream: async () => ({
        content: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'propose_prompt',
            arguments: JSON.stringify({ prompt: { task: 'x' }, params: { aspect_ratio: '1:1' } })
          }
        ],
        usage: null,
        finishReason: 'stop'
      }),
      loadImage: async () => null,
      onDelta: () => {},
      onUpdate: () => {},
      agent: (id) => agentChatTurn(db, id)
    })
    await svc.send({
      boardId,
      text: 'ещё',
      attachments: [],
      model: 'test/chat',
      fromVersionId: null,
      agentId: agent.id
    }).done
    const tagged = db.prepare('SELECT COUNT(*) AS n FROM agent_variants WHERE run_id IS NULL').get()
    expect(tagged).toEqual({ n: 1 })
  })

  it('база версии 8 обновляется: доски и генерации на месте, агенты заводятся', async () => {
    db.close()
    const path = join(dir, 'old.sqlite')
    db = openDb(path, 8)
    const p = createProject(db, 'Старый').id
    const b = createBoard(db, p, 'Доска').id
    enqueue(db, { boardId: b, versionId: null, prompt: 'старый', params: PARAMS, n: 1, refs: [] })
    db.close()

    db = openDb(path)
    expect(listFeed(db, { level: 'board', id: b }).generations).toHaveLength(1)
    const agent = createAgent(db, { name: 'Новый' })
    addRefs(db, agent.id, [upload()])
    expect(listAgents(db)[0]).toMatchObject({ name: 'Новый', refs: 1, refsReady: 0 })
  })
})
