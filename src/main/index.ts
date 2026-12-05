import {
  app,
  shell,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  net,
  Notification,
  protocol,
  safeStorage,
  type IpcMainInvokeEvent
} from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { Agent, fetch as undiciFetch } from 'undici'
import icon from '../../resources/icon.png?asset'
import { safeFileName } from '../shared/naming'
import type { Purpose } from '../shared/purposes'
import type {
  AgentFeedbackInput,
  AgentInput,
  AgentPatch,
  AgentRefPatch,
  AgentRunInput,
  AppSettings,
  BankPatch,
  PinInput,
  RuleDistillInput,
  RuleInput,
  RulePatch,
  BankQuery,
  BenchInput,
  ChatModel,
  ChatPreviewInput,
  ChatSendInput,
  CostEstimate,
  Result,
  ContextItemInput,
  ContextItemPatch,
  ContextSetInput,
  ContextSetPatch,
  ContextTarget,
  DistillInput,
  DistillThesisInput,
  GenFeed,
  GenParams,
  GenStartInput,
  ImageModel,
  KeySaveResult,
  KeySlot,
  KeyStatus,
  LessonInput,
  LessonPatch,
  LogLevel,
  NoteKind,
  PackAddInput,
  PackCreateInput,
  PackPatch,
  PackResult,
  Preset,
  Scope,
  Verdict,
  WorkInput
} from '../shared/types'
import * as agents from './agents'
import { assetPath, getAsset, removeUnreferenced, saveAsset, type AssetKind } from './assets'
import * as bank from './bank'
import { createBatch, failInterrupted, listBatches } from './bench'
import { createChatService, failInterruptedMessages, listMessages, listVersions } from './chat'
import { boardContext } from './context'
import * as ctxSets from './contextSets'
import { openDb } from './db'
import * as gen from './generations'
import * as lessons from './lessons'
import * as library from './library'
import { createLogger } from './log'
import { estimateCost, requestSize, typicalCompletion } from './estimate'
import { createKeyStore } from './keys'
import { createUpdateService } from './updater'
import { autoUpdater } from 'electron-updater'
import {
  createOpenRouter,
  OpenRouterError,
  type ApiMessage,
  type FetchLike,
  type ToolSpec
} from './openrouter'
import * as packs from './packs'
import * as purposes from './purposes'
import { createGenQueue } from './queue'
import * as rules from './rules'
import { deleteSetting, getSetting, readSettings, setSetting } from './settings'
import { getLang, resolveLang, setLang, t } from './i18n'
import { isLang, langFromLocale } from '../shared/i18n'
import { spendReport } from './spend'
import * as ws from './workspace'

// Ключи из .env.local в корне проекта (dev) идут в окружение и перекрывают сохранённые в настройках.
// В установленном приложении окружение не читается: ключи вводят в настройках.
if (!app.isPackaged) {
  try {
    process.loadEnvFile(join(app.getAppPath(), '.env.local'))
  } catch {
    // нет файла: ключи придут из настроек
  }
}

// RB_DATA_DIR изолирует всё, включая профиль Chromium (localStorage): для dev-скриншотов и опытов.
// Папка по имени приложения ('Render Bender' из productName): тестовая сборка обновлений под другим
// именем не доберётся до настоящих данных, даже если её перезапустят без RB_DATA_DIR.
const dataDir = process.env.RB_DATA_DIR ?? join(app.getPath('appData'), app.getName())
app.setPath('userData', dataDir)
// Одна копия на папку данных: после закрытия окна генерации доделываются в фоне, и второй запуск
// не должен открыть ту же базу и пометить их прерванными. Повторный запуск показывает окно первой копии.
// Проверка до открытия базы; process.exit, чтобы код ниже не выполнился.
if (!app.requestSingleInstanceLock()) process.exit(0)
const assetsDir = join(dataDir, 'assets')
const exportsDir = join(dataDir, 'exports')
const notesFile = join(dataDir, 'pm-notes.md')
mkdirSync(assetsDir, { recursive: true })

const log = createLogger(join(dataDir, 'logs'), { echo: is.dev })
log.info('app', 'start', {
  version: app.getVersion(),
  electron: process.versions.electron,
  dataDir
})

// safeStorage работает только после ready. На Linux без keyring (basic_text) шифр ненастоящий:
// честно храним открытым текстом и показываем это в настройках.
const keyStore = createKeyStore({
  file: join(dataDir, 'keys.json'),
  crypto: {
    available: () =>
      app.isReady() &&
      safeStorage.isEncryptionAvailable() &&
      !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  },
  env: app.isPackaged ? undefined : process.env,
  onError: (msg, err) => log.warn('keys', msg, { err })
})

// Текст ошибки без ключа. Интерфейс по событию keys:missing предлагает перейти к настройкам.
const noKey = (): string => t('app.errors.noKey')
function getKey(slot: KeySlot): string | null {
  const key = keyStore.get(slot)
  if (!key) broadcast('keys:missing', slot)
  return key
}

process.on('uncaughtException', (err) => {
  log.error('main', 'uncaughtException', { err })
  dialog.showErrorBox(
    t('app.main.crashTitle'),
    t('app.main.crashBody', { message: err.message, dir: log.dir })
  )
})
process.on('unhandledRejection', (err) => log.error('main', 'unhandledRejection', { err }))

const db = openDb(join(dataDir, 'db.sqlite'))
// Оборванное прошлым закрытием помечается в whenReady, после выбора языка: текст ошибки пишется в базу
// на языке интерфейса, а системный язык (app.getLocale) на Windows известен только после ready.
function recoverInterrupted(): void {
  failInterrupted(db)
  failInterruptedMessages(db)
  gen.failInterruptedGenerations(db)
  bank.requeueInterruptedAnalyses(db)
  agents.requeueInterruptedRefs(db)
  agents.failInterruptedRuns(db)
}

// «В работу» выгружает файлы туда, где их удобно брать; изолированный запуск — рядом с данными.
const DEFAULT_EXPORT_DIR = process.env.RB_DATA_DIR
  ? join(dataDir, 'work')
  : join(app.getPath('pictures'), 'Render Bender')
const settings = (): AppSettings =>
  readSettings(db, { exportDir: DEFAULT_EXPORT_DIR, systemLang: langFromLocale(app.getLocale()) })
log.info('db', 'open', {
  version: (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
})

// Без таймаутов undici: генерация на max дольше его дефолтных 300с до заголовков.
const agent = new Agent({ headersTimeout: 0, bodyTimeout: 0 })
const longFetch: FetchLike = (url, init) => undiciFetch(url, { ...init, dispatcher: agent })
const openrouter = createOpenRouter(longFetch, (r) =>
  (r.error ? log.warn : log.info)('openrouter', `${r.method} ${r.path}`, { ...r })
)

// Список image-моделей один на сессию: он нужен и интерфейсу, и очереди (умеет ли модель стрим).
let imageModels: Promise<ImageModel[]> | null = null
function listImageModels(): Promise<ImageModel[]> {
  imageModels ??= openrouter.listImageModels().catch((e) => {
    imageModels = null
    throw e
  })
  return imageModels
}

// Список chat-моделей с ценами тоже один на сессию: по нему считается оценка хода и запуска агента.
let chatModels: Promise<ChatModel[]> | null = null
function listChatModels(): Promise<ChatModel[]> {
  chatModels ??= openrouter.listChatModels().catch((e) => {
    chatModels = null
    throw e
  })
  return chatModels
}

// Оценка вызова LLM по собранному запросу; ошибка — причина, почему не показываем.
async function estimateLlm(
  req: { model: string; messages: ApiMessage[]; tools?: ToolSpec[] },
  output: { tokens: number; samples: number }
): Promise<Result<CostEstimate>> {
  let models: ChatModel[]
  try {
    models = await listChatModels()
  } catch (e) {
    return { ok: false, error: t('app.main.modelListFailed', { error: errorText(e) }) }
  }
  return estimateCost(
    models.find((m) => m.id === req.model),
    requestSize(req),
    output.tokens,
    output.samples
  )
}

// corsEnabled: без него fetch и <img crossOrigin> со страницы file:// к rb-asset падают,
// а canvas (пометки, позже кропы) не может прочитать картинку.
// rb-partial://<id генерации> — последнее частичное превью из памяти, пока генерация идёт.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'rb-asset',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  },
  { scheme: 'rb-partial', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, ...args)
}

// Картинка для LLM: длинная сторона до 1600px, иначе токены и лимит 5 МБ у Anthropic.
// nativeImage читает только PNG/JPEG; остальное (webp) уходит как есть.
const LLM_MAX_SIDE = 1600
const LLM_MAX_BYTES = 4_500_000
async function loadImageForLlm(assetId: string): Promise<string | null> {
  const asset = getAsset(db, assetId)
  if (!asset) return null
  const file = assetPath(assetsDir, asset)
  try {
    let img = nativeImage.createFromPath(file)
    if (img.isEmpty()) {
      return `data:${asset.mime};base64,${readFileSync(file).toString('base64')}`
    }
    const { width, height } = img.getSize()
    const side = Math.max(width, height)
    if (side > LLM_MAX_SIDE) {
      const k = LLM_MAX_SIDE / side
      img = img.resize({ width: Math.round(width * k), height: Math.round(height * k) })
    }
    let buf = img.toPNG()
    let mime = 'image/png'
    if (buf.byteLength > LLM_MAX_BYTES) {
      buf = img.toJPEG(85)
      mime = 'image/jpeg'
    }
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch (err) {
    log.error('chat', 'image load failed', { assetId, err })
    return null
  }
}

const chat = createChatService({
  db,
  log: (level, msg, data) => log[level]('chat', msg, data),
  stream: (req, onEvent, signal) => {
    const key = getKey('chat')
    if (!key) return Promise.reject(new Error(noKey()))
    return openrouter.streamChat(key, req, onEvent, signal)
  },
  loadImage: loadImageForLlm,
  onDelta: (d) => broadcast('chat:delta', d),
  onUpdate: (boardId) => broadcast('chat:update', boardId),
  context: (boardId, imageModel) => boardContext(db, boardId, imageModel),
  visualContext: (boardId) => ctxSets.contextPrompt(db, boardId).images,
  // в чате доски вместо общего арт-директора может отвечать агент
  agent: (agentId) => agents.agentChatTurn(db, agentId)
})

// Служебные вызовы (ключ meta): автоанализ банка и дистилляция уроков. Без ключа meta — ключ чата.
// Модель, которая не принимает принудительный вызов инструмента (Opus 5.5), получает запрос без него:
// иначе смена служебной модели на такую ломала бы анализ банка, уроки и правила.
const metaCall = agents.withToolFallback(
  (req) => {
    const key = getKey('meta')
    if (!key) return Promise.reject(new Error(noKey()))
    return openrouter.streamChat(key, req, () => {})
  },
  (model) => log.info('meta', 'retry without tool_choice', { model })
)

const analyzer = bank.createAnalyzer({
  db,
  call: metaCall,
  loadImage: loadImageForLlm,
  model: () => settings().metaModel,
  onUpdate: () => broadcast('bank:update'),
  log: (level, msg, data) => log[level]('bank', msg, data)
})

// Кроп и ресайз под площадку. nativeImage (Skia, ресайз 'best') читает PNG и JPEG — это все
// форматы, которые отдают модели генерации; sharp не нужен.
const renderCrop: bank.RenderCrop = ({ asset, file }, crop, w, h) => {
  const img = nativeImage.createFromPath(file)
  if (img.isEmpty()) throw new Error(t('app.main.exportUnreadable', { ext: asset.ext }))
  const part = img.crop({ x: crop.x, y: crop.y, width: crop.w, height: crop.h })
  const out =
    crop.w === w && crop.h === h ? part : part.resize({ width: w, height: h, quality: 'best' })
  return out.toPNG()
}

// Референс для модели генерации: оригинал, если влезает; иначе длинная сторона до 2048px.
// У Gemini потолок запроса 20 МБ, а base64 раздувает файл на треть.
const REF_MAX_SIDE = 2048
const REF_MAX_BYTES = 4_000_000
async function loadRefForImage(assetId: string): Promise<string> {
  const asset = getAsset(db, assetId)
  if (!asset) throw new Error(t('app.errors.refMissing'))
  const data = readFileSync(assetPath(assetsDir, asset))
  const original = `data:${asset.mime};base64,${data.toString('base64')}`
  if (data.byteLength <= REF_MAX_BYTES && Math.max(asset.width, asset.height) <= REF_MAX_SIDE)
    return original
  let img = nativeImage.createFromBuffer(data)
  // nativeImage читает только PNG/JPEG
  if (img.isEmpty()) return original
  const { width, height } = img.getSize()
  const side = Math.max(width, height)
  if (side > REF_MAX_SIDE) {
    const k = REF_MAX_SIDE / side
    img = img.resize({
      width: Math.round(width * k),
      height: Math.round(height * k),
      quality: 'best'
    })
  }
  let buf = img.toPNG()
  let mime = 'image/png'
  if (buf.byteLength > REF_MAX_BYTES) {
    buf = img.toJPEG(90)
    mime = 'image/jpeg'
  }
  log.info('gen', 'ref shrunk', { assetId, from: data.byteLength, to: buf.byteLength })
  return `data:${mime};base64,${buf.toString('base64')}`
}

// Общая очередь генераций досок и бенчмарка.
// RB_NO_STREAM=1 выключает частичные превью: генерации идут обычным запросом.
const queue = createGenQueue({
  db,
  assetsDir,
  generate: async (req, opts, kind) => {
    const key = getKey('image')
    if (!key) throw new Error(noKey())
    const stream =
      !process.env.RB_NO_STREAM &&
      (await listImageModels().then(
        (ms) => ms.find((m) => m.id === req.model)?.streaming === true,
        () => false
      ))
    const res = await openrouter.generateImage(key, { ...req, stream }, opts)
    log.info(kind, 'image', {
      model: req.model,
      quality: req.quality,
      resolution: req.resolution,
      aspect: req.aspect_ratio,
      background: req.background,
      refs: req.input_references?.length ?? 0,
      // фактически: с референсами стрима нет, даже если модель его умеет
      stream: res.streamed === true,
      cost: res.costUsd,
      bytes: res.images[0]?.data.byteLength
    })
    return res
  },
  loadRef: loadRefForImage,
  onUpdate: (kind) => broadcast(kind === 'gen' ? 'gen:update' : 'bench:update'),
  log: (level, msg, data) => log[level]('queue', msg, data),
  // окно закрыли, пока шли генерации: выходим, когда доделались
  onIdle: () => quitIfIdle()
})

// Вызовы агентов (ключ chat): разбор референсов, сборка промптов, выводы. Это творческая работа
// сильной модели, поэтому идёт ключом чата, а не служебным.
const agentCall = agents.withToolFallback(
  (req) => {
    const key = getKey('chat')
    if (!key) return Promise.reject(new Error(noKey()))
    return openrouter.streamChat(key, req, () => {})
  },
  (model) => log.info('agents', 'retry without tool_choice', { model })
)

const refAnalyzer = agents.createRefAnalyzer({
  db,
  call: agentCall,
  loadImage: loadImageForLlm,
  model: () => settings().agentModel,
  onUpdate: () => broadcast('agents:update'),
  log: (level, msg, data) => log[level]('agents', msg, data)
})

const agentRunner = agents.createAgentRunner({
  db,
  call: agentCall,
  model: () => settings().agentModel,
  context: (boardId, imageModel) => boardContext(db, boardId, imageModel),
  onUpdate: () => broadcast('agents:update'),
  onQueued: (boardId) => {
    // на доске появились версии агента и их генерации
    broadcast('chat:update', boardId)
    broadcast('gen:update')
    broadcast('references:update')
    queue.kick()
  },
  onSettled: () => quitIfIdle(),
  log: (level, msg, data) => log[level]('agents', msg, data)
})

// Обновления только в упакованном приложении. RB_UPDATE_URL — свой сервер (generic) вместо GitHub:
// так сценарий «нашла N+1 → скачала → поставила» проверяется локально, без релиза.
function updaterFor(): typeof autoUpdater | null {
  if (!app.isPackaged) return null
  if (process.env.RB_UPDATE_URL)
    autoUpdater.setFeedURL({ provider: 'generic', url: process.env.RB_UPDATE_URL })
  autoUpdater.logger = null
  return autoUpdater
}
const updates = createUpdateService({
  updater: updaterFor(),
  onState: (s) => broadcast('update:state', s),
  log: (level, msg, data) => log[level]('update', msg, data)
})

// Окно закрыто, генерации и сборки промптов агентов доделаны: выходим.
function quitIfIdle(): void {
  if (BrowserWindow.getAllWindows().length || queue.busy() || agentRunner.busy()) return
  log.info('app', 'background work done, quit')
  app.quit()
}

// Отметки на карточках ленты: частичное превью, банк, уроки, агент.
function decorateFeed(feed: GenFeed): GenFeed {
  const marks = bank.feedMarks(
    db,
    feed.generations.filter((g) => g.status === 'done').map((g) => g.id)
  )
  const byAgent = agents.agentMarks(
    db,
    feed.generations.map((g) => g.id)
  )
  for (const g of feed.generations) {
    g.partial = queue.partial(g.id)?.index ?? null
    g.bank = marks.bank.get(g.id) ?? null
    g.lessons = marks.lessons.get(g.id) ?? 0
    g.agent = byAgent.get(g.id) ?? null
  }
  return feed
}

// pm-notes.md рядом с базой обновляется после каждого изменения заметок.
function syncNotesFile(): void {
  try {
    writeFileSync(notesFile, ws.notesMarkdown(ws.listNotes(db)))
  } catch (err) {
    log.error('notes', 'pm-notes.md write failed', { err })
  }
}

// Копия ассета под информативным именем. Папка по хешу: одинаковые имена разных картинок не путаются.
function exportCopy(assetId: string, name: string): string {
  const asset = getAsset(db, assetId)
  if (!asset) throw new Error(t('app.main.assetMissing', { id: assetId }))
  const dir = join(exportsDir, asset.id.slice(0, 12))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, safeFileName(name, `${asset.id}.${asset.ext}`))
  if (!existsSync(file)) copyFileSync(assetPath(assetsDir, asset), file)
  return file
}

// Файлы картинок, на которые после удаления больше никто не ссылается. Ошибка чистки не мешает удалению.
function cleanAssets(reason: string, candidates: string[]): void {
  try {
    const removed = removeUnreferenced(db, assetsDir, exportsDir, candidates)
    log.info('assets', 'cleaned', {
      reason,
      candidates: candidates.length,
      removed: removed.length
    })
  } catch (err) {
    log.error('assets', 'clean failed', { reason, err })
  }
}

const brief = (args: unknown[]): string => {
  const s = JSON.stringify(args) ?? ''
  return s.length > 300 ? `${s.slice(0, 300)}…` : s
}

// Каждый IPC-вызов в лог: канал, время, аргументы (обрезанные), ошибка со stack.
function handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: never[]) => unknown): void {
  ipcMain.handle(channel, async (e, ...args: unknown[]) => {
    const started = Date.now()
    try {
      const res = await fn(e, ...(args as never[]))
      log.debug('ipc', channel, { ms: Date.now() - started, args: brief(args) })
      return res
    } catch (err) {
      log.error('ipc', channel, { ms: Date.now() - started, args: brief(args), err })
      throw err
    }
  })
}

function registerIpc(): void {
  handle('keys:status', (): KeyStatus[] => keyStore.status())

  handle('keys:check', async (_e, slot: KeySlot) => {
    const key = keyStore.get(slot)
    if (!key) return { ok: false, error: noKey() }
    try {
      return { ok: true, value: await openrouter.getKeyInfo(key) }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })

  // Новый ключ проверяется через /key до сохранения: ключ, который OpenRouter не принял, не пишем.
  // Сеть недоступна — сохраняем с предупреждением, проверить можно позже.
  handle('keys:set', async (_e, slot: KeySlot, key: string): Promise<KeySaveResult> => {
    const value = key.trim()
    if (!value) return { ok: false, error: t('app.keys.empty') }
    try {
      const info = await openrouter.getKeyInfo(value)
      keyStore.set(slot, value)
      log.info('keys', 'set', { slot, checked: true })
      broadcast('keys:update')
      return { ok: true, value: { info, warning: null } }
    } catch (e) {
      if (e instanceof OpenRouterError && (e.status === 401 || e.status === 403))
        return { ok: false, error: t('app.keys.rejected', { error: errorText(e) }) }
      keyStore.set(slot, value)
      log.warn('keys', 'set unchecked', { slot, err: e })
      broadcast('keys:update')
      return {
        ok: true,
        value: { info: null, warning: t('app.keys.unchecked', { error: errorText(e) }) }
      }
    }
  })

  handle('keys:clear', (_e, slot: KeySlot) => {
    keyStore.clear(slot)
    log.info('keys', 'clear', { slot })
    broadcast('keys:update')
    return keyStore.status()
  })

  handle('models:list', async () => {
    try {
      return { ok: true, value: await listImageModels() }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })

  handle('bench:start', (_e, input: BenchInput) => {
    const key = getKey('image')
    if (!key) return { ok: false, error: noKey() }
    if (!input.prompt.trim() || !input.cells.length)
      return { ok: false, error: t('app.bench.emptyInput') }
    const batchId = createBatch(db, input)
    log.info('bench', 'start', {
      batchId,
      cells: input.cells.length,
      aspect: input.aspectRatio,
      promptChars: input.prompt.length
    })
    broadcast('bench:update')
    // ячейки идут через общую очередь: вместе с генерациями досок не больше 3 запросов
    queue.kick()
    return { ok: true, value: batchId }
  })

  handle('bench:list', () => listBatches(db))

  handle('tree:list', () => ws.listTree(db))
  handle('tree:createProject', (_e, name: string) => ws.createProject(db, name))
  handle('tree:renameProject', (_e, id: string, name: string) => ws.renameProject(db, id, name))
  handle('tree:deleteProject', (_e, id: string) => {
    const boards = (
      db.prepare('SELECT id FROM boards WHERE project_id = ?').all(id) as { id: string }[]
    ).map((b) => b.id)
    queue.abortBoards(boards)
    // наборы контекста удаляются вместе с проектом: их картинки, если больше никому не нужны, чистим
    const candidates = [...gen.boardAssets(db, boards), ...ctxSets.projectContextAssets(db, id)]
    ws.deleteProject(db, id)
    cleanAssets('project deleted', candidates)
    syncNotesFile()
    broadcast('gen:update')
    // записи банка и уроки поднялись в «Общее»
    broadcast('bank:update')
    broadcast('lessons:update')
    broadcast('context:update')
    broadcast('packs:update')
    // версии агентов на досках проекта удалились вместе с досками
    broadcast('agents:update')
  })
  handle('tree:createBoard', (_e, projectId: string, name: string) =>
    ws.createBoard(db, projectId, name)
  )
  handle('tree:renameBoard', (_e, id: string, name: string) => ws.renameBoard(db, id, name))
  handle('tree:deleteBoard', (_e, id: string) => {
    // идущие генерации доски обрываем: за неготовые картинки денег не берут
    queue.abortBoards([id])
    const candidates = gen.boardAssets(db, [id])
    ws.deleteBoard(db, id)
    cleanAssets('board deleted', candidates)
    syncNotesFile()
    broadcast('gen:update')
    broadcast('bank:update')
    broadcast('lessons:update')
    broadcast('agents:update')
  })

  handle('notes:list', () => ws.listNotes(db))
  handle('notes:add', (_e, input: { kind: NoteKind; text: string; scope: Scope }) => {
    const note = ws.addNote(db, input)
    syncNotesFile()
    return note
  })
  handle('notes:setDone', (_e, id: number, done: boolean) => {
    ws.setNoteDone(db, id, done)
    syncNotesFile()
  })
  handle('notes:remove', (_e, id: number) => {
    ws.deleteNote(db, id)
    syncNotesFile()
  })
  handle('notes:openFile', async () => {
    if (!existsSync(notesFile)) syncNotesFile()
    await shell.openPath(notesFile)
  })

  handle('asset:save', async (e, assetId: string, name: string) => {
    const asset = getAsset(db, assetId)
    if (!asset) return { ok: false, error: t('app.assets.fileMissing') }
    const opts = {
      defaultPath: join(app.getPath('downloads'), safeFileName(name)),
      filters: [{ name: t('app.assets.imageFilter'), extensions: [asset.ext] }]
    }
    const win = BrowserWindow.fromWebContents(e.sender)
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return { ok: true, value: null }
    copyFileSync(assetPath(assetsDir, asset), res.filePath)
    log.info('assets', 'saved', { assetId, path: res.filePath })
    return { ok: true, value: res.filePath }
  })

  handle('asset:upload', (_e, data: Uint8Array, kind: AssetKind) => {
    if (!(data instanceof Uint8Array) || !data.byteLength)
      return { ok: false, error: t('app.assets.emptyFile') }
    if (data.byteLength > 30_000_000) return { ok: false, error: t('app.assets.tooBig') }
    try {
      const a = saveAsset(db, assetsDir, data, kind === 'annotation' ? 'annotation' : 'upload')
      log.info('assets', 'upload', {
        id: a.id,
        kind: a.kind,
        bytes: a.bytes,
        w: a.width,
        h: a.height
      })
      return { ok: true, value: { id: a.id, width: a.width, height: a.height, mime: a.mime } }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })

  handle('chat:list', (_e, boardId: string) => listMessages(db, boardId))
  handle('chat:versions', (_e, boardId: string) => listVersions(db, boardId))
  handle('chat:estimate', async (_e, input: ChatPreviewInput) => {
    try {
      return await estimateLlm(await chat.preview(input), typicalCompletion(db, input.model))
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('chat:models', async () => {
    try {
      return { ok: true, value: await listChatModels() }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('chat:send', (_e, input: ChatSendInput) => {
    if (!getKey('chat')) return { ok: false, error: noKey() }
    try {
      const turn = chat.send(input)
      if (input.attachments.length) broadcast('references:update')
      log.info('chat', 'send', {
        boardId: input.boardId,
        model: input.model,
        chars: input.text.length,
        attachments: input.attachments.length,
        fromVersion: input.fromVersionId,
        imageModel: input.imageModel,
        agentId: input.agentId ?? null
      })
      turn.done.then(() => {
        const m = db
          .prepare('SELECT status, error, cost_usd FROM messages WHERE id = ?')
          .get(turn.assistant.id) as
          { status: string; error: string | null; cost_usd: number | null } | undefined
        ;(m?.status === 'done' ? log.info : log.warn)('chat', 'turn finished', {
          messageId: turn.assistant.id,
          ...m
        })
      })
      return { ok: true, value: { user: turn.user, assistant: turn.assistant } }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('chat:retry', (_e, messageId: string, model: string, imageModel?: string) => {
    if (!getKey('chat')) return { ok: false, error: noKey() }
    try {
      const turn = chat.retry(messageId, model, imageModel)
      log.info('chat', 'retry', { messageId, model })
      return { ok: true, value: turn.assistant }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('chat:stop', (_e, messageId: string) => {
    log.info('chat', 'stop', { messageId })
    chat.stop(messageId)
  })

  handle('gen:start', (_e, input: GenStartInput) => {
    if (!getKey('image')) return { ok: false, error: noKey() }
    try {
      const started = gen.enqueue(db, input)
      if (input.refs.length) broadcast('references:update')
      log.info('gen', 'start', {
        boardId: input.boardId,
        version: started.version.number,
        newVersion: started.version.id !== input.versionId,
        n: started.ids.length,
        ...input.params,
        refs: input.refs.length,
        promptChars: input.prompt.length
      })
      queue.kick()
      return { ok: true, value: started }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('gen:list', (_e, scope: Scope) => decorateFeed(gen.listFeed(db, scope)))
  handle('gen:cancel', (_e, id: string) => {
    log.info('gen', 'cancel', { id })
    queue.cancel(id)
  })
  handle('gen:cancelQueued', (_e, boardId: string) => {
    const n = queue.cancelQueued(boardId)
    log.info('gen', 'cancel queued', { boardId, n })
    return n
  })
  handle('gen:retry', (_e, id: string) => {
    log.info('gen', 'retry', { id })
    gen.retry(db, id)
    queue.kick()
    broadcast('gen:update')
  })
  handle('gen:remove', (_e, id: string) => {
    const assetId = gen.remove(db, id)
    log.info('gen', 'remove', { id, assetId })
    if (assetId) cleanAssets('generation removed', [assetId])
    broadcast('gen:update')
  })
  handle('gen:estimate', (_e, p: Pick<GenParams, 'model' | 'quality' | 'resolution'>) =>
    gen.estimate(db, p)
  )
  handle('gen:stats', () => gen.stats(db))

  handle('presets:list', () => gen.listPresets(db))
  handle('presets:create', (_e, input: Omit<Preset, 'id' | 'builtin'>) =>
    gen.createPreset(db, input)
  )
  handle('presets:remove', (_e, id: string) => gen.deletePreset(db, id))

  // ---- назначения ----
  handle('purposes:list', () => purposes.listLocalized(db))
  handle('purposes:save', (_e, p: Omit<Purpose, 'id' | 'builtin'> & { id?: string }) => {
    const saved = purposes.savePurpose(db, p)
    log.info('purposes', p.id ? 'update' : 'create', { id: saved.id, label: saved.label })
    broadcast('purposes:update')
    return saved
  })
  handle('purposes:remove', (_e, id: string) => {
    purposes.deletePurpose(db, id)
    broadcast('purposes:update')
    broadcast('bank:update')
  })
  handle('purposes:reset', (_e, id: string) => {
    purposes.resetPurpose(db, id)
    broadcast('purposes:update')
  })
  handle('purposes:setBoardDefaults', (_e, boardId: string, ids: string[]) => {
    purposes.setBoardDefaults(db, boardId, ids)
    broadcast('purposes:update')
  })

  // ---- банк и «В работу» ----
  const exportDeps = (): bank.ExportDeps => ({
    exportDir: settings().exportDir,
    assetsDir,
    render: renderCrop
  })
  const bankChanged = (): void => {
    broadcast('bank:update')
    // отметки на карточках ленты
    broadcast('gen:update')
  }
  handle('bank:list', (_e, q: BankQuery) => bank.listBank(db, q))
  handle('bank:get', (_e, id: string) => bank.getEntry(db, id))
  handle('bank:add', (_e, generationId: string) => {
    try {
      const entry = bank.addToBank(db, generationId)
      log.info('bank', 'add', { id: entry.id, generationId })
      analyzer.kick()
      bankChanged()
      return { ok: true, value: entry }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('bank:toWork', (_e, input: WorkInput) => {
    try {
      const entry = bank.setWork(db, input)
      const res = bank.exportEntry(db, entry.id, exportDeps())
      log.info('bank', 'to work', {
        id: entry.id,
        purposes: input.purposeIds,
        files: res.entry.exports.length,
        errors: res.errors
      })
      analyzer.kick()
      bankChanged()
      return { ok: true, value: res }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('bank:unwork', (_e, id: string) => {
    bank.unwork(db, id)
    log.info('bank', 'unwork', { id })
    bankChanged()
  })
  handle('bank:update', (_e, id: string, patch: BankPatch) => {
    const entry = bank.updateEntry(db, id, patch)
    bankChanged()
    return entry
  })
  handle('bank:remove', (_e, id: string) => {
    const candidates = bank.removeEntry(db, id)
    log.info('bank', 'remove', { id })
    cleanAssets('bank entry removed', candidates)
    bankChanged()
  })
  handle('bank:reanalyze', (_e, id: string) => {
    bank.requestAnalysis(db, id)
    analyzer.kick()
    broadcast('bank:update')
  })
  handle('bank:startBoard', (_e, id: string, projectId: string) => {
    const board = bank.startBoardFrom(db, id, projectId)
    log.info('bank', 'start board', { id, boardId: board.id })
    return board
  })
  handle('bank:showFile', (_e, path: string) => {
    // только файлы, которые выгрузили мы
    if (db.prepare('SELECT 1 FROM exports WHERE path = ?').get(path)) shell.showItemInFolder(path)
  })

  // ---- подборки «В работе» ----
  const packsChanged = (): void => {
    broadcast('packs:update')
    bankChanged()
  }
  const packResult = (
    what: string,
    run: () => PackResult
  ): { ok: true; value: PackResult } | { ok: false; error: string } => {
    try {
      const res = run()
      log.info('packs', what, { id: res.pack.id, count: res.pack.count, errors: res.errors })
      // записи, созданные из генераций, ждут автоанализа
      analyzer.kick()
      packsChanged()
      return { ok: true, value: res }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }
  handle('packs:list', (_e, scope: Scope) => packs.listPacks(db, scope, settings().exportDir))
  handle('packs:create', (_e, input: PackCreateInput) =>
    packResult('create', () => packs.createPack(db, input, exportDeps()))
  )
  handle('packs:add', (_e, input: PackAddInput) =>
    packResult('add', () => packs.addToPack(db, input, exportDeps()))
  )
  handle('packs:update', (_e, id: string, patch: PackPatch) =>
    packResult('update', () => packs.updatePack(db, id, patch, exportDeps()))
  )
  handle('packs:remove', (_e, id: string) => {
    packs.removePack(db, id)
    log.info('packs', 'remove', { id })
    packsChanged()
  })
  handle('packs:removeEntry', (_e, entryId: string) => {
    packs.unpackEntry(db, entryId)
    packsChanged()
  })
  handle('packs:open', async (_e, id: string) => {
    try {
      // сначала досинхронизируем: файлы могли быть удалены руками или добавлены записи
      const { pack } = packs.exportPack(db, id, exportDeps())
      const err = await shell.openPath(pack.dir)
      return err ? { ok: false, error: err } : { ok: true, value: pack.dir }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })

  // ---- уроки ----
  handle('lessons:list', (_e, scope: Scope) => lessons.listLessons(db, scope))
  handle('lessons:forBoard', (_e, boardId: string, imageModel: string | null) =>
    lessons.lessonsForBoard(db, boardId, imageModel)
  )
  handle('lessons:distill', async (_e, input: DistillInput) => {
    try {
      const model = settings().metaModel
      const res = await lessons.distill(db, input, {
        call: metaCall,
        model,
        loadImage: loadImageForLlm
      })
      log.info('lessons', 'distill', { generationId: input.generationId, model, cost: res.costUsd })
      return { ok: true, value: res }
    } catch (e) {
      log.warn('lessons', 'distill failed', { generationId: input.generationId, err: e })
      return { ok: false, error: errorText(e) }
    }
  })
  handle('lessons:create', (_e, input: LessonInput) => {
    const lesson = lessons.createLesson(db, input)
    log.info('lessons', 'create', { id: lesson.id, scopes: lesson.scopeLabels })
    broadcast('lessons:update')
    broadcast('gen:update')
    return lesson
  })
  handle('lessons:update', (_e, id: string, patch: LessonPatch) => {
    lessons.updateLesson(db, id, patch)
    broadcast('lessons:update')
  })
  handle('lessons:remove', (_e, id: string) => {
    cleanAssets('lesson removed', lessons.removeLesson(db, id))
    broadcast('lessons:update')
    broadcast('gen:update')
  })
  handle('lessons:setBoardOff', (_e, boardId: string, lessonId: string, off: boolean) => {
    lessons.setBoardOff(db, boardId, lessonId, off)
    broadcast('lessons:update')
  })

  // ---- банки ассетов ----
  handle('pinned:list', (_e, scope: Scope) => library.listPinned(db, scope))
  handle('pinned:add', (_e, input: PinInput) => {
    const pin = library.pinAsset(db, input)
    log.info('library', 'pin', { id: pin.id, scope: pin.scopeLabel })
    broadcast('pinned:update')
    return pin
  })
  handle('pinned:update', (_e, id: string, patch: { label?: string | null; scope?: Scope }) => {
    library.updatePin(db, id, patch)
    broadcast('pinned:update')
  })
  handle('pinned:remove', (_e, id: string) => {
    cleanAssets('unpinned', library.unpin(db, id))
    broadcast('pinned:update')
  })
  handle('references:list', (_e, scope: Scope) => library.listReferences(db, scope))
  handle('references:add', (_e, assetId: string, scope: Scope) => {
    library.addReference(db, assetId, scope)
    broadcast('references:update')
  })
  handle('references:remove', (_e, assetId: string, scope: Scope) => {
    cleanAssets('reference removed', library.removeReference(db, assetId, scope))
    broadcast('references:update')
  })

  // ---- правила LLM ----
  handle('rules:list', (_e, scope: Scope) => rules.listRules(db, scope))
  handle('rules:forBoard', (_e, boardId: string) => rules.rulesForBoard(db, boardId))
  handle('rules:distill', async (_e, input: RuleDistillInput) => {
    try {
      const model = settings().metaModel
      const res = await rules.distillRule(db, input, { call: metaCall, model })
      log.info('rules', 'distill', { kind: input.kind, model, cost: res.costUsd })
      return { ok: true, value: res }
    } catch (e) {
      log.warn('rules', 'distill failed', { kind: input.kind, err: e })
      return { ok: false, error: errorText(e) }
    }
  })
  handle('rules:create', (_e, input: RuleInput) => {
    const rule = rules.createRule(db, input)
    log.info('rules', 'create', { id: rule.id, kind: rule.kind, scope: rule.scopeLabel })
    broadcast('rules:update')
    return rule
  })
  handle('rules:update', (_e, id: string, patch: RulePatch) => {
    rules.updateRule(db, id, patch)
    broadcast('rules:update')
  })
  handle('rules:remove', (_e, id: string) => {
    rules.removeRule(db, id)
    log.info('rules', 'remove', { id })
    broadcast('rules:update')
  })
  handle('rules:setBoardOff', (_e, boardId: string, ruleId: string, off: boolean) => {
    rules.setRuleOff(db, boardId, ruleId, off)
    broadcast('rules:update')
  })

  // ---- расходы ----
  handle('spend:report', (_e, sinceMs: number | null) => spendReport(db, sinceMs))

  // ---- контекст проекта ----
  const contextChanged = (): void => broadcast('context:update')
  handle('context:list', (_e, scope: Scope) => ctxSets.listSets(db, scope))
  handle('context:forBoard', (_e, boardId: string) => ctxSets.contextInfo(db, boardId))
  handle('context:images', (_e, boardId: string) => ctxSets.contextImageRefs(db, boardId))
  handle('context:createSet', (_e, input: ContextSetInput) => {
    const set = ctxSets.createSet(db, input)
    log.info('context', 'create set', { id: set.id, scope: set.scopeLabel })
    contextChanged()
    return set
  })
  handle('context:updateSet', (_e, id: string, patch: ContextSetPatch) => {
    ctxSets.updateSet(db, id, patch)
    contextChanged()
  })
  handle('context:removeSet', (_e, id: string) => {
    cleanAssets('context set removed', ctxSets.removeSet(db, id))
    log.info('context', 'remove set', { id })
    contextChanged()
  })
  handle('context:addItem', (_e, input: ContextItemInput) => {
    const item = ctxSets.addItem(db, input)
    log.info('context', 'add item', {
      id: item.id,
      set: item.setId,
      chars: item.text.length,
      images: item.images.length
    })
    contextChanged()
    return item
  })
  handle('context:updateItem', (_e, id: string, patch: ContextItemPatch) => {
    cleanAssets('context item updated', ctxSets.updateItem(db, id, patch))
    contextChanged()
  })
  handle('context:removeItem', (_e, id: string) => {
    cleanAssets('context item removed', ctxSets.removeItem(db, id))
    contextChanged()
  })
  handle('context:copyItem', (_e, id: string, target: ContextTarget) => {
    const item = ctxSets.copyItem(db, id, target)
    log.info('context', 'copy item', { id, to: item.setId })
    contextChanged()
    return item
  })
  handle('context:copySet', (_e, id: string, projectId: string | null) => {
    const set = ctxSets.copySet(db, id, projectId)
    log.info('context', 'copy set', { id, to: set.scopeLabel, items: set.items.length })
    contextChanged()
    return set
  })
  handle('context:setBoardOff', (_e, boardId: string, setId: string, off: boolean) => {
    ctxSets.setBoardOff(db, boardId, setId, off)
    contextChanged()
  })
  handle('context:distill', async (_e, input: DistillThesisInput) => {
    try {
      const model = settings().metaModel
      const res = await ctxSets.distillThesis(db, input, { call: metaCall, model })
      log.info('context', 'distill', { model, cost: res.costUsd })
      return { ok: true, value: res }
    } catch (e) {
      log.warn('context', 'distill failed', { err: e })
      return { ok: false, error: errorText(e) }
    }
  })

  // ---- агенты ----
  const agentsChanged = (): void => broadcast('agents:update')
  handle('agents:list', () => agents.listAgents(db))
  handle('agents:create', (_e, input: AgentInput) => {
    const agent = agents.createAgent(db, input)
    log.info('agents', 'create', { id: agent.id, name: agent.name })
    agentsChanged()
    return agent
  })
  handle('agents:update', (_e, id: string, patch: AgentPatch) => {
    const agent = agents.updateAgent(db, id, patch)
    agentsChanged()
    // имя агента стоит на карточках ленты
    if (patch.name !== undefined) broadcast('gen:update')
    return agent
  })
  handle('agents:remove', (_e, id: string) => {
    cleanAssets('agent removed', agents.removeAgent(db, id))
    log.info('agents', 'remove', { id })
    agentsChanged()
    broadcast('gen:update')
  })
  handle('agents:refs', (_e, agentId: string) => agents.listRefs(db, agentId))
  handle('agents:addRefs', (_e, agentId: string, assetIds: string[]) => {
    const refs = agents.addRefs(db, agentId, assetIds)
    log.info('agents', 'add refs', { agentId, n: assetIds.length })
    refAnalyzer.kick()
    agentsChanged()
    return refs
  })
  handle('agents:updateRef', (_e, id: string, patch: AgentRefPatch) => {
    agents.updateRef(db, id, patch)
    agentsChanged()
  })
  handle('agents:removeRef', (_e, id: string) => {
    cleanAssets('agent ref removed', agents.removeRef(db, id))
    agentsChanged()
  })
  handle('agents:reanalyzeRef', (_e, id: string) => {
    agents.requestRefAnalysis(db, id)
    refAnalyzer.kick()
    agentsChanged()
  })
  handle('agents:run', (_e, input: AgentRunInput) => {
    if (!getKey('chat')) return { ok: false, error: noKey() }
    if (!getKey('image')) return { ok: false, error: noKey() }
    try {
      const run = agentRunner.start(input)
      log.info('agents', 'run', {
        id: run.id,
        agentId: input.agentId,
        boardId: input.boardId,
        mode: input.mode,
        refs: run.refIds.length,
        variants: input.variants,
        n: input.n,
        ...input.params,
        taskChars: input.task.length
      })
      agentsChanged()
      return { ok: true, value: run }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('agents:estimate', async (_e, input: AgentRunInput) => {
    try {
      const model = settings().agentModel
      // новая доска ещё не создана: без её контекста
      const board =
        input.boardId && db.prepare('SELECT 1 FROM boards WHERE id = ?').get(input.boardId)
      const req = agents.previewCompose(
        db,
        input,
        model,
        board ? boardContext(db, input.boardId, input.params.model) : []
      )
      return await estimateLlm(req, {
        tokens: 300 + agents.VARIANT_TOKENS_TYPICAL * input.variants,
        samples: 0
      })
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('agents:runs', (_e, agentId: string) => agents.listRuns(db, agentId))
  handle('agents:retryRun', (_e, id: string) => {
    if (!getKey('chat')) return { ok: false, error: noKey() }
    try {
      const run = agentRunner.retry(id)
      log.info('agents', 'retry run', { id })
      agentsChanged()
      return { ok: true, value: run }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('agents:removeRun', (_e, id: string) => {
    agents.removeRun(db, id)
    agentsChanged()
  })
  handle('agents:feed', (_e, agentId: string) => decorateFeed(agents.listAgentFeed(db, agentId)))
  handle('agents:rate', (_e, input: AgentFeedbackInput) => {
    try {
      const fb = agents.rate(db, input)
      log.info('agents', 'rate', {
        agentId: fb.agentId,
        generationId: input.generationId,
        verdict: fb.verdict,
        chars: fb.comment.length
      })
      agentsChanged()
      // отметка на карточке ленты
      broadcast('gen:update')
      return { ok: true, value: fb }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  handle('agents:feedback', (_e, agentId: string) => agents.listFeedback(db, agentId))
  handle(
    'agents:updateFeedback',
    (_e, id: string, patch: { verdict?: Verdict; comment?: string }) => {
      agents.updateFeedback(db, id, patch)
      agentsChanged()
      broadcast('gen:update')
    }
  )
  handle('agents:removeFeedback', (_e, id: string) => {
    cleanAssets('agent feedback removed', agents.removeFeedback(db, id))
    agentsChanged()
    broadcast('gen:update')
  })
  handle('agents:distill', async (_e, agentId: string) => {
    try {
      const model = settings().agentModel
      const res = await agents.distillPlaybook(db, agentId, { call: agentCall, model })
      log.info('agents', 'distill', { agentId, model, cost: res.costUsd })
      return { ok: true, value: res }
    } catch (e) {
      log.warn('agents', 'distill failed', { agentId, err: e })
      return { ok: false, error: errorText(e) }
    }
  })

  // ---- настройки ----
  handle('settings:get', () => settings())
  handle('settings:setAgentModel', (_e, model: string) => {
    if (model.trim()) setSetting(db, 'agent_model', model.trim())
    return settings()
  })
  handle('settings:setChatModel', (_e, model: string) => {
    if (model.trim()) setSetting(db, 'chat_model', model.trim())
    return settings()
  })
  handle('settings:setLang', (_e, next: unknown) => {
    if (next === null) deleteSetting(db, 'ui_lang')
    else if (isLang(next)) setSetting(db, 'ui_lang', next)
    setLang(resolveLang(getSetting(db, 'ui_lang'), app.getLocale()))
    log.info('settings', 'lang', { lang: getLang(), choice: next })
    // заголовки pm-notes.md — на новом языке
    syncNotesFile()
    return settings()
  })
  handle('settings:setMetaModel', (_e, model: string) => {
    if (model.trim()) setSetting(db, 'meta_model', model.trim())
    return settings()
  })
  handle('settings:chooseExportDir', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: t('app.main.exportDirTitle'),
      defaultPath: settings().exportDir,
      properties: ['openDirectory', 'createDirectory']
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return null
    setSetting(db, 'export_dir', res.filePaths[0])
    log.info('settings', 'export dir', { dir: res.filePaths[0] })
    return settings()
  })
  handle('settings:openExportDir', async () => {
    const dir = settings().exportDir
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })

  ipcMain.on('asset:drag', (e, assetId: string, name: string) => {
    try {
      const file = exportCopy(assetId, name)
      let preview = nativeImage.createFromPath(file)
      if (preview.isEmpty()) preview = nativeImage.createFromPath(icon)
      e.sender.startDrag({ file, icon: preview.resize({ width: 96 }) })
      log.info('assets', 'drag-out', { assetId, file })
    } catch (err) {
      log.error('assets', 'drag-out failed', { assetId, err })
    }
  })

  const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error']
  ipcMain.on('log:write', (_e, level: LogLevel, scope: string, msg: string, data?: object) => {
    log.write(LEVELS.includes(level) ? level : 'info', `ui:${scope}`, String(msg), {
      ...(data ?? {})
    })
  })
  handle('update:state', () => updates.state())
  // Перезапуск оборвёт генерации и сборки агентов: без force сначала спрашиваем интерфейс.
  handle('update:install', async (_e, force?: boolean) => {
    const busy = queue.busy() + agentRunner.busy()
    if (busy && !force) return { busy }
    await updates.install()
    return { busy: 0 }
  })

  handle('log:openDir', async () => {
    await shell.openPath(log.dir)
  })
}

// Цвета шапки совпадают с хромом темы Dusk (src/renderer/src/assets/main.css).
const TITLEBAR = { color: '#c4c1b7', symbolColor: '#26251f', height: 44 }

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    title: 'Render Bender',
    backgroundColor: '#a9a69d',
    titleBarStyle: 'hidden',
    titleBarOverlay: TITLEBAR,
    // Упакованное приложение на Windows берёт иконку из exe (ICO с отдельными малыми размерами),
    // без этого в dev на панели задач была бы иконка Electron.
    ...(process.platform === 'linux' || is.dev ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.on('render-process-gone', (_e, details) =>
    log.error('renderer', 'process gone', { ...details })
  )
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) =>
    log.error('renderer', 'did-fail-load', { code, desc, url })
  )

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Dev-хук для проверки UI без рук: RB_SCREENSHOT=out.png [RB_SCREENSHOT_JS="…"] pnpm dev
  const shot = app.isPackaged ? undefined : process.env.RB_SCREENSHOT
  if (shot) {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    mainWindow.webContents.once('did-finish-load', async () => {
      await wait(1500)
      // упавший сценарий не должен вешать приложение: снимаем то, что есть, и выходим
      if (process.env.RB_SCREENSHOT_JS)
        await mainWindow.webContents
          .executeJavaScript(process.env.RB_SCREENSHOT_JS)
          .catch((err) => log.error('app', 'screenshot js failed', { err }))
      await wait(800)
      writeFileSync(shot, (await mainWindow.webContents.capturePage()).toPNG())
      log.info('app', 'screenshot', { shot })
      app.quit()
    })
  }

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.eugenesis.renderbender')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // rb-asset://<sha256> → файл из папки ассетов. CORS-заголовок нужен, чтобы canvas
  // (пометки, позже кропы) мог читать картинку с этого origin.
  protocol.handle('rb-asset', async (req) => {
    const asset = getAsset(db, new URL(req.url).hostname)
    if (!asset) {
      log.warn('assets', 'rb-asset 404', { url: req.url })
      return new Response('not found', { status: 404 })
    }
    const res = await net.fetch(pathToFileURL(assetPath(assetsDir, asset)).toString())
    const headers = new Headers(res.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Content-Type', asset.mime)
    return new Response(res.body, { status: res.status, headers })
  })

  protocol.handle('rb-partial', (req) => {
    const p = queue.partial(new URL(req.url).hostname)
    if (!p) return new Response('not found', { status: 404 })
    return new Response(new Uint8Array(p.data), { headers: { 'Content-Type': 'image/png' } })
  })

  // Разовый импорт ключей из .env.local (старые установки и dev) в пустое хранилище.
  // После ready: раньше safeStorage не шифрует.
  const imported = keyStore.importEnvFile([
    join(dataDir, '.env.local'),
    // изолированный dev-запуск (RB_DATA_DIR) не забирает ключи из корня: они и так в окружении
    ...(app.isPackaged || process.env.RB_DATA_DIR ? [] : [join(app.getAppPath(), '.env.local')])
  ])
  log.info('keys', 'ready', {
    imported,
    slots: keyStore.status().map((k) => `${k.slot}:${k.hint ? (k.sharedFrom ?? 'own') : '-'}`)
  })

  // язык до окна: preload спрашивает его синхронно
  setLang(resolveLang(getSetting(db, 'ui_lang'), app.getLocale()))
  ipcMain.on('i18n:lang', (e) => {
    e.returnValue = getLang()
  })
  log.info('i18n', 'lang', { lang: getLang(), system: app.getLocale() })
  recoverInterrupted()

  registerIpc()
  updates.start()
  // pm-notes.md всегда соответствует базе, даже если её меняли не через интерфейс.
  syncNotesFile()
  createWindow()
  // анализы банка и разборы референсов агентов, оборванные прошлым закрытием
  analyzer.kick()
  refAnalyzer.kick()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // Повторный запуск: показать окно этой копии или открыть новое, если генерации шли в фоне.
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return createWindow()
    if (win.isMinimized()) win.restore()
    win.focus()
  })
})

app.on('window-all-closed', () => {
  // Закрытие окна не обрывает генерации и сборку промптов агентов: приложение доделает их в фоне
  // и выйдет само (quitIfIdle).
  const busy = queue.busy() + agentRunner.busy()
  if (busy) {
    log.info('app', 'windows closed, generations continue in background', { busy })
    if (Notification.isSupported())
      new Notification({
        title: 'Render Bender',
        body: t('app.main.background', { busy })
      }).show()
    return
  }
  log.info('app', 'quit')
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
