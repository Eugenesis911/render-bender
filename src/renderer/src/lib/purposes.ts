import { useSyncExternalStore } from 'react'
import type { Purpose } from '../../../shared/purposes'

// Справочник назначений один на окно: лента, диалоги и банк читают общий кеш,
// main присылает purposes:update после каждой правки.
const EMPTY: Purpose[] = []
let cache: Purpose[] | null = null
let loading: Promise<void> | null = null
let listening = false
const listeners = new Set<() => void>()

function load(): Promise<void> {
  loading ??= window.api.purposes.list().then((list) => {
    cache = list
    loading = null
    for (const l of listeners) l()
  })
  return loading
}

function subscribe(cb: () => void): () => void {
  if (!listening) {
    listening = true
    window.api.purposes.onUpdate(() => {
      void load()
    })
  }
  listeners.add(cb)
  if (!cache) void load()
  return () => {
    listeners.delete(cb)
  }
}

export function usePurposes(): Purpose[] {
  return useSyncExternalStore(subscribe, () => cache ?? EMPTY)
}

export const byId = (list: Purpose[]): Map<string, Purpose> => new Map(list.map((p) => [p.id, p]))

export const sizeOf = (p: Purpose): string => (p.w && p.h ? `${p.w}×${p.h}` : '')
