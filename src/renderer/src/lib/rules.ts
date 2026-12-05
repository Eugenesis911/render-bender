import { useCallback, useEffect, useState } from 'react'
import type { BoardRule } from '../../../shared/types'

// Правила, действующие на доске, с признаком «выключено здесь». Обновляются по событиям main.
export function useBoardRules(boardId: string | null): BoardRule[] {
  const [list, setList] = useState<BoardRule[]>([])
  const load = useCallback(() => {
    if (boardId) window.api.rules.forBoard(boardId).then(setList)
  }, [boardId])
  useEffect(() => {
    load()
    return window.api.rules.onUpdate(load)
  }, [load])
  return list
}
