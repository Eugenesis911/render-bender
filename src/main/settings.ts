import { isLang, type Lang } from '../shared/i18n'
import type { AppSettings } from '../shared/types'
import type { Db } from './db'

// Настройки приложения в базе: строка на ключ. Значения по умолчанию задаёт main (папки зависят от ОС).

// Модели по умолчанию для новых установок, подобраны по GET /models 2026-12-04: принимают картинки,
// умеют tools и принудительный tool_choice. У старых установок миграция 11 закрепила Opus 5.5.

// Дешёвая vision-модель с tools: автоанализ банка и уроки стоят доли цента ($0.10 / $0.50 за 1M).
export const DEFAULT_META_MODEL = 'anthropic/claude-haiku-5.5'

// Агенты разбирают референсы в подробный JSON и собирают промпты: нужна сильная vision-модель.
// Sonnet 5.5 — $2 / $10 за 1M, вдвое дешевле Opus 5.5 ($4 / $20).
export const DEFAULT_AGENT_MODEL = 'anthropic/claude-sonnet-5.5'

// Арт-директор в чате доски.
export const DEFAULT_CHAT_MODEL = 'anthropic/claude-sonnet-5.5'

export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined
  return row?.value ?? null
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value)
}

export function deleteSetting(db: Db, key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key)
}

export function readSettings(
  db: Db,
  defaults: { exportDir: string; systemLang: Lang }
): AppSettings {
  const lang = getSetting(db, 'ui_lang')
  return {
    exportDir: getSetting(db, 'export_dir') ?? defaults.exportDir,
    metaModel: getSetting(db, 'meta_model') ?? DEFAULT_META_MODEL,
    agentModel: getSetting(db, 'agent_model') ?? DEFAULT_AGENT_MODEL,
    chatModel: getSetting(db, 'chat_model') ?? DEFAULT_CHAT_MODEL,
    lang: isLang(lang) ? lang : null,
    systemLang: defaults.systemLang
  }
}
