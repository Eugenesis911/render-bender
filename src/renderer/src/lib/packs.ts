import { useCallback, useEffect, useState } from 'react'
import type { Scope, WorkPack } from '../../../shared/types'

// Подборки уровня; обновляются по событиям packs и банка (запись могла уйти из работы).
export function usePacks(scope: Scope): WorkPack[] | null {
  const [list, setList] = useState<WorkPack[] | null>(null)
  const { level, id } = scope
  const load = useCallback(() => {
    window.api.packs.list({ level, id }).then(setList)
  }, [level, id])
  useEffect(() => {
    load()
    const offPacks = window.api.packs.onUpdate(load)
    const offBank = window.api.bank.onUpdate(load)
    return () => {
      offPacks()
      offBank()
    }
  }, [load])
  return list
}
