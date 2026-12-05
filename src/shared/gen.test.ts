import { describe, expect, it } from 'vitest'
import { composePrompt, fitParams, normalizePrompt } from './gen'
import type { GenParams, ImageModel } from './types'

// Параметры моделей — как в /api/v1/images/models.
const sunburst: ImageModel = {
  id: 'openai/gpt-image-2.5-sunburst',
  name: 'Sunburst',
  streaming: true,
  params: {
    aspect_ratio: {
      type: 'enum',
      values: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', 'auto']
    },
    quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] },
    background: { type: 'enum', values: ['auto', 'transparent', 'opaque'] }
  }
}
const nanoBanana: ImageModel = {
  id: 'google/gemini-nano-banana-2.1',
  name: 'Nano Banana 2.1',
  streaming: false,
  params: {
    resolution: { type: 'enum', values: ['1K', '2K', '4K'] },
    aspect_ratio: {
      type: 'enum',
      values: [
        '1:1',
        '1:4',
        '2:3',
        '3:2',
        '3:4',
        '4:1',
        '4:3',
        '4:5',
        '5:4',
        '9:16',
        '16:9',
        '21:9'
      ]
    }
  }
}

describe('параметры под модель', () => {
  it('Nano Banana → Sunburst: 4:5 становится ближайшим 3:4, появляется quality, resolution уходит', () => {
    const p: GenParams = {
      model: nanoBanana.id,
      aspectRatio: '4:5',
      quality: null,
      resolution: '4K',
      background: null
    }
    expect(fitParams(sunburst, p)).toEqual({
      model: sunburst.id,
      aspectRatio: '3:4',
      quality: 'medium',
      resolution: null,
      background: null
    })
  })

  it('Sunburst → Nano Banana: кадр остаётся, quality и прозрачный фон сбрасываются, resolution 2K', () => {
    const p: GenParams = {
      model: sunburst.id,
      aspectRatio: '9:16',
      quality: 'xhigh',
      resolution: null,
      background: 'transparent'
    }
    expect(fitParams(nanoBanana, p)).toEqual({
      model: nanoBanana.id,
      aspectRatio: '9:16',
      quality: null,
      resolution: '2K',
      background: null
    })
    // поддерживаемое не трогаем
    expect(fitParams(sunburst, p)).toEqual(p)
  })

  it('4:1 у модели без него → самый вытянутый 21:9', () => {
    const p: GenParams = {
      model: 'x',
      aspectRatio: '4:1',
      quality: null,
      resolution: null,
      background: null
    }
    expect(fitParams(sunburst, p).aspectRatio).toBe('21:9')
  })
})

describe('текст для модели', () => {
  it('роли референсов в JSON-промпт ключом reference_images, по номеру картинки', () => {
    const out = composePrompt('{"task":"logo"}', [
      { assetId: 'a', role: '' },
      { assetId: 'b', role: 'главный источник' }
    ])
    expect(JSON.parse(out)).toEqual({
      task: 'logo',
      reference_images: { 'image 2': 'главный источник' }
    })
  })

  it('в текстовый промпт роли дописываются списком; без ролей и при своём reference_images — без изменений', () => {
    expect(composePrompt('a red truck', [{ assetId: 'a', role: 'очки' }])).toBe(
      'a red truck\n\nReference images, in order:\n- image 1: очки'
    )
    expect(composePrompt('a red truck', [{ assetId: 'a', role: ' ' }])).toBe('a red truck')
    const own = '{"reference_images":{"image 1":"pose only"}}'
    expect(composePrompt(own, [{ assetId: 'a', role: 'очки' }])).toBe(own)
  })

  it('JSON приводится к виду с отступом 2, текст только обрезается', () => {
    expect(normalizePrompt(' {"a":1,"b":{"c":2}} ')).toBe(
      '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}'
    )
    expect(normalizePrompt('  logo, flat  \n')).toBe('logo, flat')
    expect(normalizePrompt('[1,2]')).toBe('[1,2]')
  })
})
