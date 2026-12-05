import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb, type Db } from './db'
import { setLang } from './i18n'
import {
  addNote,
  createBoard,
  createProject,
  deleteBoard,
  deleteProject,
  listNotes,
  listTree,
  notesMarkdown,
  renameBoard,
  setNoteDone
} from './workspace'

let dir: string
let db: Db

beforeEach(() => {
  // тексты ошибок и подписей сверяются по-русски: язык main задаётся явно (по умолчанию en)
  setLang('ru')
  dir = mkdtempSync(join(tmpdir(), 'rb-ws-'))
  db = openDb(join(dir, 'db.sqlite'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('проекты и доски', () => {
  it('дерево отдаёт проекты с их досками в порядке создания', () => {
    const a = createProject(db, '  Acme Freight Co ')
    const b = createProject(db, 'Steady Miles')
    const logo = createBoard(db, a.id, 'Логотип-ромб')
    createBoard(db, b.id, 'Знак для кабины')
    createBoard(db, a.id, 'Обложка FB')
    renameBoard(db, logo.id, 'Логотип v2')

    const tree = listTree(db)
    expect(tree.map((p) => p.name)).toEqual(['Acme Freight Co', 'Steady Miles'])
    expect(tree[0].boards.map((x) => x.name)).toEqual(['Логотип v2', 'Обложка FB'])
    expect(tree[1].boards.map((x) => x.name)).toEqual(['Знак для кабины'])
    expect(tree[0].color).not.toBe(tree[1].color)
  })

  it('пустое имя отклоняется и ничего не создаёт', () => {
    expect(() => createProject(db, '   ')).toThrow('пустым')
    expect(listTree(db)).toEqual([])
  })

  it('удаление доски поднимает её заметки в проект, удаление проекта — в «Общее»', () => {
    const p = createProject(db, 'ACME')
    const board = createBoard(db, p.id, 'Логотип')
    addNote(db, {
      kind: 'bug',
      text: 'зоны не скрываются',
      scope: { level: 'board', id: board.id }
    })
    addNote(db, { kind: 'idea', text: 'diff в карточке', scope: { level: 'project', id: p.id } })

    deleteBoard(db, board.id)
    expect(listTree(db)[0].boards).toEqual([])
    expect(listNotes(db).map((n) => [n.text, n.scopeLabel])).toEqual([
      ['diff в карточке', 'ACME'],
      ['зоны не скрываются', 'ACME']
    ])

    createBoard(db, p.id, 'Обложка')
    deleteProject(db, p.id)
    expect(listTree(db)).toEqual([])
    expect(listNotes(db).every((n) => n.scope.level === 'org' && n.scopeLabel === 'Общее')).toBe(
      true
    )
  })
})

describe('PM-заметки', () => {
  it('подпись уровня и markdown со статусами, баги первыми', () => {
    const p = createProject(db, 'ACME')
    const board = createBoard(db, p.id, 'Логотип')
    const bug = addNote(db, {
      kind: 'bug',
      text: 'оверлей зон',
      scope: { level: 'board', id: board.id }
    })
    addNote(db, { kind: 'idea', text: 'хоткей заметок', scope: { level: 'org', id: 'ignored' } })
    setNoteDone(db, bug.id, true)

    const notes = listNotes(db)
    expect(bug.scopeLabel).toBe('ACME / Логотип')
    expect(notes.find((n) => n.text === 'хоткей заметок')?.scope).toEqual({
      level: 'org',
      id: null
    })

    const md = notesMarkdown(notes)
    expect(md.indexOf('## Баги')).toBeLessThan(md.indexOf('## Идеи'))
    expect(md).toMatch(/- \[x\] .* · ACME \/ Логотип — оверлей зон/)
    expect(md).toMatch(/- \[ \] .* · Общее — хоткей заметок/)
  })

  it('пустая заметка не сохраняется', () => {
    expect(() =>
      addNote(db, { kind: 'idea', text: '  ', scope: { level: 'org', id: null } })
    ).toThrow()
    expect(listNotes(db)).toEqual([])
  })
})
