import { randomUUID } from 'node:crypto'
import type { RuleBlocks } from '../shared/gen'
import type {
  BoardRule,
  DistilledRule,
  LlmRule,
  RuleDistillInput,
  RuleInput,
  RuleKind,
  RulePatch,
  Scope
} from '../shared/types'
import { dialogUpTo, getEntry, versionChain, type MetaCall, type MetaRequest } from './bank'
import { getVersion } from './chat'
import { tx, type Db } from './db'
import { llmLang, t } from './i18n'
import type { ToolSpec } from './openrouter'
import {
  checkedScope,
  LEVEL_ORDER,
  SCOPE_JOIN,
  SCOPE_NAMES,
  scopeLabel,
  toScope,
  visibleAt,
  type ScopeRow
} from './scopes'

// Правила LLM: сложившийся паттерн стиля или общения, сохранённый на уровне.
// generation — блоки JSON-промпта: идут в системный промпт чата и дополняют промпт при запуске.
// chat — инструкция для арт-директора: идёт только в системный промпт чата.

type RuleRow = ScopeRow & {
  id: string
  kind: RuleKind
  name: string
  json_blocks: string | null
  instruction: string | null
  rationale: string | null
  source_version_ids: string
  source_label: string | null
  active: number
  created_at: number
  updated_at: number
}

const SELECT = `SELECT t.*, ${SCOPE_NAMES} FROM rules t ${SCOPE_JOIN('t')}`

const toRule = (r: RuleRow): LlmRule => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  blocks: r.json_blocks ? (JSON.parse(r.json_blocks) as Record<string, unknown>) : null,
  instruction: r.instruction,
  rationale: r.rationale,
  sourceVersionIds: JSON.parse(r.source_version_ids) as string[],
  sourceLabel: r.source_label,
  active: !!r.active,
  scope: toScope(r),
  scopeLabel: scopeLabel(r),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export function getRule(db: Db, id: string): LlmRule | null {
  const row = db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as RuleRow | undefined
  return row ? toRule(row) : null
}

export function listRules(db: Db, scope: Scope): LlmRule[] {
  const f = visibleAt(scope, 't')
  return (
    db
      .prepare(
        `${SELECT} WHERE ${f.where} ORDER BY ${LEVEL_ORDER('t')}, t.created_at DESC, t.rowid DESC`
      )
      .all(...f.args) as RuleRow[]
  ).map(toRule)
}

// Включённые правила доски; порядок от общего уровня к доске.
export function rulesForBoard(db: Db, boardId: string): BoardRule[] {
  const off = new Set(
    (
      db.prepare('SELECT rule_id FROM board_rules_off WHERE board_id = ?').all(boardId) as {
        rule_id: string
      }[]
    ).map((r) => r.rule_id)
  )
  return listRules(db, { level: 'board', id: boardId })
    .filter((r) => r.active)
    .map((rule) => ({ rule, off: off.has(rule.id) }))
}

// Что дополнит промпт при запуске генерации на этой доске.
export function activeBlocks(db: Db, boardId: string): RuleBlocks[] {
  return rulesForBoard(db, boardId)
    .filter(({ rule, off }) => !off && rule.kind === 'generation' && rule.blocks)
    .map(({ rule }) => ({ id: rule.id, name: rule.name, blocks: rule.blocks! }))
}

// Разделы системного промпта чата.
export function boardRuleSections(db: Db, boardId: string): string[] {
  const live = rulesForBoard(db, boardId)
    .filter((x) => !x.off)
    .map((x) => x.rule)
  const style = live.filter((r) => r.kind === 'generation' && r.blocks)
  const chat = live.filter((r) => r.kind === 'chat' && r.instruction)
  const out: string[] = []
  if (style.length)
    out.push(
      [
        'Правила стиля (блоки JSON-промпта). Бери их за основу новых промптов и меняй только осознанно, с объяснением. Блоки, которых в промпте не будет, приложение добавит само при запуске; свой блок с тем же ключом главнее.',
        ...style.map(
          (r) =>
            `- «${r.name}»: ${JSON.stringify(r.blocks)}${r.rationale ? `\n  Логика: ${r.rationale}` : ''}`
        )
      ].join('\n')
    )
  if (chat.length)
    out.push(
      ['Правила общения с пользователем:', ...chat.map((r) => `- ${r.instruction}`)].join('\n')
    )
  return out
}

// Какие блоки LLM может взять в правило без просьбы: только стиль. Остальное — сюжет и компоновка
// конкретной картинки, они дописали бы чужой объект в другой промпт. Белый список, потому что
// модель каждый раз придумывает новые имена: sign, accessories, subject_style.
const STYLE_KEY =
  /^(style|colou?r|palette|light|line|render|texture|material|mood|typograph|font|negative|background|finish|shading|camera|lens)/i

// Параметры API в блоках не живут: кадр и качество задаёт панель генерации.
const API_KEYS = new Set(['aspect_ratio', 'quality', 'n', 'resolution', 'size'])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function cleanBlocks(v: unknown): Record<string, unknown> | null {
  if (!isRecord(v)) return null
  const entries = Object.entries(v).filter(([k]) => !API_KEYS.has(k))
  return entries.length ? Object.fromEntries(entries) : null
}

function checkContent(
  kind: RuleKind,
  blocks: unknown,
  instruction: string | null | undefined
): { blocks: Record<string, unknown> | null; instruction: string | null } {
  if (kind === 'generation') {
    const clean = cleanBlocks(blocks)
    if (!clean) throw new Error(t('ai.rules.needBlock'))
    return { blocks: clean, instruction: null }
  }
  if (kind !== 'chat') throw new Error(t('ai.rules.unknownKind'))
  const text = instruction?.trim()
  if (!text) throw new Error(t('ai.rules.needInstruction'))
  return { blocks: null, instruction: text }
}

function cleanName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error(t('ai.rules.emptyName'))
  if (n.length > 80) throw new Error(t('ai.common.titleTooLong', { max: 80 }))
  return n
}

export function createRule(db: Db, input: RuleInput, now = Date.now()): LlmRule {
  const [level, scopeId] = checkedScope(db, input.scope)
  const content = checkContent(input.kind, input.blocks, input.instruction)
  const id = randomUUID()
  db.prepare(
    `INSERT INTO rules (id, scope_level, scope_id, kind, name, json_blocks, instruction, rationale,
       source_version_ids, source_label, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    level,
    scopeId,
    input.kind,
    cleanName(input.name),
    content.blocks ? JSON.stringify(content.blocks) : null,
    content.instruction,
    input.rationale?.trim() || null,
    JSON.stringify(input.sourceVersionIds ?? []),
    input.sourceLabel?.trim() || null,
    now,
    now
  )
  return getRule(db, id)!
}

export function updateRule(db: Db, id: string, patch: RulePatch, now = Date.now()): void {
  const cur = getRule(db, id)
  if (!cur) throw new Error(t('ai.rules.notFound'))
  tx(db, () => {
    if (patch.name !== undefined)
      db.prepare('UPDATE rules SET name = ? WHERE id = ?').run(cleanName(patch.name), id)
    if (patch.blocks !== undefined || patch.instruction !== undefined) {
      const content = checkContent(
        cur.kind,
        patch.blocks !== undefined ? patch.blocks : cur.blocks,
        patch.instruction !== undefined ? patch.instruction : cur.instruction
      )
      db.prepare('UPDATE rules SET json_blocks = ?, instruction = ? WHERE id = ?').run(
        content.blocks ? JSON.stringify(content.blocks) : null,
        content.instruction,
        id
      )
    }
    if (patch.rationale !== undefined)
      db.prepare('UPDATE rules SET rationale = ? WHERE id = ?').run(
        patch.rationale?.trim() || null,
        id
      )
    if (patch.active !== undefined)
      db.prepare('UPDATE rules SET active = ? WHERE id = ?').run(patch.active ? 1 : 0, id)
    if (patch.scope) {
      const [level, scopeId] = checkedScope(db, patch.scope)
      db.prepare('UPDATE rules SET scope_level = ?, scope_id = ? WHERE id = ?').run(
        level,
        scopeId,
        id
      )
    }
    db.prepare('UPDATE rules SET updated_at = ? WHERE id = ?').run(now, id)
  })
}

export function removeRule(db: Db, id: string): void {
  db.prepare('DELETE FROM rules WHERE id = ?').run(id)
}

export function setRuleOff(db: Db, boardId: string, ruleId: string, off: boolean): void {
  if (off)
    db.prepare('INSERT OR IGNORE INTO board_rules_off (board_id, rule_id) VALUES (?, ?)').run(
      boardId,
      ruleId
    )
  else
    db.prepare('DELETE FROM board_rules_off WHERE board_id = ? AND rule_id = ?').run(
      boardId,
      ruleId
    )
}

// ---- сборка правила из рабочего процесса ----

// «по-русски» → «По-русски»: вставка языка в начало фразы промпта.
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

// Функции, а не константы: название и логику модель пишет на языке интерфейса.
const generationTool = (inLang: string): ToolSpec => ({
  type: 'function',
  function: {
    name: 'save_rule',
    description: 'Сохранить правило стиля: блоки JSON-промпта и логику.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: `Короткое название, 2–5 слов, ${inLang}.` },
        json_blocks: {
          type: 'object',
          description:
            'Блоки верхнего уровня JSON-промпта на английском, которые составляют стиль: style, color_palette, lighting, linework, negative_prompt и подобные. Без task, subject, composition и текста конкретной картинки, если пользователь прямо не просит их оставить. Без параметров API.'
        },
        rationale: {
          type: 'string',
          description: `${cap(inLang)}, 2–4 предложения: чем руководствовались, как пришли, почему.`
        }
      },
      required: ['name', 'json_blocks', 'rationale']
    }
  }
})

const chatTool = (inLang: string): ToolSpec => ({
  type: 'function',
  function: {
    name: 'save_rule',
    description: 'Сохранить правило общения для арт-директора.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: `Короткое название, 2–5 слов, ${inLang}.` },
        instruction: {
          type: 'string',
          description:
            'Инструкция арт-директору, 1–3 предложения, повелительно: как вести диалог, что спрашивать, что решать самому.'
        },
        rationale: {
          type: 'string',
          description: `${cap(inLang)}, 1–3 предложения: откуда это взялось и почему так удобнее.`
        }
      },
      required: ['name', 'instruction', 'rationale']
    }
  }
})

interface RuleSource {
  boardId: string | null
  projectId: string | null
  versionIds: string[]
  label: string | null
  text: string
}

// Откуда собираем: ветка версий до выбранной и диалог. Запись банка без живой генерации даёт
// только финальный промпт: версии удалились вместе с доской.
function ruleSource(db: Db, input: RuleDistillInput): RuleSource {
  const entry = input.entryId ? getEntry(db, input.entryId) : null
  const gen = entry?.generationId
    ? (db.prepare('SELECT version_id FROM generations WHERE id = ?').get(entry.generationId) as
        { version_id: string } | undefined)
    : undefined
  const final = getVersion(db, input.versionId ?? gen?.version_id ?? '')
  if (final) {
    const chain = versionChain(final, db).slice(-8)
    const board = db
      .prepare('SELECT name, project_id FROM boards WHERE id = ?')
      .get(final.boardId) as { name: string; project_id: string }
    const dialog = dialogUpTo(db, final.boardId, final)
    const first = chain[0]
    return {
      boardId: final.boardId,
      projectId: board.project_id,
      versionIds: chain.map((v) => v.id),
      label: `${board.name}: ${first.number === final.number ? `v${final.number}` : `v${first.number} → v${final.number}`}`,
      text: [
        `Ветка версий от первой к финальной (последние ${chain.length}):`,
        ...chain.map(
          (v) =>
            `--- v${v.number}${v.title ? ` «${v.title}»` : ''}${v.rationale ? ` (${v.rationale})` : ''}\n${v.prompt.slice(0, 4000)}`
        ),
        dialog ? `\nДиалог на доске:\n${dialog}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }
  if (entry)
    return {
      boardId: entry.boardId,
      projectId: entry.projectId,
      versionIds: [],
      label: entry.title ?? entry.fileName,
      text: [
        `Финальный промпт записи банка «${entry.title ?? entry.fileName}»:\n${entry.prompt.slice(0, 8000)}`,
        entry.journey ? `Как к нему пришли:\n${entry.journey}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  throw new Error(t('ai.rules.noSource'))
}

export function buildRuleRequest(
  input: RuleDistillInput,
  source: RuleSource,
  model: string
): MetaRequest {
  const generation = input.kind === 'generation'
  const lang = llmLang()
  return {
    model,
    messages: [
      {
        role: 'system',
        content: (generation
          ? [
              'Ты собираешь правило стиля из рабочего процесса арт-директора: какие блоки JSON-промпта сложились в удачный паттерн.',
              'Блок, который устоялся в поздних версиях и сработал, сохрани как есть. То, что привязано к конкретной картинке, обобщи или убери. Если подходящих блоков нет, составь их заново по смыслу диалога.',
              'Правило должно работать на других картинках того же стиля, поэтому не называй, кто или что изображено (объект, персонаж, сцена), если пользователь прямо не просит. Ответ — только инструментом save_rule.'
            ]
          : [
              'Ты собираешь правило общения из диалога пользователя с арт-директором: как ему удобно работать.',
              'Выдели устойчивое предпочтение (что спрашивать, что решать самому, как подавать варианты), а не частный случай. Ответ — только инструментом save_rule.'
            ]
        )
          .concat(lang.directive ?? [])
          .join('\n')
      },
      {
        role: 'user',
        content: [
          input.hint.trim() ? `Пользователь уточняет: ${input.hint.trim()}` : '',
          source.text
        ]
          .filter(Boolean)
          .join('\n\n')
      }
    ],
    tools: [generation ? generationTool(lang.inLang) : chatTool(lang.inLang)],
    tool_choice: { type: 'function', function: { name: 'save_rule' } }
  }
}

export function parseRule(
  kind: RuleKind,
  hint: string,
  res: Awaited<ReturnType<MetaCall>>
): Pick<DistilledRule, 'name' | 'blocks' | 'instruction' | 'rationale'> {
  const raw = res.toolCalls.find((c) => c.name === 'save_rule')?.arguments ?? res.content
  let a: Record<string, unknown>
  try {
    a = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new Error(t('ai.common.noRule'))
  }
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  // модель иногда отдаёт блоки строкой с JSON
  const parsed = typeof a.json_blocks === 'string' ? safeJson(a.json_blocks) : a.json_blocks
  // всё остальное остаётся, только если пользователь уточнил, что считать паттерном
  const blocks =
    isRecord(parsed) && !hint.trim()
      ? Object.fromEntries(Object.entries(parsed).filter(([k]) => STYLE_KEY.test(k)))
      : parsed
  const content = checkContent(kind, blocks, str(a.instruction))
  return {
    name: str(a.name)?.slice(0, 80) ?? t('ai.rules.defaultName'),
    ...content,
    rationale: str(a.rationale)
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

export async function distillRule(
  db: Db,
  input: RuleDistillInput,
  deps: { call: MetaCall; model: string }
): Promise<DistilledRule> {
  const source = ruleSource(db, input)
  const res = await deps.call(buildRuleRequest(input, source, deps.model))
  const cost = res.usage?.cost ?? null
  if (cost !== null)
    db.prepare(
      `INSERT INTO usage_log (key_slot, model, cost_usd, ref_type, ref_id, board_id, project_id, created_at)
       VALUES ('meta', ?, ?, 'rule', ?, ?, ?, ?)`
    ).run(
      deps.model,
      cost,
      input.versionId ?? input.entryId,
      source.boardId,
      source.projectId,
      Date.now()
    )
  return {
    ...parseRule(input.kind, input.hint, res),
    sourceVersionIds: source.versionIds,
    sourceLabel: source.label,
    costUsd: cost
  }
}
