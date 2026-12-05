import { beforeEach, describe, expect, it } from 'vitest'
import { setLang } from './i18n'
import { createOpenRouter, OpenRouterError, type FetchLike, type RequestInfo } from './openrouter'
import { fakePng } from './testing'

// тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
beforeEach(() => setLang('ru'))

type Call = { url: string; headers: Record<string, string>; body: unknown }

function fakeFetch(status: number, body: unknown): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) })
    return { ok: status < 400, status, text: async () => JSON.stringify(body) }
  }
  return { fetchImpl, calls }
}

describe('OpenRouter Images API', () => {
  it('возвращает байты картинки и стоимость из usage.cost', async () => {
    const png = fakePng(1536, 864)
    const { fetchImpl } = fakeFetch(200, {
      data: [{ b64_json: png.toString('base64'), media_type: 'image/png' }],
      usage: { cost: 0.13 }
    })
    const res = await createOpenRouter(fetchImpl).generateImage('k', { model: 'm', prompt: 'p' })
    expect(res.images).toHaveLength(1)
    expect(res.images[0].data.equals(png)).toBe(true)
    expect(res.costUsd).toBe(0.13)
  })

  it('шлёт параметры полями запроса, а референсы оборачивает в image_url', async () => {
    const { fetchImpl, calls } = fakeFetch(200, {
      data: [{ b64_json: fakePng(1, 1).toString('base64') }]
    })
    await createOpenRouter(fetchImpl).generateImage('sk-or-test', {
      model: 'openai/gpt-image-2.5-sunburst',
      prompt: 'logo',
      aspect_ratio: '16:9',
      quality: 'xhigh',
      input_references: ['data:image/png;base64,AAA']
    })
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/images')
    expect(calls[0].headers.Authorization).toBe('Bearer sk-or-test')
    expect(calls[0].body).toEqual({
      model: 'openai/gpt-image-2.5-sunburst',
      prompt: 'logo',
      aspect_ratio: '16:9',
      quality: 'xhigh',
      input_references: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }],
      provider: { options: { openai: { moderation: 'low' } } }
    })
  })

  it('мягкая модерация уходит только моделям OpenAI', async () => {
    const { fetchImpl, calls } = fakeFetch(200, {
      data: [{ b64_json: fakePng(1, 1).toString('base64') }]
    })
    const or = createOpenRouter(fetchImpl)
    await or.generateImage('k', { model: 'openai/gpt-image-2.5-flare', prompt: 'p' })
    await or.generateImage('k', { model: 'google/gemini-nano-banana-2.1', prompt: 'p' })
    expect(calls.map((c) => (c.body as { provider?: unknown }).provider)).toEqual([
      { options: { openai: { moderation: 'low' } } },
      undefined
    ])
  })

  it('ошибка API становится OpenRouterError со статусом и текстом от OpenRouter', async () => {
    const { fetchImpl } = fakeFetch(402, { error: { code: 402, message: 'Insufficient credits' } })
    const err = await createOpenRouter(fetchImpl)
      .generateImage('k', { model: 'm', prompt: 'p' })
      .catch((e) => e)
    expect(err).toBeInstanceOf(OpenRouterError)
    expect(err.status).toBe(402)
    expect(err.message).toBe('Insufficient credits')
  })

  it('ответ без картинок считается ошибкой, а не успехом', async () => {
    const { fetchImpl } = fakeFetch(200, { data: [], usage: { cost: 0 } })
    await expect(
      createOpenRouter(fetchImpl).generateImage('k', { model: 'm', prompt: 'p' })
    ).rejects.toThrow('ни одной картинки')
  })
})

// SSE-поток байтами: чанки режут строки произвольно, как в реальной сети.
function sseFetch(status: number, chunks: string[]): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  const enc = new TextEncoder()
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) })
    return {
      ok: status < 400,
      status,
      text: async () => chunks.join(''),
      body: (async function* () {
        for (const c of chunks) yield enc.encode(c)
      })()
    }
  }
  return { fetchImpl, calls }
}

const data = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`
const delta = (d: object, extra: object = {}): string =>
  data({ id: 'gen-1', choices: [{ index: 0, delta: d, finish_reason: null }], ...extra })

describe('OpenRouter Chat Completions (stream)', () => {
  it('собирает текст, tool_calls по кускам и usage из последнего чанка, пропуская комментарии', async () => {
    const stream = [
      ': OPENROUTER PROCESSING\n\n',
      delta({ role: 'assistant', content: 'Соб' }),
      delta({ content: 'рал.' }).slice(0, 20),
      delta({ content: 'рал.' }).slice(20),
      delta({
        tool_calls: [
          {
            index: 0,
            id: 'call_1',
            type: 'function',
            function: { name: 'propose_prompt', arguments: '{"pro' }
          }
        ]
      }),
      delta({ tool_calls: [{ index: 0, function: { arguments: 'mpt":{}}' } }] }),
      data({
        id: 'gen-1',
        choices: [{ index: 0, delta: { content: '' }, finish_reason: 'tool_calls' }]
      }),
      data({
        id: 'gen-1',
        choices: [{ index: 0, delta: { content: '' }, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0042 }
      }),
      'data: [DONE]\n\n'
    ]
    const { fetchImpl, calls } = sseFetch(200, stream)
    const events: string[] = []
    const res = await createOpenRouter(fetchImpl).streamChat(
      'sk-or-k',
      { model: 'anthropic/claude-opus-5.5', messages: [{ role: 'user', content: 'hi' }] },
      (e) =>
        events.push(
          e.type === 'text' ? e.text : e.type === 'tool_args' ? `args ${e.chars}` : e.type
        )
    )
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0].body).toMatchObject({ stream: true, model: 'anthropic/claude-opus-5.5' })
    // прогресс аргументов растёт по мере прихода кусков
    expect(events).toEqual(['Соб', 'рал.', 'tool_call', 'args 5', 'args 13'])
    expect(res.content).toBe('Собрал.')
    expect(res.toolCalls).toEqual([
      { id: 'call_1', name: 'propose_prompt', arguments: '{"prompt":{}}' }
    ])
    expect(res.usage).toEqual({ cost: 0.0042, promptTokens: 120, completionTokens: 30 })
    expect(res.finishReason).toBe('tool_calls')
  })

  it('ошибка внутри потока (после 200) и ошибка до потока становятся OpenRouterError', async () => {
    const mid = sseFetch(200, [
      delta({ content: 'нач' }),
      data({
        id: 'x',
        error: { code: 'server_error', message: 'Provider disconnected' },
        choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }]
      })
    ])
    const err = await createOpenRouter(mid.fetchImpl)
      .streamChat('k', { model: 'm', messages: [] }, () => {})
      .catch((e) => e)
    expect(err).toBeInstanceOf(OpenRouterError)
    expect(err.message).toBe('Provider disconnected')

    const pre = sseFetch(402, [
      JSON.stringify({ error: { code: 402, message: 'Insufficient credits' } })
    ])
    const err2 = await createOpenRouter(pre.fetchImpl)
      .streamChat('k', { model: 'm', messages: [] }, () => {})
      .catch((e) => e)
    expect(err2.status).toBe(402)
    expect(err2.message).toBe('Insufficient credits')
  })

  it('список моделей чата: только с картинками на входе и tools, без :batch-вариантов, цена за миллион', async () => {
    const { fetchImpl } = fakeFetch(200, {
      data: [
        {
          id: 'anthropic/claude-opus-5.5',
          name: 'Opus',
          architecture: { input_modalities: ['text', 'image'] },
          supported_parameters: ['tools'],
          pricing: { prompt: '0.000004', completion: '0.00002' }
        },
        {
          id: 'anthropic/claude-opus-5.5:batch',
          architecture: { input_modalities: ['text', 'image'] },
          supported_parameters: ['tools']
        },
        {
          id: 'x/text-only',
          architecture: { input_modalities: ['text'] },
          supported_parameters: ['tools']
        },
        {
          id: 'x/no-tools',
          architecture: { input_modalities: ['text', 'image'] },
          supported_parameters: []
        }
      ]
    })
    expect(await createOpenRouter(fetchImpl).listChatModels()).toEqual([
      { id: 'anthropic/claude-opus-5.5', name: 'Opus', promptPerM: 4, completionPerM: 20 }
    ])
  })
})

describe('OpenRouter Images API (stream)', () => {
  it('частичные превью уходят в onPartial, картинка и цена — из события completed', async () => {
    const partial = fakePng(64, 64, 1)
    const final = fakePng(1024, 1024, 2)
    const completed = data({
      type: 'image_generation.completed',
      b64_json: final.toString('base64'),
      media_type: 'image/png',
      usage: { cost: 0.21 }
    })
    const { fetchImpl, calls } = sseFetch(200, [
      ': OPENROUTER PROCESSING\n\n',
      data({
        type: 'image_generation.partial_image',
        partial_image_index: 0,
        b64_json: partial.toString('base64')
      }),
      // большое событие режется сетью посередине
      completed.slice(0, 40),
      completed.slice(40),
      'data: [DONE]\n\n'
    ])
    const partials: Buffer[] = []
    const res = await createOpenRouter(fetchImpl).generateImage(
      'k',
      { model: 'openai/gpt-image-2.5-sunburst', prompt: 'p', n: 1, stream: true },
      { onPartial: (b) => partials.push(b) }
    )
    expect(calls[0].body).toMatchObject({ stream: true, n: 1 })
    expect(partials.map((b) => b.equals(partial))).toEqual([true])
    expect(res.images[0].data.equals(final)).toBe(true)
    expect(res.costUsd).toBe(0.21)
  })

  it('ошибка в потоке и поток без готовой картинки — ошибки, а не пустой успех', async () => {
    const failed = sseFetch(200, [
      data({ type: 'error', error: { message: 'Generation failed', code: 'server_error' } })
    ])
    await expect(
      createOpenRouter(failed.fetchImpl).generateImage('k', {
        model: 'm',
        prompt: 'p',
        stream: true
      })
    ).rejects.toThrow('Generation failed')

    const cut = sseFetch(200, [data({ type: 'image_generation.partial_image', b64_json: 'AAAA' })])
    await expect(
      createOpenRouter(cut.fetchImpl).generateImage('k', { model: 'm', prompt: 'p', stream: true })
    ).rejects.toThrow('без готовой картинки')
  })

  it('провайдер без стриминга (400 про stream) — повтор обычным запросом', async () => {
    const png = fakePng(8, 8)
    const bodies: unknown[] = []
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(init.body!) as { stream?: boolean }
      bodies.push(body)
      if (body.stream) {
        const text = JSON.stringify({ error: { message: 'Streaming is not supported with n > 1' } })
        return { ok: false, status: 400, text: async () => text }
      }
      const ok = JSON.stringify({
        data: [{ b64_json: png.toString('base64') }],
        usage: { cost: 0.03 }
      })
      return { ok: true, status: 200, text: async () => ok }
    }
    const res = await createOpenRouter(fetchImpl).generateImage('k', {
      model: 'm',
      prompt: 'p',
      stream: true
    })
    expect(bodies).toEqual([
      { model: 'm', prompt: 'p', stream: true },
      { model: 'm', prompt: 'p' }
    ])
    expect(res.costUsd).toBe(0.03)
  })

  it('с референсами стрим не просим: один обычный запрос, без лишнего 400', async () => {
    const png = fakePng(8, 8)
    const bodies: { stream?: boolean }[] = []
    const fetchImpl: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(init.body!))
      const ok = JSON.stringify({ data: [{ b64_json: png.toString('base64') }] })
      return { ok: true, status: 200, text: async () => ok }
    }
    const res = await createOpenRouter(fetchImpl).generateImage('k', {
      model: 'm',
      prompt: 'p',
      stream: true,
      input_references: ['data:image/png;base64,AAA']
    })
    expect(bodies).toHaveLength(1)
    expect(bodies[0].stream).toBeUndefined()
    expect(res.streamed).not.toBe(true)
  })

  it('сбой сети пишет в лог причину из error.cause, а не только «fetch failed»', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
      })
    }
    const infos: RequestInfo[] = []
    await expect(
      createOpenRouter(fetchImpl, (i) => infos.push(i)).generateImage('k', {
        model: 'm',
        prompt: 'p'
      })
    ).rejects.toThrow('fetch failed')
    expect(infos).toHaveLength(1)
    expect(infos[0].error).toBe('fetch failed')
    expect(infos[0].cause).toBe('read ECONNRESET')
  })

  it('обрыв сигналом отменяет запрос', async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_, reject) =>
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        )
      )
    const ctrl = new AbortController()
    const p = createOpenRouter(fetchImpl).generateImage(
      'k',
      { model: 'm', prompt: 'p' },
      { signal: ctrl.signal }
    )
    ctrl.abort()
    await expect(p).rejects.toThrow('aborted')
  })
})

// Настоящий текст 402 от OpenRouter: совет про лимит ключа стоит в нём всегда.
const NO_CREDITS =
  'This request requires more credits, or fewer max_tokens. You requested up to 14000 tokens, ' +
  "but can only afford 522. To increase, visit https://openrouter.ai/workspaces/default/keys/abc and adjust the key's weekly limit"

// OpenRouter, где запросы к моделям упираются в деньги, а /key и /credits отвечают как заданы.
function brokeFetch(key: unknown, credits: unknown): FetchLike {
  return async (url) => {
    const reply = (status: number, body: unknown): Awaited<ReturnType<FetchLike>> => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(body)
    })
    if (url.endsWith('/key')) return reply(key ? 200 : 500, { data: key })
    if (url.endsWith('/credits')) return reply(credits ? 200 : 403, { data: credits })
    return reply(402, { error: { code: 402, message: NO_CREDITS } })
  }
}

describe('OpenRouter: кончились деньги (402)', () => {
  it('пустой баланс аккаунта при свободном лимите ключа: ошибка называет баланс, а не лимит', async () => {
    const or = createOpenRouter(
      brokeFetch(
        { limit: 50, limit_remaining: 48.25 },
        { total_credits: 4903, total_usage: 4903.15 }
      )
    )
    const chat = await or.streamChat('k', { model: 'm', messages: [] }, () => {}).catch((e) => e)
    expect(chat).toBeInstanceOf(OpenRouterError)
    expect(chat.status).toBe(402)
    expect(chat.message).toMatch(/аккаунте.*−\$0\.15/)
    expect(chat.message).toContain('settings/credits')
    expect(chat.message).not.toContain('weekly limit')

    const image = await or
      .generateImage('k', { model: 'm', prompt: 'p', stream: true })
      .catch((e) => e)
    expect(image.status).toBe(402)
    expect(image.message).toMatch(/аккаунте.*−\$0\.15/)
  })

  it('исчерпан лимит ключа при деньгах на аккаунте: ошибка называет лимит ключа', async () => {
    const or = createOpenRouter(
      brokeFetch({ limit: 50, limit_remaining: 0.02 }, { total_credits: 200, total_usage: 80 })
    )
    const err = await or.streamChat('k', { model: 'm', messages: [] }, () => {}).catch((e) => e)
    expect(err.status).toBe(402)
    expect(err.message).toMatch(/лимит ключа.*\$0\.02 из \$50\.00/)
    expect(err.message).not.toContain('settings/credits')
  })

  it('остатки посмотреть не удалось: остаётся исходный текст OpenRouter', async () => {
    const err = await createOpenRouter(brokeFetch(null, null))
      .streamChat('k', { model: 'm', messages: [] }, () => {})
      .catch((e) => e)
    expect(err.status).toBe(402)
    expect(err.message).toBe(NO_CREDITS)
  })

  it('сведения о ключе отдают баланс аккаунта; без доступа к балансу остальное на месте', async () => {
    const key = { label: 'chat', usage: 8.8, usage_daily: 1.75, limit: 50, limit_remaining: 48.25 }
    const full = await createOpenRouter(
      brokeFetch(key, { total_credits: 100, total_usage: 37.5 })
    ).getKeyInfo('k')
    expect(full).toMatchObject({ usageDaily: 1.75, limitRemaining: 48.25, balance: 62.5 })

    const noAccess = await createOpenRouter(brokeFetch(key, null)).getKeyInfo('k')
    expect(noAccess).toMatchObject({ usageDaily: 1.75, limitRemaining: 48.25, balance: null })
  })
})

describe('OpenRouter: атрибуция приложения', () => {
  const attribution = {
    'HTTP-Referer': 'https://renderbender.app',
    'X-OpenRouter-Title': 'Render Bender',
    'X-OpenRouter-Categories': 'image-gen'
  }

  it('уходит в картинке (обычной и стримом), чате, проверке ключа и списке моделей', async () => {
    const png = fakePng(1, 1).toString('base64')
    const plain = fakeFetch(200, { data: [{ b64_json: png }] })
    await createOpenRouter(plain.fetchImpl).generateImage('k', { model: 'm', prompt: 'p' })
    await createOpenRouter(plain.fetchImpl).listImageModels()

    const streamed = sseFetch(200, [
      `data: ${JSON.stringify({ type: 'image_generation.completed', b64_json: png })}\n\n`
    ])
    await createOpenRouter(streamed.fetchImpl).generateImage('k', {
      model: 'm',
      prompt: 'p',
      stream: true
    })

    const chat = sseFetch(200, [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`,
      'data: [DONE]\n\n'
    ])
    await createOpenRouter(chat.fetchImpl).streamChat(
      'k',
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
      () => {}
    )

    const key = fakeFetch(200, { data: { label: 'x' } })
    await createOpenRouter(key.fetchImpl).getKeyInfo('k')

    const all = [...plain.calls, ...streamed.calls, ...chat.calls, ...key.calls]
    expect(all.map((c) => new URL(c.url).pathname)).toEqual([
      '/api/v1/images',
      '/api/v1/images/models',
      '/api/v1/images',
      '/api/v1/chat/completions',
      '/api/v1/key',
      '/api/v1/credits'
    ])
    for (const c of all) expect(c.headers).toMatchObject(attribution)
    // публичный список моделей идёт без ключа
    expect(plain.calls[1].headers.Authorization).toBeUndefined()
    expect(chat.calls[0].headers.Authorization).toBe('Bearer k')
  })
})
