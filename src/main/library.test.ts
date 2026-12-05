import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GenStartInput } from '../shared/types'
import { removeUnreferenced, saveAsset, type Asset } from './assets'
import { createChatService } from './chat'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import { boardAssets, enqueue, remove as removeGeneration } from './generations'
import {
  addReference,
  listPinned,
  listReferences,
  pinAsset,
  removeReference,
  unpin,
  updatePin
} from './library'
import { createGenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteBoard, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db
let projectId: string
let boardId: string
let otherBoard: string
let seed = 1000

beforeEach(() => {
  // тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-lib-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Логотип').id
  otherBoard = createBoard(db, projectId, 'Обложка').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const upload = (kind: 'upload' | 'annotation' = 'upload'): Asset =>
  saveAsset(db, assetsDir, fakePng(100, 100, ++seed), kind)

const genInput = (over: Partial<GenStartInput> = {}): GenStartInput => ({
  boardId,
  versionId: null,
  prompt: '{"task":"logo"}',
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

async function generate(over: Partial<GenStartInput> = {}): Promise<string> {
  const q = createGenQueue({
    db,
    assetsDir,
    generate: async () => ({
      images: [{ data: fakePng(1024, 1024, ++seed), mediaType: 'image/png' }],
      costUsd: 0.01
    }),
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })
  const { ids } = enqueue(db, genInput(over))
  await q.idle()
  return ids[0]
}

const assetOf = (genId: string): string =>
  (db.prepare('SELECT asset_id FROM generations WHERE id = ?').get(genId) as { asset_id: string })
    .asset_id

const chatWith = (attachments: { assetId: string; label: string | null }[]): Promise<void> =>
  createChatService({
    db,
    stream: async () => ({ content: 'ок', toolCalls: [], usage: null, finishReason: 'stop' }),
    loadImage: async () => null,
    onDelta: () => {},
    onUpdate: () => {},
    flushMs: 1,
    persistMs: 1
  }).send({
    boardId,
    text: 'смотри',
    attachments,
    model: 'anthropic/claude-haiku-5.5',
    fromVersionId: null
  }).done

const clean = (ids: string[]): string[] =>
  removeUnreferenced(db, assetsDir, join(dir, 'exports'), ids)

const board = (id = boardId): { level: 'board'; id: string } => ({ level: 'board', id })
const project = { level: 'project' as const, id: '' }
const org = { level: 'org' as const, id: null }

describe('банк референсов', () => {
  it('сам собирает картинки из генерации и чата: своя генерация и загрузка различимы, повтор считает использования', async () => {
    const photo = upload()
    const own = assetOf(await generate())

    await generate({ refs: [{ assetId: photo.id, role: 'стиль' }], n: 3 })
    await generate({ refs: [{ assetId: photo.id, role: '' }] })
    await chatWith([
      { assetId: own, label: 'результат v1' },
      { assetId: photo.id, label: null }
    ])

    const refs = listReferences(db, board())
    const byId = new Map(refs.map((r) => [r.assetId, r]))
    // партия ×3 — один запуск
    expect(byId.get(photo.id)).toMatchObject({ origin: 'uploaded', uses: 3, source: null })
    expect(byId.get(own)).toMatchObject({
      origin: 'generated',
      uses: 1,
      source: { boardId, projectId, boardName: 'Логотип', versionNumber: 1 }
    })
  })

  it('картинка с пометками в банк не попадает: на ней рамки и номера', async () => {
    const annotated = upload('annotation')
    await chatWith([{ assetId: annotated.id, label: 'пометки: 1 — тут' }])
    expect(listReferences(db, board())).toEqual([])
  })

  it('собирается снизу вверх: доска — своё, проект и общее — всё, картинка одна, использования суммируются', async () => {
    const shared = upload()
    const only = upload()
    await generate({ refs: [{ assetId: shared.id, role: '' }] })
    await generate({
      boardId: otherBoard,
      refs: [
        { assetId: shared.id, role: '' },
        { assetId: only.id, role: '' }
      ]
    })

    const ids = (s: Parameters<typeof listReferences>[1]): string[] =>
      listReferences(db, s)
        .map((r) => r.assetId)
        .sort()
    expect(ids(board())).toEqual([shared.id])
    expect(ids(board(otherBoard))).toEqual([shared.id, only.id].sort())
    expect(ids({ ...project, id: projectId })).toEqual([shared.id, only.id].sort())
    expect(ids(org)).toEqual([shared.id, only.id].sort())
    const merged = listReferences(db, org).find((r) => r.assetId === shared.id)
    expect(merged?.uses).toBe(2)
    expect(merged?.scopeLabels.sort()).toEqual(['ACME / Логотип', 'ACME / Обложка'])
  })

  it('удаление доски поднимает референсы в проект и не трогает их файлы; убрали из банка — файл чистится', async () => {
    const photo = upload()
    const file = join(assetsDir, `${photo.id}.png`)
    const genId = await generate({ refs: [{ assetId: photo.id, role: '' }] })

    const candidates = boardAssets(db, [boardId])
    expect(candidates).toContain(photo.id)
    deleteBoard(db, boardId)
    expect(clean(candidates)).not.toContain(photo.id)
    expect(existsSync(file)).toBe(true)
    expect(listReferences(db, { ...project, id: projectId }).map((r) => r.assetId)).toEqual([
      photo.id
    ])
    expect(genId).toBeTruthy()

    expect(clean(removeReference(db, photo.id, { ...project, id: projectId }))).toEqual([photo.id])
    expect(existsSync(file)).toBe(false)
  })

  it('файл из банка загружается без использования; своя генерация-референс переживает удаление из ленты', async () => {
    const manual = upload()
    addReference(db, manual.id, { ...project, id: projectId })
    expect(listReferences(db, { ...project, id: projectId })[0]).toMatchObject({
      assetId: manual.id,
      uses: 0,
      origin: 'uploaded'
    })
    // на доске чужое с уровня проекта не показывается: референсы собираются только вверх
    expect(listReferences(db, board())).toEqual([])

    const genId = await generate()
    const own = assetOf(genId)
    await generate({ refs: [{ assetId: own, role: '' }] })
    removeGeneration(db, genId)
    expect(clean([own])).toEqual([])
    expect(listReferences(db, board()).find((r) => r.assetId === own)).toMatchObject({
      origin: 'generated',
      source: null
    })
  })
})

describe('закреплённые ассеты', () => {
  it('наследуются вниз: на доске — общие, её проекта и её; соседняя доска чужого не видит', () => {
    const logo = upload()
    const mascot = upload()
    const palette = upload()
    const other = upload()
    const stranger = createProject(db, 'Steady Miles')
    pinAsset(db, { assetId: logo.id, label: ' логотип ', scope: org })
    pinAsset(db, { assetId: palette.id, label: 'палитра', scope: { ...project, id: projectId } })
    pinAsset(db, { assetId: mascot.id, label: 'маскот', scope: board() })
    pinAsset(db, { assetId: other.id, label: 'чужое', scope: { ...project, id: stranger.id } })

    const labels = (s: Parameters<typeof listPinned>[1]): (string | null)[] =>
      listPinned(db, s).map((p) => p.label)
    expect(labels(board())).toEqual(['логотип', 'палитра', 'маскот'])
    expect(labels(board(otherBoard))).toEqual(['логотип', 'палитра'])
    expect(labels({ ...project, id: projectId })).toEqual(['логотип', 'палитра', 'маскот'])
    expect(labels(org)).toHaveLength(4)
    expect(listPinned(db, board())[2]).toMatchObject({
      scope: { level: 'board', id: boardId },
      scopeLabel: 'ACME / Логотип',
      width: 100
    })
  })

  it('повторное закрепление на том же уровне меняет подпись; перенос на занятый уровень — понятная ошибка', () => {
    const logo = upload()
    const first = pinAsset(db, { assetId: logo.id, label: 'лого', scope: board() })
    const again = pinAsset(db, { assetId: logo.id, label: 'логотип v2', scope: board() })
    expect(again.id).toBe(first.id)
    expect(again.label).toBe('логотип v2')

    const up = pinAsset(db, { assetId: logo.id, label: 'общий', scope: org })
    expect(() => updatePin(db, up.id, { scope: board() })).toThrow('уже закреплена')
    updatePin(db, first.id, { scope: { ...project, id: projectId }, label: 'проектный' })
    expect(listPinned(db, board(otherBoard)).map((p) => p.label)).toEqual(['общий', 'проектный'])
    expect(() => pinAsset(db, { assetId: 'нет такой', label: null, scope: board() })).toThrow(
      'не найдена'
    )
    expect(() =>
      pinAsset(db, { assetId: logo.id, label: null, scope: board('нет такой') })
    ).toThrow('Доска не найдена')
  })

  it('при удалении доски и проекта поднимаются выше без дублей; файл живёт, пока закреплён', () => {
    const logo = upload()
    const file = join(assetsDir, `${logo.id}.png`)
    pinAsset(db, { assetId: logo.id, label: 'доска', scope: board() })
    pinAsset(db, { assetId: logo.id, label: 'проект', scope: { ...project, id: projectId } })

    deleteBoard(db, boardId)
    expect(listPinned(db, org).map((p) => [p.label, p.scope.level])).toEqual([
      ['проект', 'project']
    ])
    deleteProject(db, projectId)
    const [pin] = listPinned(db, org)
    expect(pin).toMatchObject({ label: 'проект', scope: { level: 'org', id: null } })

    expect(clean([logo.id])).toEqual([])
    expect(existsSync(file)).toBe(true)
    expect(clean(unpin(db, pin.id))).toEqual([logo.id])
    expect(existsSync(file)).toBe(false)
  })
})

describe('миграция 6 на базе версии 5', () => {
  it('референсы из прошлых генераций и чата попадают в банк, пометки — нет, уроки находятся поиском', () => {
    db.close()
    rmSync(join(dir, 'db.sqlite'), { force: true })
    rmSync(join(dir, 'db.sqlite-wal'), { force: true })
    rmSync(join(dir, 'db.sqlite-shm'), { force: true })
    db = openDb(join(dir, 'db.sqlite'), 5)
    const now = 1_000
    const insertAsset = db.prepare(
      `INSERT INTO assets (id, kind, mime, ext, width, height, bytes, created_at)
       VALUES (?, ?, 'image/png', 'png', 10, 10, 1, ?)`
    )
    insertAsset.run('photo', 'upload', now)
    insertAsset.run('result', 'generation', now)
    insertAsset.run('marked', 'annotation', now)
    db.prepare('INSERT INTO projects (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
      'p',
      'ACME',
      '#fff',
      now
    )
    db.prepare('INSERT INTO boards (id, project_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      'b',
      'p',
      'Логотип',
      now
    )
    db.prepare(
      `INSERT INTO prompt_versions (id, board_id, number, prompt, params, created_at)
       VALUES ('v', 'b', 1, 'p', '{}', ?)`
    ).run(now)
    const insertGen = db.prepare(
      `INSERT INTO generations (id, board_id, version_id, batch_id, seq, model, aspect_ratio, refs, status, asset_id, created_at)
       VALUES (?, 'b', 'v', ?, 1, 'm', '1:1', ?, 'done', ?, ?)`
    )
    // партия ×2 — один запуск: одинаковое время
    const refs = JSON.stringify([{ assetId: 'photo', role: '' }])
    insertGen.run('g1', 'batch', refs, 'result', 2_000)
    insertGen.run('g2', 'batch', refs, 'result', 2_000)
    db.prepare(
      `INSERT INTO messages (id, board_id, role, parts, status, created_at) VALUES ('m', 'b', 'user', ?, 'done', 3000)`
    ).run(
      JSON.stringify([
        { type: 'text', text: 'смотри' },
        { type: 'image', assetId: 'result', label: null },
        { type: 'image', assetId: 'marked', label: 'пометки' },
        { type: 'image', assetId: 'photo', label: null }
      ])
    )
    db.prepare(
      `INSERT INTO lessons (id, sentiment, comment, rule, created_at) VALUES ('l', 'minus', 'микрофон', 'контур', 1)`
    ).run()
    db.prepare(`INSERT INTO lesson_scopes VALUES ('l', 'org', '')`).run()
    db.close()

    db = openDb(join(dir, 'db.sqlite'))
    // версия базы растёт с каждой новой миграцией: важно, что миграция 6 применилась
    expect(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'rules'`).get()).toBeTruthy()
    const refsAfter = listReferences(db, { level: 'board', id: 'b' })
    expect(
      refsAfter
        .map((r) => [r.assetId, r.origin, r.uses])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    ).toEqual([
      ['photo', 'uploaded', 2],
      ['result', 'generated', 1]
    ])
    expect(refsAfter.find((r) => r.assetId === 'result')?.source?.versionNumber).toBe(1)
    expect(
      db.prepare(`SELECT lesson_id FROM lessons_fts WHERE lessons_fts MATCH 'микроф*'`).all()
    ).toEqual([{ lesson_id: 'l' }])
  })
})
