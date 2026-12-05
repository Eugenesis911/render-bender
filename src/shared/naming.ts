// Информативные имена файлов. На диске ассеты лежат по sha256, а наружу (сохранение, drag-out)
// уходят под именем вида bench_20261029-1403_sunburst-xhigh_1x1_02.png.

const TRANSLIT: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya'
}

export function slug(s: string, max = 40): string {
  return [...s.toLowerCase()]
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '')
}

// Имя папки, которую человек будет открывать: кириллица и пробелы остаются, запрещённое в Windows
// (<>:"/\|?*, управляющие, точка и пробел в конце, зарезервированные имена вроде CON) убирается.
export function folderName(s: string, max = 60): string {
  const clean = s
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .slice(0, max)
    .replace(/[. ]+$/, '')
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean}_` : clean
}

// openai/gpt-image-2.5-sunburst → sunburst, google/gemini-nano-banana-2.1 → nano-banana-2.1
export function modelShort(model: string): string {
  return (model.split('/').pop() ?? model).replace(/^gpt-image-[\d.]+-/, '').replace(/^gemini-/, '')
}

const pad = (n: number, len = 2): string => String(n).padStart(len, '0')

export function stamp(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}

// sunburst-xhigh, nano-banana-2.1-2k
function modelLevel(run: {
  model: string
  quality: string | null
  resolution: string | null
}): string {
  const level = run.quality ?? run.resolution
  return slug(level ? `${modelShort(run.model)}-${level}` : modelShort(run.model))
}

export function benchFileName(
  run: { model: string; quality: string | null; resolution: string | null },
  batch: { aspectRatio: string; createdAt: number },
  index: number,
  ext = 'png'
): string {
  const ar = batch.aspectRatio.replace(':', 'x')
  return `bench_${stamp(batch.createdAt)}_${modelLevel(run)}_${ar}_${pad(index)}.${ext}`
}

// <проект>_<доска>_v<версия>_<модель>-<уровень>_<AR>_<n>: acme_logo-romb_v3_sunburst-xhigh_1x1_02.png
export function genFileName(
  g: {
    projectName: string
    boardName: string
    versionNumber: number
    model: string
    quality: string | null
    resolution: string | null
    aspectRatio: string
    seq: number
  },
  ext = 'png'
): string {
  const project = slug(g.projectName, 24) || 'project'
  const board = slug(g.boardName, 24) || 'board'
  const ar = g.aspectRatio.replace(':', 'x')
  return `${project}_${board}_v${g.versionNumber}_${modelLevel(g)}_${ar}_${pad(g.seq)}.${ext}`
}

// Имя, пришедшее из renderer, перед записью на диск: без путей и запрещённых в Windows символов.
export function safeFileName(name: string, fallback = 'image.png'): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const clean = base
    .replace(/[<>:"|?*\p{Cc}]/gu, '')
    .replace(/^\.+/, '')
    .trim()
  return clean || fallback
}
