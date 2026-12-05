import { describe, expect, it } from 'vitest'
import { benchFileName, folderName, genFileName, safeFileName, slug } from './naming'

describe('имена файлов', () => {
  it('slug транслитерирует кириллицу и убирает мусор', () => {
    expect(slug('Acme Freight Co')).toBe('acme-freight-co')
    expect(slug('Логотип-ромб для кабины!')).toBe('logotip-romb-dlya-kabiny')
    expect(slug('  Щука / Ёж  ')).toBe('schuka-ezh')
  })

  it('имя генерации бенчмарка: дата, модель с уровнем, кадр, номер', () => {
    const batch = { aspectRatio: '1:1', createdAt: new Date(2026, 9, 29, 14, 3).getTime() }
    expect(
      benchFileName(
        { model: 'openai/gpt-image-2.5-sunburst', quality: 'xhigh', resolution: null },
        batch,
        2
      )
    ).toBe('bench_20261029-1403_sunburst-xhigh_1x1_02.png')
    expect(
      benchFileName(
        { model: 'google/gemini-nano-banana-2.1', quality: null, resolution: '2K' },
        { ...batch, aspectRatio: '9:16' },
        11,
        'jpg'
      )
    ).toBe('bench_20261029-1403_nano-banana-2.1-2k_9x16_11.jpg')
  })

  it('имя генерации доски: проект, доска, версия, модель с уровнем, кадр, номер', () => {
    const g = {
      projectName: 'Acme Freight Co',
      boardName: 'Логотип-ромб',
      versionNumber: 3,
      model: 'openai/gpt-image-2.5-sunburst',
      quality: 'xhigh',
      resolution: null,
      aspectRatio: '1:1',
      seq: 2
    }
    expect(genFileName(g)).toBe('acme-freight-co_logotip-romb_v3_sunburst-xhigh_1x1_02.png')
    expect(
      genFileName(
        {
          ...g,
          model: 'google/gemini-nano-banana-2.1',
          quality: null,
          resolution: '2K',
          aspectRatio: '9:16'
        },
        'jpg'
      )
    ).toBe('acme-freight-co_logotip-romb_v3_nano-banana-2.1-2k_9x16_02.jpg')
  })

  it('folderName: читаемое имя папки, без запрещённого в Windows и без выхода из папки', () => {
    expect(folderName('Reels под найм: авито')).toBe('Reels под найм авито')
    expect(folderName('  a/b\\c  ')).toBe('a b c')
    expect(folderName('..\\..\\evil')).toBe('evil')
    expect(folderName('Подборка...')).toBe('Подборка')
    expect(folderName('con')).toBe('con_')
    expect(folderName('???')).toBe('')
  })

  it('safeFileName не даёт выйти из папки и выкидывает запрещённые символы', () => {
    expect(safeFileName('..\\..\\Windows\\evil.png')).toBe('evil.png')
    expect(safeFileName('../a:b*c?.png')).toBe('abc.png')
    expect(safeFileName('...')).toBe('image.png')
  })
})
