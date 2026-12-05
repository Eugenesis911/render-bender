import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { LogLevel } from '../shared/types'

export interface Logger {
  dir: string
  write(level: LogLevel, scope: string, msg: string, data?: Record<string, unknown>): void
  debug(scope: string, msg: string, data?: Record<string, unknown>): void
  info(scope: string, msg: string, data?: Record<string, unknown>): void
  warn(scope: string, msg: string, data?: Record<string, unknown>): void
  error(scope: string, msg: string, data?: Record<string, unknown>): void
}

// Ключи OpenRouter не должны попасть в лог ни в каком виде.
const KEY_RE = /sk-or-[A-Za-z0-9_-]+/g

function serialize(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) {
    out[k] = v instanceof Error ? { message: v.message, stack: v.stack } : v
  }
  return out
}

const day = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// JSON-строка на событие, файл на день: logs/2026-10-29.log.
export function createLogger(dir: string, opts: { now?: () => Date; echo?: boolean } = {}): Logger {
  const now = opts.now ?? ((): Date => new Date())
  mkdirSync(dir, { recursive: true })

  const write: Logger['write'] = (level, scope, msg, data) => {
    const t = now()
    const line = JSON.stringify({ t: t.toISOString(), level, scope, msg, ...serialize(data ?? {}) })
    const safe = line.replace(KEY_RE, 'sk-or-***')
    try {
      appendFileSync(join(dir, `${day(t)}.log`), safe + '\n')
    } catch (e) {
      // Лог не должен ронять приложение.
      console.error('log write failed', e)
    }
    if (opts.echo && level !== 'debug') console[level === 'info' ? 'log' : level](safe)
  }

  return {
    dir,
    write,
    debug: (s, m, d) => write('debug', s, m, d),
    info: (s, m, d) => write('info', s, m, d),
    warn: (s, m, d) => write('warn', s, m, d),
    error: (s, m, d) => write('error', s, m, d)
  }
}

// Почему ответ модели не разобрался как JSON: сообщение парсера, длина и кусок вокруг места ошибки.
// Для лога, когда модель прислала аргументы инструмента, которые JSON.parse не принимает.
export function jsonDiag(raw: string | null | undefined): Record<string, unknown> {
  if (raw === null || raw === undefined) return { rawLength: null }
  try {
    JSON.parse(raw)
    return { rawLength: raw.length }
  } catch (e) {
    const jsonError = e instanceof Error ? e.message : String(e)
    const pos = Number(/position (\d+)/.exec(jsonError)?.[1] ?? NaN)
    return {
      rawLength: raw.length,
      jsonError,
      around: Number.isFinite(pos) ? raw.slice(Math.max(0, pos - 150), pos + 150) : raw.slice(-300)
    }
  }
}
