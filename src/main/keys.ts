import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import type { KeySlot, KeyStatus } from '../shared/types'

// Ключи OpenRouter: файл keys.json в папке данных, значения зашифрованы safeStorage
// (DPAPI на Windows, keyring на Linux). Не в базе: db.sqlite можно отдать для разбора бага
// или скопировать на другую машину, а ключи при этом остаются на месте.
//
// Минимум один ключ: незаполненный слот берёт ключ чата, потом картинок, потом служебный.
// Раздельные ключи нужны только, чтобы видеть расходы отдельно.

export const KEY_SLOTS: KeySlot[] = ['chat', 'image', 'meta']

export const ENV_BY_SLOT: Record<KeySlot, string> = {
  chat: 'OPENROUTER_KEY_CHAT',
  image: 'OPENROUTER_KEY_IMAGE',
  meta: 'OPENROUTER_KEY_META'
}

// Шифрование снаружи: в main это safeStorage, в тестах — подстановка.
export interface KeyCrypto {
  available: () => boolean
  encrypt: (plain: string) => Buffer
  decrypt: (data: Buffer) => string
}

interface StoredKey {
  // base64 шифра или сам ключ, если шифрование недоступно (Linux без keyring)
  value: string
  plain?: boolean
}

interface KeyFile {
  slots: Partial<Record<KeySlot, StoredKey>>
  // .env.local уже импортирован: после ручной очистки ключи из файла не возвращаются
  imported?: boolean
}

export interface KeyStore {
  get(slot: KeySlot): string | null
  set(slot: KeySlot, key: string): void
  clear(slot: KeySlot): void
  status(): KeyStatus[]
  // есть хоть один ключ: иначе интерфейс показывает онбординг
  any(): boolean
  // Разовый импорт из .env.local; вернёт импортированные слоты.
  importEnvFile(files: string[]): KeySlot[]
}

const hint = (key: string): string => `…${key.slice(-4)}`

export function createKeyStore(opts: {
  file: string
  crypto: KeyCrypto
  // переменные окружения перекрывают сохранённое (dev); в установленном приложении не передаются
  env?: Record<string, string | undefined>
  onError?: (msg: string, err: unknown) => void
}): KeyStore {
  const { file, crypto } = opts
  // файл читается один раз: ключ нужен на каждый запрос
  let cache: KeyFile | null = null

  function read(): KeyFile {
    if (cache) return structuredClone(cache)
    cache = { slots: {} }
    if (existsSync(file)) {
      try {
        const json = JSON.parse(readFileSync(file, 'utf8')) as KeyFile
        cache = { slots: json.slots ?? {}, imported: json.imported }
      } catch (err) {
        opts.onError?.('keys.json unreadable', err)
      }
    }
    return structuredClone(cache)
  }

  // Через временный файл: оборванная запись не теряет остальные ключи.
  function write(data: KeyFile): void {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2))
    renameSync(tmp, file)
    cache = structuredClone(data)
  }

  function own(slot: KeySlot): { key: string; env: boolean } | null {
    const fromEnv = opts.env?.[ENV_BY_SLOT[slot]]?.trim()
    if (fromEnv) return { key: fromEnv, env: true }
    const stored = read().slots[slot]
    if (!stored?.value) return null
    if (stored.plain) return { key: stored.value, env: false }
    try {
      const key = crypto.decrypt(Buffer.from(stored.value, 'base64')).trim()
      return key ? { key, env: false } : null
    } catch (err) {
      // шифр с другой машины или другого пользователя Windows: ключ нужно ввести заново
      opts.onError?.(`key ${slot} cannot be decrypted`, err)
      return null
    }
  }

  // Свой ключ слота, иначе первый заполненный: чат → картинки → служебный.
  function resolve(slot: KeySlot): { key: string; from: KeySlot; env: boolean } | null {
    for (const s of [slot, ...KEY_SLOTS.filter((x) => x !== slot)]) {
      const k = own(s)
      if (k) return { ...k, from: s }
    }
    return null
  }

  function set(slot: KeySlot, key: string): void {
    const value = key.trim()
    if (!value) return clear(slot)
    const data = read()
    data.slots[slot] = crypto.available()
      ? { value: crypto.encrypt(value).toString('base64') }
      : { value, plain: true }
    write(data)
  }

  function clear(slot: KeySlot): void {
    const data = read()
    delete data.slots[slot]
    write(data)
  }

  return {
    get: (slot) => resolve(slot)?.key ?? null,
    set,
    clear,
    any: () => KEY_SLOTS.some((s) => own(s) !== null),
    status: () => {
      const plain = !crypto.available()
      return KEY_SLOTS.map((slot) => {
        const r = resolve(slot)
        return {
          slot,
          hint: r ? hint(r.key) : null,
          sharedFrom: r && r.from !== slot ? r.from : null,
          fromEnv: r?.env === true && r.from === slot,
          plain: plain && r !== null && !r.env
        }
      })
    },
    importEnvFile(files) {
      const data = read()
      if (data.imported || KEY_SLOTS.some((s) => data.slots[s])) return []
      const found = files.find((f) => existsSync(f))
      if (!found) return []
      let parsed: Record<string, string | undefined>
      try {
        parsed = parseEnv(readFileSync(found, 'utf8')) as Record<string, string | undefined>
      } catch (err) {
        opts.onError?.('.env.local unreadable', err)
        return []
      }
      const slots = KEY_SLOTS.filter((s) => parsed[ENV_BY_SLOT[s]]?.trim())
      for (const s of slots) {
        const value = parsed[ENV_BY_SLOT[s]]!.trim()
        data.slots[s] = crypto.available()
          ? { value: crypto.encrypt(value).toString('base64') }
          : { value, plain: true }
      }
      data.imported = true
      write(data)
      return slots
    }
  }
}
