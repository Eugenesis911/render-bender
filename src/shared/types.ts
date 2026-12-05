// Типы, общие для main, preload и renderer.
import type { Lang } from './i18n'
import type { Purpose, Rect } from './purposes'

export type KeySlot = 'chat' | 'image' | 'meta'

export interface KeyInfo {
  label: string | null
  usage: number | null
  usageDaily: number | null
  usageMonthly: number | null
  limit: number | null
  limitRemaining: number | null
  // остаток на аккаунте OpenRouter (общий для всех ключей); null, если ключу его не отдают
  balance: number | null
}

export interface KeyStatus {
  slot: KeySlot
  // последние 4 символа действующего ключа; null — ключа нет ни в одном слоте
  hint: string | null
  // своего ключа у слота нет, работает ключ этого слота
  sharedFrom: KeySlot | null
  // ключ из переменной окружения (dev): в настройках его не поменять
  fromEnv: boolean
  // шифрование недоступно (Linux без keyring): ключ лежит в keys.json открытым текстом
  plain: boolean
}

// Автообновление: off — выключено (dev); none — проверили, новее нет
export interface UpdateState {
  status: 'off' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  version: string | null
  percent: number | null
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

// Сохранение ключа: info — ответ /key; warning — сохранили, но проверить не смогли (нет сети)
export type KeySaveResult = Result<{ info: KeyInfo | null; warning: string | null }>

export type ParamSpec =
  | { type: 'enum'; values: string[] }
  | { type: 'range'; min: number; max: number }
  | { type: 'boolean' }

export interface ImageModel {
  id: string
  name: string
  params: Record<string, ParamSpec>
  // отдаёт частичные превью по SSE (stream: true)
  streaming: boolean
}

export interface BenchCell {
  model: string
  quality?: string
  resolution?: string
  background?: string
}

export interface BenchInput {
  prompt: string
  aspectRatio: string
  cells: BenchCell[]
}

export type RunStatus = 'queued' | 'running' | 'done' | 'failed'

export interface BenchRun {
  id: number
  batchId: string
  model: string
  quality: string | null
  resolution: string | null
  background: string | null
  status: RunStatus
  assetId: string | null
  width: number | null
  height: number | null
  costUsd: number | null
  latencyMs: number | null
  error: string | null
}

export interface BenchBatch {
  id: string
  prompt: string
  aspectRatio: string
  createdAt: number
  runs: BenchRun[]
}

export interface Board {
  id: string
  projectId: string
  name: string
  createdAt: number
  // назначения по умолчанию: подставляются в «В работу» и в компоновку для LLM
  defaultPurposeIds: string[]
  // доска начата от записи банка («Использовать как старт»)
  startBankId: string | null
}

export interface Project {
  id: string
  name: string
  color: string
  createdAt: number
  boards: Board[]
}

// Уровень, к которому привязаны заметки, уроки, банки: вся система, проект или доска.
export type ScopeLevel = 'org' | 'project' | 'board'

export interface Scope {
  level: ScopeLevel
  id: string | null
}

export type NoteKind = 'idea' | 'rule' | 'bug'

export interface PmNote {
  id: number
  kind: NoteKind
  text: string
  scope: Scope
  // «Общее», «Проект» или «Проект / Доска»
  scopeLabel: string
  createdAt: number
  doneAt: number | null
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

// ---- Чат доски ----

// Параметры генерации, которые LLM отдаёт отдельно от текста промпта (уходят в API, не в промпт).
export interface PromptParams {
  aspect_ratio?: string
  quality?: string
  n?: number
  background?: string
}

export interface PromptVersion {
  id: string
  boardId: string
  parentId: string | null
  // v1, v2… в пределах доски
  number: number
  title: string | null
  // JSON-промпт с отступами или обычный текст
  prompt: string
  params: PromptParams
  rationale: string | null
  messageId: string | null
  createdAt: number
}

export type MessagePart =
  | { type: 'text'; text: string }
  // вложение: картинка из хранилища с ролью («очки», «главный источник»)
  | { type: 'image'; assetId: string; label: string | null }
  // пользователь отвечает от конкретной версии промпта (ветка)
  | { type: 'version_ref'; versionId: string }
  // карточка промпта, которую LLM отдала через tool propose_prompt
  | { type: 'prompt'; versionId: string; toolCallId: string }

export type MessageStatus = 'streaming' | 'done' | 'failed' | 'stopped'

export interface ChatMessage {
  id: string
  boardId: string
  role: 'user' | 'assistant'
  parts: MessagePart[]
  model: string | null
  status: MessageStatus
  error: string | null
  costUsd: number | null
  promptTokens: number | null
  completionTokens: number | null
  // агент, которому адресовано сообщение пользователя или который ответил; null — общий арт-директор.
  // Имя — снимок: агента могли удалить
  agentId: string | null
  agentName: string | null
  createdAt: number
}

export interface ChatSendInput {
  boardId: string
  text: string
  attachments: { assetId: string; label: string | null }[]
  model: string
  fromVersionId: string | null
  // кто отвечает: агент со своими референсами и оценками; пусто — общий арт-директор
  agentId?: string | null
  // модель генерации из панели: уроки, привязанные к модели, действуют только при ней
  imageModel?: string
}

export interface ChatModel {
  id: string
  name: string
  // $ за миллион токенов
  promptPerM: number | null
  completionPerM: number | null
  // ступени прайса: от minPromptTokens входа действуют свои цены (Haiku 5.5 от 100k)
  tiers?: { minPromptTokens: number; promptPerM: number; completionPerM: number }[]
  // цена зависит от маршрута (openrouter/auto): заранее не посчитать
  variable?: boolean
}

// Оценка стоимости вызова LLM до отправки (src/main/estimate.ts)
export interface CostEstimate {
  usd: number
  inputUsd: number
  outputUsd: number
  inputTokens: number
  // из чего посчитан вход: символы текста и картинки
  inputChars: number
  inputImages: number
  outputTokens: number
  // на скольких прошлых ответах этой модели оценен выход; 0 — по другим моделям или по умолчанию
  outputSamples: number
}

// Следующий ход чата для оценки стоимости: новое сообщение ещё не отправлено
export interface ChatPreviewInput {
  boardId: string
  model: string
  agentId?: string | null
  imageModel?: string | null
  text: string
  images: number
}

export interface ChatDelta {
  boardId: string
  messageId: string
  text?: string
  // LLM начала собирать промпт инструментом
  tool?: string
  // сколько символов промпта уже собрано
  toolChars?: number
}

export interface UploadedAsset {
  id: string
  width: number
  height: number
  mime: string
}

// ---- Генерация ----

// Чем и в каком кадре генерировать. Модель и уровень выбирает пользователь (пресет),
// кадр и фон обычно приходят из версии промпта.
export interface GenParams {
  model: string
  aspectRatio: string
  quality: string | null
  resolution: string | null
  // null — auto
  background: string | null
}

// Референс генерации: картинка из хранилища и её роль («очки», «главный источник»).
export interface GenRef {
  assetId: string
  role: string
}

export interface GenStartInput {
  boardId: string
  // версия, из которой взят текст; если текст правили в панели, она станет родителем новой версии
  versionId: string | null
  prompt: string
  params: GenParams
  // сколько картинок: каждая — отдельный запрос
  n: number
  refs: GenRef[]
}

export interface GenStarted {
  version: PromptVersion
  ids: string[]
}

export interface Generation {
  id: string
  boardId: string
  boardName: string
  projectId: string
  projectName: string
  projectColor: string
  versionId: string
  versionNumber: number
  // номер картинки в пределах версии и кадра: _01, _02… в имени файла
  seq: number
  model: string
  aspectRatio: string
  quality: string | null
  resolution: string | null
  background: string | null
  refs: GenRef[]
  status: RunStatus
  assetId: string | null
  width: number | null
  height: number | null
  costUsd: number | null
  latencyMs: number | null
  error: string | null
  createdAt: number
  startedAt: number | null
  // номер последнего частичного превью при стриминге; картинка по rb-partial://<id>
  partial: number | null
  // имя для «Сохранить как» и перетаскивания наружу, есть только у готовых
  fileName: string | null
  // правила, которые дополнили промпт при запуске
  rules: { id: string; name: string }[]
  // запись банка и уроки из «Внимания» по этой картинке; дописывает IPC ленты
  bank?: GenBankMark | null
  lessons?: number
  // промпт этой картинки собрал агент: чей и как её оценили
  agent?: GenAgentMark | null
}

export interface GenAgentMark {
  agentId: string
  agentName: string
  verdict: Verdict | null
  comment: string | null
}

export interface GenBankMark {
  id: string
  status: BankStatus
  purposeIds: string[]
}

export interface GenFeed {
  generations: Generation[]
  // версии, к которым относятся генерации ленты
  versions: PromptVersion[]
  // лента обрезана по лимиту, показаны последние
  truncated: boolean
}

export interface GenStats {
  // по доскам: сколько готовых картинок и сколько потрачено на генерации доски
  boards: Record<string, { count: number; costUsd: number }>
}

export interface Preset {
  id: string
  name: string
  model: string
  quality: string | null
  resolution: string | null
  n: number
  builtin: boolean
}

export interface Estimate {
  // средняя цена картинки по последним генерациям той же модели и уровня
  avgUsd: number | null
  samples: number
}

// ---- Банк креативов и «В работу» ----

export type BankStatus = 'bank' | 'work'
export type AnalysisStatus = 'pending' | 'running' | 'done' | 'failed'

// Файл площадки в папке экспорта: кроп и ресайз под её размер.
export interface BankExport {
  purposeId: string
  path: string
  w: number
  h: number
  // файл на месте (его могли удалить или переместить руками)
  exists: boolean
}

// Запись банка: снимок генерации (картинка, промпт, параметры, референсы) и анализ LLM.
// Переживает удаление генерации, доски и проекта: тогда видна уровнем выше.
export interface BankEntry {
  id: string
  generationId: string | null
  assetId: string
  width: number
  height: number
  fileName: string
  projectId: string | null
  projectName: string
  projectColor: string | null
  boardId: string | null
  boardName: string
  versionNumber: number | null
  status: BankStatus
  takenToWorkAt: number | null
  // подборка «В работе», в которой лежит запись
  packId: string | null
  title: string | null
  description: string | null
  tags: string[]
  keywords: string[]
  journey: string | null
  analysis: AnalysisStatus
  analysisError: string | null
  prompt: string
  params: GenParams
  genRefs: GenRef[]
  chatRefs: { assetId: string; label: string | null }[]
  purposeIds: string[]
  // сдвиг кадра площадки 0…1 по свободной оси, по умолчанию 0.5 (центр)
  crops: Record<string, number>
  exports: BankExport[]
  createdAt: number
  updatedAt: number
}

export interface BankQuery {
  scope: Scope
  // полнотекстовый поиск: название, описание, теги, ключевые слова, путь, промпт
  text?: string
  status?: BankStatus | null
  purposeId?: string | null
  model?: string | null
  // id подборки или 'none' — записи без подборки
  pack?: string | null
}

export interface BankPatch {
  title?: string | null
  description?: string | null
  tags?: string[]
  keywords?: string[]
  journey?: string | null
  purposeIds?: string[]
}

// «В работу»: из ленты (generationId) или из банка (entryId).
export interface WorkInput {
  generationId?: string
  entryId?: string
  title: string | null
  purposeIds: string[]
  crops: Record<string, number>
}

export interface WorkResult {
  entry: BankEntry
  // площадки, которые не удалось выгрузить, с причиной
  errors: string[]
}

// ---- Подборки «В работе» ----

// Именованная группа записей в работе: своё назначение и своя папка с файлами.
export interface WorkPack {
  id: string
  name: string
  note: string | null
  projectId: string | null
  // пусто, если в подборке картинки из разных проектов
  projectName: string
  projectColor: string | null
  // папка подборки внутри папки экспорта и полный путь к ней
  folder: string
  dir: string
  purposeIds: string[]
  count: number
  // картинки для обложки: первые записи подборки
  covers: string[]
  createdAt: number
  updatedAt: number
}

// Новая подборка из выбранного: готовые генерации ленты и/или записи банка.
export interface PackCreateInput {
  name: string
  note: string | null
  purposeIds: string[]
  generationIds: string[]
  entryIds: string[]
}

export interface PackAddInput {
  packId: string
  generationIds: string[]
  entryIds: string[]
}

export interface PackPatch {
  name?: string
  note?: string | null
  purposeIds?: string[]
}

export interface PackResult {
  pack: WorkPack
  // что не удалось выгрузить, с причиной
  errors: string[]
}

// ---- Знания: уроки из «Внимания» ----

export type Sentiment = 'plus' | 'minus'

export interface Lesson {
  id: string
  sentiment: Sentiment
  // исходный комментарий пользователя
  comment: string
  // обобщённое правило, которое уходит в системный промпт чата
  rule: string
  // урок действует только при этой модели генерации
  model: string | null
  // область на картинке, в процентах
  region: Rect | null
  generationId: string | null
  assetId: string | null
  active: boolean
  // слова для подбора под бриф: LLM пишет их вместе с правилом, по-русски и по-английски
  keywords: string[]
  // всегда в промпте, даже когда уроков много и идёт подбор
  always: boolean
  scopes: Scope[]
  // «Общее», «Проект», «Проект / Доска» — по одной на уровень
  scopeLabels: string[]
  createdAt: number
}

export interface DistillInput {
  generationId: string
  sentiment: Sentiment
  comment: string
  region: Rect | null
  // картинка с обведённой областью, если область задана
  regionAssetId: string | null
  scopes: Scope[]
}

export interface Distilled {
  rule: string
  // LLM считает урок особенностью модели генерации
  modelSpecific: boolean
  keywords: string[]
  costUsd: number | null
}

export interface LessonInput {
  generationId: string | null
  sentiment: Sentiment
  comment: string
  rule: string
  model: string | null
  region: Rect | null
  scopes: Scope[]
  keywords?: string[]
}

export interface LessonPatch {
  rule?: string
  active?: boolean
  always?: boolean
  model?: string | null
  scopes?: Scope[]
}

// Урок на доске: выключен ли для неё, действует ли при выбранной модели, попал ли в промпт.
export interface BoardLesson {
  lesson: Lesson
  off: boolean
  applies: boolean
  // когда уроков больше лимита, в промпт идут только подобранные под бриф
  picked: boolean
}

// ---- Банки ассетов: закреплённые и референсы ----

export interface PinnedAsset {
  id: string
  assetId: string
  width: number
  height: number
  // что это: логотип, палитра, маскот; становится ролью, когда картинку подкладывают референсом
  label: string | null
  scope: Scope
  scopeLabel: string
  createdAt: number
}

export interface PinInput {
  assetId: string
  label: string | null
  scope: Scope
}

export type AssetOrigin = 'uploaded' | 'generated'

// Картинка, которую подавали в чат или генерацию. Одна на уровень, даже если подавали на разных досках.
export interface ReferenceAsset {
  assetId: string
  width: number
  height: number
  origin: AssetOrigin
  // сколько раз подавали: сообщение чата или запуск генерации
  uses: number
  scopeLabels: string[]
  // откуда взята, если это своя генерация и она ещё есть
  source: { boardId: string; projectId: string; boardName: string; versionNumber: number } | null
  lastUsedAt: number
  createdAt: number
}

// ---- Правила LLM ----

export type RuleKind = 'generation' | 'chat'

export interface LlmRule {
  id: string
  kind: RuleKind
  name: string
  // у правила генерации: блоки верхнего уровня JSON-промпта
  blocks: Record<string, unknown> | null
  // у правила общения: инструкция для арт-директора
  instruction: string | null
  // логика: чем руководствовались, как пришли, почему
  rationale: string | null
  sourceVersionIds: string[]
  // откуда собрано: «Логотип-ромб: v1 → v5»; версии могут исчезнуть вместе с доской
  sourceLabel: string | null
  active: boolean
  scope: Scope
  scopeLabel: string
  createdAt: number
  updatedAt: number
}

export interface RuleInput {
  kind: RuleKind
  name: string
  blocks: Record<string, unknown> | null
  instruction: string | null
  rationale: string | null
  sourceVersionIds?: string[]
  sourceLabel?: string | null
  scope: Scope
}

export interface RulePatch {
  name?: string
  blocks?: Record<string, unknown> | null
  instruction?: string | null
  rationale?: string | null
  active?: boolean
  scope?: Scope
}

// Из чего собрать правило: версия (с веткой до неё) или запись банка.
export interface RuleDistillInput {
  kind: RuleKind
  versionId: string | null
  entryId: string | null
  // что пользователь считает паттерном
  hint: string
}

export interface DistilledRule {
  name: string
  blocks: Record<string, unknown> | null
  instruction: string | null
  rationale: string | null
  sourceVersionIds: string[]
  sourceLabel: string | null
  costUsd: number | null
}

export interface BoardRule {
  rule: LlmRule
  off: boolean
}

// ---- Контекст проекта: тезисы и дизайн-системы ----

// main — «Основное» (по одному на проект и на «Общее»), design — именованная дизайн-система.
export type ContextKind = 'main' | 'design'

export interface ContextImage {
  assetId: string
  width: number
  height: number
  caption: string | null
}

// Тезис: мысль текстом и, по желанию, картинки к ней.
export interface ContextItem {
  id: string
  setId: string
  title: string | null
  text: string
  images: ContextImage[]
  // картинки тезиса уходят в чат модели каждый ход (стоят токенов); иначе только подписи
  vision: boolean
  active: boolean
  // откуда взят: «Логотип-ромб: чат» или «из набора „Брендбук“ · Brightwell»
  sourceLabel: string | null
  createdAt: number
  updatedAt: number
}

// Набор тезисов: «Основное» проекта или дизайн-система. projectId null — «Общее»: действует везде.
export interface ContextSet {
  id: string
  projectId: string | null
  kind: ContextKind
  name: string
  description: string | null
  active: boolean
  items: ContextItem[]
  // «Общее» или имя проекта
  scopeLabel: string
  createdAt: number
  updatedAt: number
}

// Набор на доске: выключен ли для неё.
export interface BoardContextSet {
  set: ContextSet
  off: boolean
}

// Что из контекста доски уходит модели: сколько символов, сколько картинок и что не влезло.
export interface BoardContextInfo {
  sets: BoardContextSet[]
  chars: number
  // тезисов не вошло в промпт из-за лимита
  dropped: number
  // картинок, которые видит модель
  visionImages: number
}

// Куда класть: конкретный набор или «Основное» уровня (проект либо «Общее»).
export interface ContextTarget {
  setId: string | null
  scope: Scope
}

export interface ContextImageInput {
  assetId: string
  caption: string | null
}

export interface ContextItemInput {
  target: ContextTarget
  title: string | null
  text: string
  images: ContextImageInput[]
  vision?: boolean
  sourceLabel?: string | null
}

export interface ContextItemPatch {
  title?: string | null
  text?: string
  images?: ContextImageInput[]
  vision?: boolean
  active?: boolean
  // перенос в другой набор
  setId?: string
}

export interface ContextSetInput {
  // null — «Общее»
  projectId: string | null
  name: string
  description?: string | null
}

export interface ContextSetPatch {
  name?: string
  description?: string | null
  active?: boolean
}

// Картинка контекста для выбора референсом в панель генерации и в чат.
export interface ContextImageRef {
  assetId: string
  width: number
  height: number
  caption: string | null
  setName: string
  itemTitle: string | null
}

export interface DistillThesisInput {
  // сообщение чата или любой текст, из которого нужен тезис
  text: string
  // что пользователь считает главным
  hint: string
  boardId: string | null
}

export interface DistilledThesis {
  title: string | null
  text: string
  costUsd: number | null
}

// ---- Агенты ----

// Как агент собирает промпт из референсов: смешивает блоки разных, держит выбранный стиль
// или сам выбирает один подходящий референс на вариант.
export type AgentMode = 'mix' | 'style' | 'auto'

// Оценка картинки агента: засчитана или нет.
export type Verdict = 'good' | 'bad'

// Специализированный арт-директор: обучен на разобранных референсах и оценках своих работ.
export interface Agent {
  id: string
  name: string
  // специализация: что делает, для кого, тон, обязательные элементы
  brief: string
  // назначение по умолчанию: цели и площадки
  purposeIds: string[]
  // выводы: что работает и что нет; собирает LLM из референсов и оценок, правится руками
  playbook: string | null
  playbookAt: number | null
  // доска последнего запуска
  boardId: string | null
  refs: number
  // разобранных и включённых
  refsReady: number
  good: number
  bad: number
  // оценок после последней сборки выводов
  freshFeedback: number
  // картинки для обложки: первые референсы
  covers: string[]
  createdAt: number
  updatedAt: number
}

export interface AgentInput {
  name: string
  brief?: string
  purposeIds?: string[]
}

export interface AgentPatch {
  name?: string
  brief?: string
  purposeIds?: string[]
  playbook?: string | null
  // выводы собраны LLM по текущим оценкам: счётчик новых оценок сбрасывается
  playbookDistilled?: boolean
}

// Референс агента: картинка и её разбор в JSON-дерево, блоки которого агент смешивает.
export interface AgentRef {
  id: string
  agentId: string
  assetId: string
  width: number
  height: number
  // как назвать этот стиль в списке
  title: string | null
  // в чём приём, 1–2 предложения
  summary: string | null
  // что пользователь считает важным в референсе: уходит в разбор и в сборку промптов
  note: string | null
  breakdown: Record<string, unknown> | null
  analysis: AnalysisStatus
  analysisError: string | null
  model: string | null
  costUsd: number | null
  // выключенный референс в промпты не идёт
  active: boolean
  // оценки картинок, в которых он использован
  good: number
  bad: number
  createdAt: number
  updatedAt: number
}

export interface AgentRefPatch {
  title?: string | null
  note?: string | null
  breakdown?: Record<string, unknown>
  active?: boolean
}

export interface AgentRunInput {
  agentId: string
  // куда лягут версии и генерации
  boardId: string
  // задача запуска; пусто — по специализации агента
  task: string
  mode: AgentMode
  // стили, выбранные для режима style
  refIds: string[]
  // сколько разных концептов собрать
  variants: number
  // картинок на концепт
  n: number
  params: GenParams
  // режим style: подать картинки выбранных референсов в модель генерации
  withImages: boolean
}

export type AgentRunStatus = 'composing' | 'done' | 'failed'

export interface AgentRunVersion {
  id: string
  number: number
  title: string | null
  idea: string | null
  usedRefs: string[]
}

// Запуск агента: LLM собирает промпты, они становятся версиями на доске и уходят в очередь.
export interface AgentRun {
  id: string
  agentId: string
  boardId: string | null
  boardName: string | null
  projectId: string | null
  task: string
  mode: AgentMode
  refIds: string[]
  variants: number
  n: number
  params: GenParams
  withImages: boolean
  status: AgentRunStatus
  error: string | null
  model: string | null
  costUsd: number | null
  versions: AgentRunVersion[]
  createdAt: number
  finishedAt: number | null
}

// Оценка картинки агента снимком: живёт и после удаления картинки из ленты.
export interface AgentFeedback {
  id: string
  agentId: string
  generationId: string | null
  assetId: string | null
  verdict: Verdict
  comment: string
  // название и идея концепта
  title: string | null
  idea: string | null
  prompt: string
  task: string | null
  mode: AgentMode | null
  usedRefs: string[]
  // модель генерации
  model: string | null
  createdAt: number
  updatedAt: number
}

export interface AgentFeedbackInput {
  generationId: string
  verdict: Verdict
  comment: string
}

export interface DistilledPlaybook {
  playbook: string
  costUsd: number | null
}

// ---- Расходы ----

// Строка сводки расходов: ключ группировки, подпись, сумма и число вызовов.
export interface SpendRow {
  // id проекта, доски, имя ключа или модель; null — расход без привязки
  key: string | null
  label: string
  // пояснение: у доски — её проект
  sub: string | null
  costUsd: number
  count: number
}

export interface SpendReport {
  // с какого момента (мс); null — за всё время
  sinceMs: number | null
  totalUsd: number
  count: number
  bySlot: SpendRow[]
  byProject: SpendRow[]
  byBoard: SpendRow[]
  byModel: SpendRow[]
  // по календарным дням (местное время), от старых к новым
  byDay: { day: string; costUsd: number }[]
}

export interface AppSettings {
  // куда «В работу» выгружает файлы площадок
  exportDir: string
  // модель служебных вызовов (ключ meta): автоанализ банка, дистилляция уроков
  metaModel: string
  // модель агентов (ключ chat): разбор референсов, сборка промптов, выводы
  agentModel: string
  // модель арт-директора в чате доски
  chatModel: string
  // язык интерфейса, выбранный руками; null — как в системе
  lang: Lang | null
  // язык системы (app.getLocale()): что будет при lang = null
  systemLang: Lang
}

export interface Api {
  // язык интерфейса на момент загрузки окна (смена языка перезагружает окно)
  lang: Lang
  keys: {
    status: () => Promise<KeyStatus[]>
    check: (slot: KeySlot) => Promise<Result<KeyInfo>>
    set: (slot: KeySlot, key: string) => Promise<KeySaveResult>
    clear: (slot: KeySlot) => Promise<KeyStatus[]>
    onUpdate: (cb: () => void) => () => void
    // запрос к OpenRouter не ушёл: ключа нет ни в одном слоте
    onMissing: (cb: (slot: KeySlot) => void) => () => void
  }
  models: {
    list: () => Promise<Result<ImageModel[]>>
  }
  bench: {
    start: (input: BenchInput) => Promise<Result<string>>
    list: () => Promise<BenchBatch[]>
    onUpdate: (cb: () => void) => () => void
  }
  tree: {
    list: () => Promise<Project[]>
    createProject: (name: string) => Promise<Project>
    renameProject: (id: string, name: string) => Promise<void>
    deleteProject: (id: string) => Promise<void>
    createBoard: (projectId: string, name: string) => Promise<Board>
    renameBoard: (id: string, name: string) => Promise<void>
    deleteBoard: (id: string) => Promise<void>
  }
  notes: {
    list: () => Promise<PmNote[]>
    add: (input: { kind: NoteKind; text: string; scope: Scope }) => Promise<PmNote>
    setDone: (id: number, done: boolean) => Promise<void>
    remove: (id: number) => Promise<void>
    openFile: () => Promise<void>
  }
  assets: {
    // Диалог «Сохранить как» с информативным именем. null — пользователь отменил.
    save: (assetId: string, name: string) => Promise<Result<string | null>>
    // Перетаскивание картинки из приложения наружу (в Telegram, Figma, папку).
    startDrag: (assetId: string, name: string) => void
    // Картинка из файла, буфера обмена или редактора пометок в хранилище.
    upload: (data: Uint8Array, kind: 'upload' | 'annotation') => Promise<Result<UploadedAsset>>
  }
  chat: {
    list: (boardId: string) => Promise<ChatMessage[]>
    versions: (boardId: string) => Promise<PromptVersion[]>
    models: () => Promise<Result<ChatModel[]>>
    // примерная стоимость следующего хода; ошибка — оценке нельзя верить, не показываем
    estimate: (input: ChatPreviewInput) => Promise<Result<CostEstimate>>
    // Возвращает сообщение пользователя и заготовку ответа; текст ответа приходит через onDelta.
    send: (input: ChatSendInput) => Promise<Result<{ user: ChatMessage; assistant: ChatMessage }>>
    stop: (messageId: string) => Promise<void>
    // Повторить упавший или остановленный ответ той же историей.
    retry: (messageId: string, model: string, imageModel?: string) => Promise<Result<ChatMessage>>
    onDelta: (cb: (d: ChatDelta) => void) => () => void
    onUpdate: (cb: (boardId: string) => void) => () => void
  }
  gen: {
    start: (input: GenStartInput) => Promise<Result<GenStarted>>
    list: (scope: Scope) => Promise<GenFeed>
    // из очереди — убрать; идущую — оборвать (OpenRouter не берёт денег за неготовую)
    cancel: (id: string) => Promise<void>
    cancelQueued: (boardId: string) => Promise<number>
    retry: (id: string) => Promise<void>
    // убрать упавшую из ленты
    remove: (id: string) => Promise<void>
    estimate: (p: Pick<GenParams, 'model' | 'quality' | 'resolution'>) => Promise<Estimate>
    stats: () => Promise<GenStats>
    onUpdate: (cb: () => void) => () => void
  }
  presets: {
    list: () => Promise<Preset[]>
    create: (input: Omit<Preset, 'id' | 'builtin'>) => Promise<Preset>
    remove: (id: string) => Promise<void>
  }
  purposes: {
    list: () => Promise<Purpose[]>
    // без id — новое значение справочника («Добавить "…"»)
    save: (p: Omit<Purpose, 'id' | 'builtin'> & { id?: string }) => Promise<Purpose>
    remove: (id: string) => Promise<void>
    // встроенное значение — к стандарту
    reset: (id: string) => Promise<void>
    setBoardDefaults: (boardId: string, ids: string[]) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  bank: {
    list: (q: BankQuery) => Promise<BankEntry[]>
    get: (id: string) => Promise<BankEntry | null>
    // «В банк»: запись со снимком генерации и автоанализ в фоне
    add: (generationId: string) => Promise<Result<BankEntry>>
    // «В работу»: запись (если нет) + назначения + выгрузка файлов площадок
    toWork: (input: WorkInput) => Promise<Result<WorkResult>>
    // убрать из работы: запись остаётся в банке, файлы на диске не трогаем
    unwork: (id: string) => Promise<void>
    update: (id: string, patch: BankPatch) => Promise<BankEntry>
    remove: (id: string) => Promise<void>
    reanalyze: (id: string) => Promise<void>
    // новая доска в проекте записи: промпт записи в контексте чата
    startBoard: (id: string, projectId: string) => Promise<Board>
    showFile: (path: string) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  packs: {
    // на доске — подборки с её картинками, в проекте — подборки проекта, в «Общем» — все
    list: (scope: Scope) => Promise<WorkPack[]>
    // из выбранного: записи уходят «в работу», файлы выгружаются в папку подборки
    create: (input: PackCreateInput) => Promise<Result<PackResult>>
    add: (input: PackAddInput) => Promise<Result<PackResult>>
    // смена назначения перевыгружает файлы
    update: (id: string, patch: PackPatch) => Promise<Result<PackResult>>
    // записи остаются в работе, но без подборки; файлы на диске не трогаем
    remove: (id: string) => Promise<void>
    removeEntry: (entryId: string) => Promise<void>
    // досинхронизирует файлы и открывает папку подборки в проводнике
    open: (id: string) => Promise<Result<string>>
    onUpdate: (cb: () => void) => () => void
  }
  lessons: {
    list: (scope: Scope) => Promise<Lesson[]>
    forBoard: (boardId: string, imageModel: string | null) => Promise<BoardLesson[]>
    // правило из комментария: LLM через ключ meta, в базу не пишется
    distill: (input: DistillInput) => Promise<Result<Distilled>>
    create: (input: LessonInput) => Promise<Lesson>
    update: (id: string, patch: LessonPatch) => Promise<void>
    remove: (id: string) => Promise<void>
    setBoardOff: (boardId: string, lessonId: string, off: boolean) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  pinned: {
    // на доске — действующие на ней: общие, её проекта и её
    list: (scope: Scope) => Promise<PinnedAsset[]>
    add: (input: PinInput) => Promise<PinnedAsset>
    update: (id: string, patch: { label?: string | null; scope?: Scope }) => Promise<void>
    remove: (id: string) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  references: {
    // всё, что подавали внутри уровня: на проекте — и с его досок
    list: (scope: Scope) => Promise<ReferenceAsset[]>
    // загрузить в банк, пока нигде не используя
    add: (assetId: string, scope: Scope) => Promise<void>
    remove: (assetId: string, scope: Scope) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  rules: {
    list: (scope: Scope) => Promise<LlmRule[]>
    forBoard: (boardId: string) => Promise<BoardRule[]>
    // собрать правило из версий или записи банка: LLM через ключ meta, в базу не пишется
    distill: (input: RuleDistillInput) => Promise<Result<DistilledRule>>
    create: (input: RuleInput) => Promise<LlmRule>
    update: (id: string, patch: RulePatch) => Promise<void>
    remove: (id: string) => Promise<void>
    setBoardOff: (boardId: string, ruleId: string, off: boolean) => Promise<void>
    onUpdate: (cb: () => void) => () => void
  }
  spend: {
    // расходы из журнала usage_log: по ключам, проектам, доскам, моделям и дням
    report: (sinceMs: number | null) => Promise<SpendReport>
  }
  context: {
    // в «Общем» — все наборы, в проекте и на доске — общие и проекта
    list: (scope: Scope) => Promise<ContextSet[]>
    forBoard: (boardId: string) => Promise<BoardContextInfo>
    // картинки действующих на доске наборов: для референсов панели генерации и чата
    images: (boardId: string) => Promise<ContextImageRef[]>
    createSet: (input: ContextSetInput) => Promise<ContextSet>
    updateSet: (id: string, patch: ContextSetPatch) => Promise<void>
    removeSet: (id: string) => Promise<void>
    addItem: (input: ContextItemInput) => Promise<ContextItem>
    updateItem: (id: string, patch: ContextItemPatch) => Promise<void>
    removeItem: (id: string) => Promise<void>
    // копии независимы: правка в одном проекте не меняет другой
    copyItem: (id: string, target: ContextTarget) => Promise<ContextItem>
    // весь набор в другой проект (null — в «Общее»)
    copySet: (id: string, projectId: string | null) => Promise<ContextSet>
    setBoardOff: (boardId: string, setId: string, off: boolean) => Promise<void>
    // тезис из текста: LLM через ключ meta, в базу не пишется
    distill: (input: DistillThesisInput) => Promise<Result<DistilledThesis>>
    onUpdate: (cb: () => void) => () => void
  }
  agents: {
    list: () => Promise<Agent[]>
    create: (input: AgentInput) => Promise<Agent>
    update: (id: string, patch: AgentPatch) => Promise<Agent>
    // доски с версиями и картинками агента остаются, удаляются референсы, запуски и оценки
    remove: (id: string) => Promise<void>
    refs: (agentId: string) => Promise<AgentRef[]>
    // картинки из хранилища — в референсы; разбор в JSON идёт в фоне
    addRefs: (agentId: string, assetIds: string[]) => Promise<AgentRef[]>
    updateRef: (id: string, patch: AgentRefPatch) => Promise<void>
    removeRef: (id: string) => Promise<void>
    reanalyzeRef: (id: string) => Promise<void>
    // LLM собирает промпты в фоне; версии и генерации появятся на доске и в ленте агента
    run: (input: AgentRunInput) => Promise<Result<AgentRun>>
    estimate: (input: AgentRunInput) => Promise<Result<CostEstimate>>
    runs: (agentId: string) => Promise<AgentRun[]>
    retryRun: (id: string) => Promise<Result<AgentRun>>
    // убрать упавший запуск
    removeRun: (id: string) => Promise<void>
    // все картинки по промптам агента, с любых досок
    feed: (agentId: string) => Promise<GenFeed>
    // оценка картинки: одна на картинку, повторная заменяет
    rate: (input: AgentFeedbackInput) => Promise<Result<AgentFeedback>>
    feedback: (agentId: string) => Promise<AgentFeedback[]>
    updateFeedback: (id: string, patch: { verdict?: Verdict; comment?: string }) => Promise<void>
    removeFeedback: (id: string) => Promise<void>
    // выводы из референсов и оценок: LLM, в базу не пишется
    distill: (agentId: string) => Promise<Result<DistilledPlaybook>>
    onUpdate: (cb: () => void) => () => void
  }
  settings: {
    get: () => Promise<AppSettings>
    setMetaModel: (model: string) => Promise<AppSettings>
    setAgentModel: (model: string) => Promise<AppSettings>
    setChatModel: (model: string) => Promise<AppSettings>
    // null — как в системе
    setLang: (lang: Lang | null) => Promise<AppSettings>
    // диалог выбора папки; null — отменили
    chooseExportDir: () => Promise<AppSettings | null>
    openExportDir: () => Promise<void>
  }
  update: {
    state: () => Promise<UpdateState>
    // скачать и поставить с перезапуском; busy — сколько генераций прервётся, если не force
    install: (force?: boolean) => Promise<{ busy: number }>
    onState: (cb: (s: UpdateState) => void) => () => void
  }
  log: {
    write: (level: LogLevel, scope: string, msg: string, data?: Record<string, unknown>) => void
    openDir: () => Promise<void>
  }
}
