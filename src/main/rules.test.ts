import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GenStartInput, RuleInput, Scope } from '../shared/types'
import { addToBank, getEntry, type MetaCall, type MetaRequest } from './bank'
import { createChatService } from './chat'
import { boardContext } from './context'
import { openDb, type Db } from './db'
import { enqueue, listFeed, retry } from './generations'
import { setLang } from './i18n'
import type { ChatRequest, ChatResult } from './openrouter'
import { createGenQueue, type GenQueue } from './queue'
import {
  activeBlocks,
  createRule,
  distillRule,
  listRules,
  removeRule,
  rulesForBoard,
  setRuleOff,
  updateRule
} from './rules'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let projectId: string
let boardId: string
let otherBoard: string
let prompts: string[]
let seed = 2000

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-rules-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Логотип').id
  otherBoard = createBoard(db, projectId, 'Обложка').id
  prompts = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const queue = (): GenQueue =>
  createGenQueue({
    db,
    assetsDir,
    generate: async (req) => {
      prompts.push(req.prompt)
      return {
        images: [{ data: fakePng(64, 64, ++seed), mediaType: 'image/png' }],
        costUsd: 0.01
      }
    },
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })

const genInput = (over: Partial<GenStartInput> = {}): GenStartInput => ({
  boardId,
  versionId: null,
  prompt: '{"task":"logo","style":{"genre":"своё"}}',
  params: {
    model: 'openai/gpt-image-2.5-flare',
    aspectRatio: '1:1',
    quality: 'low',
    resolution: null,
    background: null
  },
  n: 1,
  refs: [],
  ...over
})

const styleRule = (over: Partial<RuleInput> = {}): RuleInput => ({
  kind: 'generation',
  name: 'Флэт-вектор',
  blocks: { style: { genre: 'flat vector' }, negative_prompt: 'gradients, shadows' },
  instruction: null,
  rationale: 'Плоские заливки читаются на знаке',
  scope: { level: 'project', id: projectId },
  ...over
})

const board = (id = boardId): Scope => ({ level: 'board', id })

describe('правила по уровням', () => {
  it('на доске — общие, её проекта и её; выключенное на доске и неактивное не действует', () => {
    const chat = createRule(
      db,
      styleRule({
        kind: 'chat',
        name: 'Без вопросов',
        blocks: null,
        instruction: 'Спрашивай только то, без чего промпт не собрать.',
        scope: { level: 'org', id: null }
      })
    )
    const style = createRule(db, styleRule())
    const own = createRule(db, styleRule({ name: 'Своё', scope: board(otherBoard) }))

    expect(listRules(db, board()).map((r) => r.name)).toEqual(['Без вопросов', 'Флэт-вектор'])
    expect(listRules(db, board(otherBoard)).map((r) => r.name)).toEqual([
      'Без вопросов',
      'Флэт-вектор',
      'Своё'
    ])
    expect(listRules(db, { level: 'project', id: projectId })).toHaveLength(3)
    expect(style).toMatchObject({ scopeLabel: 'ACME', kind: 'generation' })
    expect(own.scopeLabel).toBe('ACME / Обложка')

    setRuleOff(db, boardId, style.id, true)
    expect(rulesForBoard(db, boardId).find((x) => x.rule.id === style.id)?.off).toBe(true)
    expect(activeBlocks(db, boardId)).toEqual([])
    // на соседней доске то же правило работает
    expect(activeBlocks(db, otherBoard).map((b) => b.name)).toEqual(['Флэт-вектор', 'Своё'])
    setRuleOff(db, boardId, style.id, false)
    updateRule(db, chat.id, { active: false })
    expect(rulesForBoard(db, boardId).map((x) => x.rule.name)).toEqual(['Флэт-вектор'])
  })

  it('правило без содержимого и с пустым названием не сохраняется; параметры API из блоков убираются', () => {
    expect(() => createRule(db, styleRule({ blocks: {} }))).toThrow('хотя бы один блок')
    expect(() =>
      createRule(db, styleRule({ blocks: { aspect_ratio: '1:1', quality: 'xhigh' } }))
    ).toThrow('хотя бы один блок')
    expect(() => createRule(db, styleRule({ name: '  ' }))).toThrow('Пустое название')
    expect(() =>
      createRule(db, styleRule({ kind: 'chat', blocks: null, instruction: '  ' }))
    ).toThrow('текст инструкции')
    expect(() => createRule(db, styleRule({ scope: board('нет такой') }))).toThrow('Доска')
    expect(
      createRule(db, styleRule({ blocks: { style: 'flat', aspect_ratio: '1:1', n: 2 } })).blocks
    ).toEqual({ style: 'flat' })
    expect(listRules(db, { level: 'org', id: null })).toHaveLength(1)
  })

  it('при удалении доски и проекта поднимаются выше; выключение на доске исчезает вместе с ней', () => {
    const own = createRule(db, styleRule({ scope: board() }))
    setRuleOff(db, boardId, own.id, true)
    deleteBoard(db, boardId)
    expect(listRules(db, { level: 'project', id: projectId })[0]).toMatchObject({
      id: own.id,
      scope: { level: 'project', id: projectId }
    })
    expect(activeBlocks(db, otherBoard).map((b) => b.id)).toEqual([own.id])
    deleteProject(db, projectId)
    expect(listRules(db, { level: 'org', id: null })[0]).toMatchObject({
      id: own.id,
      scopeLabel: 'Общее'
    })
  })
})

describe('в промпт генерации', () => {
  it('добавляет недостающие блоки: своё в промпте главнее, узкий уровень главнее широкого, версия не меняется', async () => {
    createRule(
      db,
      styleRule({
        scope: { level: 'org', id: null },
        blocks: {
          negative_prompt: 'общий',
          color_palette: { primary: '#000' }
        }
      })
    )
    createRule(
      db,
      styleRule({
        blocks: {
          style: { genre: 'flat vector' },
          negative_prompt: 'проектный'
        }
      })
    )
    const q = queue()
    const { version } = enqueue(db, genInput())
    await q.idle()

    expect(JSON.parse(prompts[0])).toEqual({
      task: 'logo',
      style: { genre: 'своё' },
      negative_prompt: 'проектный',
      color_palette: { primary: '#000' }
    })
    expect(JSON.parse(version.prompt)).toEqual({ task: 'logo', style: { genre: 'своё' } })
    const [g] = listFeed(db, board()).generations
    expect(g.rules.map((r) => r.name).sort()).toEqual(['Флэт-вектор', 'Флэт-вектор'])
  })

  it('к текстовому промпту блоки дописываются; правила общения в генерацию не идут', async () => {
    createRule(db, styleRule())
    createRule(
      db,
      styleRule({ kind: 'chat', name: 'Кратко', blocks: null, instruction: 'Пиши кратко' })
    )
    const q = queue()
    enqueue(db, genInput({ prompt: 'orange diamond sign' }))
    await q.idle()
    expect(prompts[0]).toContain('orange diamond sign\n\nStyle rules:\n')
    expect(prompts[0]).toContain('flat vector')
    expect(prompts[0]).not.toContain('Пиши кратко')
  })

  it('повтор упавшей берёт правила из снимка, а не текущие; в банк идёт промпт, ушедший в модель', async () => {
    const rule = createRule(db, styleRule())
    let fail = true
    const q = createGenQueue({
      db,
      assetsDir,
      generate: async (req) => {
        prompts.push(req.prompt)
        if (fail) throw new Error('упала')
        return {
          images: [{ data: fakePng(64, 64, ++seed), mediaType: 'image/png' }],
          costUsd: 0.01
        }
      },
      loadRef: async () => '',
      onUpdate: () => {}
    })
    const { ids } = enqueue(db, genInput())
    await q.idle()

    updateRule(db, rule.id, { blocks: { negative_prompt: 'уже другое' } })
    fail = false
    retry(db, ids[0])
    await q.idle()
    expect(JSON.parse(prompts[1]).negative_prompt).toBe('gradients, shadows')

    const entry = addToBank(db, ids[0])
    expect(JSON.parse(entry.prompt).negative_prompt).toBe('gradients, shadows')
    // новая генерация уже с новым правилом
    enqueue(db, genInput())
    await q.idle()
    expect(JSON.parse(prompts[2]).negative_prompt).toBe('уже другое')
  })

  it('удалённое правило не ломает старые генерации', async () => {
    const rule = createRule(db, styleRule())
    const q = queue()
    enqueue(db, genInput())
    await q.idle()
    removeRule(db, rule.id)
    expect(listFeed(db, board()).generations[0].rules.map((r) => r.name)).toEqual(['Флэт-вектор'])
  })
})

describe('в системный промпт чата', () => {
  it('стиль — блоками с логикой, общение — инструкцией; выключенное на доске не уходит', async () => {
    const style = createRule(db, styleRule())
    createRule(
      db,
      styleRule({
        kind: 'chat',
        name: 'Без вопросов',
        blocks: null,
        instruction: 'Спрашивай только то, без чего промпт не собрать.'
      })
    )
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
    const send = (): Promise<void> =>
      chat.send({
        boardId,
        text: 'дальше',
        attachments: [],
        model: 'anthropic/claude-haiku-5.5',
        fromVersionId: null
      }).done
    await send()
    const system = (requests[0].messages[0] as { content: string }).content
    expect(system).toContain('«Флэт-вектор»: {"style":{"genre":"flat vector"}')
    expect(system).toContain('Логика: Плоские заливки читаются на знаке')
    expect(system).toContain('- Спрашивай только то, без чего промпт не собрать.')

    setRuleOff(db, boardId, style.id, true)
    await send()
    const after = (requests[1].messages[0] as { content: string }).content
    expect(after).not.toContain('Флэт-вектор')
    expect(after).toContain('Спрашивай только то')
  })
})

describe('сборка правила', () => {
  const answer = (args: object, cost = 0.001): ChatResult => ({
    content: '',
    toolCalls: [{ id: 'c', name: 'save_rule', arguments: JSON.stringify(args) }],
    usage: { cost, promptTokens: 1, completionTokens: 1 },
    finishReason: 'tool_calls'
  })

  it('из ветки версий: источник и расход записаны, параметры API убраны, в модель ушли версии и уточнение', async () => {
    const first = enqueue(db, genInput({ prompt: '{"task":"a","style":"черновик"}' })).version
    const second = enqueue(
      db,
      genInput({ prompt: '{"task":"b","style":"flat"}', versionId: first.id })
    ).version
    const reqs: MetaRequest[] = []
    const call: MetaCall = async (req) => {
      reqs.push(req)
      return answer({
        name: 'Плоский стиль',
        json_blocks: { style: 'flat', aspect_ratio: '1:1' },
        rationale: 'Черновик отбросили, плоский сработал'
      })
    }
    const res = await distillRule(
      db,
      { kind: 'generation', versionId: second.id, entryId: null, hint: 'только стиль' },
      { call, model: 'anthropic/claude-haiku-5.5' }
    )
    expect(res).toEqual({
      name: 'Плоский стиль',
      blocks: { style: 'flat' },
      instruction: null,
      rationale: 'Черновик отбросили, плоский сработал',
      sourceVersionIds: [first.id, second.id],
      sourceLabel: 'Логотип: v1 → v2',
      costUsd: 0.001
    })
    const text = reqs[0].messages[1].content as string
    expect(text).toContain('только стиль')
    expect(text).toContain('черновик')
    expect(text).toContain('"task": "b"')
    expect(reqs[0].tool_choice).toEqual({ type: 'function', function: { name: 'save_rule' } })
    expect(
      db
        .prepare(`SELECT ref_type, board_id, project_id FROM usage_log WHERE key_slot = 'meta'`)
        .all()
    ).toEqual([{ ref_type: 'rule', board_id: boardId, project_id: projectId }])
  })

  it('без просьбы в правило идут только блоки стиля: сюжет под любым именем дополнил бы чужой промпт; с уточнением остаётся', async () => {
    const { version } = enqueue(db, genInput())
    const call: MetaCall = async () =>
      answer({
        name: 'Овчарка',
        json_blocks: {
          task: 'logo',
          subject: { dog: 'shepherd' },
          composition: 'center',
          subject_style: 'овчарка в профиль',
          sign: 'ромб',
          accessories: 'кепка',
          style: 'flat',
          color_palette: { orange: '#FF5A2C' },
          negative_prompt: 'gradients'
        },
        rationale: 'р'
      })
    const collect = (hint: string): ReturnType<typeof distillRule> =>
      distillRule(
        db,
        { kind: 'generation', versionId: version.id, entryId: null, hint },
        { call, model: 'm' }
      )
    expect((await collect('')).blocks).toEqual({
      style: 'flat',
      color_palette: { orange: '#FF5A2C' },
      negative_prompt: 'gradients'
    })
    expect((await collect('маскот тоже часть стиля')).blocks).toMatchObject({
      subject: { dog: 'shepherd' },
      style: 'flat'
    })
  })

  it('из записи банка без живой генерации: источник — финальный промпт записи', async () => {
    const q = queue()
    const { ids } = enqueue(db, genInput())
    await q.idle()
    const entry = addToBank(db, ids[0])
    deleteBoard(db, boardId)
    expect(getEntry(db, entry.id)?.generationId).toBeNull()

    const res = await distillRule(
      db,
      { kind: 'chat', versionId: null, entryId: entry.id, hint: '' },
      {
        model: 'm',
        call: async () =>
          answer({ name: 'Кратко', instruction: 'Отвечай кратко', rationale: 'Так удобнее' })
      }
    )
    expect(res).toMatchObject({
      blocks: null,
      instruction: 'Отвечай кратко',
      sourceVersionIds: [],
      sourceLabel: entry.fileName
    })
  })

  it('пустой ответ и отсутствие источника — понятная ошибка, блоки строкой разбираются', async () => {
    const { version } = enqueue(db, genInput())
    const input = { kind: 'generation' as const, versionId: version.id, entryId: null, hint: '' }
    await expect(
      distillRule(db, input, { model: 'm', call: async () => answer({ name: 'x' }) })
    ).rejects.toThrow('хотя бы один блок')
    await expect(
      distillRule(
        db,
        { ...input, versionId: null },
        { model: 'm', call: async () => answer({ name: 'x' }) }
      )
    ).rejects.toThrow('Нет источника')
    const res = await distillRule(db, input, {
      model: 'm',
      call: async () => answer({ name: 'x', json_blocks: '{"style":"flat"}' })
    })
    expect(res.blocks).toEqual({ style: 'flat' })
  })
})
