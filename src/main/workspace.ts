import { randomUUID } from 'node:crypto'
import type { Board, NoteKind, PmNote, Project, Scope } from '../shared/types'
import type { Db } from './db'
import { t } from './i18n'

// Приглушённые цвета проектов под ночную тему; выдаются по кругу.
const PROJECT_COLORS = ['#c7843a', '#6f9a5c', '#5b8bb5', '#a8678f', '#b5a05b', '#5ba8a0', '#c76a4e']

function cleanName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error(t('app.workspace.nameEmpty'))
  if (n.length > 80) throw new Error(t('app.workspace.nameTooLong'))
  return n
}

function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const res = fn()
    db.exec('COMMIT')
    return res
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

type BoardRow = {
  id: string
  project_id: string
  name: string
  created_at: number
  default_purposes: string
  start_bank_id: string | null
}
type ProjectRow = { id: string; name: string; color: string; created_at: number }

const toBoard = (r: BoardRow): Board => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  createdAt: r.created_at,
  defaultPurposeIds: JSON.parse(r.default_purposes) as string[],
  startBankId: r.start_bank_id
})

export function listTree(db: Db): Project[] {
  const projects = db
    .prepare('SELECT * FROM projects ORDER BY created_at, rowid')
    .all() as ProjectRow[]
  const boards = (
    db.prepare('SELECT * FROM boards ORDER BY created_at, rowid').all() as BoardRow[]
  ).map(toBoard)
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    createdAt: p.created_at,
    boards: boards.filter((b) => b.projectId === p.id)
  }))
}

export function createProject(db: Db, name: string): Project {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }
  const project = {
    id: randomUUID(),
    name: cleanName(name),
    color: PROJECT_COLORS[n % PROJECT_COLORS.length],
    createdAt: Date.now()
  }
  db.prepare('INSERT INTO projects (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
    project.id,
    project.name,
    project.color,
    project.createdAt
  )
  return { ...project, boards: [] }
}

export function renameProject(db: Db, id: string, name: string): void {
  db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(cleanName(name), id)
}

// Заметки, уроки, правила и банки ассетов не теряются: уровни проекта и его досок поднимаются в «Общее».
// Записи банка поднимаются сами: ссылки на проект и доску у них ON DELETE SET NULL.
export function deleteProject(db: Db, id: string): void {
  tx(db, () => {
    db.prepare(
      `UPDATE pm_notes SET scope_level = 'org', scope_id = NULL
       WHERE (scope_level = 'project' AND scope_id = ?)
          OR (scope_level = 'board' AND scope_id IN (SELECT id FROM boards WHERE project_id = ?))`
    ).run(id, id)
    liftLessons(db, 'org', '', [
      ['project', [id]],
      ['board', boardIds(db, id)]
    ])
    db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  })
}

const boardIds = (db: Db, projectId: string): string[] =>
  (db.prepare('SELECT id FROM boards WHERE project_id = ?').all(projectId) as { id: string }[]).map(
    (b) => b.id
  )

// Уроки, правила и банки ассетов удаляемых уровней переезжают на уровень выше.
// То, что там уже есть, не дублируется.
function liftLessons(
  db: Db,
  toLevel: 'org' | 'project',
  toId: string,
  from: [level: 'project' | 'board', ids: string[]][]
): void {
  for (const [level, ids] of from)
    for (const scopeId of ids) {
      db.prepare(
        `INSERT OR IGNORE INTO lesson_scopes (lesson_id, scope_level, scope_id)
         SELECT lesson_id, ?, ? FROM lesson_scopes WHERE scope_level = ? AND scope_id = ?`
      ).run(toLevel, toId, level, scopeId)
      db.prepare('DELETE FROM lesson_scopes WHERE scope_level = ? AND scope_id = ?').run(
        level,
        scopeId
      )
      for (const table of ['pinned_assets', 'reference_assets', 'rules']) {
        db.prepare(
          `UPDATE OR IGNORE ${table} SET scope_level = ?, scope_id = ?
           WHERE scope_level = ? AND scope_id = ?`
        ).run(toLevel, toId, level, scopeId)
        db.prepare(`DELETE FROM ${table} WHERE scope_level = ? AND scope_id = ?`).run(
          level,
          scopeId
        )
      }
    }
}

export function createBoard(db: Db, projectId: string, name: string): Board {
  const board: Board = {
    id: randomUUID(),
    projectId,
    name: cleanName(name),
    createdAt: Date.now(),
    defaultPurposeIds: [],
    startBankId: null
  }
  db.prepare('INSERT INTO boards (id, project_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    board.id,
    projectId,
    board.name,
    board.createdAt
  )
  return board
}

export function renameBoard(db: Db, id: string, name: string): void {
  db.prepare('UPDATE boards SET name = ? WHERE id = ?').run(cleanName(name), id)
}

// Заметки, уроки, правила и банки ассетов доски поднимаются в её проект.
export function deleteBoard(db: Db, id: string): void {
  tx(db, () => {
    db.prepare(
      `UPDATE pm_notes SET scope_level = 'project',
         scope_id = (SELECT project_id FROM boards WHERE id = ?)
       WHERE scope_level = 'board' AND scope_id = ?`
    ).run(id, id)
    const board = db.prepare('SELECT project_id FROM boards WHERE id = ?').get(id) as
      { project_id: string } | undefined
    if (board) liftLessons(db, 'project', board.project_id, [['board', [id]]])
    db.prepare('DELETE FROM boards WHERE id = ?').run(id)
  })
}

// ---- PM-заметки ----

type NoteRow = {
  id: number
  kind: NoteKind
  text: string
  scope_level: Scope['level']
  scope_id: string | null
  created_at: number
  done_at: number | null
  project_name: string | null
  board_name: string | null
}

const NOTE_SELECT = `
  SELECT n.*,
    COALESCE(p.name, bp.name) AS project_name,
    b.name AS board_name
  FROM pm_notes n
  LEFT JOIN projects p ON n.scope_level = 'project' AND p.id = n.scope_id
  LEFT JOIN boards b ON n.scope_level = 'board' AND b.id = n.scope_id
  LEFT JOIN projects bp ON bp.id = b.project_id`

const toNote = (r: NoteRow): PmNote => ({
  id: r.id,
  kind: r.kind,
  text: r.text,
  scope: { level: r.scope_level, id: r.scope_id },
  scopeLabel:
    r.scope_level === 'org'
      ? t('app.scope.org')
      : r.scope_level === 'project'
        ? (r.project_name ?? '?')
        : `${r.project_name ?? '?'} / ${r.board_name ?? '?'}`,
  createdAt: r.created_at,
  doneAt: r.done_at
})

export function listNotes(db: Db): PmNote[] {
  return (
    db.prepare(`${NOTE_SELECT} ORDER BY n.created_at DESC, n.id DESC`).all() as NoteRow[]
  ).map(toNote)
}

export function addNote(db: Db, input: { kind: NoteKind; text: string; scope: Scope }): PmNote {
  const text = input.text.trim()
  if (!text) throw new Error(t('app.workspace.noteEmpty'))
  const scopeId = input.scope.level === 'org' ? null : input.scope.id
  const { lastInsertRowid } = db
    .prepare(
      'INSERT INTO pm_notes (kind, text, scope_level, scope_id, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(input.kind, text, input.scope.level, scopeId, Date.now())
  return toNote(db.prepare(`${NOTE_SELECT} WHERE n.id = ?`).get(lastInsertRowid) as NoteRow)
}

export function setNoteDone(db: Db, id: number, done: boolean): void {
  db.prepare('UPDATE pm_notes SET done_at = ? WHERE id = ?').run(done ? Date.now() : null, id)
}

export function deleteNote(db: Db, id: number): void {
  db.prepare('DELETE FROM pm_notes WHERE id = ?').run(id)
}

const fmt = (ms: number): string => {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// pm-notes.md рядом с базой: его удобно отдать в Claude Code как список задач.
export function notesMarkdown(notes: PmNote[], now = Date.now()): string {
  const lines = [
    t('app.workspace.notesTitle'),
    '',
    t('app.workspace.notesUpdated', { date: fmt(now) })
  ]
  for (const kind of ['bug', 'rule', 'idea'] as const) {
    const items = notes.filter((n) => n.kind === kind)
    if (!items.length) continue
    lines.push('', `## ${t(`app.workspace.kind.${kind}`)}`, '')
    for (const n of [...items].sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt))) {
      lines.push(`- [${n.doneAt ? 'x' : ' '}] ${fmt(n.createdAt)} · ${n.scopeLabel} — ${n.text}`)
    }
  }
  return lines.join('\n') + '\n'
}
