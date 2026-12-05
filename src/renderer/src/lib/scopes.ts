import type { Scope } from '../../../shared/types'
import { t } from '../i18n'

// Куда можно привязать закреплённое или правило: уровни с именами, от узкого к общему.
export interface ScopeInfo {
  boardId?: string | null
  boardName?: string | null
  projectId?: string | null
  projectName?: string | null
}

export function levelOptions(info: ScopeInfo): { value: string; label: string; scope: Scope }[] {
  const out: { value: string; label: string; scope: Scope }[] = []
  if (info.boardId)
    out.push({
      value: 'board',
      label: info.boardName
        ? t('shell.scope.boardNamed', { name: info.boardName })
        : t('shell.scope.board'),
      scope: { level: 'board', id: info.boardId }
    })
  if (info.projectId)
    out.push({
      value: 'project',
      label: info.projectName
        ? t('shell.scope.projectNamed', { name: info.projectName })
        : t('shell.scope.project'),
      scope: { level: 'project', id: info.projectId }
    })
  out.push({ value: 'org', label: t('shell.scope.org'), scope: { level: 'org', id: null } })
  return out
}
