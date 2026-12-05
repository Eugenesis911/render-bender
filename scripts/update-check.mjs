/* eslint-disable @typescript-eslint/explicit-function-return-type -- обычный JS, типов нет */
// Проверка автообновления без GitHub: «установлена N → нашла N+1 → скачала → поставила».
// Запускается из scripts/update-check.ps1, который собирает обе версии и ставит N.
//
// node scripts/update-check.mjs <exe N> <RB_DATA_DIR> <папка с N+1> <версия N+1> <порт> <папка данных N+1>
//
// Свой HTTP-сервер отдаёт latest.yml и установщик N+1, приложение N смотрит на него через
// RB_UPDATE_URL. После установки NSIS запускает новую версию через shell, без нашего окружения:
// RB_DATA_DIR и RB_UPDATE_URL теряются, и N+1 пишет в папку данных по своему имени. Поэтому тестовая
// сборка обязана называться иначе, чем настоящая (см. update-check.ps1), иначе N+1 откроет реальную базу.
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { _electron } from 'playwright-core'

const [exe, dataDir, feedDir, next, port, nextDataDir] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = createServer((req, res) => {
  const file = join(feedDir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!file.startsWith(feedDir) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(Number(port), '127.0.0.1', r))

const logLines = () =>
  [dataDir, nextDataDir].flatMap((d) => {
    const dir = join(d, 'logs')
    if (!existsSync(dir)) return []
    return readdirSync(dir).flatMap((f) =>
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    )
  })

const env = { ...process.env, RB_DATA_DIR: dataDir, RB_UPDATE_URL: `http://127.0.0.1:${port}/` }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: exe, env, timeout: 60_000 })
const win = await app.firstWindow()
console.log('запущена', await app.evaluate(({ app }) => app.getVersion()))

// первая проверка через 15 секунд после старта
const chip = win.locator('button.chip.update')
await chip.waitFor({ timeout: 90_000 })
console.log('чип:', await chip.textContent())
await win.screenshot({ path: join(dataDir, '..', 'update-chip.png') })
const exited = new Promise((r) => app.process().once('exit', () => r(true)))
await chip.click()
console.log(
  'старая версия закрылась:',
  await Promise.race([exited, sleep(180_000).then(() => false)])
)

let started = null
for (let i = 0; i < 90 && !started; i++) {
  await sleep(2000)
  started = logLines().find((l) => l.scope === 'app' && l.msg === 'start' && l.version === next)
}
console.log('журнал обновления:')
for (const l of logLines().filter((l) => l.scope === 'update'))
  console.log(' ', l.level, l.msg, l.version ?? l.err ?? '')
console.log(started ? `запустилась ${next}, данные: ${started.dataDir}` : `${next} не запустилась`)
server.close()
process.exit(started ? 0 : 1)
