import { useCallback, useEffect, useState } from 'react'
import type { BoardContextInfo, ContextImageRef, ContextSet, Scope } from '../../../shared/types'

// Наборы контекста, видимые на уровне: в «Общем» все, в проекте и на доске — общие и проекта.
export function useContextSets(scope: Scope): ContextSet[] | null {
  const [list, setList] = useState<ContextSet[] | null>(null)
  const { level, id } = scope
  const load = useCallback(() => {
    window.api.context.list({ level, id }).then(setList)
  }, [level, id])
  useEffect(() => {
    load()
    return window.api.context.onUpdate(load)
  }, [load])
  return list
}

// Что из контекста идёт в промпт доски: наборы с флагом «выключен здесь», объём, картинки.
export function useBoardContext(boardId: string | null): BoardContextInfo | null {
  const [info, setInfo] = useState<BoardContextInfo | null>(null)
  const load = useCallback(() => {
    if (boardId) window.api.context.forBoard(boardId).then(setInfo)
  }, [boardId])
  useEffect(() => {
    load()
    return window.api.context.onUpdate(load)
  }, [load])
  return info
}

// Картинки действующих на доске наборов: выбор референсом в чат и панель генерации.
export function useContextImages(boardId: string): ContextImageRef[] | null {
  const [list, setList] = useState<ContextImageRef[] | null>(null)
  const load = useCallback(() => {
    window.api.context.images(boardId).then(setList)
  }, [boardId])
  useEffect(() => {
    load()
    return window.api.context.onUpdate(load)
  }, [load])
  return list
}
