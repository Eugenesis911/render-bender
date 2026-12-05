import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLogger } from './log'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-log-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const lines = (file: string): Record<string, unknown>[] =>
  readFileSync(join(dir, file), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))

describe('лог', () => {
  it('пишет JSON-строки в файл текущего дня, после полуночи — в новый файл', () => {
    let now = new Date(2026, 9, 29, 23, 59)
    const log = createLogger(dir, { now: () => now })
    log.info('ipc', 'projects:create', { ms: 3 })
    now = new Date(2026, 9, 30, 0, 1)
    log.error('openrouter', 'POST /images', { status: 502 })

    expect(readdirSync(dir).sort()).toEqual(['2026-10-29.log', '2026-10-30.log'])
    expect(lines('2026-10-29.log')).toEqual([
      expect.objectContaining({ level: 'info', scope: 'ipc', msg: 'projects:create', ms: 3 })
    ])
    expect(lines('2026-10-30.log')[0]).toMatchObject({ level: 'error', status: 502 })
  })

  it('маскирует ключи OpenRouter и раскрывает Error в message + stack', () => {
    const log = createLogger(dir, { now: () => new Date(2026, 9, 29) })
    log.error('ipc', 'keys:check', {
      err: new Error('401 for key sk-or-v1-abcdef0123456789'),
      header: 'Bearer sk-or-v1-abcdef0123456789'
    })

    const raw = readFileSync(join(dir, '2026-10-29.log'), 'utf8')
    expect(raw).not.toContain('abcdef0123456789')
    const [entry] = lines('2026-10-29.log') as { err: { message: string; stack: string } }[]
    expect(entry.err.message).toBe('401 for key sk-or-***')
    expect(entry.err.stack).toContain('Error')
  })
})
