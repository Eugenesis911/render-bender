import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChatModel } from '../shared/types'
import { openDb, type Db } from './db'
import { estimateCost, requestSize, typicalCompletion } from './estimate'
import { createBoard, createProject } from './workspace'

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-est-'))
  db = openDb(join(dir, 'db.sqlite'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const sonnet: ChatModel = {
  id: 'anthropic/claude-sonnet-5.5',
  name: 'Sonnet',
  promptPerM: 2,
  completionPerM: 10
}

describe('оценка стоимости вызова LLM', () => {
  it('считает вход по тексту, аргументам инструментов и картинкам', () => {
    const size = requestSize({
      messages: [
        { role: 'system', content: 'x'.repeat(320) },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'y'.repeat(32) },
            { type: 'image_url', image_url: { url: 'data:,' } }
          ]
        },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c', type: 'function', function: { name: 'p', arguments: '{}' } }]
        }
      ]
    })
    expect(size).toEqual({ chars: 355, images: 1 })
    // 355 / 3.2 → 111 токенов + 2400 за картинку; выход 1000 токенов
    const e = estimateCost(sonnet, size, 1000, 5)
    expect(e.ok && e.value.inputTokens).toBe(2511)
    expect(e.ok && e.value.usd).toBeCloseTo((2511 * 2 + 1000 * 10) / 1e6, 10)
  })

  it('ступенчатый прайс: большой вход считается по старшей ступени', () => {
    const haiku: ChatModel = {
      id: 'anthropic/claude-haiku-5.5',
      name: 'Haiku',
      promptPerM: 0.1,
      completionPerM: 0.5,
      tiers: [{ minPromptTokens: 100_000, promptPerM: 0.5, completionPerM: 2.5 }]
    }
    const small = estimateCost(haiku, { chars: 3200, images: 0 }, 1000, 0)
    const big = estimateCost(haiku, { chars: 320_000, images: 0 }, 1000, 0)
    expect(small.ok && small.value.usd).toBeCloseTo((1000 * 0.1 + 1000 * 0.5) / 1e6, 10)
    expect(big.ok && big.value.usd).toBeCloseTo((100_000 * 0.5 + 1000 * 2.5) / 1e6, 10)
  })

  it('без цены или с плавающей ценой оценки нет', () => {
    const size = { chars: 100, images: 0 }
    expect(estimateCost(undefined, size, 100, 0).ok).toBe(false)
    expect(estimateCost({ ...sonnet, variable: true }, size, 100, 0).ok).toBe(false)
    expect(estimateCost({ ...sonnet, promptPerM: null }, size, 100, 0).ok).toBe(false)
  })

  it('выход — медиана прошлых ответов модели, иначе по всем моделям, иначе по умолчанию', () => {
    const board = createBoard(db, createProject(db, 'P').id, 'B').id
    expect(typicalCompletion(db, sonnet.id)).toEqual({ tokens: 3000, samples: 0 })
    const add = (model: string, tokens: number, i: number): void => {
      db.prepare(
        `INSERT INTO messages (id, board_id, role, parts, model, status, completion_tokens, created_at)
         VALUES (?, ?, 'assistant', '[]', ?, 'done', ?, ?)`
      ).run(`m${model}${i}`, board, model, tokens, i)
    }
    ;[100, 900, 500].forEach((t, i) => add('other/model', t, i))
    expect(typicalCompletion(db, sonnet.id)).toEqual({ tokens: 500, samples: 0 })
    ;[2000, 4000, 3000, 12_000].forEach((t, i) => add(sonnet.id, t, 10 + i))
    expect(typicalCompletion(db, sonnet.id)).toEqual({ tokens: 3500, samples: 4 })
  })
})
