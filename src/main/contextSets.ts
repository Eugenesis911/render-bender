import { randomUUID } from 'node:crypto'
import type {
  BoardContextInfo,
  BoardContextSet,
  ContextImage,
  ContextImageInput,
  ContextImageRef,
  ContextItem,
  ContextItemInput,
  ContextItemPatch,
  ContextKind,
  ContextSet,
  ContextSetInput,
  ContextSetPatch,
  DistillThesisInput,
  DistilledThesis,
  Scope
} from '../shared/types'
import type { MetaCall, MetaRequest } from './bank'
import { tx, type Db } from './db'
import { llmLang, t } from './i18n'
import type { ApiMessage, ChatContentPart, ToolSpec } from './openrouter'

// Контекст проекта: наборы тезисов с картинками.
// Набор живёт в проекте (или в «Общем» — тогда действует в каждом проекте). «Основное» — набор по
// умолчанию, куда падают тезисы из чата; design — именованная дизайн-система. Наборы идут в системный
// промпт чата каждой доски проекта; на доске набор можно выключить. Картинки тезисов уходят модели
// только у тезисов с флагом vision: каждый ход — это токены.

// Сколько символов контекста идёт в системный промпт: длинный контекст размывает внимание и платится в каждом ходе.
export const CONTEXT_PROMPT_MAX_CHARS = 12_000
// Сколько картинок контекста видит модель за ход.
export const CONTEXT_IMAGES_MAX = 6

const TEXT_MAX = 4000
const IMAGES_PER_ITEM = 12

// ---- чтение ----

type SetRow = {
  id: string
  project_id: string | null
  kind: ContextKind
  name: string
  description: string | null
  active: number
  created_at: number
  updated_at: number
  project_name: string | null
}

type ItemRow = {
  id: string
  set_id: string
  title: string | null
  text: string
  vision: number
  active: number
  source_label: string | null
  created_at: number
  updated_at: number
}

const SET_SELECT = `
  SELECT s.*, p.name AS project_name
  FROM context_sets s LEFT JOIN projects p ON p.id = s.project_id`

// Общее — первым, потом проект; внутри — «Основное», затем по времени создания.
const SET_ORDER = `ORDER BY (s.project_id IS NOT NULL), s.kind != 'main', s.created_at, s.rowid`

function hydrate(db: Db, rows: SetRow[]): ContextSet[] {
  if (!rows.length) return []
  const ids = JSON.stringify(rows.map((r) => r.id))
  const items = db
    .prepare(
      `SELECT * FROM context_items WHERE set_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at, rowid`
    )
    .all(ids) as ItemRow[]
  const images = db
    .prepare(
      `SELECT x.item_id, x.asset_id, x.caption, a.width, a.height
       FROM context_item_assets x JOIN assets a ON a.id = x.asset_id
       WHERE x.item_id IN (SELECT id FROM context_items WHERE set_id IN (SELECT value FROM json_each(?)))
       ORDER BY x.sort`
    )
    .all(ids) as {
    item_id: string
    asset_id: string
    caption: string | null
    width: number
    height: number
  }[]
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    name: r.name,
    description: r.description,
    active: !!r.active,
    items: items
      .filter((i) => i.set_id === r.id)
      .map((i): ContextItem => ({
        id: i.id,
        setId: i.set_id,
        title: i.title,
        text: i.text,
        images: images
          .filter((x) => x.item_id === i.id)
          .map((x): ContextImage => ({
            assetId: x.asset_id,
            width: x.width,
            height: x.height,
            caption: x.caption
          })),
        vision: !!i.vision,
        active: !!i.active,
        sourceLabel: i.source_label,
        createdAt: i.created_at,
        updatedAt: i.updated_at
      })),
    scopeLabel: r.project_id ? (r.project_name ?? '?') : t('ai.common.orgScope'),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }))
}

export function getSet(db: Db, id: string): ContextSet | null {
  const row = db.prepare(`${SET_SELECT} WHERE s.id = ?`).get(id) as SetRow | undefined
  return row ? hydrate(db, [row])[0] : null
}

export function getItem(db: Db, id: string): ContextItem | null {
  const row = db.prepare('SELECT set_id FROM context_items WHERE id = ?').get(id) as
    { set_id: string } | undefined
  return row ? (getSet(db, row.set_id)?.items.find((i) => i.id === id) ?? null) : null
}

// Проект, чьи наборы видны на уровне. null — только «Общее» (уровень «Общее» видит вообще всё).
function visibleProject(db: Db, scope: Scope): string | null | 'all' {
  if (scope.level === 'org') return 'all'
  if (scope.level === 'project') return scope.id
  const b = db.prepare('SELECT project_id FROM boards WHERE id = ?').get(scope.id ?? '') as
    { project_id: string } | undefined
  return b?.project_id ?? null
}

// В «Общем» — все наборы; в проекте и на доске — общие и проекта.
export function listSets(db: Db, scope: Scope): ContextSet[] {
  const project = visibleProject(db, scope)
  const rows =
    project === 'all'
      ? (db.prepare(`${SET_SELECT} ${SET_ORDER}`).all() as SetRow[])
      : (db
          .prepare(`${SET_SELECT} WHERE s.project_id IS NULL OR s.project_id = ? ${SET_ORDER}`)
          .all(project) as SetRow[])
  return hydrate(db, rows)
}

function offSets(db: Db, boardId: string): Set<string> {
  return new Set(
    (
      db.prepare('SELECT set_id FROM board_context_off WHERE board_id = ?').all(boardId) as {
        set_id: string
      }[]
    ).map((r) => r.set_id)
  )
}

export function setsForBoard(db: Db, boardId: string): BoardContextSet[] {
  const off = offSets(db, boardId)
  return listSets(db, { level: 'board', id: boardId }).map((set) => ({ set, off: off.has(set.id) }))
}

// ---- запись ----

function cleanName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error(t('ai.context.emptyName'))
  if (n.length > 80) throw new Error(t('ai.common.titleTooLong', { max: 80 }))
  return n
}

const cleanText = (v: string | null | undefined): string | null => v?.trim() || null

function checkProject(db: Db, projectId: string | null): void {
  if (projectId !== null && !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId))
    throw new Error(t('ai.context.projectNotFound'))
}

// «Основное» уровня: создаётся при первом обращении.
export function ensureMainSet(db: Db, projectId: string | null, now = Date.now()): string {
  checkProject(db, projectId)
  const row = db
    .prepare(`SELECT id FROM context_sets WHERE kind = 'main' AND project_id IS ?`)
    .get(projectId) as { id: string } | undefined
  if (row) return row.id
  const id = randomUUID()
  db.prepare(
    `INSERT INTO context_sets (id, project_id, kind, name, description, active, created_at, updated_at)
     VALUES (?, ?, 'main', 'Основное', NULL, 1, ?, ?)`
  ).run(id, projectId, now, now)
  return id
}

export function createSet(db: Db, input: ContextSetInput, now = Date.now()): ContextSet {
  checkProject(db, input.projectId)
  const id = randomUUID()
  db.prepare(
    `INSERT INTO context_sets (id, project_id, kind, name, description, active, created_at, updated_at)
     VALUES (?, ?, 'design', ?, ?, 1, ?, ?)`
  ).run(id, input.projectId, cleanName(input.name), cleanText(input.description), now, now)
  return getSet(db, id)!
}

export function updateSet(db: Db, id: string, patch: ContextSetPatch, now = Date.now()): void {
  const cur = getSet(db, id)
  if (!cur) throw new Error(t('ai.context.setNotFound'))
  tx(db, () => {
    // имя «Основного» не меняется: по нему его узнаёт интерфейс
    if (patch.name !== undefined && cur.kind === 'design')
      db.prepare('UPDATE context_sets SET name = ? WHERE id = ?').run(cleanName(patch.name), id)
    if (patch.description !== undefined)
      db.prepare('UPDATE context_sets SET description = ? WHERE id = ?').run(
        cleanText(patch.description),
        id
      )
    if (patch.active !== undefined)
      db.prepare('UPDATE context_sets SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, id)
    db.prepare('UPDATE context_sets SET updated_at = ? WHERE id = ?').run(now, id)
  })
}

// Удаляет набор; возвращает его картинки — кандидатов на чистку хранилища. «Основное» не удаляется:
// у него можно только удалять тезисы.
export function removeSet(db: Db, id: string): string[] {
  const set = getSet(db, id)
  if (!set) return []
  if (set.kind === 'main') throw new Error(t('ai.context.mainNotRemovable'))
  const assets = set.items.flatMap((i) => i.images.map((x) => x.assetId))
  db.prepare('DELETE FROM context_sets WHERE id = ?').run(id)
  return assets
}

function cleanImages(db: Db, images: ContextImageInput[]): ContextImageInput[] {
  const seen = new Set<string>()
  const out: ContextImageInput[] = []
  for (const im of images) {
    if (seen.has(im.assetId)) continue
    if (!db.prepare('SELECT 1 FROM assets WHERE id = ?').get(im.assetId))
      throw new Error(t('ai.common.imageNotInStorage'))
    seen.add(im.assetId)
    out.push({ assetId: im.assetId, caption: cleanText(im.caption)?.slice(0, 80) ?? null })
  }
  if (out.length > IMAGES_PER_ITEM)
    throw new Error(t('ai.context.tooManyImages', { max: IMAGES_PER_ITEM }))
  return out
}

function cleanBody(text: string, images: ContextImageInput[]): string {
  const body = text.trim()
  if (!body && !images.length) throw new Error(t('ai.context.needTextOrImage'))
  if (body.length > TEXT_MAX) throw new Error(t('ai.context.textTooLong', { max: TEXT_MAX }))
  return body
}

function writeImages(db: Db, itemId: string, images: ContextImageInput[]): void {
  db.prepare('DELETE FROM context_item_assets WHERE item_id = ?').run(itemId)
  const insert = db.prepare(
    'INSERT INTO context_item_assets (item_id, asset_id, caption, sort) VALUES (?, ?, ?, ?)'
  )
  images.forEach((im, i) => insert.run(itemId, im.assetId, im.caption, i))
}

function targetSet(db: Db, input: ContextItemInput['target'], now: number): string {
  if (input.setId) {
    if (!db.prepare('SELECT 1 FROM context_sets WHERE id = ?').get(input.setId))
      throw new Error(t('ai.context.setNotFound'))
    return input.setId
  }
  if (input.scope.level === 'board') throw new Error(t('ai.context.boardScope'))
  return ensureMainSet(db, input.scope.level === 'org' ? null : input.scope.id, now)
}

export function addItem(db: Db, input: ContextItemInput, now = Date.now()): ContextItem {
  const id = randomUUID()
  tx(db, () => {
    const images = cleanImages(db, input.images)
    const text = cleanBody(input.text, images)
    const setId = targetSet(db, input.target, now)
    db.prepare(
      `INSERT INTO context_items (id, set_id, title, text, vision, active, source_label, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      setId,
      cleanText(input.title)?.slice(0, 120) ?? null,
      text,
      input.vision ? 1 : 0,
      cleanText(input.sourceLabel)?.slice(0, 160) ?? null,
      now,
      now
    )
    writeImages(db, id, images)
    db.prepare('UPDATE context_sets SET updated_at = ? WHERE id = ?').run(now, setId)
  })
  return getItem(db, id)!
}

// Возвращает картинки, убранные из тезиса: кандидаты на чистку хранилища.
export function updateItem(
  db: Db,
  id: string,
  patch: ContextItemPatch,
  now = Date.now()
): string[] {
  const cur = getItem(db, id)
  if (!cur) throw new Error(t('ai.context.itemNotFound'))
  let dropped: string[] = []
  tx(db, () => {
    const images = patch.images !== undefined ? cleanImages(db, patch.images) : null
    if (patch.text !== undefined || images) {
      const text = cleanBody(
        patch.text ?? cur.text,
        images ?? cur.images.map((x) => ({ assetId: x.assetId, caption: x.caption }))
      )
      db.prepare('UPDATE context_items SET text = ? WHERE id = ?').run(text, id)
    }
    if (patch.title !== undefined)
      db.prepare('UPDATE context_items SET title = ? WHERE id = ?').run(
        cleanText(patch.title)?.slice(0, 120) ?? null,
        id
      )
    if (images) {
      const keep = new Set(images.map((x) => x.assetId))
      dropped = cur.images.map((x) => x.assetId).filter((a) => !keep.has(a))
      writeImages(db, id, images)
    }
    if (patch.vision !== undefined)
      db.prepare('UPDATE context_items SET vision = ? WHERE id = ?').run(patch.vision ? 1 : 0, id)
    if (patch.active !== undefined)
      db.prepare('UPDATE context_items SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, id)
    if (patch.setId !== undefined && patch.setId !== cur.setId) {
      if (!db.prepare('SELECT 1 FROM context_sets WHERE id = ?').get(patch.setId))
        throw new Error(t('ai.context.setNotFound'))
      db.prepare('UPDATE context_items SET set_id = ? WHERE id = ?').run(patch.setId, id)
      db.prepare('UPDATE context_sets SET updated_at = ? WHERE id IN (?, ?)').run(
        now,
        cur.setId,
        patch.setId
      )
    }
    db.prepare('UPDATE context_items SET updated_at = ? WHERE id = ?').run(now, id)
  })
  return dropped
}

export function removeItem(db: Db, id: string): string[] {
  const cur = getItem(db, id)
  if (!cur) return []
  db.prepare('DELETE FROM context_items WHERE id = ?').run(id)
  return cur.images.map((x) => x.assetId)
}

export function setBoardOff(db: Db, boardId: string, setId: string, off: boolean): void {
  if (off)
    db.prepare('INSERT OR IGNORE INTO board_context_off (board_id, set_id) VALUES (?, ?)').run(
      boardId,
      setId
    )
  else
    db.prepare('DELETE FROM board_context_off WHERE board_id = ? AND set_id = ?').run(
      boardId,
      setId
    )
}

// Все картинки наборов проекта: кандидаты на чистку при удалении проекта (наборы уходят каскадом).
export function projectContextAssets(db: Db, projectId: string): string[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT x.asset_id FROM context_item_assets x
         JOIN context_items i ON i.id = x.item_id
         JOIN context_sets s ON s.id = i.set_id WHERE s.project_id = ?`
      )
      .all(projectId) as { asset_id: string }[]
  ).map((r) => r.asset_id)
}

// ---- копирование между проектами ----

function sourceLabelFor(set: ContextSet): string {
  return t('ai.context.sourceLabel', {
    name: set.name,
    scope: set.projectId ? set.scopeLabel : t('ai.common.orgScope')
  })
}

function insertCopy(db: Db, item: ContextItem, setId: string, from: string, now: number): string {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO context_items (id, set_id, title, text, vision, active, source_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, setId, item.title, item.text, item.vision ? 1 : 0, item.active ? 1 : 0, from, now, now)
  writeImages(
    db,
    id,
    item.images.map((x) => ({ assetId: x.assetId, caption: x.caption }))
  )
  return id
}

// Тезис — копией в другой набор (или в «Основное» проекта). Правка копии оригинал не меняет.
export function copyItem(
  db: Db,
  itemId: string,
  target: ContextItemInput['target'],
  now = Date.now()
): ContextItem {
  const item = getItem(db, itemId)
  if (!item) throw new Error(t('ai.context.itemNotFound'))
  const from = getSet(db, item.setId)!
  const id = tx(db, () => {
    const targetSetId = targetSet(db, target, now)
    const copied = insertCopy(db, item, targetSetId, sourceLabelFor(from), now)
    db.prepare('UPDATE context_sets SET updated_at = ? WHERE id = ?').run(now, targetSetId)
    return copied
  })
  return getItem(db, id)!
}

// Набор целиком — новой дизайн-системой в другом проекте (null — в «Общее»). «Основное» тоже
// становится дизайн-системой: в целевом «Основном» оно смешалось бы с чужими тезисами.
export function copySet(
  db: Db,
  setId: string,
  projectId: string | null,
  now = Date.now()
): ContextSet {
  const src = getSet(db, setId)
  if (!src) throw new Error(t('ai.context.setNotFound'))
  checkProject(db, projectId)
  const id = tx(db, () => {
    const taken = new Set(
      (
        db.prepare('SELECT name FROM context_sets WHERE project_id IS ?').all(projectId) as {
          name: string
        }[]
      ).map((r) => r.name.toLowerCase())
    )
    const base = src.kind === 'main' ? t('ai.context.mainOf', { scope: src.scopeLabel }) : src.name
    let name = base
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})`
    const newId = randomUUID()
    db.prepare(
      `INSERT INTO context_sets (id, project_id, kind, name, description, active, created_at, updated_at)
       VALUES (?, ?, 'design', ?, ?, 1, ?, ?)`
    ).run(newId, projectId, name.slice(0, 80), src.description, now, now)
    for (const item of src.items) insertCopy(db, item, newId, sourceLabelFor(src), now)
    return newId
  })
  return getSet(db, id)!
}

// ---- что уходит модели ----

const itemLine = (i: ContextItem, visionNo: number[]): string => {
  const caps = i.images.map((x) => x.caption).filter(Boolean)
  const imgs = i.images.length
    ? i.vision && visionNo.length
      ? ` [картинки к тезису: ${visionNo.map((n, k) => `ctx ${n}${i.images[k]?.caption ? ` «${i.images[k].caption}»` : ''}`).join(', ')}]`
      : ` [к тезису приложены картинки${caps.length ? `: ${caps.join(', ')}` : ''}; пользователь может подложить их референсом]`
    : ''
  return `- ${i.title ? `${i.title}: ` : ''}${i.text}${imgs}`.trimEnd()
}

export interface ContextPrompt {
  // раздел системного промпта или null, если контекста нет
  section: string | null
  // картинки, которые видит модель, в порядке ctx 1, ctx 2…
  images: { assetId: string; label: string }[]
  chars: number
  dropped: number
}

// Раздел системного промпта и картинки для доски: действующие наборы (включённые, не выключенные
// на доске), в них — действующие тезисы. Что не влезло в лимит, отбрасывается с конца.
export function contextPrompt(db: Db, boardId: string): ContextPrompt {
  const images: ContextPrompt['images'] = []
  const blocks: string[] = []
  let chars = 0
  let dropped = 0
  for (const { set, off } of setsForBoard(db, boardId)) {
    if (off || !set.active) continue
    const lines: string[] = []
    for (const item of set.items) {
      if (!item.active) continue
      // картинки тезиса видит модель целиком или никак: пока в лимит ctx-картинок влезает
      const vision = item.vision && images.length + item.images.length <= CONTEXT_IMAGES_MAX
      const nums = vision
        ? item.images.map((x) => {
            images.push({ assetId: x.assetId, label: x.caption ?? '' })
            return images.length
          })
        : []
      const line = itemLine(item, nums)
      if (chars + line.length > CONTEXT_PROMPT_MAX_CHARS) {
        dropped++
        if (vision) images.length -= nums.length
        continue
      }
      chars += line.length
      lines.push(line)
    }
    if (!lines.length) continue
    const title =
      set.kind === 'main'
        ? set.projectId
          ? `Тезисы проекта «${set.scopeLabel}»`
          : 'Общие тезисы'
        : `Дизайн-система «${set.name}»${set.projectId ? '' : ' (общая)'}`
    blocks.push([`${title}:`, ...lines].join('\n'))
  }
  if (!blocks.length) return { section: null, images, chars, dropped }
  const note = dropped
    ? `\n(Контекст обрезан: ${dropped} тезисов не вошло, лимит ${CONTEXT_PROMPT_MAX_CHARS} символов.)`
    : ''
  return {
    section:
      [
        'Контекст проекта: тезисы и дизайн-системы, действуют на этой доске. Следуй им при составлении промптов и в обсуждении. Если просьба пользователя им противоречит, скажи об этом и уточни, что приоритетнее.',
        ...blocks
      ].join('\n\n') + note,
    images,
    chars,
    dropped
  }
}

export function contextInfo(db: Db, boardId: string): BoardContextInfo {
  const p = contextPrompt(db, boardId)
  return {
    sets: setsForBoard(db, boardId),
    chars: p.chars,
    dropped: p.dropped,
    visionImages: p.images.length
  }
}

// Картинки действующих на доске наборов: для выбора референсом.
export function contextImageRefs(db: Db, boardId: string): ContextImageRef[] {
  const out: ContextImageRef[] = []
  for (const { set, off } of setsForBoard(db, boardId)) {
    if (off || !set.active) continue
    for (const item of set.items)
      if (item.active)
        for (const im of item.images)
          out.push({
            assetId: im.assetId,
            width: im.width,
            height: im.height,
            caption: im.caption,
            setName:
              set.kind === 'main' ? t('ai.context.mainOf', { scope: set.scopeLabel }) : set.name,
            itemTitle: item.title
          })
  }
  return out
}

// Картинки контекста — в первое сообщение пользователя: модель видит их каждый ход, а в системный
// промпт картинки не кладут.
export function withVisualContext(
  history: ApiMessage[],
  visual: { label: string; url: string }[]
): ApiMessage[] {
  if (!visual.length) return history
  const parts: ChatContentPart[] = [
    {
      type: 'text',
      text: 'Картинки контекста проекта (не из диалога; ссылайся на них как «ctx N»):'
    },
    ...visual.flatMap((v, i): ChatContentPart[] => [
      { type: 'text', text: `ctx ${i + 1}${v.label ? ` (${v.label})` : ''}:` },
      { type: 'image_url', image_url: { url: v.url } }
    ])
  ]
  const first = history[0]
  if (first?.role === 'user') {
    const content: ChatContentPart[] =
      typeof first.content === 'string' ? [{ type: 'text', text: first.content }] : first.content
    return [{ role: 'user', content: [...parts, ...content] }, ...history.slice(1)]
  }
  return [{ role: 'user', content: parts }, ...history]
}

// ---- тезис из текста через LLM ----

// Функция, а не константа: заголовок модель пишет на языке интерфейса.
const thesisTool = (inLang: string): ToolSpec => ({
  type: 'function',
  function: {
    name: 'save_thesis',
    description: 'Сохранить тезис для контекста проекта.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: `Заголовок, 2–6 слов, ${inLang}.` },
        text: {
          type: 'string',
          description:
            'Сам тезис: 1–3 предложения, утвердительно или повелительно, конкретно и без «мы обсудили». Названия, цвета, размеры и правила оставь как в источнике.'
        }
      },
      required: ['title', 'text']
    }
  }
})

export function buildThesisRequest(input: DistillThesisInput, model: string): MetaRequest {
  const lang = llmLang()
  return {
    model,
    messages: [
      {
        role: 'system',
        content: [
          'Ты превращаешь фрагмент рабочего диалога арт-директора с пользователем в тезис для контекста проекта: короткую устойчивую мысль, которая должна действовать на всех досках проекта (решение по стилю, правило бренда, факт о клиенте, ограничение).',
          'Сохрани конкретику: названия, цвета, размеры, запреты. Убери процесс обсуждения и частности одной картинки. Ответ — только инструментом save_thesis.',
          lang.directive
        ]
          .filter((s) => s !== null)
          .join('\n')
      },
      {
        role: 'user',
        content: [
          input.hint.trim() ? `Пользователь уточняет, что главное: ${input.hint.trim()}` : '',
          `Фрагмент:\n${input.text.trim().slice(0, 8000)}`
        ]
          .filter(Boolean)
          .join('\n\n')
      }
    ],
    tools: [thesisTool(lang.inLang)],
    tool_choice: { type: 'function', function: { name: 'save_thesis' } }
  }
}

export async function distillThesis(
  db: Db,
  input: DistillThesisInput,
  deps: { call: MetaCall; model: string }
): Promise<DistilledThesis> {
  if (!input.text.trim()) throw new Error(t('ai.context.noText'))
  const res = await deps.call(buildThesisRequest(input, deps.model))
  const raw = res.toolCalls.find((c) => c.name === 'save_thesis')?.arguments ?? res.content
  let a: Record<string, unknown>
  try {
    a = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new Error(t('ai.context.noThesis'))
  }
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const text = str(a.text)
  if (!text) throw new Error(t('ai.context.noThesis'))
  const cost = res.usage?.cost ?? null
  if (cost !== null)
    db.prepare(
      `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
       VALUES ('meta', ?, ?, 'context', NULL, ?, (SELECT project_id FROM boards WHERE id = ?), ?)`
    ).run(deps.model, cost, input.boardId, input.boardId, Date.now())
  return {
    title: str(a.title)?.slice(0, 120) ?? null,
    text: text.slice(0, TEXT_MAX),
    costUsd: cost
  }
}
