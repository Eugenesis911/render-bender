import { randomUUID } from 'node:crypto'
import type { BenchBatch, BenchInput, BenchRun } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'

// Ячейки ставятся в общую очередь генераций (src/main/queue.ts) и идут вместе с генерациями досок.
export function createBatch(db: Db, input: BenchInput): string {
  const id = randomUUID()
  const now = Date.now()
  db.exec('BEGIN')
  try {
    db.prepare(
      'INSERT INTO bench_batches (id, prompt, aspect_ratio, created_at) VALUES (?, ?, ?, ?)'
    ).run(id, input.prompt, input.aspectRatio, now)
    const insert = db.prepare(
      `INSERT INTO bench_runs (batch_id, model, quality, resolution, background, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?)`
    )
    for (const c of input.cells) {
      insert.run(id, c.model, c.quality ?? null, c.resolution ?? null, c.background ?? null, now)
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return id
}

// Прогоны, оборванные закрытием приложения. OpenRouter за них не берёт денег.
export function failInterrupted(db: Db): void {
  db.prepare(
    `UPDATE bench_runs SET status = 'failed', error = ?, finished_at = ?
     WHERE status IN ('queued', 'running')`
  ).run(t('app.errors.interrupted'), Date.now())
}

export function listBatches(db: Db): BenchBatch[] {
  const batches = db
    .prepare('SELECT * FROM bench_batches ORDER BY created_at DESC LIMIT 50')
    .all() as { id: string; prompt: string; aspect_ratio: string; created_at: number }[]
  const runs = db.prepare(
    `SELECT r.*, a.width, a.height FROM bench_runs r LEFT JOIN assets a ON a.id = r.asset_id
     WHERE r.batch_id = ? ORDER BY r.id`
  )
  return batches.map((b) => ({
    id: b.id,
    prompt: b.prompt,
    aspectRatio: b.aspect_ratio,
    createdAt: b.created_at,
    runs: (runs.all(b.id) as Record<string, never>[]).map((r): BenchRun => ({
      id: r.id,
      batchId: r.batch_id,
      model: r.model,
      quality: r.quality,
      resolution: r.resolution,
      background: r.background,
      status: r.status,
      assetId: r.asset_id,
      width: r.width,
      height: r.height,
      costUsd: r.cost_usd,
      latencyMs: r.latency_ms,
      error: r.error
    }))
  }))
}
