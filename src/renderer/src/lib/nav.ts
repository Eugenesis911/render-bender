import type { Project, Scope } from '../../../shared/types'
import { t } from '../i18n'

export type View =
  | { kind: 'org' }
  | { kind: 'project'; projectId: string }
  | { kind: 'board'; projectId: string; boardId: string }
  | { kind: 'bench' }
  | { kind: 'spend' }
  | { kind: 'settings' }
  // агенты: без agentId — список всех
  | { kind: 'agents'; agentId?: string }

export type Tab =
  'generations' | 'bank' | 'work' | 'pinned' | 'refs' | 'context' | 'knowledge' | 'rules'

// also — подвкладка: кнопка та же, переключатель внутри экрана
export const TABS: { id: Tab; label: string; also?: Tab }[] = [
  { id: 'generations', label: t('shell.tabs.generations') },
  { id: 'bank', label: t('shell.tabs.bank') },
  { id: 'work', label: t('shell.tabs.work') },
  { id: 'pinned', label: t('shell.tabs.pinned'), also: 'refs' },
  { id: 'context', label: t('shell.tabs.context') },
  { id: 'knowledge', label: t('shell.tabs.knowledge'), also: 'rules' }
]

const KEY = 'rb.nav'

export function loadNav(): { view: View; tab: Tab } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '')
    if (saved?.view?.kind && saved?.tab) return saved
  } catch {
    // нет сохранённого состояния
  }
  return { view: { kind: 'org' }, tab: 'generations' }
}

export function saveNav(state: { view: View; tab: Tab }): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // localStorage недоступен: просто не запоминаем
  }
}

// Проект или доска могли быть удалены: тогда откатываемся на уровень выше.
export function validView(view: View, tree: Project[]): View {
  if (view.kind === 'project')
    return tree.some((p) => p.id === view.projectId) ? view : { kind: 'org' }
  if (view.kind === 'board') {
    const p = tree.find((x) => x.id === view.projectId)
    if (!p) return { kind: 'org' }
    return p.boards.some((b) => b.id === view.boardId) ? view : { kind: 'project', projectId: p.id }
  }
  return view
}

export function scopeOf(view: View): Scope {
  if (view.kind === 'project') return { level: 'project', id: view.projectId }
  if (view.kind === 'board') return { level: 'board', id: view.boardId }
  return { level: 'org', id: null }
}

export function sameScope(a: Scope, b: Scope): boolean {
  return a.level === b.level && (a.level === 'org' || a.id === b.id)
}
