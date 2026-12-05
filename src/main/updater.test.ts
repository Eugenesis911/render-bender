import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { UpdateState } from '../shared/types'
import { CHECK_EVERY_MS, createUpdateService, FIRST_CHECK_MS, type UpdaterLike } from './updater'

// electron-updater снаружи: события и вызовы, как у настоящего, без сети.
function fakeUpdater(script: { latest: string | null; failDownload?: boolean }): {
  u: UpdaterLike
  calls: string[]
} {
  const em = new EventEmitter()
  const calls: string[] = []
  const u = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    on: (e: string, cb: (...a: any[]) => void) => em.on(e, cb), // eslint-disable-line @typescript-eslint/no-explicit-any
    async checkForUpdates(): Promise<void> {
      calls.push('check')
      em.emit('checking-for-update')
      if (script.latest) em.emit('update-available', { version: script.latest })
      else em.emit('update-not-available')
    },
    async downloadUpdate(): Promise<void> {
      calls.push('download')
      em.emit('download-progress', { percent: 42.4 })
      if (script.failDownload) {
        em.emit('error', new Error('net::ERR_CONNECTION_RESET'))
        throw new Error('net::ERR_CONNECTION_RESET')
      }
      em.emit('update-downloaded', { version: script.latest })
    },
    quitAndInstall(silent?: boolean, run?: boolean): void {
      calls.push(`install silent=${silent} run=${run}`)
    }
  }
  return { u: u as unknown as UpdaterLike, calls }
}

function service(u: UpdaterLike | null): {
  svc: ReturnType<typeof createUpdateService>
  states: UpdateState['status'][]
  logs: string[]
  timers: { fn: () => void; ms: number }[]
} {
  const states: UpdateState['status'][] = []
  const logs: string[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const svc = createUpdateService({
    updater: u,
    onState: (s) => states.push(s.status),
    log: (level, msg) => logs.push(`${level} ${msg}`),
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {}
  })
  return { svc, states, logs, timers }
}

describe('автообновление', () => {
  it('нашла новую версию → по клику скачала и поставила тихо с перезапуском', async () => {
    const { u, calls } = fakeUpdater({ latest: '0.4.1' })
    const { svc, states } = service(u)
    expect(u.autoDownload).toBe(false)
    expect(u.autoInstallOnAppQuit).toBe(false)

    await svc.check()
    expect(svc.state()).toEqual({ status: 'available', version: '0.4.1', percent: null })
    // без клика ничего не качается
    expect(calls).toEqual(['check'])

    await svc.install()
    expect(calls).toEqual(['check', 'download', 'install silent=true run=true'])
    expect(states).toEqual(['checking', 'available', 'downloading', 'downloading', 'ready'])
  })

  it('новее нет — чипа нет; ошибка сети — только в лог, найденное обновление не теряется', async () => {
    const none = service(fakeUpdater({ latest: null }).u)
    await none.svc.check()
    expect(none.svc.state().status).toBe('none')

    const { u, calls } = fakeUpdater({ latest: '0.4.1', failDownload: true })
    const broken = service(u)
    await broken.svc.check()
    await broken.svc.install()
    expect(broken.svc.state()).toMatchObject({ status: 'available', version: '0.4.1' })
    expect(calls).not.toContain('install silent=true run=true')
    expect(broken.logs).toContain('warn error')
  })

  it('проверка через 15 секунд после старта и дальше раз в 6 часов; в dev выключено', () => {
    const { u, calls } = fakeUpdater({ latest: null })
    const { svc, timers } = service(u)
    svc.start()
    expect(timers.map((t) => t.ms)).toEqual([FIRST_CHECK_MS])
    timers[0].fn()
    expect(calls).toEqual(['check'])
    expect(timers.at(-1)!.ms).toBe(CHECK_EVERY_MS)
    timers.at(-1)!.fn()
    expect(calls).toEqual(['check', 'check'])

    const dev = service(null)
    dev.svc.start()
    expect(dev.timers).toEqual([])
    expect(dev.svc.state().status).toBe('off')
  })
})
