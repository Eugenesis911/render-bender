import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveAsset } from './assets'
import { createBatch, failInterrupted, listBatches } from './bench'
import { openDb, type Db } from './db'
import { enqueue, listFeed } from './generations'
import { OpenRouterError, type ImageRequest } from './openrouter'
import { createGenQueue, type GenerateImage, type GenQueue } from './queue'
import { fakePng } from './testing'
import { createBoard, createProject } from './workspace'

let dir: string
let assetsDir: string
let db: Db

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-test-'))
  assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir)
  db = openDb(join(dir, 'db.sqlite'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('ассеты', () => {
  it('одинаковые байты хранятся одним файлом и одной записью, размеры читаются из картинки', () => {
    const a = saveAsset(db, assetsDir, fakePng(1536, 864), 'generation')
    const b = saveAsset(db, assetsDir, fakePng(1536, 864), 'generation')
    expect(b.id).toBe(a.id)
    expect([a.width, a.height]).toEqual([1536, 864])
    expect(readdirSync(assetsDir)).toEqual([`${a.id}.png`])
  })

  it('не-картинку не сохраняет', () => {
    expect(() => saveAsset(db, assetsDir, Buffer.from('not an image'), 'upload')).toThrow()
    expect(readdirSync(assetsDir)).toEqual([])
  })

  it('повторное открытие БД не ломает уже применённые миграции', () => {
    saveAsset(db, assetsDir, fakePng(10, 10), 'upload')
    db.close()
    db = openDb(join(dir, 'db.sqlite'))
    expect(db.prepare('SELECT count(*) AS n FROM assets').get()).toEqual({ n: 1 })
  })
})

// Ячейки бенчмарка идут через общую очередь генераций, с теми же слотами.
function benchQueue(generate: GenerateImage): GenQueue {
  return createGenQueue({
    db,
    assetsDir,
    generate,
    loadRef: async () => '',
    onUpdate: () => {}
  })
}

describe('бенчмарк', () => {
  it('удачные ячейки сохраняют картинку и цену, упавшая не роняет остальные', async () => {
    createBatch(db, {
      prompt: 'logo',
      aspectRatio: '1:1',
      cells: [
        { model: 'flare', quality: 'low' },
        { model: 'broke', quality: 'low' },
        { model: 'sunburst', quality: 'max' }
      ]
    })
    let seed = 0
    const sent: ImageRequest[] = []
    await benchQueue(async (req) => {
      sent.push(req)
      if (req.model === 'broke') throw new OpenRouterError('Insufficient credits', 402)
      return {
        images: [{ data: fakePng(1024, 1024, ++seed), mediaType: 'image/png' }],
        costUsd: 0.05
      }
    }).idle()

    const [batch] = listBatches(db)
    const byModel = Object.fromEntries(batch.runs.map((r) => [r.model, r]))
    expect(byModel.flare).toMatchObject({
      status: 'done',
      width: 1024,
      height: 1024,
      costUsd: 0.05
    })
    expect(byModel.sunburst).toMatchObject({ status: 'done', costUsd: 0.05 })
    expect(byModel.broke).toMatchObject({
      status: 'failed',
      error: 'Insufficient credits',
      assetId: null
    })
    expect(sent.find((r) => r.model === 'sunburst')).toMatchObject({
      prompt: 'logo',
      aspect_ratio: '1:1',
      quality: 'max',
      n: 1
    })
    expect(
      db
        .prepare(
          `SELECT count(*) AS n, sum(cost_usd) AS total FROM usage_log
           WHERE key_slot = 'image' AND ref_type = 'bench_run' AND board_id IS NULL`
        )
        .get()
    ).toEqual({ n: 2, total: 0.1 })
  })

  it('бенчмарк и генерации досок делят 3 слота: вместе не больше 3 запросов', async () => {
    createBatch(db, {
      prompt: 'p',
      aspectRatio: '1:1',
      cells: Array.from({ length: 5 }, (_, i) => ({ model: `m${i}` }))
    })
    const projectId = createProject(db, 'ACME').id
    const boardId = createBoard(db, projectId, 'Логотип').id
    enqueue(db, {
      boardId,
      versionId: null,
      prompt: 'logo',
      params: { model: 'g', aspectRatio: '1:1', quality: null, resolution: null, background: null },
      n: 3,
      refs: []
    })
    let active = 0
    let peak = 0
    let seed = 0
    const kinds = new Set<string>()
    await benchQueue(async (_req, _opts, kind) => {
      kinds.add(kind)
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return { images: [{ data: fakePng(8, 8, ++seed), mediaType: null }], costUsd: null }
    }).idle()
    expect(peak).toBe(3)
    expect(kinds).toEqual(new Set(['bench', 'gen']))
    expect(listBatches(db)[0].runs.every((r) => r.status === 'done')).toBe(true)
    expect(
      listFeed(db, { level: 'board', id: boardId }).generations.every((g) => g.status === 'done')
    ).toBe(true)
  })

  it('оборванные закрытием приложения прогоны после рестарта помечаются упавшими', () => {
    createBatch(db, { prompt: 'p', aspectRatio: '1:1', cells: [{ model: 'm' }] })
    db.prepare(`UPDATE bench_runs SET status = 'running'`).run()
    failInterrupted(db)
    expect(listBatches(db)[0].runs[0]).toMatchObject({ status: 'failed' })
  })
})
