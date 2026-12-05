import { compositionHint } from '../shared/purposes'
import { startContext } from './bank'
import { contextPrompt } from './contextSets'
import type { Db } from './db'
import { boardLessonsPrompt } from './lessons'
import { boardDefaults, localizePurpose } from './purposes'
import { boardRuleSections } from './rules'

// Что доска добавляет к системному промпту чата: назначение (цели, площадки с зонами в координатах
// холста), правила и уроки уровня и запись банка, от которой доска начата.
export function boardContext(db: Db, boardId: string, imageModel: string | null): string[] {
  // названия встроенных площадок и подписи зон — на языке интерфейса: модель называет их пользователю
  const purposes = boardDefaults(db, boardId).map(localizePurpose)
  const goals = purposes.filter((p) => p.axis === 'goal').map((p) => p.label)
  const placements = purposes
    .filter((p) => p.axis === 'placement')
    .map((p) => compositionHint(p) ?? `${p.label} (размер не задан)`)
  const sections: string[] = []
  if (goals.length || placements.length)
    sections.push(
      [
        'Назначение доски:',
        goals.length ? `- цели: ${goals.join(', ')}` : '',
        ...placements.map((p) => `- ${p}`),
        placements.length
          ? 'Кадр (aspect_ratio в params) бери из «холст» нужной площадки. Опасные зоны и полосы под кроп описывай в composition тем, что там находится (фон, продолжение сцены), а не «keep clear»: текст, лого и лица туда не ставь. Площадки с разным холстом — отдельные версии.'
          : ''
      ]
        .filter(Boolean)
        .join('\n')
    )
  const ctx = contextPrompt(db, boardId)
  if (ctx.section) sections.push(ctx.section)
  sections.push(...boardRuleSections(db, boardId))
  const lessons = boardLessonsPrompt(db, boardId, imageModel)
  if (lessons) sections.push(lessons)
  const start = startContext(db, boardId)
  if (start) sections.push(start)
  return sections
}
