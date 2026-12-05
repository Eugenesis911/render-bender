import { createHash } from 'node:crypto'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageSize } from 'image-size'
import type { Db } from './db'
import { t } from './i18n'

export type AssetKind = 'upload' | 'generation' | 'annotation' | 'export'

export interface Asset {
  id: string
  kind: AssetKind
  mime: string
  ext: string
  width: number
  height: number
  bytes: number
  created_at: number
}

const FORMATS: Record<string, { mime: string; ext: string }> = {
  png: { mime: 'image/png', ext: 'png' },
  jpg: { mime: 'image/jpeg', ext: 'jpg' },
  webp: { mime: 'image/webp', ext: 'webp' }
}

// Файл лежит как <sha256>.<ext>: одинаковые байты хранятся один раз.
export function saveAsset(db: Db, dir: string, data: Uint8Array, kind: AssetKind): Asset {
  const size = imageSize(data)
  const format = size.type ? FORMATS[size.type] : undefined
  if (!format) throw new Error(t('app.assets.unsupported', { type: size.type ?? 'unknown' }))

  const id = createHash('sha256').update(data).digest('hex')
  const file = join(dir, `${id}.${format.ext}`)
  if (!existsSync(file)) writeFileSync(file, data)

  db.prepare(
    `INSERT OR IGNORE INTO assets (id, kind, mime, ext, width, height, bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, kind, format.mime, format.ext, size.width, size.height, data.byteLength, Date.now())

  return getAsset(db, id)!
}

export function getAsset(db: Db, id: string): Asset | undefined {
  return db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as Asset | undefined
}

export function assetPath(dir: string, asset: Asset): string {
  return join(dir, `${asset.id}.${asset.ext}`)
}

// Удаляет из кандидатов ассеты, на которые больше никто не ссылается: запись, файл и копии для
// перетаскивания (exports/<hash12>). Ссылки: результаты генераций и бенчмарка, референсы генераций,
// картинки в чате, записи банка с их референсами, картинки уроков, картинки контекста, закреплённые,
// банк референсов, референсы агентов и картинки их оценок.
// Новые места, где хранятся ассеты, нужно добавить сюда.
export function removeUnreferenced(
  db: Db,
  dir: string,
  exportsDir: string,
  candidates: string[]
): string[] {
  const used = db.prepare(
    `SELECT EXISTS (SELECT 1 FROM generations WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM bench_runs WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM generations g, json_each(g.refs) j
                    WHERE json_extract(j.value, '$.assetId') = :id)
         OR EXISTS (SELECT 1 FROM messages m, json_each(m.parts) j
                    WHERE json_extract(j.value, '$.assetId') = :id)
         OR EXISTS (SELECT 1 FROM bank_entries WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM bank_entries e, json_each(e.gen_refs) j
                    WHERE json_extract(j.value, '$.assetId') = :id)
         OR EXISTS (SELECT 1 FROM bank_entries e, json_each(e.chat_refs) j
                    WHERE json_extract(j.value, '$.assetId') = :id)
         OR EXISTS (SELECT 1 FROM lessons WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM context_item_assets WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM pinned_assets WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM reference_assets WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM agent_refs WHERE asset_id = :id)
         OR EXISTS (SELECT 1 FROM agent_feedback WHERE asset_id = :id) AS used`
  )
  const removed: string[] = []
  for (const id of new Set(candidates)) {
    const asset = getAsset(db, id)
    if (!asset || (used.get({ id }) as { used: number }).used) continue
    db.prepare('DELETE FROM assets WHERE id = ?').run(id)
    rmSync(assetPath(dir, asset), { force: true })
    rmSync(join(exportsDir, id.slice(0, 12)), { recursive: true, force: true })
    removed.push(id)
  }
  return removed
}
