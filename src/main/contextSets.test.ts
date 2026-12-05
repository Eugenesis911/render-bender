import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeUnreferenced, saveAsset } from './assets'
import type { MetaCall } from './bank'
import { createChatService } from './chat'
import { boardContext } from './context'
import {
  addItem,
  contextImageRefs,
  contextInfo,
  contextPrompt,
  CONTEXT_IMAGES_MAX,
  CONTEXT_PROMPT_MAX_CHARS,
  copyItem,
  copySet,
  createSet,
  distillThesis,
  ensureMainSet,
  getSet,
  listSets,
  projectContextAssets,
  removeItem,
  removeSet,
  setBoardOff,
  setsForBoard,
  updateItem,
  updateSet,
  withVisualContext
} from './contextSets'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import type { ChatRequest } from './openrouter'
import { fakePng } from './testing'
import { createBoard, createProject, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let brightwell: string
let kestrel: string
let market: string
let logo: string
let seed = 7000

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-context-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  brightwell = createProject(db, 'Brightwell').id
  kestrel = createProject(db, 'Kestrel').id
  market = createBoard(db, brightwell, 'Market').id
  logo = createBoard(db, brightwell, 'Логотип').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const org = { level: 'org', id: null } as const
const project = (id: string): { level: 'project'; id: string } => ({ level: 'project', id })
const photo = (): string => saveAsset(db, assetsDir, fakePng(32, 32, ++seed), 'upload').id

// Тезис в «Основное» проекта.
const thesis = (
  projectId: string | null,
  text: string,
  over: Partial<Parameters<typeof addItem>[1]> = {}
): ReturnType<typeof addItem> =>
  addItem(db, {
    target: { setId: null, scope: projectId ? project(projectId) : org },
    title: null,
    text,
    images: [],
    ...over
  })

describe('наборы и тезисы', () => {
  it('тезис без набора падает в «Основное» проекта, у «Общего» своё; «Основное» не удаляется и не переименовывается', () => {
    const a = thesis(brightwell, 'Только синий и белый')
    const b = thesis(brightwell, 'Без градиентов')
    const global = thesis(null, 'Текст на картинке — по-русски')

    expect(a.setId).toBe(b.setId)
    expect(global.setId).not.toBe(a.setId)
    expect(a.setId).toBe(ensureMainSet(db, brightwell))

    const main = getSet(db, a.setId)!
    expect(main).toMatchObject({ kind: 'main', name: 'Основное', scopeLabel: 'Brightwell' })
    expect(main.items.map((i) => i.text)).toEqual(['Только синий и белый', 'Без градиентов'])

    updateSet(db, main.id, { name: 'Чужое имя' })
    expect(getSet(db, main.id)!.name).toBe('Основное')
    expect(() => removeSet(db, main.id)).toThrow('не удаляется')
  })

  it('дизайн-система: своё имя, тезисы с картинками; пустой тезис, лишние и чужие картинки — ошибки', () => {
    const set = createSet(db, { projectId: brightwell, name: 'Брендбук Brightwell' })
    const mark = photo()
    const item = addItem(db, {
      target: { setId: set.id, scope: project(brightwell) },
      title: 'Знак',
      text: 'Ромб из четырёх плиток',
      images: [
        { assetId: mark, caption: 'знак' },
        { assetId: mark, caption: 'дубль' }
      ],
      vision: true
    })
    // одна и та же картинка в тезисе не дублируется
    expect(item.images).toMatchObject([{ assetId: mark, caption: 'знак', width: 32, height: 32 }])
    expect(getSet(db, set.id)).toMatchObject({ kind: 'design', name: 'Брендбук Brightwell' })

    expect(() => thesis(brightwell, '   ')).toThrow('нужен текст или картинка')
    expect(() => thesis(brightwell, 'x'.repeat(4001))).toThrow('длиннее')
    expect(() =>
      thesis(brightwell, 'ок', { images: [{ assetId: 'нет-такой', caption: null }] })
    ).toThrow('не найдена')
    // картинка без текста — допустимый тезис
    expect(
      thesis(brightwell, '', { images: [{ assetId: photo(), caption: 'палитра' }] }).text
    ).toBe('')
  })

  it('правка тезиса: текст, перенос в другой набор, снятые картинки возвращаются на чистку', () => {
    const set = createSet(db, { projectId: brightwell, name: 'Система' })
    const a = photo()
    const b = photo()
    const item = thesis(brightwell, 'Старое', {
      images: [
        { assetId: a, caption: null },
        { assetId: b, caption: null }
      ]
    })

    const dropped = updateItem(db, item.id, {
      text: 'Новое',
      images: [{ assetId: b, caption: 'осталась' }],
      setId: set.id
    })
    expect(dropped).toEqual([a])
    const moved = getSet(db, set.id)!.items[0]
    expect(moved).toMatchObject({ text: 'Новое', setId: set.id })
    expect(moved.images.map((x) => x.assetId)).toEqual([b])

    expect(removeItem(db, item.id)).toEqual([b])
    expect(getSet(db, set.id)!.items).toEqual([])
  })
})

describe('что видно на уровнях', () => {
  it('на доске — общие наборы и проекта; чужой проект не виден; в «Общем» видно всё', () => {
    thesis(brightwell, 'Тезис Brightwell')
    thesis(kestrel, 'Тезис Kestrel')
    thesis(null, 'Общий тезис')
    createSet(db, { projectId: brightwell, name: 'Брендбук' })

    const names = (sets: ReturnType<typeof listSets>): string[] =>
      sets.map((s) => `${s.scopeLabel}/${s.name}`)
    expect(names(listSets(db, { level: 'board', id: market }))).toEqual([
      'Общее/Основное',
      'Brightwell/Основное',
      'Brightwell/Брендбук'
    ])
    expect(names(listSets(db, project(kestrel)))).toEqual(['Общее/Основное', 'Kestrel/Основное'])
    expect(listSets(db, org)).toHaveLength(4)
  })
})

describe('системный промпт чата', () => {
  it('действующие наборы и тезисы идут в промпт; выключенные на доске, отключённые и неактивные — нет', () => {
    thesis(null, 'Текст на картинках — по-русски')
    thesis(brightwell, 'Только синий и белый', { title: 'Палитра' })
    const off = thesis(brightwell, 'Тезис, который выключим')
    updateItem(db, off.id, { active: false })
    const brand = createSet(db, { projectId: brightwell, name: 'Брендбук' })
    addItem(db, {
      target: { setId: brand.id, scope: project(brightwell) },
      title: null,
      text: 'Знак — ромб',
      images: []
    })
    const draft = createSet(db, { projectId: brightwell, name: 'Черновик' })
    addItem(db, {
      target: { setId: draft.id, scope: project(brightwell) },
      title: null,
      text: 'Сырая идея',
      images: []
    })
    thesis(kestrel, 'Тезис другого проекта')

    const text = (boardId: string): string => boardContext(db, boardId, null).join('')
    const ctx = text(market)
    expect(ctx).toContain('Общие тезисы:')
    expect(ctx).toContain('Текст на картинках — по-русски')
    expect(ctx).toContain('Тезисы проекта «Brightwell»:')
    expect(ctx).toContain('- Палитра: Только синий и белый')
    expect(ctx).toContain('Дизайн-система «Брендбук»:')
    expect(ctx).toContain('Знак — ромб')
    expect(ctx).not.toContain('Тезис, который выключим')
    expect(ctx).not.toContain('Тезис другого проекта')

    // выключить набор на одной доске: на другой он остаётся
    setBoardOff(db, market, brand.id, true)
    expect(text(market)).not.toContain('Знак — ромб')
    expect(text(logo)).toContain('Знак — ромб')
    setBoardOff(db, market, brand.id, false)
    expect(text(market)).toContain('Знак — ромб')

    // набор выключен целиком: нигде не действует
    updateSet(db, draft.id, { active: false })
    updateSet(db, brand.id, { active: false })
    expect(text(logo)).not.toContain('Знак — ромб')
    expect(setsForBoard(db, market).find((x) => x.set.id === brand.id)!.set.active).toBe(false)
  })

  it('без контекста раздела нет; лимит символов отбрасывает хвост и говорит об этом', () => {
    expect(contextPrompt(db, market)).toMatchObject({ section: null, chars: 0, dropped: 0 })
    expect(boardContext(db, market, null).join('')).not.toContain('Контекст проекта')

    for (let i = 0; i < 4; i++) thesis(brightwell, `${i}`.repeat(4000))
    const p = contextPrompt(db, market)
    expect(p.chars).toBeLessThanOrEqual(CONTEXT_PROMPT_MAX_CHARS)
    expect(p.dropped).toBe(2)
    expect(p.section).toContain('Контекст обрезан: 2 тезисов')
    expect(p.section).toContain('0'.repeat(4000))
    expect(p.section).not.toContain('2'.repeat(4000))
    expect(contextInfo(db, market)).toMatchObject({ dropped: 2, chars: p.chars })
  })

  it('картинки: с vision модель видит их как ctx N, без — только подписи; больше лимита — подписями', () => {
    const mark = photo()
    const palette = photo()
    thesis(brightwell, 'Знак', { vision: true, images: [{ assetId: mark, caption: 'знак' }] })
    thesis(brightwell, 'Палитра', { images: [{ assetId: palette, caption: 'палитра' }] })
    const many = Array.from({ length: CONTEXT_IMAGES_MAX }, () => ({
      assetId: photo(),
      caption: null
    }))
    thesis(brightwell, 'Мудборд', { vision: true, images: many })

    const p = contextPrompt(db, market)
    expect(p.images).toEqual([{ assetId: mark, label: 'знак' }])
    expect(p.section).toContain('Знак [картинки к тезису: ctx 1 «знак»]')
    expect(p.section).toContain('Палитра [к тезису приложены картинки: палитра')
    // мудборд не влез в лимит картинок: идёт как обычный тезис с картинками
    expect(p.section).toContain('Мудборд [к тезису приложены картинки')
    expect(contextInfo(db, market).visionImages).toBe(1)
    // для референсов — все картинки действующих наборов
    expect(contextImageRefs(db, market).map((x) => x.assetId)).toContain(palette)
    expect(contextImageRefs(db, market)).toHaveLength(2 + many.length)
  })

  it('чат кладёт картинки контекста в первое сообщение пользователя: модель видит их каждый ход', async () => {
    const mark = photo()
    thesis(brightwell, 'Знак', { vision: true, images: [{ assetId: mark, caption: 'знак' }] })
    const requests: ChatRequest[] = []
    const chat = createChatService({
      db,
      stream: async (req) => {
        requests.push(req)
        return { content: 'Принял.', toolCalls: [], usage: null, finishReason: 'stop' }
      },
      loadImage: async (id) => `data:image/png;base64,${id.slice(0, 8)}`,
      onDelta: () => {},
      onUpdate: () => {},
      context: (boardId, imageModel) => boardContext(db, boardId, imageModel),
      visualContext: (boardId) => contextPrompt(db, boardId).images
    })
    await chat.send({
      boardId: market,
      text: 'Сделай обложку',
      attachments: [],
      model: 'anthropic/claude-opus-5.5',
      fromVersionId: null
    }).done

    const [system, first, ...rest] = requests[0].messages
    expect(rest).toEqual([])
    expect(system.content).toContain('Контекст проекта')
    expect(first.role).toBe('user')
    const parts = first.content as { type: string; text?: string; image_url?: { url: string } }[]
    expect(parts.map((p) => p.text ?? p.image_url?.url)).toEqual([
      'Картинки контекста проекта (не из диалога; ссылайся на них как «ctx N»):',
      'ctx 1 (знак):',
      `data:image/png;base64,${mark.slice(0, 8)}`,
      'Сделай обложку'
    ])
  })

  it('withVisualContext: без картинок история не меняется; перед ответом ассистента — отдельное сообщение', () => {
    const history = [{ role: 'user' as const, content: 'привет' }]
    expect(withVisualContext(history, [])).toBe(history)
    const alone = withVisualContext(
      [{ role: 'assistant', content: 'a' }],
      [{ label: '', url: 'u' }]
    )
    expect(alone.map((m) => m.role)).toEqual(['user', 'assistant'])
  })
})

describe('поделиться между проектами', () => {
  it('тезис копируется в набор другого проекта независимой копией с пометкой, откуда он', () => {
    const mark = photo()
    const src = thesis(brightwell, 'Только синий и белый', {
      title: 'Палитра',
      vision: true,
      images: [{ assetId: mark, caption: 'палитра' }]
    })
    // у Kestrel «Основного» ещё нет: создаётся при копировании
    const copy = copyItem(db, src.id, { setId: null, scope: project(kestrel) })

    expect(copy.id).not.toBe(src.id)
    expect(copy).toMatchObject({
      title: 'Палитра',
      text: 'Только синий и белый',
      vision: true,
      sourceLabel: 'из «Основное» · Brightwell'
    })
    expect(copy.images.map((x) => x.assetId)).toEqual([mark])

    updateItem(db, copy.id, { text: 'У Kestrel — красный' })
    expect(getSet(db, src.setId)!.items[0].text).toBe('Только синий и белый')
    // в Brightwell копии нет, в Kestrel оригинала нет
    expect(listSets(db, project(kestrel)).flatMap((s) => s.items.map((i) => i.text))).toEqual([
      'У Kestrel — красный'
    ])
  })

  it('дизайн-система копируется целиком; «Основное» становится дизайн-системой; одинаковые имена — с номером; в «Общее» — для всех', () => {
    const brand = createSet(db, { projectId: brightwell, name: 'Брендбук', description: 'v2' })
    for (const text of ['Знак — ромб', 'Шрифт Manrope'])
      addItem(db, {
        target: { setId: brand.id, scope: project(brightwell) },
        title: null,
        text,
        images: []
      })
    thesis(brightwell, 'Из основного')

    const first = copySet(db, brand.id, kestrel)
    const second = copySet(db, brand.id, kestrel)
    expect(first).toMatchObject({
      kind: 'design',
      name: 'Брендбук',
      projectId: kestrel,
      description: 'v2'
    })
    expect(first.items.map((i) => i.text)).toEqual(['Знак — ромб', 'Шрифт Manrope'])
    expect(first.items[0].sourceLabel).toBe('из «Брендбук» · Brightwell')
    expect(second.name).toBe('Брендбук (2)')

    const main = copySet(db, ensureMainSet(db, brightwell), kestrel)
    expect(main).toMatchObject({ kind: 'design', name: 'Основное · Brightwell' })
    expect(ensureMainSet(db, kestrel)).not.toBe(main.id)

    // в «Общее»: видно на досках любого проекта
    const shared = copySet(db, brand.id, null)
    expect(shared).toMatchObject({ projectId: null, scopeLabel: 'Общее' })
    expect(boardContext(db, createBoard(db, kestrel, 'Доска').id, null).join('')).toContain(
      'Дизайн-система «Брендбук» (общая)'
    )
  })
})

describe('жизнь контекста', () => {
  it('удаление проекта удаляет его наборы, но не чужие копии; общая картинка остаётся, пока нужна', () => {
    const own = photo()
    const shared = photo()
    thesis(brightwell, 'Моя', { images: [{ assetId: own, caption: null }] })
    const src = thesis(brightwell, 'Общая', { images: [{ assetId: shared, caption: null }] })
    copyItem(db, src.id, { setId: null, scope: project(kestrel) })

    const candidates = projectContextAssets(db, brightwell)
    expect(new Set(candidates)).toEqual(new Set([own, shared]))
    deleteProject(db, brightwell)

    expect(listSets(db, org).map((s) => s.scopeLabel)).toEqual(['Kestrel'])
    // у Kestrel осталась копия с картинкой: файл жив; картинка только Brightwell — чистится
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), candidates)).toEqual([own])
  })

  it('картинка тезиса защищена от чистки хранилища, пока тезис жив', () => {
    const img = photo()
    const item = thesis(brightwell, 'Знак', { images: [{ assetId: img, caption: null }] })
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), [img])).toEqual([])
    removeItem(db, item.id)
    expect(removeUnreferenced(db, assetsDir, join(dir, 'exports'), [img])).toEqual([img])
  })

  it('удаление дизайн-системы возвращает её картинки на чистку; удаление доски убирает отметки «выключен»', () => {
    const img = photo()
    const set = createSet(db, { projectId: brightwell, name: 'Система' })
    addItem(db, {
      target: { setId: set.id, scope: project(brightwell) },
      title: null,
      text: 'x',
      images: [{ assetId: img, caption: null }]
    })
    setBoardOff(db, market, set.id, true)
    expect(removeSet(db, set.id)).toEqual([img])
    expect(getSet(db, set.id)).toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS n FROM board_context_off').get()).toEqual({ n: 0 })
  })
})

describe('тезис из текста через LLM', () => {
  const call =
    (args: unknown, cost = 0.0007): MetaCall =>
    async () => ({
      content: '',
      toolCalls: [{ id: 'c', name: 'save_thesis', arguments: JSON.stringify(args) }],
      usage: { cost, promptTokens: 300, completionTokens: 60 },
      finishReason: 'tool_calls'
    })

  it('возвращает заголовок и тезис, расход meta пишется с доской и проектом', async () => {
    const res = await distillThesis(
      db,
      {
        text: 'Давай везде только синий, без градиентов, и логотип справа.',
        hint: '',
        boardId: market
      },
      { call: call({ title: 'Палитра', text: 'Только синий, без градиентов.' }), model: 'm' }
    )
    expect(res).toEqual({
      title: 'Палитра',
      text: 'Только синий, без градиентов.',
      costUsd: 0.0007
    })
    expect(
      db.prepare('SELECT key_slot, ref_type, cost_usd, board_id, project_id FROM usage_log').get()
    ).toEqual({
      key_slot: 'meta',
      ref_type: 'context',
      cost_usd: 0.0007,
      board_id: market,
      project_id: brightwell
    })
  })

  it('пустой текст и мусор вместо тезиса — понятная ошибка, расход не пишется', async () => {
    await expect(
      distillThesis(db, { text: '  ', hint: '', boardId: null }, { call: call({}), model: 'm' })
    ).rejects.toThrow('Нет текста')
    const garbage: MetaCall = async () => ({
      content: 'не json',
      toolCalls: [],
      usage: { cost: 0.1, promptTokens: 1, completionTokens: 1 },
      finishReason: 'stop'
    })
    await expect(
      distillThesis(db, { text: 'что-то', hint: '', boardId: null }, { call: garbage, model: 'm' })
    ).rejects.toThrow('не вернула тезис')
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_log').get()).toEqual({ n: 0 })
  })
})

describe('миграция 8', () => {
  it('база версии 7 переезжает: проекты на месте, контекст работает', () => {
    db.close()
    const path = join(dir, 'v7.sqlite')
    db = openDb(path, 7)
    db.prepare('INSERT INTO projects (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
      'p',
      'Старый',
      '#fff',
      1
    )
    db.close()

    db = openDb(path)
    expect(db.prepare('SELECT name FROM projects').get()).toEqual({ name: 'Старый' })
    expect(thesis('p', 'после миграции').setId).toBe(ensureMainSet(db, 'p'))
  })
})
