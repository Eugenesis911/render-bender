import { describe, expect, it } from 'vitest'
import {
  BUILTIN_PURPOSES,
  cleanZones,
  cropRect,
  fitsImage,
  overlayOnImage,
  type Purpose
} from './purposes'

const p = (id: string): Purpose => ({
  ...BUILTIN_PURPOSES.find((x) => x.id === id)!,
  builtin: true
})

describe('кадр площадки на картинке', () => {
  it('кадр сдвигается только вдоль свободной оси и не выходит за картинку', () => {
    // 16:9 → обложка страницы FB 1640×624: режем сверху и снизу
    expect(cropRect(1536, 864, 1640, 624)).toEqual({ x: 0, y: 140, w: 1536, h: 584 })
    expect(cropRect(1536, 864, 1640, 624, 1)).toEqual({ x: 0, y: 280, w: 1536, h: 584 })
    expect(cropRect(1536, 864, 1640, 624, 7)).toEqual(cropRect(1536, 864, 1640, 624, 1))
    // те же пропорции — кадр целиком
    expect(cropRect(1080, 1920, 1080, 1920)).toEqual({ x: 0, y: 0, w: 1080, h: 1920 })
  })

  it('площадка подходит, если кроп умеренный: 1:1 → 4:5 да, 9:16 → 4:5 нет', () => {
    expect(fitsImage(p('ig-45'), 1024, 1024)).toBe(true)
    expect(fitsImage(p('ig-45'), 1088, 1920)).toBe(false)
    expect(fitsImage(p('goal-b2b'), 1024, 1024)).toBe(false)
  })

  it('оверлей: зоны площадки пересчитаны в проценты картинки с учётом кропа', () => {
    // 9:16 → 4:5 по центру: кадр 4:5 занимает середину по высоте
    const o = overlayOnImage(p('meta-916'), 1080, 1920)!
    expect(o.crop).toEqual({ x: 0, y: 0, w: 100, h: 100 })
    expect(o.zones[0]).toMatchObject({ x: 0, y: 0, w: 100, h: 14 })

    const yt = overlayOnImage(p('yt-thumb'), 1000, 1000)!
    expect(yt.crop.y).toBeCloseTo(21.9, 1)
    expect(yt.crop.h).toBeCloseTo(56.3, 1)
    // таймкод: правый нижний угол кадра 16:9, а не квадрата
    expect(yt.zones[0].y).toBeCloseTo(21.9 + 0.824 * 56.3, 0)
  })
})

describe('зоны из редактора', () => {
  it('приводит к числам 0–100, обрезает по краю, пустые выбрасывает', () => {
    expect(
      cleanZones([
        { x: '10', y: 90, w: 50, h: 30, note: ' низ ' },
        { x: 0, y: 0, w: 0, h: 10 },
        'мусор',
        { x: -5, y: 0, w: 200, h: 5 }
      ])
    ).toEqual([
      { x: 10, y: 90, w: 50, h: 10, note: 'низ' },
      { x: 0, y: 0, w: 100, h: 5, note: '' }
    ])
    // зона у правого края без плавающего мусора
    expect(cleanZones([{ x: 88.9, y: 0, w: 11.1, h: 100 }])[0].w).toBe(11.1)
    expect(cleanZones(null)).toEqual([])
  })
})
