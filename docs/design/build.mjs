// Собирает три самодостаточных HTML-макета экрана «Доска» из общего тела и трёх тем.
// Запуск: node docs/design/build.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const body = readFileSync(join(dir, 'body.html'), 'utf8')
const base = readFileSync(join(dir, 'base.css'), 'utf8')

const variants = [
  { file: '01-paper-grid.html', title: 'Paper Grid · Light Cyber Brutalism', css: 'theme-paper.css',
    fonts: 'Space+Grotesk:wght@500;700&family=JetBrains+Mono:wght@400;600' },
  { file: '02-pop-brutal.html', title: 'Pop Brutal · Neo-brutalism', css: 'theme-pop.css',
    fonts: 'Archivo+Black&family=Inter:wght@400;600;800&family=IBM+Plex+Mono:wght@400;600' },
  { file: '03-split-studio.html', title: 'Split Studio · light chrome, dark canvas', css: 'theme-split.css',
    fonts: 'Manrope:wght@500;700;800&family=Geist+Mono:wght@400;600' },
  { file: '04-night-studio.html', title: 'Night Studio · всё тёмное, зонирование тоном', css: 'theme-night.css',
    fonts: 'Manrope:wght@500;700;800&family=Geist+Mono:wght@400;600' },
  { file: '05-dusk-studio.html', title: 'Dusk Studio · притушенная бумага, тёмный холст', css: 'theme-dusk.css',
    fonts: 'Manrope:wght@500;700;800&family=Geist+Mono:wght@400;600' }
]

for (const v of variants) {
  const theme = readFileSync(join(dir, v.css), 'utf8')
  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Render Bender — ${v.title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=${v.fonts}&display=swap" rel="stylesheet">
<style>
${base}
/* ---- theme: ${v.title} ---- */
${theme}
</style>
</head>
<body data-variant="${v.file.slice(0, 2)}">
${body}
</body>
</html>
`
  writeFileSync(join(dir, v.file), html)
  console.log('ok', v.file)
}
