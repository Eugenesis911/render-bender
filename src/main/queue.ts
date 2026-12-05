import { applyRuleBlocks, composePrompt, type RuleBlocks } from '../shared/gen'
import type { GenRef } from '../shared/types'
import { saveAsset } from './assets'
import type { Db } from './db'
import type { ImageCallOptions, ImageRequest, ImageResult } from './openrouter'

// Откуда задача: генерация доски или ячейка бенчмарка. Слоты у них общие.
export type JobKind = 'gen' | 'bench'

export type GenerateImage = (
  req: ImageRequest,
  opts: ImageCallOptions,
  kind: JobKind
) => Promise<ImageResult>

export type QueueLog = (level: 'info' | 'warn', msg: string, data: Record<string, unknown>) => void

export interface GenQueueDeps {
  db: Db
  assetsDir: string
  generate: GenerateImage
  // data URL референса; бросает, если файла нет
  loadRef: (assetId: string) => Promise<string>
  onUpdate: (kind: JobKind) => void
  // ничего не идёт и не ждёт
  onIdle?: () => void
  log?: QueueLog
  concurrency?: number
  now?: () => number
}

export interface GenQueue {
  // взять из базы ждущие задачи, пока есть свободные слоты
  kick(): void
  // генерацию из очереди — удалить; идущую — оборвать, запись удаляется
  cancel(id: string): void
  cancelQueued(boardId: string): number
  // перед удалением досок: оборвать их идущие генерации
  abortBoards(boardIds: string[]): void
  // сколько идёт и ждёт, вместе с бенчмарком
  busy(): number
  partial(id: string): { data: Buffer; index: number } | undefined
  // для тестов: дождаться, пока очередь опустеет
  idle(): Promise<void>
}

type GenJob = {
  kind: 'gen'
  id: string
  board_id: string
  project_id: string
  model: string
  aspect_ratio: string
  quality: string | null
  resolution: string | null
  background: string | null
  refs: string
  rules: string
  prompt: string
  created_at: number
}

type BenchJob = {
  kind: 'bench'
  id: number
  batch_id: string
  model: string
  aspect_ratio: string
  quality: string | null
  resolution: string | null
  background: string | null
  prompt: string
  created_at: number
}

type Job = GenJob | BenchJob

// Очередь генераций в main: не больше concurrency запросов на все доски и бенчмарк сразу,
// первыми — самые старые. Статус живёт в базе, поэтому закрытие окна генерацию не обрывает.
export function createGenQueue(deps: GenQueueDeps): GenQueue {
  const { db } = deps
  const concurrency = deps.concurrency ?? 3
  const now = deps.now ?? ((): number => Date.now())
  const log: QueueLog = deps.log ?? ((): void => {})
  const running = new Map<string, { boardId: string | null; controller: AbortController }>()
  const partials = new Map<string, { data: Buffer; index: number }>()
  let waiters: (() => void)[] = []
  const key = (job: Job): string => `${job.kind}:${job.id}`

  const nextGen = db.prepare(
    `SELECT g.id, g.board_id, b.project_id, g.model, g.aspect_ratio, g.quality, g.resolution,
       g.background, g.refs, g.rules, v.prompt, g.created_at
     FROM generations g
     JOIN boards b ON b.id = g.board_id
     JOIN prompt_versions v ON v.id = g.version_id
     WHERE g.status = 'queued'
     ORDER BY g.created_at, g.rowid
     LIMIT 1`
  )
  const nextBench = db.prepare(
    `SELECT r.id, r.batch_id, r.model, r.quality, r.resolution, r.background, r.created_at,
       b.prompt, b.aspect_ratio
     FROM bench_runs r JOIN bench_batches b ON b.id = r.batch_id
     WHERE r.status = 'queued'
     ORDER BY r.created_at, r.id
     LIMIT 1`
  )

  const next = (): Job | undefined => {
    const g = nextGen.get() as Omit<GenJob, 'kind'> | undefined
    const b = nextBench.get() as Omit<BenchJob, 'kind'> | undefined
    if (g && (!b || g.created_at <= b.created_at)) return { kind: 'gen', ...g }
    return b && { kind: 'bench', ...b }
  }

  const table = (kind: JobKind): string => (kind === 'gen' ? 'generations' : 'bench_runs')

  const execute = async (job: Job, controller: AbortController): Promise<void> => {
    const started = now()
    let costUsd: number | null = null
    const about = { kind: job.kind, id: job.id, model: job.model }
    try {
      const refs = job.kind === 'gen' ? (JSON.parse(job.refs) as GenRef[]) : []
      const rules = job.kind === 'gen' ? (JSON.parse(job.rules) as RuleBlocks[]) : []
      const input_references = await Promise.all(refs.map((r) => deps.loadRef(r.assetId)))
      const result = await deps.generate(
        {
          model: job.model,
          prompt: composePrompt(applyRuleBlocks(job.prompt, rules), refs),
          aspect_ratio: job.aspect_ratio,
          quality: job.quality ?? undefined,
          resolution: job.resolution ?? undefined,
          background: job.background ?? undefined,
          n: 1,
          ...(input_references.length && { input_references })
        },
        {
          signal: controller.signal,
          onPartial: (data) => {
            if (job.kind !== 'gen') return
            partials.set(job.id, { data, index: (partials.get(job.id)?.index ?? 0) + 1 })
            deps.onUpdate('gen')
          }
        },
        job.kind
      )
      const finished = now()
      costUsd = result.costUsd
      // деньги уже потрачены: расход пишем раньше файла, даже если доску успели удалить
      db.prepare(
        `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
         VALUES ('image', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        job.model,
        costUsd,
        job.kind === 'gen' ? 'generation' : 'bench_run',
        String(job.id),
        job.kind === 'gen' ? job.board_id : null,
        job.kind === 'gen' ? job.project_id : null,
        finished
      )
      const asset = saveAsset(db, deps.assetsDir, result.images[0].data, 'generation')
      db.prepare(
        `UPDATE ${table(job.kind)} SET status = 'done', asset_id = ?, cost_usd = ?, latency_ms = ?,
           finished_at = ?
         WHERE id = ?`
      ).run(asset.id, costUsd, finished - started, finished, job.id)
      log('info', 'job done', {
        ...about,
        cost: costUsd,
        ms: finished - started,
        assetId: asset.id
      })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      if (job.kind === 'gen' && controller.signal.aborted && costUsd === null) {
        // отменена пользователем или вместе с доской: денег за неготовую картинку не берут
        db.prepare('DELETE FROM generations WHERE id = ?').run(job.id)
        log('info', 'job canceled', { ...about, ms: now() - started })
        return
      }
      db.prepare(
        `UPDATE ${table(job.kind)} SET status = 'failed', error = ?, cost_usd = ?, latency_ms = ?,
           finished_at = ?
         WHERE id = ?`
      ).run(error, costUsd, now() - started, now(), job.id)
      // оплачено, но не сохранено (например, формат не картинка) — отдельно заметно в логе
      log('warn', costUsd !== null ? 'job paid but failed' : 'job failed', {
        ...about,
        error,
        cost: costUsd,
        ms: now() - started
      })
    }
  }

  const kick = (): void => {
    const started = new Set<JobKind>()
    while (running.size < concurrency) {
      const job = next()
      if (!job) break
      db.prepare(`UPDATE ${table(job.kind)} SET status = 'running' WHERE id = ?`).run(job.id)
      if (job.kind === 'gen')
        db.prepare('UPDATE generations SET started_at = ? WHERE id = ?').run(now(), job.id)
      const controller = new AbortController()
      running.set(key(job), { boardId: job.kind === 'gen' ? job.board_id : null, controller })
      started.add(job.kind)
      void execute(job, controller).finally(() => {
        running.delete(key(job))
        if (job.kind === 'gen') partials.delete(job.id)
        deps.onUpdate(job.kind)
        kick()
      })
    }
    for (const kind of started) deps.onUpdate(kind)
    if (!running.size) {
      for (const w of waiters) w()
      waiters = []
      deps.onIdle?.()
    }
  }

  const queued = (): number =>
    (
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM generations WHERE status = 'queued')
             + (SELECT COUNT(*) FROM bench_runs WHERE status = 'queued') AS n`
        )
        .get() as { n: number }
    ).n

  return {
    kick,
    cancel(id) {
      const r = running.get(`gen:${id}`)
      if (r) return r.controller.abort()
      db.prepare(`DELETE FROM generations WHERE id = ? AND status = 'queued'`).run(id)
      deps.onUpdate('gen')
      kick()
    },
    cancelQueued(boardId) {
      const { changes } = db
        .prepare(`DELETE FROM generations WHERE board_id = ? AND status = 'queued'`)
        .run(boardId)
      deps.onUpdate('gen')
      kick()
      return Number(changes)
    },
    abortBoards(boardIds) {
      for (const r of running.values())
        if (r.boardId && boardIds.includes(r.boardId)) r.controller.abort()
    },
    busy: () => running.size + queued(),
    partial: (id) => partials.get(id),
    idle: () =>
      new Promise<void>((resolve) => {
        waiters.push(resolve)
        kick()
      })
  }
}
