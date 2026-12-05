import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChatDelta } from '../shared/types'
import { saveAsset } from './assets'
import {
  buildHistory,
  createChatService,
  failInterruptedMessages,
  listMessages,
  listVersions,
  parseProposal,
  type ChatService,
  type StreamFn
} from './chat'
import { openDb, type Db } from './db'
import { enqueue } from './generations'
import { llmLang, setLang } from './i18n'
import type { ChatRequest, ChatResult } from './openrouter'
import { fakePng } from './testing'
import { createBoard, createProject } from './workspace'

let dir: string
let db: Db
let boardId: string
let deltas: ChatDelta[]
let updates: string[]
let requests: ChatRequest[]

// Тексты ошибок и подписей в проверках — русские: тесты идут на русском интерфейсе.
beforeEach(() => setLang('ru'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-chat-'))
  db = openDb(join(dir, 'db.sqlite'))
  const p = createProject(db, 'ACME')
  boardId = createBoard(db, p.id, 'Логотип').id
  deltas = []
  updates = []
  requests = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

// Фальшивая LLM: отдаёт текст кусками и, если задано, вызовы инструмента.
function scripted(
  reply: (req: ChatRequest) => Partial<ChatResult> & { textChunks?: string[]; fail?: string }
): StreamFn {
  return async (req, onEvent, signal) => {
    requests.push(req)
    const r = reply(req)
    for (const chunk of r.textChunks ?? []) {
      if (signal.aborted) throw new DOMException('aborted', 'AbortError')
      onEvent({ type: 'text', text: chunk })
      await new Promise((res) => setTimeout(res, 2))
    }
    if (r.fail) throw new Error(r.fail)
    for (const c of r.toolCalls ?? []) {
      onEvent({ type: 'tool_call', name: c.name })
      onEvent({ type: 'tool_args', chars: c.arguments.length })
    }
    return {
      content: (r.textChunks ?? []).join(''),
      toolCalls: r.toolCalls ?? [],
      usage: r.usage ?? { cost: 0.01, promptTokens: 100, completionTokens: 20 },
      finishReason: 'stop'
    }
  }
}

function service(stream: StreamFn): ChatService {
  return createChatService({
    db,
    stream,
    loadImage: async (id) => `data:image/png;base64,${id.slice(0, 8)}`,
    onDelta: (d) => deltas.push(d),
    onUpdate: (b) => updates.push(b),
    flushMs: 1,
    persistMs: 1
  })
}

const call = (id: string, args: object): { id: string; name: string; arguments: string } => ({
  id,
  name: 'propose_prompt',
  arguments: JSON.stringify(args)
})

describe('ход чата', () => {
  it('стримит текст дельтами, сохраняет ответ, стоимость и запись в usage_log', async () => {
    const svc = service(scripted(() => ({ textChunks: ['Прив', 'ет, ', 'давай ромб.'] })))
    const turn = svc.send({
      boardId,
      text: 'Нужен логотип',
      attachments: [],
      model: 'anthropic/claude-opus-5.5',
      fromVersionId: null
    })
    expect(turn.assistant.status).toBe('streaming')
    await turn.done

    expect(deltas.map((d) => d.text).join('')).toBe('Привет, давай ромб.')
    const msgs = listMessages(db, boardId)
    expect(msgs.map((m) => [m.role, m.status])).toEqual([
      ['user', 'done'],
      ['assistant', 'done']
    ])
    expect(msgs[1].parts).toEqual([{ type: 'text', text: 'Привет, давай ромб.' }])
    expect(msgs[1].costUsd).toBe(0.01)
    expect(msgs[1].promptTokens).toBe(100)
    expect(updates).toEqual([boardId])
    const usage = db.prepare(`SELECT * FROM usage_log WHERE key_slot = 'chat'`).all() as {
      cost_usd: number
      ref_id: string
    }[]
    expect(usage).toEqual([expect.objectContaining({ cost_usd: 0.01, ref_id: msgs[1].id })])

    // системный промпт и история ушли в модель
    expect(requests[0].model).toBe('anthropic/claude-opus-5.5')
    expect(requests[0].messages[0]).toMatchObject({ role: 'system' })
    expect((requests[0].messages[0] as { content: string }).content).toContain('«Логотип»')
    expect(requests[0].messages[1]).toEqual({ role: 'user', content: 'Нужен логотип' })
    expect(requests[0].tools?.[0].function.name).toBe('propose_prompt')
  })

  it('propose_prompt создаёт версии: нумерация, родитель по умолчанию и явный, карточки в сообщении', async () => {
    const svc = service(
      scripted((req) => {
        const n = req.messages.filter((m) => m.role === 'user').length
        if (n === 1)
          return {
            textChunks: ['Собрал v1.'],
            toolCalls: [
              call('c1', {
                title: 'ромб',
                prompt: { task: 'logo', style: 'flat' },
                params: { aspect_ratio: '1:1', quality: 'low', n: 2 },
                rationale: 'старт'
              })
            ]
          }
        // две версии за один ход: вторая явно от v1, а не от только что созданной v2
        return {
          textChunks: ['Два варианта.'],
          toolCalls: [
            call('c2', {
              prompt: { task: 'logo', style: 'flat', bg: 'black' },
              params: { aspect_ratio: '1:1' }
            }),
            call('c3', {
              prompt: { task: 'logo reels' },
              params: { aspect_ratio: '9:16' },
              parent: 1
            })
          ]
        }
      })
    )
    const send = (text: string): Promise<void> =>
      svc.send({ boardId, text, attachments: [], model: 'm', fromVersionId: null }).done
    await send('Логотип-ромб')
    await send('Варианты')

    const vs = listVersions(db, boardId)
    expect(
      vs.map((v) => [v.number, v.title, v.parentId && vs.find((p) => p.id === v.parentId)?.number])
    ).toEqual([
      [1, 'ромб', null],
      [2, null, 1],
      [3, null, 1]
    ])
    expect(vs[0].prompt).toBe(JSON.stringify({ task: 'logo', style: 'flat' }, null, 2))
    expect(vs[0].params).toEqual({ aspect_ratio: '1:1', quality: 'low', n: 2 })
    expect(vs[0].rationale).toBe('старт')

    const msgs = listMessages(db, boardId)
    expect(msgs[3].parts).toEqual([
      { type: 'text', text: 'Два варианта.' },
      { type: 'prompt', versionId: vs[1].id, toolCallId: 'c2' },
      { type: 'prompt', versionId: vs[2].id, toolCallId: 'c3' }
    ])
    expect(deltas.some((d) => d.tool === 'propose_prompt')).toBe(true)
    // UI видит, сколько промпта уже собрано, даже если модель не пишет текст
    expect(deltas.some((d) => (d.toolChars ?? 0) > 0)).toBe(true)
    // системный промпт второго хода знает про версии
    expect((requests[1].messages[0] as { content: string }).content).toContain('v1 «ромб»')
  })

  it('ответ от версии (ветка) делает её родителем следующей, картинки идут в API с подписями', async () => {
    const asset = saveAsset(db, dir, fakePng(10, 10), 'upload')
    const svc = service(
      scripted((req) => {
        const n = req.messages.filter((m) => m.role === 'user').length
        if (n <= 2)
          return {
            textChunks: [`v${n}`],
            toolCalls: [call(`c${n}`, { prompt: { v: n }, params: { aspect_ratio: '1:1' } })]
          }
        return {
          textChunks: ['v3 от v1'],
          toolCalls: [call('c3', { prompt: { v: 3 }, params: { aspect_ratio: '1:1' } })]
        }
      })
    )
    const send = (
      text: string,
      fromVersionId: string | null,
      attachments = [] as { assetId: string; label: string | null }[]
    ): Promise<void> => svc.send({ boardId, text, attachments, model: 'm', fromVersionId }).done
    await send('первая', null)
    await send('вторая', null)
    const [v1] = listVersions(db, boardId)
    await send('а теперь от первой', v1.id, [{ assetId: asset.id, label: 'очки' }])

    const vs = listVersions(db, boardId)
    expect(vs[2].parentId).toBe(v1.id)

    const history = await buildHistory(
      db,
      boardId,
      async (id) => `data:image/png;base64,${id.slice(0, 4)}`
    )
    const lastUser = history.filter((m) => m.role === 'user').at(-1) as { content: unknown[] }
    expect(lastUser.content).toEqual([
      { type: 'text', text: expect.stringContaining('parent=1') },
      { type: 'text', text: 'а теперь от первой' },
      { type: 'text', text: 'image 1 (очки):' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${asset.id.slice(0, 4)}` } }
    ])
    // карточки промпта восстанавливаются как tool_calls + результаты
    const asst = history.find((m) => m.role === 'assistant') as {
      tool_calls: { id: string; function: { arguments: string } }[]
    }
    expect(asst.tool_calls[0].id).toBe('c1')
    expect(JSON.parse(asst.tool_calls[0].function.arguments)).toEqual({
      prompt: { v: 1 },
      params: { aspect_ratio: '1:1' }
    })
    expect(history[history.indexOf(asst as never) + 1]).toEqual({
      role: 'tool',
      tool_call_id: 'c1',
      content: JSON.stringify({ ok: true, version: 1, id: v1.id })
    })
  })

  it('ошибка модели → failed с текстом ошибки и частичным текстом; retry заменяет сообщение', async () => {
    let attempt = 0
    const svc = service(
      scripted(() =>
        ++attempt === 1
          ? { textChunks: ['нача'], fail: 'Insufficient credits' }
          : { textChunks: ['готово'] }
      )
    )
    const turn = svc.send({ boardId, text: 'hi', attachments: [], model: 'm', fromVersionId: null })
    await turn.done
    let msgs = listMessages(db, boardId)
    expect(msgs[1]).toMatchObject({
      status: 'failed',
      error: 'Insufficient credits',
      parts: [{ type: 'text', text: 'нача' }]
    })
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_log').get()).toEqual({ n: 0 })

    const again = svc.retry(msgs[1].id, 'm2')
    await again.done
    msgs = listMessages(db, boardId)
    expect(msgs).toHaveLength(2)
    expect(msgs[1]).toMatchObject({
      status: 'done',
      model: 'm2',
      parts: [{ type: 'text', text: 'готово' }]
    })
    // упавший ответ в историю повтора не попал
    expect(requests[1].messages.filter((m) => m.role === 'assistant')).toEqual([])
  })

  it('язык ответа следует за интерфейсом: английский просит писать по-английски, русский промпт прежний', async () => {
    const svc = service(scripted(() => ({ textChunks: ['ok'] })))
    const ask = async (): Promise<string> => {
      await svc.send({
        boardId,
        text: 'Нужен логотип',
        attachments: [],
        model: 'anthropic/claude-opus-5.5',
        fromVersionId: null
      }).done
      return (requests.at(-1)!.messages[0] as { content: string }).content
    }

    setLang('en')
    const directive = llmLang().directive!
    const en = await ask()
    setLang('ru')
    const ru = await ask()

    expect(en).toContain('Отвечай на английском, кратко.')
    // директива — последним абзацем, после разделов доски и агента
    expect(en.endsWith(`\n\n${directive}`)).toBe(true)
    expect(ru).toContain('Отвечай на русском, кратко.')
    expect(ru).not.toContain(directive)
  })

  it('stop останавливает поток: статус stopped, набранный текст остаётся', async () => {
    const svc = service(scripted(() => ({ textChunks: Array.from({ length: 50 }, () => 'а') })))
    const turn = svc.send({ boardId, text: 'hi', attachments: [], model: 'm', fromVersionId: null })
    await new Promise((r) => setTimeout(r, 15))
    svc.stop(turn.assistant.id)
    await turn.done
    const [, a] = listMessages(db, boardId)
    expect(a.status).toBe('stopped')
    const text = (a.parts[0] as { text: string }).text
    expect(text.length).toBeGreaterThan(0)
    expect(text.length).toBeLessThan(50)
  })

  it('пустое сообщение без вложений отклоняется, незавершённые ответы при старте помечаются failed', () => {
    const svc = service(scripted(() => ({})))
    expect(() =>
      svc.send({ boardId, text: '  ', attachments: [], model: 'm', fromVersionId: null })
    ).toThrow()
    db.prepare(
      `INSERT INTO messages (id, board_id, role, parts, status, created_at) VALUES ('x', ?, 'assistant', '[]', 'streaming', 1)`
    ).run(boardId)
    failInterruptedMessages(db)
    expect(listMessages(db, boardId)[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('Прервано')
    })
  })

  it('ветка от версии, правленной в панели генерации: LLM получает её текст', async () => {
    const svc = service(scripted(() => ({ textChunks: ['ок'] })))
    const manual = enqueue(db, {
      boardId,
      versionId: null,
      prompt: '{"task":"logo, dark background"}',
      params: { model: 'm', aspectRatio: '1:1', quality: null, resolution: null, background: null },
      n: 1,
      refs: []
    }).version
    await svc.send({
      boardId,
      text: 'сделай светлее',
      attachments: [],
      model: 'm',
      fromVersionId: manual.id
    }).done
    const user = requests[0].messages.at(-1) as { content: { text: string }[] }
    expect(user.content[0].text).toContain('parent=1')
    expect(user.content[0].text).toContain('"task": "logo, dark background"')
    // расход чата записан с доской
    expect(db.prepare(`SELECT board_id FROM usage_log WHERE key_slot = 'chat'`).get()).toEqual({
      board_id: boardId
    })
  })

  it('удаление доски уносит её сообщения и версии', async () => {
    const svc = service(
      scripted(() => ({
        textChunks: ['v'],
        toolCalls: [call('c', { prompt: 'plain text prompt', params: {} })]
      }))
    )
    await svc.send({ boardId, text: 'go', attachments: [], model: 'm', fromVersionId: null }).done
    expect(listVersions(db, boardId)[0].prompt).toBe('plain text prompt')
    db.prepare('DELETE FROM boards WHERE id = ?').run(boardId)
    expect(listMessages(db, boardId)).toEqual([])
    expect(listVersions(db, boardId)).toEqual([])
  })
})

describe('parseProposal', () => {
  it('принимает промпт объектом и JSON-строкой, обрезает n, отбрасывает лишние параметры', () => {
    const a = parseProposal(
      JSON.stringify({ prompt: { a: 1 }, params: { aspect_ratio: '1:1', n: 99, foo: 'x' } })
    )
    expect(a.prompt).toBe('{\n  "a": 1\n}')
    expect(a.params).toEqual({ aspect_ratio: '1:1', n: 10 })
    const b = parseProposal(JSON.stringify({ prompt: '{"a":1}', params: {} }))
    expect(b.prompt).toBe(a.prompt)
    expect(() => parseProposal('{"params":{}}')).toThrow('prompt')
    expect(() => parseProposal('not json')).toThrow('JSON')
  })
})
