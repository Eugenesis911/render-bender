// Картинка из банка → на доску. Вкладка банка и рабочее место доски не живут одновременно,
// поэтому очередь лежит здесь: доска читает её при монтировании и очищает.
export interface HandoffItem {
  target: 'refs' | 'chat'
  assetId: string
  label: string
  width: number
  height: number
}

const queues = new Map<string, HandoffItem[]>()

export function handOff(boardId: string, item: HandoffItem): void {
  queues.set(boardId, [...(queues.get(boardId) ?? []), item])
}

export const peekHandoff = (boardId: string, target: HandoffItem['target']): HandoffItem[] =>
  (queues.get(boardId) ?? []).filter((x) => x.target === target)

export function clearHandoff(boardId: string): void {
  queues.delete(boardId)
}
