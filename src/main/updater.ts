import type { UpdateState } from '../shared/types'

// Автообновление из GitHub Releases (electron-updater). Ненавязчиво: проверка при старте и раз в 6 часов,
// ничего не скачивается и не ставится без клика. Чип в шапке: «доступно 0.4.1» → клик → загрузка →
// тихая установка и перезапуск. Любая ошибка — только в лог, без окон: обновление не должно мешать работе.

export const CHECK_EVERY_MS = 6 * 60 * 60_000
// первая проверка не в момент старта: окно, база и очередь важнее
export const FIRST_CHECK_MS = 15_000

// Часть electron-updater, которой мы пользуемся: так модуль проверяется без Electron.
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'checking-for-update', cb: () => void): unknown
  on(event: 'update-available', cb: (info: { version: string }) => void): unknown
  on(event: 'update-not-available', cb: () => void): unknown
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown
  on(event: 'update-downloaded', cb: (info: { version: string }) => void): unknown
  on(event: 'error', cb: (err: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdateService {
  state(): UpdateState
  check(): Promise<void>
  // клик по чипу: скачать (если ещё нет) и поставить с перезапуском
  install(): Promise<void>
  start(): void
  stop(): void
}

export function createUpdateService(deps: {
  updater: UpdaterLike | null
  onState: (s: UpdateState) => void
  log: (level: 'info' | 'warn', msg: string, data?: Record<string, unknown>) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}): UpdateService {
  const { updater } = deps
  let current: UpdateState = { status: updater ? 'idle' : 'off', version: null, percent: null }
  let installAfterDownload = false
  const timers: unknown[] = []
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))

  const set = (patch: Partial<UpdateState>): void => {
    current = { ...current, ...patch }
    deps.onState(current)
  }

  const install = (): void => {
    deps.log('info', 'install', { version: current.version })
    // тихая установка NSIS и запуск новой версии
    updater!.quitAndInstall(true, true)
  }

  if (updater) {
    updater.autoDownload = false
    // скачанное, но не подтверждённое кликом, при выходе не ставим
    updater.autoInstallOnAppQuit = false
    updater.on('checking-for-update', () => {
      if (current.status === 'idle' || current.status === 'none' || current.status === 'error')
        set({ status: 'checking' })
    })
    updater.on('update-available', (info) => {
      deps.log('info', 'available', { version: info.version })
      set({ status: 'available', version: info.version, percent: null })
    })
    updater.on('update-not-available', () => {
      if (current.status === 'checking') set({ status: 'none' })
    })
    updater.on('download-progress', (p) =>
      set({ status: 'downloading', percent: Math.round(p.percent) })
    )
    updater.on('update-downloaded', (info) => {
      deps.log('info', 'downloaded', { version: info.version })
      set({ status: 'ready', version: info.version, percent: 100 })
      if (installAfterDownload) install()
    })
    updater.on('error', (err) => {
      deps.log('warn', 'error', { err: err.message })
      installAfterDownload = false
      // уже найденное обновление не прячем: клик повторит загрузку
      set(
        current.version
          ? { status: 'available', percent: null }
          : { status: 'error', percent: null }
      )
    })
  }

  const check = async (): Promise<void> => {
    if (!updater || current.status === 'downloading' || current.status === 'ready') return
    try {
      await updater.checkForUpdates()
    } catch (err) {
      // событие error уже пришло; второй раз в лог не пишем
      deps.log('warn', 'check failed', { err: err instanceof Error ? err.message : String(err) })
    }
  }

  return {
    state: () => current,
    check,
    async install(): Promise<void> {
      if (!updater) return
      if (current.status === 'ready') return install()
      if (current.status !== 'available') return
      installAfterDownload = true
      set({ status: 'downloading', percent: 0 })
      try {
        await updater.downloadUpdate()
      } catch (err) {
        deps.log('warn', 'download failed', {
          err: err instanceof Error ? err.message : String(err)
        })
      }
    },
    start(): void {
      if (!updater) return
      timers.push(
        setTimer(() => {
          check()
          const every = (): void => {
            check()
            timers.push(setTimer(every, CHECK_EVERY_MS))
          }
          timers.push(setTimer(every, CHECK_EVERY_MS))
        }, FIRST_CHECK_MS)
      )
    },
    stop(): void {
      for (const t of timers.splice(0)) clearTimer(t)
    }
  }
}
