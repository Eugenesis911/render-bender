/* eslint-disable @typescript-eslint/explicit-function-return-type -- обычный JS, типов нет */
// Обход интерфейса упакованного приложения: на каждом экране ищет кириллицу (в английском интерфейсе её
// быть не должно) в тексте и в атрибутах title / placeholder / aria-label, снимает скриншоты.
//
//   node --env-file-if-exists=.env.local scripts/ui-check.mjs --exe dist/win-unpacked/render-bender.exe \
//     --data <пустая папка> --out <папка для снимков> [--demo] [--lang ru]
//
// Без --demo — пустая база, бесплатно. С --demo сначала заводит вымышленные проекты и делает настоящие
// дешёвые вызовы через OpenRouter (чат на Sonnet, черновики Flare low, разбор двух референсов, один запуск
// агента): порядка $0.3. Ключ берётся из OPENROUTER_KEY_CHAT (.env.local) и вводится на экране первого
// запуска, в вывод не попадает. Папка данных — только одноразовая: реальную скрипт не трогает (RB_DATA_DIR).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { _electron } from 'playwright-core'

const { values: opt } = parseArgs({
  options: {
    exe: { type: 'string' },
    data: { type: 'string' },
    out: { type: 'string' },
    demo: { type: 'boolean', default: false },
    lang: { type: 'string', default: 'en' }
  }
})
if (!opt.exe || !opt.data || !opt.out) throw new Error('нужны --exe, --data, --out')
const out = resolve(opt.out)
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const CYR = /[А-Яа-яЁё]/

// Подписи навигации по языку (берутся из словарей shell; в скрипт без сборки TS не импортировать).
const NAV = {
  en: {
    general: 'General',
    allAgents: 'All agents',
    bank: 'Creative bank',
    work: 'In work',
    pinned: 'Pinned assets',
    refs: 'References',
    context: 'Context and design systems',
    rules: 'Rule blocks',
    bench: 'Model benchmark',
    spend: 'Spend',
    settings: 'Settings',
    tabs: ['Generations', 'Bank', 'In work', 'Assets', 'Context', 'Knowledge'],
    agentTabs: ['results', 'references', 'ratings', 'playbook'],
    notes: '✎ Notes',
    onboardSave: 'Check and save',
    onboardDone: 'Done'
  },
  ru: {
    general: 'Общее',
    allAgents: 'Все агенты',
    bank: 'Банк креативов',
    work: 'В работе',
    pinned: 'Закреплённые ассеты',
    refs: 'Референсы',
    context: 'Контекст и дизайн-системы',
    rules: 'Блоки правил',
    bench: 'Бенчмарк моделей',
    spend: 'Расходы',
    settings: 'Настройки',
    tabs: ['Генерации', 'Банк', 'В работе', 'Ассеты', 'Контекст', 'Знания'],
    agentTabs: ['работы', 'референсы', 'оценки', 'выводы'],
    notes: '✎ Заметки',
    onboardSave: 'Проверить и сохранить',
    onboardDone: 'Готово'
  }
}[opt.lang]

// обновления — в никуда: проверке не нужен GitHub
const env = { ...process.env, RB_DATA_DIR: resolve(opt.data), RB_UPDATE_URL: 'http://127.0.0.1:9/' }
delete env.ELECTRON_RUN_AS_NODE
for (const k of ['OPENROUTER_KEY_CHAT', 'OPENROUTER_KEY_IMAGE', 'OPENROUTER_KEY_META'])
  delete env[k]
const app = await _electron.launch({ executablePath: resolve(opt.exe), env, timeout: 60_000 })
const win = await app.firstWindow()
await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0]
  w.setSize(1600, 1000)
  w.center()
})
const api = (fn, arg) => win.evaluate(fn, arg)

const problems = []
async function check(name, { shot = true } = {}) {
  await sleep(700)
  const found = await win.evaluate((re) => {
    const rx = new RegExp(re)
    const hits = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      // поля ввода — данные пользователя
      if (el?.closest('textarea, input')) continue
      const text = (n.textContent ?? '').trim()
      // самоназвание языка в переключателе — так и должно быть
      if (text === 'Русский') continue
      if (rx.test(text)) hits.push(text.slice(0, 120))
    }
    for (const el of document.querySelectorAll('[title], [placeholder], [aria-label]'))
      for (const a of ['title', 'placeholder', 'aria-label']) {
        const v = el.getAttribute(a)
        if (v && rx.test(v)) hits.push(`@${a}: ${v.slice(0, 120)}`)
      }
    return [...new Set(hits)]
  }, CYR.source)
  if (opt.lang === 'en' && found.length) problems.push({ screen: name, found })
  // в шапке траты и баланс всего аккаунта OpenRouter, а не тестовой базы: на снимки (README) не попадают.
  // Кириллицу в них проверка выше уже посмотрела: visibility не убирает текст из DOM
  if (shot)
    await win.screenshot({
      path: join(out, `${name}.png`),
      style: 'header.top .spend { visibility: hidden }'
    })
  console.log(
    `${found.length && opt.lang === 'en' ? '✗' : '✓'} ${name}${found.length && opt.lang === 'en' ? `: ${found.length}` : ''}`
  )
}

// строка сайдбара: проект, доска, агент — по точному имени; разделы — по началу текста (дальше счётчик)
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const side = async (text) => {
  const named = win.locator('aside.side .name').filter({ hasText: new RegExp(`^${esc(text)}$`) })
  if (await named.count()) return named.first()
  return win
    .locator('aside.side button.row')
    .filter({ hasText: new RegExp(`^${esc(text)}`) })
    .first()
}
const click = async (loc) => {
  await loc.scrollIntoViewIfNeeded()
  await loc.click()
}

// при падении — снимок окна, чтобы было видно, на чём встало
process.on('uncaughtException', async (e) => {
  console.error(e)
  await win.screenshot({ path: join(out, 'fail.png') }).catch(() => {})
  await app.close().catch(() => {})
  process.exit(2)
})

// язык интерфейса задаём явно, а не по системе
await win.waitForSelector('.onboard, aside.side', { timeout: 30_000 })
if ((await api(() => window.api.lang)) !== opt.lang) {
  await api((l) => window.api.settings.setLang(l), opt.lang)
  await win.reload()
  await win.waitForSelector('.onboard, aside.side', { timeout: 30_000 })
}

// --- первый запуск
const onboard = win.locator('.onboard')
if (await onboard.isVisible()) {
  await check('onboarding')
  const key = process.env.OPENROUTER_KEY_CHAT
  if (!key) throw new Error('нет OPENROUTER_KEY_CHAT: положите ключ в .env.local')
  await win.locator('.onboard input').fill(key)
  await win.getByRole('button', { name: NAV.onboardSave }).click()
  // после сохранения ключа приложение само уходит с экрана первого запуска; «Готово» — если задержалось
  const done = win.getByRole('button', { name: NAV.onboardDone })
  await win.waitForSelector('aside.side, .onboard-ok', { timeout: 30_000 })
  if (await done.isVisible()) await done.click()
}
await win.waitForSelector('aside.side', { timeout: 30_000 })

// --- демо-данные
const until = async (what, fn, ms = 240_000) => {
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > ms) throw new Error(`не дождался: ${what}`)
    await sleep(2000)
  }
}
let demo = null
if (opt.demo) {
  console.log('демо-данные…')
  demo = await api(async () => {
    const a = window.api
    const acme = await a.tree.createProject('Acme Freight Co')
    const hiring = await a.tree.createBoard(acme.id, 'Driver hiring · Reels')
    await a.tree.createBoard(acme.id, 'Brand mark')
    const bright = await a.tree.createProject('Brightwell')
    const sale = await a.tree.createBoard(bright.id, 'Spring sale · statics')
    const kestrel = await a.tree.createProject('Kestrel')
    await a.tree.createBoard(kestrel.id, 'App launch')
    await a.purposes.setBoardDefaults(hiring.id, ['goal-drivers', 'meta-916'])
    await a.purposes.setBoardDefaults(sale.id, ['goal-b2c', 'ig-45'])
    const set = await a.context.createSet({ projectId: acme.id, name: 'Acme brand book' })
    await a.context.addItem({
      target: { setId: set.id, scope: { level: 'project', id: acme.id } },
      title: 'Tone of voice',
      text: 'Straight talk for drivers: pay per mile, home time and real trucks first. No stock smiles, no “join our family”.',
      images: []
    })
    await a.rules.create({
      kind: 'chat',
      name: 'Numbers first',
      blocks: null,
      instruction:
        'Lead every hiring concept with one concrete number: cents per mile, home time or sign-on bonus.',
      rationale: 'Drivers scroll past vague promises.',
      scope: { level: 'org', id: null }
    })
    await a.notes.add({
      kind: 'idea',
      text: 'Try a night-shift variant with the cab lights on',
      scope: { level: 'board', id: hiring.id }
    })
    return { acme: acme.id, hiring: hiring.id, bright: bright.id, sale: sale.id }
  })

  // ход чата на дешёвой модели: ответ арт-директора должен прийти по-английски
  await api(
    (d) =>
      window.api.chat.send({
        boardId: d.hiring,
        text: 'Reels cover for hiring OTR truck drivers. Hook: 72 cents per mile and home every weekend. Dark cab interior at dawn, driver seen from behind, big bold number.',
        attachments: [],
        model: 'anthropic/claude-sonnet-5.5',
        fromVersionId: null,
        imageModel: 'openai/gpt-image-2.5-flare'
      }),
    demo
  )
  const reply = await until('ответ чата', () =>
    api(async (d) => {
      const m = (await window.api.chat.list(d.hiring)).filter((x) => x.role === 'assistant').pop()
      return m && m.status !== 'streaming' ? m : null
    }, demo)
  )
  console.log(`чат: ${reply.status}`)
  const params = (aspectRatio) => ({
    model: 'openai/gpt-image-2.5-flare',
    aspectRatio,
    quality: 'low',
    resolution: null,
    background: null
  })
  const version = await api(
    async (d) => (await window.api.chat.versions(d.hiring)).pop() ?? null,
    demo
  )
  const hiringPrompt =
    version?.prompt ??
    'Vertical ad: dark truck cab interior at dawn, driver from behind, huge text "72¢ / MILE · HOME EVERY WEEKEND"'
  await api(
    ([d, prompt, p, vid]) =>
      window.api.gen.start({
        boardId: d.hiring,
        versionId: vid,
        prompt,
        params: p,
        n: 2,
        refs: []
      }),
    [demo, hiringPrompt, params('9:16'), version?.id ?? null]
  )
  await api(
    ([d, p]) =>
      window.api.gen.start({
        boardId: d.sale,
        versionId: null,
        prompt:
          'Static ad for Brightwell home lighting spring sale: warm living room at golden hour, one brass floor lamp as hero, clean headline "Spring light, 30% off", minimal layout, lots of negative space',
        params: p,
        n: 2,
        refs: []
      }),
    [demo, params('3:4')]
  )
  const gens = await until('генерации', async () => {
    const all = await api(
      async () => (await window.api.gen.list({ level: 'org', id: null })).generations
    )
    return all.length >= 4 && all.every((g) => g.status === 'done' || g.status === 'failed')
      ? all
      : null
  })
  const done = gens.filter((g) => g.status === 'done')
  console.log(`генерации: ${done.length} из ${gens.length}`)
  if (done.length) await api((id) => window.api.bank.add(id), done[0].id)

  // агент: два референса с разбором, один запуск, одна оценка
  const agent = await api(
    (assets) =>
      window.api.agents
        .create({
          name: 'Driver hiring',
          brief: 'Recruiting ads for CDL truck drivers: bold, honest, numbers first'
        })
        .then(async (ag) => {
          await window.api.agents.addRefs(ag.id, assets)
          return ag
        }),
    done.slice(0, 2).map((g) => g.assetId)
  )
  await until(
    'разбор референсов',
    async () => {
      const refs = await api((id) => window.api.agents.refs(id), agent.id)
      return refs.every((r) => r.analysis === 'done' || r.analysis === 'failed') ? refs : null
    },
    300_000
  )
  const run = await api(
    ([ag, d, p]) =>
      window.api.agents.run({
        agentId: ag,
        boardId: d.hiring,
        task: 'Reels cover for owner-operators: lease-purchase with no money down',
        mode: 'mix',
        refIds: [],
        variants: 1,
        n: 1,
        params: p,
        withImages: false
      }),
    [agent.id, demo, params('9:16')]
  )
  console.log(`запуск агента: ${run.ok ? 'ok' : run.error}`)
  const agentGens = await until(
    'картинка агента',
    async () => {
      const f = await api((id) => window.api.agents.feed(id), agent.id)
      const runs = await api((id) => window.api.agents.runs(id), agent.id)
      if (runs.some((r) => r.status === 'failed')) return []
      return f.generations.length &&
        f.generations.every((g) => g.status === 'done' || g.status === 'failed')
        ? f.generations
        : null
    },
    300_000
  )
  const ok = agentGens.find((g) => g.status === 'done')
  if (ok)
    await api(
      (id) =>
        window.api.agents.rate({
          generationId: id,
          verdict: 'good',
          comment: 'The number reads in half a second; keep the cab light'
        }),
      ok.id
    )
  if (done[1])
    await api(
      ([g, p]) =>
        window.api.lessons.create({
          generationId: g,
          sentiment: 'plus',
          comment: 'Lamp as the single hero works',
          rule: 'One hero object, everything else quiet; headline away from the bottom caption zone',
          model: null,
          region: null,
          scopes: [{ level: 'project', id: p }]
        }),
      [done[1].id, demo.bright]
    )
  demo.agent = agent.id
  await win.reload()
  await win.waitForSelector('aside.side', { timeout: 30_000 })
}

// --- обход экранов
// демо-данные уже лежат в папке (прошлый прогон с --demo): обходим и их экраны, без новых вызовов
const hasDemo =
  demo ||
  (await api(async () => (await window.api.tree.list()).some((p) => p.name === 'Acme Freight Co')))
await click(await side(NAV.general))
await check('general')
await click(await side(NAV.settings))
await check('settings')
for (const [name, label] of [
  ['bank', NAV.bank],
  ['work', NAV.work],
  ['pinned', NAV.pinned],
  ['refs', NAV.refs],
  ['context', NAV.context],
  ['rules', NAV.rules],
  ['bench', NAV.bench],
  ['spend', NAV.spend],
  ['agents-all', NAV.allAgents]
]) {
  await click(await side(label))
  await check(name)
}
if (hasDemo) {
  await click(await side('Acme Freight Co'))
  await check('project')
  await click(await side('Driver hiring · Reels'))
  await check('board')
  for (const tab of NAV.tabs) {
    await click(win.locator('header.top nav.tabs').getByText(tab, { exact: true }))
    await check(`board-tab-${NAV.tabs.indexOf(tab)}`)
  }
  await click(await side('Driver hiring'))
  await check('agent')
  for (const tab of NAV.agentTabs) {
    const loc = win.locator('.seg button', { hasText: new RegExp(`^${tab}`) }).first()
    if (await loc.count()) {
      await click(loc)
      await check(`agent-${tab}`)
    }
  }
  await click(await side('Spring sale · statics'))
  await check('board-sale')
}
await click(win.getByText(NAV.notes, { exact: true }).first())
await check('notes')
await win.keyboard.press('Escape')

if (hasDemo) {
  const spend = await api(() => window.api.spend.report(null))
  console.log(`потрачено в тестовой базе: $${spend.totalUsd.toFixed(3)} за ${spend.count} вызовов`)
}
writeFileSync(join(out, 'problems.json'), JSON.stringify(problems, null, 2))
await app.close()
if (problems.length) {
  console.log(`\nКириллица на ${problems.length} экранах:`)
  for (const p of problems) console.log(`  ${p.screen}:\n    ${p.found.join('\n    ')}`)
  process.exit(1)
}
console.log('\nOK: кириллицы нет')
