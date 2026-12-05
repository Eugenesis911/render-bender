import type { LogLevel } from '../../../shared/types'

// Лог из интерфейса уходит в тот же файл, что и лог main (scope с префиксом ui:).
export function uiLog(
  level: LogLevel,
  scope: string,
  msg: string,
  data?: Record<string, unknown>
): void {
  try {
    window.api.log.write(level, scope, msg, data)
  } catch {
    // preload недоступен: логировать некуда
  }
}

export function installErrorHandlers(): void {
  window.addEventListener('error', (e) =>
    uiLog('error', 'window', e.message, { stack: e.error?.stack, src: `${e.filename}:${e.lineno}` })
  )
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason
    uiLog('error', 'promise', r instanceof Error ? r.message : String(r), {
      stack: r instanceof Error ? r.stack : undefined
    })
  })
}

// Обёртка для действий пользователя: лог + ошибка не теряется молча.
export async function act<T>(
  scope: string,
  msg: string,
  fn: () => Promise<T>,
  data?: Record<string, unknown>
): Promise<T | undefined> {
  uiLog('info', scope, msg, data)
  try {
    return await fn()
  } catch (e) {
    const text =
      e instanceof Error
        ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        : String(e)
    uiLog('error', scope, `${msg} failed`, { err: text })
    window.alert(text)
    return undefined
  }
}
