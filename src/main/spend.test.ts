import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createChatService } from './chat'
import { distillThesis } from './contextSets'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import { enqueue } from './generations'
import { createGenQueue } from './queue'
import { spendReport } from './spend'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let brightwell: string
let kestrel: string
let market: string
let logo: string
let seed = 9000

beforeEach(() => {
  // тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-spend-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  brightwell = createProject(db, 'Brightwell').id
  kestrel = createProject(db, 'Kestrel').id
  market = createBoard(db, brightwell, 'Market').id
  logo = createBoard(db, kestrel, 'Логотип').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

// Генерация, чат и служебный вызов — настоящими путями, каждый пишет расход сам.
async function work(): Promise<void> {
  const q = createGenQueue({
    db,
    assetsDir,
    generate: async () => ({
      images: [{ data: fakePng(64, 64, ++seed), mediaType: 'image/png' }],
      costUsd: 0.2
    }),
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })
  for (const prompt of ['{"a":1}', '{"a":2}'])
    enqueue(db, {
      boardId: market,
      versionId: null,
      prompt,
      params: {
        model: 'openai/gpt-image-2.5-flare',
        aspectRatio: '1:1',
        quality: 'low',
        resolution: null,
        background: null
      },
      n: 1,
      refs: []
    })
  await q.idle()

  const chat = createChatService({
    db,
    stream: async () => ({
      content: 'ок',
      toolCalls: [],
      usage: { cost: 0.15, promptTokens: 1000, completionTokens: 50 },
      finishReason: 'stop'
    }),
    loadImage: async () => null,
    onDelta: () => {},
    onUpdate: () => {}
  })
  await chat.send({
    boardId: market,
    text: 'привет',
    attachments: [],
    model: 'anthropic/claude-opus-5.5',
    fromVersionId: null
  }).done

  await distillThesis(
    db,
    { text: 'Только синий', hint: '', boardId: logo },
    {
      call: async () => ({
        content: '',
        toolCalls: [
          {
            id: 'c',
            name: 'save_thesis',
            arguments: JSON.stringify({ title: 'Цвет', text: 'Синий' })
          }
        ],
        usage: { cost: 0.001, promptTokens: 10, completionTokens: 5 },
        finishReason: 'tool_calls'
      }),
      model: 'anthropic/claude-haiku-5.5'
    }
  )
}

const old = (
  cost: number | null,
  over: { slot?: string; board?: string | null; project?: string | null; at?: number } = {}
): void => {
  db.prepare(
    `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
     VALUES (?, 'm', ?, 'x', NULL, ?, ?, ?)`
  ).run(over.slot ?? 'image', cost, over.board ?? null, over.project ?? null, over.at ?? 1000)
}

describe('сводка расходов', () => {
  it('по ключам, проектам, доскам и моделям; суммы сходятся с тем, что реально потрачено', async () => {
    await work()
    // бенчмарк без доски и проекта
    old(0.5)
    const r = spendReport(db, null)

    expect(r.totalUsd).toBeCloseTo(0.2 + 0.2 + 0.15 + 0.001 + 0.5, 6)
    expect(r.count).toBe(5)
    expect(r.bySlot.map((x) => [x.label, x.count])).toEqual([
      ['image', 3],
      ['chat', 1],
      ['meta', 1]
    ])
    expect(r.bySlot[0].costUsd).toBeCloseTo(0.9, 6)
    expect(r.byProject.map((x) => x.label)).toEqual([
      'Brightwell',
      'Без проекта: бенчмарк, общее',
      'Kestrel'
    ])
    expect(r.byProject[0].costUsd).toBeCloseTo(0.55, 6)
    expect(r.byBoard.map((x) => [x.label, x.sub])).toEqual([
      ['Market', 'Brightwell'],
      ['Без доски', null],
      ['Логотип', 'Kestrel']
    ])
    expect(r.byModel.map((x) => x.label)).toContain('anthropic/claude-haiku-5.5')
  })

  it('период отсекает старое; по дням — местные календарные даты', async () => {
    await work()
    const day = new Date(2026, 9, 29, 14, 3).getTime()
    old(1, { at: day })
    old(2, { at: day + 3_600_000 })

    expect(spendReport(db, null).byDay.map((d) => d.day)).toContain('2026-10-29')
    const oct = spendReport(db, null).byDay.find((d) => d.day === '2026-10-29')!
    expect(oct.costUsd).toBeCloseTo(3, 6)

    const lastHour = spendReport(db, Date.now() - 3_600_000)
    expect(lastHour.count).toBe(4)
    expect(lastHour.totalUsd).toBeCloseTo(0.551, 6)
    expect(lastHour.byDay).toHaveLength(1)
  })

  it('расход удалённых досок и проектов остаётся в итогах под честной подписью', async () => {
    await work()
    deleteBoard(db, market)
    let r = spendReport(db, null)
    expect(r.totalUsd).toBeCloseTo(0.551, 6)
    expect(r.byBoard.find((x) => x.label === 'Удалённая доска')).toMatchObject({
      sub: 'Brightwell',
      count: 3
    })

    deleteProject(db, brightwell)
    r = spendReport(db, null)
    expect(r.totalUsd).toBeCloseTo(0.551, 6)
    expect(r.byProject.map((x) => x.label)).toContain('Удалённый проект')
    expect(r.byBoard.find((x) => x.label === 'Удалённая доска')!.sub).toBe('удалённый проект')
  })

  it('вызов без цены считается, но к сумме ничего не добавляет; пустой журнал — нули', () => {
    expect(spendReport(db, null)).toMatchObject({ totalUsd: 0, count: 0, bySlot: [], byDay: [] })
    old(null, { slot: 'chat' })
    old(0.1, { slot: 'chat' })
    const r = spendReport(db, null)
    expect(r).toMatchObject({ count: 2 })
    expect(r.totalUsd).toBeCloseTo(0.1, 6)
    expect(r.bySlot).toMatchObject([{ label: 'chat', count: 2 }])
  })
})
