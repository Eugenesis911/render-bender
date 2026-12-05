import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rect } from '../shared/purposes'
import type { GenStartInput } from '../shared/types'
import {
  addToBank,
  getEntry,
  listBank,
  exportEntry,
  setWork,
  unwork,
  type ExportDeps,
  type RenderCrop
} from './bank'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import { enqueue } from './generations'
import {
  addToPack,
  createPack,
  getPack,
  listPacks,
  removePack,
  unpackEntry,
  updatePack
} from './packs'
import { createGenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject, deleteProject } from './workspace'

let dir: string
let assetsDir: string
let exportDir: string
let db: Db
let projectId: string
let boardId: string
let seed = 5000
let renders: { crop: Rect; w: number; h: number }[]

beforeEach(() => {
  // тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-packs-'))
  assetsDir = join(dir, 'assets')
  exportDir = join(dir, 'work')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
  projectId = createProject(db, 'ACME').id
  boardId = createBoard(db, projectId, 'Обложка FB').id
  renders = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const render: RenderCrop = (_src, crop, w, h) => {
  renders.push({ crop, w, h })
  return Buffer.from(JSON.stringify({ crop, w, h }))
}
const deps = (): ExportDeps => ({ exportDir, assetsDir, render })

// Готовая генерация через настоящую очередь; OpenRouter подменён картинкой.
async function generate(onBoard = boardId, over: Partial<GenStartInput> = {}): Promise<string> {
  const q = createGenQueue({
    db,
    assetsDir,
    generate: async () => ({
      images: [{ data: fakePng(1024, 1024, ++seed), mediaType: 'image/png' }],
      costUsd: 0.2
    }),
    loadRef: async () => 'data:image/png;base64,AA',
    onUpdate: () => {}
  })
  const { ids } = enqueue(db, {
    boardId: onBoard,
    versionId: null,
    prompt: `{"task":"truck ${seed}"}`,
    params: {
      model: 'openai/gpt-image-2.5-sunburst',
      aspectRatio: '1:1',
      quality: 'xhigh',
      resolution: null,
      background: null
    },
    n: 1,
    refs: [],
    ...over
  })
  await q.idle()
  return ids[0]
}

const input = (
  over: Partial<Parameters<typeof createPack>[1]> = {}
): Parameters<typeof createPack>[1] => ({
  name: 'Reels под найм',
  note: null,
  purposeIds: [],
  generationIds: [],
  entryIds: [],
  ...over
})

describe('подборка «В работе»', () => {
  it('из выбранных генераций: записи уходят в работу, оригиналы лежат в папке подборки', async () => {
    const a = await generate()
    const b = await generate()
    const { pack, errors } = createPack(db, input({ generationIds: [a, b] }), deps())

    expect(errors).toEqual([])
    expect(pack).toMatchObject({
      name: 'Reels под найм',
      projectId,
      projectName: 'ACME',
      folder: 'Reels под найм',
      count: 2,
      dir: join(exportDir, 'acme', 'Reels под найм')
    })
    const entries = listBank(db, { scope: { level: 'org', id: null }, pack: pack.id })
    expect(entries.map((e) => [e.status, e.packId])).toEqual([
      ['work', pack.id],
      ['work', pack.id]
    ])
    // в папке ровно по файлу на картинку, под именем записи
    expect(readdirSync(pack.dir).sort()).toEqual(entries.map((e) => e.fileName).sort())
    expect(readFileSync(join(pack.dir, entries[0].fileName)).subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    )
  })

  it('с площадками: рядом с оригиналами подпапки площадок с кропом нужного размера', async () => {
    const a = await generate()
    const { pack, errors } = createPack(
      db,
      input({ generationIds: [a], purposeIds: ['gads-h', 'goal-drivers'] }),
      deps()
    )
    expect(errors).toEqual([])
    expect(pack.purposeIds).toEqual(['gads-h', 'goal-drivers'])
    // 1024×1024 → 1200×628 (16:9): срез сверху и снизу
    expect(renders).toHaveLength(1)
    expect(renders[0]).toMatchObject({ w: 1200, h: 628 })
    const entry = listBank(db, { scope: { level: 'org', id: null }, pack: pack.id })[0]
    expect(entry.purposeIds).toEqual(['goal-drivers', 'gads-h'])
    expect(entry.exports).toHaveLength(1)
    expect(entry.exports[0].path.startsWith(join(pack.dir, 'google-ads-pmax-gorizontalnyy'))).toBe(
      true
    )
    expect(existsSync(entry.exports[0].path)).toBe(true)
  })

  it('без назначения подборка не трогает назначения записей; пустой выбор и пустое имя — ошибка', async () => {
    const a = await generate()
    const own = addToBank(db, a)
    db.prepare(`INSERT INTO bank_entry_purposes (entry_id, purpose_id) VALUES (?, 'goal-b2b')`).run(
      own.id
    )
    createPack(db, input({ generationIds: [a] }), deps())
    expect(getEntry(db, own.id)!.purposeIds).toEqual(['goal-b2b'])

    expect(() => createPack(db, input({ name: '  ', generationIds: [a] }), deps())).toThrow(
      'Пустое'
    )
    expect(() => createPack(db, input(), deps())).toThrow('хотя бы одна картинка')
  })

  it('одинаковое название в проекте — другая папка; одна запись — в одной подборке', async () => {
    const a = await generate()
    const b = await generate()
    const first = createPack(db, input({ generationIds: [a] }), deps()).pack
    const second = createPack(db, input({ generationIds: [b] }), deps()).pack
    expect(first.folder).toBe('Reels под найм')
    expect(second.folder).toBe('Reels под найм (2)')

    // запись b переезжает в первую подборку: из второй она уходит
    const moved = addToPack(db, { packId: first.id, generationIds: [b], entryIds: [] }, deps())
    expect(moved.pack.count).toBe(2)
    expect(getPack(db, second.id, exportDir)!.count).toBe(0)
  })

  it('кадр кропа правится как у обычной записи, файл остаётся в папке подборки', async () => {
    const a = await generate()
    const { pack } = createPack(db, input({ generationIds: [a], purposeIds: ['gads-h'] }), deps())
    const entry = listBank(db, { scope: { level: 'org', id: null }, pack: pack.id })[0]
    // 1024×1024 → 16:9: по умолчанию кадр по центру, здесь двигаем к верхнему краю
    expect(renders.at(-1)!.crop.y).toBeGreaterThan(0)

    setWork(db, { entryId: entry.id, title: null, purposeIds: ['gads-h'], crops: { 'gads-h': 0 } })
    const res = exportEntry(db, entry.id, deps())
    expect(renders.at(-1)!.crop.y).toBe(0)
    expect(res.entry.packId).toBe(pack.id)
    expect(res.entry.exports[0].path.startsWith(pack.dir)).toBe(true)
  })

  it('смена назначения перевыгружает файлы и меняет назначение записей; переименование папку не меняет', async () => {
    const a = await generate()
    const { pack } = createPack(db, input({ generationIds: [a], purposeIds: ['ig-11'] }), deps())
    const res = updatePack(
      db,
      pack.id,
      { name: 'Новое имя', purposeIds: ['ig-11', 'gads-sq'] },
      deps()
    )
    expect(res.errors).toEqual([])
    expect(res.pack).toMatchObject({ name: 'Новое имя', folder: 'Reels под найм' })
    const entry = listBank(db, { scope: { level: 'org', id: null }, pack: pack.id })[0]
    expect(entry.exports.map((x) => x.purposeId).sort()).toEqual(['gads-sq', 'ig-11'])
    expect(entry.exports.every((x) => x.path.startsWith(pack.dir))).toBe(true)
  })

  it('удаление подборки и «из работы» оставляют файлы на диске; записи остаются в работе без подборки', async () => {
    const a = await generate()
    const b = await generate()
    const { pack } = createPack(db, input({ generationIds: [a, b] }), deps())
    const [first, second] = listBank(db, { scope: { level: 'org', id: null }, pack: pack.id })

    unpackEntry(db, first.id)
    expect(getEntry(db, first.id)).toMatchObject({ status: 'work', packId: null })
    expect(getPack(db, pack.id, exportDir)!.count).toBe(1)

    unwork(db, second.id)
    expect(getEntry(db, second.id)).toMatchObject({ status: 'bank', packId: null })

    removePack(db, pack.id)
    expect(getPack(db, pack.id, exportDir)).toBeNull()
    expect(readdirSync(pack.dir)).toHaveLength(2)
  })

  it('списки по уровням: доска, проект, «Общее»; картинки из разных проектов — подборка без проекта', async () => {
    const other = createProject(db, 'Brightwell').id
    const otherBoard = createBoard(db, other, 'Market').id
    const a = await generate()
    const b = await generate(otherBoard)
    const mine = createPack(db, input({ name: 'Моя', generationIds: [a] }), deps()).pack
    const mixed = createPack(db, input({ name: 'Смесь', generationIds: [a, b] }), deps()).pack

    const names = (scope: Parameters<typeof listPacks>[1]): string[] =>
      listPacks(db, scope, exportDir)
        .map((p) => p.name)
        .sort()
    // a переехала в «Смесь», «Моя» осталась пустой, но жива
    expect(names({ level: 'org', id: null })).toEqual(['Моя', 'Смесь'])
    expect(names({ level: 'project', id: projectId })).toEqual(['Моя'])
    expect(names({ level: 'board', id: otherBoard })).toEqual(['Смесь'])
    expect(mine.projectId).toBe(projectId)
    expect(mixed).toMatchObject({ projectId: null, projectName: '' })
    expect(mixed.dir).toBe(join(exportDir, 'common', 'Смесь'))
  })

  it('подборка переживает удаление проекта: папка и записи остаются', async () => {
    const a = await generate()
    const { pack } = createPack(db, input({ generationIds: [a] }), deps())
    deleteProject(db, projectId)
    const after = getPack(db, pack.id, exportDir)!
    expect(after).toMatchObject({ projectId: null, count: 1, dir: pack.dir })
    expect(existsSync(after.dir)).toBe(true)
  })
})

describe('миграция 7', () => {
  it('записи банка прошлой версии остаются целыми и без подборки', () => {
    db.close()
    const path = join(dir, 'old.sqlite')
    db = openDb(path, 6)
    db.prepare(
      `INSERT INTO assets (id, kind, mime, ext, width, height, bytes, created_at)
       VALUES ('img', 'generation', 'image/png', 'png', 10, 10, 1, 1)`
    ).run()
    db.prepare(
      `INSERT INTO bank_entries (id, asset_id, project_name, board_name, status, taken_to_work_at,
         analysis, prompt, params, file_name, created_at, updated_at)
       VALUES ('e1', 'img', 'P', 'B', 'work', 5, 'done', '{}', '{"model":"m"}', 'a.png', 1, 1)`
    ).run()
    db.close()

    db = openDb(path)
    expect(getEntry(db, 'e1')).toMatchObject({ status: 'work', packId: null, fileName: 'a.png' })
    expect(listBank(db, { scope: { level: 'org', id: null }, pack: 'none' })).toHaveLength(1)
  })
})
