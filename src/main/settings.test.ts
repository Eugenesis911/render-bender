import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb } from './db'
import { readSettings, setSetting } from './settings'
import { createProject } from './workspace'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-settings-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const OPUS = 'anthropic/claude-opus-5.5'
const read = (db: ReturnType<typeof openDb>): ReturnType<typeof readSettings> =>
  readSettings(db, { exportDir: 'x', systemLang: 'en' })

describe('модели по умолчанию', () => {
  it('новая установка получает модели дешевле Opus 5.5', () => {
    const db = openDb(join(dir, 'new.sqlite'))
    const s = read(db)
    expect([s.chatModel, s.agentModel, s.metaModel]).not.toContain(OPUS)
    db.close()
  })

  it('обновление рабочей базы оставляет Opus 5.5 тем, кто его не выбирал явно', () => {
    const path = join(dir, 'old.sqlite')
    let db = openDb(path, 10)
    createProject(db, 'Клиент')
    db.close()

    db = openDb(path)
    expect(read(db)).toMatchObject({ chatModel: OPUS, agentModel: OPUS })
    db.close()
  })

  it('явный выбор пользователя миграция не перезаписывает', () => {
    const path = join(dir, 'chosen.sqlite')
    let db = openDb(path, 10)
    createProject(db, 'Клиент')
    setSetting(db, 'agent_model', 'google/gemini-3.5-flash')
    db.close()

    db = openDb(path)
    expect(read(db)).toMatchObject({ agentModel: 'google/gemini-3.5-flash', chatModel: OPUS })
    db.close()
  })

  it('пустая старая база (поставили, но не работали) — как новая', () => {
    const path = join(dir, 'empty.sqlite')
    openDb(path, 10).close()
    const db = openDb(path)
    expect(read(db).agentModel).not.toBe(OPUS)
    db.close()
  })
})

describe('язык интерфейса', () => {
  it('новая установка берёт язык системы', () => {
    const db = openDb(join(dir, 'new.sqlite'))
    expect(read(db).lang).toBeNull()
    db.close()
  })

  it('тем, кто работал до 0.4.0, остаётся русский даже на английской системе', () => {
    const path = join(dir, 'old.sqlite')
    let db = openDb(path, 11)
    createProject(db, 'Клиент')
    db.close()

    db = openDb(path)
    expect(read(db)).toMatchObject({ lang: 'ru', systemLang: 'en' })
    db.close()
  })

  it('пустая старая база получает язык системы', () => {
    const path = join(dir, 'empty.sqlite')
    openDb(path, 11).close()
    const db = openDb(path)
    expect(read(db).lang).toBeNull()
    db.close()
  })
})
