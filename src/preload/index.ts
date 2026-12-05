import { contextBridge, ipcRenderer } from 'electron'
import type { Api, KeySlot, UpdateState } from '../shared/types'

// Событие main без аргументов → отписка.
function subscribe(channel: string, cb: () => void): () => void {
  const handler = (): void => cb()
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: Api = {
  // синхронно: язык нужен до первого импорта компонентов
  lang: ipcRenderer.sendSync('i18n:lang'),
  keys: {
    status: () => ipcRenderer.invoke('keys:status'),
    check: (slot) => ipcRenderer.invoke('keys:check', slot),
    set: (slot, key) => ipcRenderer.invoke('keys:set', slot, key),
    clear: (slot) => ipcRenderer.invoke('keys:clear', slot),
    onUpdate: (cb) => subscribe('keys:update', cb),
    onMissing: (cb) => {
      const handler = (_e: unknown, slot: KeySlot): void => cb(slot)
      ipcRenderer.on('keys:missing', handler)
      return () => ipcRenderer.removeListener('keys:missing', handler)
    }
  },
  models: {
    list: () => ipcRenderer.invoke('models:list')
  },
  bench: {
    start: (input) => ipcRenderer.invoke('bench:start', input),
    list: () => ipcRenderer.invoke('bench:list'),
    onUpdate: (cb) => {
      const handler = (): void => cb()
      ipcRenderer.on('bench:update', handler)
      return () => ipcRenderer.removeListener('bench:update', handler)
    }
  },
  tree: {
    list: () => ipcRenderer.invoke('tree:list'),
    createProject: (name) => ipcRenderer.invoke('tree:createProject', name),
    renameProject: (id, name) => ipcRenderer.invoke('tree:renameProject', id, name),
    deleteProject: (id) => ipcRenderer.invoke('tree:deleteProject', id),
    createBoard: (projectId, name) => ipcRenderer.invoke('tree:createBoard', projectId, name),
    renameBoard: (id, name) => ipcRenderer.invoke('tree:renameBoard', id, name),
    deleteBoard: (id) => ipcRenderer.invoke('tree:deleteBoard', id)
  },
  notes: {
    list: () => ipcRenderer.invoke('notes:list'),
    add: (input) => ipcRenderer.invoke('notes:add', input),
    setDone: (id, done) => ipcRenderer.invoke('notes:setDone', id, done),
    remove: (id) => ipcRenderer.invoke('notes:remove', id),
    openFile: () => ipcRenderer.invoke('notes:openFile')
  },
  assets: {
    save: (assetId, name) => ipcRenderer.invoke('asset:save', assetId, name),
    startDrag: (assetId, name) => ipcRenderer.send('asset:drag', assetId, name),
    upload: (data, kind) => ipcRenderer.invoke('asset:upload', data, kind)
  },
  chat: {
    list: (boardId) => ipcRenderer.invoke('chat:list', boardId),
    versions: (boardId) => ipcRenderer.invoke('chat:versions', boardId),
    models: () => ipcRenderer.invoke('chat:models'),
    estimate: (input) => ipcRenderer.invoke('chat:estimate', input),
    send: (input) => ipcRenderer.invoke('chat:send', input),
    stop: (messageId) => ipcRenderer.invoke('chat:stop', messageId),
    retry: (messageId, model, imageModel) =>
      ipcRenderer.invoke('chat:retry', messageId, model, imageModel),
    onDelta: (cb) => {
      const handler = (_e: unknown, d: Parameters<typeof cb>[0]): void => cb(d)
      ipcRenderer.on('chat:delta', handler)
      return () => ipcRenderer.removeListener('chat:delta', handler)
    },
    onUpdate: (cb) => {
      const handler = (_e: unknown, boardId: string): void => cb(boardId)
      ipcRenderer.on('chat:update', handler)
      return () => ipcRenderer.removeListener('chat:update', handler)
    }
  },
  gen: {
    start: (input) => ipcRenderer.invoke('gen:start', input),
    list: (scope) => ipcRenderer.invoke('gen:list', scope),
    cancel: (id) => ipcRenderer.invoke('gen:cancel', id),
    cancelQueued: (boardId) => ipcRenderer.invoke('gen:cancelQueued', boardId),
    retry: (id) => ipcRenderer.invoke('gen:retry', id),
    remove: (id) => ipcRenderer.invoke('gen:remove', id),
    estimate: (p) => ipcRenderer.invoke('gen:estimate', p),
    stats: () => ipcRenderer.invoke('gen:stats'),
    onUpdate: (cb) => {
      const handler = (): void => cb()
      ipcRenderer.on('gen:update', handler)
      return () => ipcRenderer.removeListener('gen:update', handler)
    }
  },
  presets: {
    list: () => ipcRenderer.invoke('presets:list'),
    create: (input) => ipcRenderer.invoke('presets:create', input),
    remove: (id) => ipcRenderer.invoke('presets:remove', id)
  },
  purposes: {
    list: () => ipcRenderer.invoke('purposes:list'),
    save: (p) => ipcRenderer.invoke('purposes:save', p),
    remove: (id) => ipcRenderer.invoke('purposes:remove', id),
    reset: (id) => ipcRenderer.invoke('purposes:reset', id),
    setBoardDefaults: (boardId, ids) =>
      ipcRenderer.invoke('purposes:setBoardDefaults', boardId, ids),
    onUpdate: (cb) => subscribe('purposes:update', cb)
  },
  bank: {
    list: (q) => ipcRenderer.invoke('bank:list', q),
    get: (id) => ipcRenderer.invoke('bank:get', id),
    add: (generationId) => ipcRenderer.invoke('bank:add', generationId),
    toWork: (input) => ipcRenderer.invoke('bank:toWork', input),
    unwork: (id) => ipcRenderer.invoke('bank:unwork', id),
    update: (id, patch) => ipcRenderer.invoke('bank:update', id, patch),
    remove: (id) => ipcRenderer.invoke('bank:remove', id),
    reanalyze: (id) => ipcRenderer.invoke('bank:reanalyze', id),
    startBoard: (id, projectId) => ipcRenderer.invoke('bank:startBoard', id, projectId),
    showFile: (path) => ipcRenderer.invoke('bank:showFile', path),
    onUpdate: (cb) => subscribe('bank:update', cb)
  },
  packs: {
    list: (scope) => ipcRenderer.invoke('packs:list', scope),
    create: (input) => ipcRenderer.invoke('packs:create', input),
    add: (input) => ipcRenderer.invoke('packs:add', input),
    update: (id, patch) => ipcRenderer.invoke('packs:update', id, patch),
    remove: (id) => ipcRenderer.invoke('packs:remove', id),
    removeEntry: (entryId) => ipcRenderer.invoke('packs:removeEntry', entryId),
    open: (id) => ipcRenderer.invoke('packs:open', id),
    onUpdate: (cb) => subscribe('packs:update', cb)
  },
  lessons: {
    list: (scope) => ipcRenderer.invoke('lessons:list', scope),
    forBoard: (boardId, imageModel) => ipcRenderer.invoke('lessons:forBoard', boardId, imageModel),
    distill: (input) => ipcRenderer.invoke('lessons:distill', input),
    create: (input) => ipcRenderer.invoke('lessons:create', input),
    update: (id, patch) => ipcRenderer.invoke('lessons:update', id, patch),
    remove: (id) => ipcRenderer.invoke('lessons:remove', id),
    setBoardOff: (boardId, lessonId, off) =>
      ipcRenderer.invoke('lessons:setBoardOff', boardId, lessonId, off),
    onUpdate: (cb) => subscribe('lessons:update', cb)
  },
  pinned: {
    list: (scope) => ipcRenderer.invoke('pinned:list', scope),
    add: (input) => ipcRenderer.invoke('pinned:add', input),
    update: (id, patch) => ipcRenderer.invoke('pinned:update', id, patch),
    remove: (id) => ipcRenderer.invoke('pinned:remove', id),
    onUpdate: (cb) => subscribe('pinned:update', cb)
  },
  references: {
    list: (scope) => ipcRenderer.invoke('references:list', scope),
    add: (assetId, scope) => ipcRenderer.invoke('references:add', assetId, scope),
    remove: (assetId, scope) => ipcRenderer.invoke('references:remove', assetId, scope),
    onUpdate: (cb) => subscribe('references:update', cb)
  },
  rules: {
    list: (scope) => ipcRenderer.invoke('rules:list', scope),
    forBoard: (boardId) => ipcRenderer.invoke('rules:forBoard', boardId),
    distill: (input) => ipcRenderer.invoke('rules:distill', input),
    create: (input) => ipcRenderer.invoke('rules:create', input),
    update: (id, patch) => ipcRenderer.invoke('rules:update', id, patch),
    remove: (id) => ipcRenderer.invoke('rules:remove', id),
    setBoardOff: (boardId, ruleId, off) =>
      ipcRenderer.invoke('rules:setBoardOff', boardId, ruleId, off),
    onUpdate: (cb) => subscribe('rules:update', cb)
  },
  spend: {
    report: (sinceMs) => ipcRenderer.invoke('spend:report', sinceMs)
  },
  context: {
    list: (scope) => ipcRenderer.invoke('context:list', scope),
    forBoard: (boardId) => ipcRenderer.invoke('context:forBoard', boardId),
    images: (boardId) => ipcRenderer.invoke('context:images', boardId),
    createSet: (input) => ipcRenderer.invoke('context:createSet', input),
    updateSet: (id, patch) => ipcRenderer.invoke('context:updateSet', id, patch),
    removeSet: (id) => ipcRenderer.invoke('context:removeSet', id),
    addItem: (input) => ipcRenderer.invoke('context:addItem', input),
    updateItem: (id, patch) => ipcRenderer.invoke('context:updateItem', id, patch),
    removeItem: (id) => ipcRenderer.invoke('context:removeItem', id),
    copyItem: (id, target) => ipcRenderer.invoke('context:copyItem', id, target),
    copySet: (id, projectId) => ipcRenderer.invoke('context:copySet', id, projectId),
    setBoardOff: (boardId, setId, off) =>
      ipcRenderer.invoke('context:setBoardOff', boardId, setId, off),
    distill: (input) => ipcRenderer.invoke('context:distill', input),
    onUpdate: (cb) => subscribe('context:update', cb)
  },
  agents: {
    list: () => ipcRenderer.invoke('agents:list'),
    create: (input) => ipcRenderer.invoke('agents:create', input),
    update: (id, patch) => ipcRenderer.invoke('agents:update', id, patch),
    remove: (id) => ipcRenderer.invoke('agents:remove', id),
    refs: (agentId) => ipcRenderer.invoke('agents:refs', agentId),
    addRefs: (agentId, assetIds) => ipcRenderer.invoke('agents:addRefs', agentId, assetIds),
    updateRef: (id, patch) => ipcRenderer.invoke('agents:updateRef', id, patch),
    removeRef: (id) => ipcRenderer.invoke('agents:removeRef', id),
    reanalyzeRef: (id) => ipcRenderer.invoke('agents:reanalyzeRef', id),
    run: (input) => ipcRenderer.invoke('agents:run', input),
    estimate: (input) => ipcRenderer.invoke('agents:estimate', input),
    runs: (agentId) => ipcRenderer.invoke('agents:runs', agentId),
    retryRun: (id) => ipcRenderer.invoke('agents:retryRun', id),
    removeRun: (id) => ipcRenderer.invoke('agents:removeRun', id),
    feed: (agentId) => ipcRenderer.invoke('agents:feed', agentId),
    rate: (input) => ipcRenderer.invoke('agents:rate', input),
    feedback: (agentId) => ipcRenderer.invoke('agents:feedback', agentId),
    updateFeedback: (id, patch) => ipcRenderer.invoke('agents:updateFeedback', id, patch),
    removeFeedback: (id) => ipcRenderer.invoke('agents:removeFeedback', id),
    distill: (agentId) => ipcRenderer.invoke('agents:distill', agentId),
    onUpdate: (cb) => subscribe('agents:update', cb)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    setMetaModel: (model) => ipcRenderer.invoke('settings:setMetaModel', model),
    setAgentModel: (model) => ipcRenderer.invoke('settings:setAgentModel', model),
    setChatModel: (model) => ipcRenderer.invoke('settings:setChatModel', model),
    setLang: (lang) => ipcRenderer.invoke('settings:setLang', lang),
    chooseExportDir: () => ipcRenderer.invoke('settings:chooseExportDir'),
    openExportDir: () => ipcRenderer.invoke('settings:openExportDir')
  },
  update: {
    state: () => ipcRenderer.invoke('update:state'),
    install: (force) => ipcRenderer.invoke('update:install', force),
    onState: (cb) => {
      const handler = (_e: unknown, s: UpdateState): void => cb(s)
      ipcRenderer.on('update:state', handler)
      return () => ipcRenderer.removeListener('update:state', handler)
    }
  },
  log: {
    write: (level, scope, msg, data) => ipcRenderer.send('log:write', level, scope, msg, data),
    openDir: () => ipcRenderer.invoke('log:openDir')
  }
}

contextBridge.exposeInMainWorld('api', api)
