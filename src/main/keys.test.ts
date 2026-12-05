import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKeyStore, type KeyCrypto, type KeyStore } from './keys'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rb-keys-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

// «шифр»: обратимый, но ключ в файле открытым текстом не лежит
const crypto: KeyCrypto = {
  available: () => true,
  encrypt: (s) => Buffer.from([...s].reverse().join('')),
  decrypt: (b) => [...b.toString()].reverse().join('')
}

const store = (env?: Record<string, string>, c: KeyCrypto = crypto): KeyStore =>
  createKeyStore({ file: join(dir, 'keys.json'), crypto: c, env })

describe('ключи OpenRouter', () => {
  it('одного ключа хватает на все три слота, свой ключ слота главнее', () => {
    const keys = store()
    expect(keys.any()).toBe(false)
    expect(keys.get('image')).toBeNull()

    keys.set('image', ' sk-or-v1-image0001 ')
    expect(keys.any()).toBe(true)
    expect(keys.get('chat')).toBe('sk-or-v1-image0001')
    expect(keys.get('meta')).toBe('sk-or-v1-image0001')

    keys.set('chat', 'sk-or-v1-chat0002')
    expect(keys.get('chat')).toBe('sk-or-v1-chat0002')
    expect(keys.get('image')).toBe('sk-or-v1-image0001')
    // служебный без своего ключа берёт ключ чата
    expect(keys.get('meta')).toBe('sk-or-v1-chat0002')
    expect(keys.status()).toEqual([
      { slot: 'chat', hint: '…0002', sharedFrom: null, fromEnv: false, plain: false },
      { slot: 'image', hint: '…0001', sharedFrom: null, fromEnv: false, plain: false },
      { slot: 'meta', hint: '…0002', sharedFrom: 'chat', fromEnv: false, plain: false }
    ])

    keys.clear('chat')
    expect(keys.get('chat')).toBe('sk-or-v1-image0001')
  })

  it('ключ на диске зашифрован и переживает перезапуск', () => {
    store().set('chat', 'sk-or-v1-secret777')
    expect(readFileSync(join(dir, 'keys.json'), 'utf8')).not.toContain('sk-or-v1-secret777')
    expect(store().get('chat')).toBe('sk-or-v1-secret777')
  })

  it('без шифрования (Linux без keyring) ключ сохраняется и помечен открытым', () => {
    const keys = store(undefined, { ...crypto, available: () => false })
    keys.set('chat', 'sk-or-v1-plain0003')
    expect(keys.get('image')).toBe('sk-or-v1-plain0003')
    expect(keys.status()[0]).toMatchObject({ hint: '…0003', plain: true })
  })

  it('не расшифровывается (база с другой машины) — ключа нет, а не падение', () => {
    store().set('chat', 'sk-or-v1-x')
    const broken = store(undefined, {
      ...crypto,
      decrypt: () => {
        throw new Error('bad decrypt')
      }
    })
    expect(broken.get('chat')).toBeNull()
    expect(broken.any()).toBe(false)
  })

  it('переменные окружения перекрывают сохранённое', () => {
    store().set('chat', 'sk-or-v1-saved0004')
    const keys = store({ OPENROUTER_KEY_CHAT: 'sk-or-v1-env00005' })
    expect(keys.get('chat')).toBe('sk-or-v1-env00005')
    expect(keys.status()[0]).toMatchObject({ hint: '…0005', fromEnv: true })
  })

  it('.env.local импортируется один раз и только в пустое хранилище', () => {
    const env = join(dir, '.env.local')
    writeFileSync(env, 'OPENROUTER_KEY_CHAT=sk-or-v1-chat0006\nOPENROUTER_KEY_IMAGE=\n')
    const keys = store()
    expect(keys.importEnvFile([join(dir, 'missing.env'), env])).toEqual(['chat'])
    expect(keys.get('image')).toBe('sk-or-v1-chat0006')

    // ключ удалили руками: из файла он не возвращается
    keys.clear('chat')
    expect(store().importEnvFile([env])).toEqual([])
    expect(store().any()).toBe(false)
  })

  it('в непустое хранилище .env.local не импортируется', () => {
    const env = join(dir, '.env.local')
    writeFileSync(env, 'OPENROUTER_KEY_CHAT=sk-or-v1-fromfile\n')
    const keys = store()
    keys.set('image', 'sk-or-v1-typed0007')
    expect(keys.importEnvFile([env])).toEqual([])
    expect(keys.get('chat')).toBe('sk-or-v1-typed0007')
  })
})
