/**
 * @file lib/annotate.mjs
 * @role 读「代码标注」：把每个源文件头部那段 @file 注释解析成结构化信息，并检查有没有漏标
 * @sub 解析标注块, 列出要标注的运行文件, 汇总成树, 检查缺哪些键
 * @exports api:parseAnnotation, readAnnotation, runtimeFiles, collectAnnotations, checkAnnotations, ANNOTATE_KEYS
 * @uses 无（只用 node:fs / node:path，谁都能引，不依赖插件别处）
 * @reads 插件目录下的 .js/.mjs 源码（只读，不改内容）
 * @writes 不写任何文件
 * @risk 改了键名就等于改了全仓 26 个文件的头部格式：解析器与 check 必须一起改，否则「代码标注」面板会整片报缺
 * @touch 加键 → 同步 lib/annotate.mjs 的 ANNOTATE_KEYS、dev/tools/annotate-files.cjs 的写入表、docs/CODE-MAP.md 的说明
 * @since 0.2.6
 */
import fs from 'node:fs'
import path from 'node:path'

// 标注块里认的键。顺序就是界面上展示的顺序：先「是什么」，再「怎么用」，最后「改它注意什么」。
export const ANNOTATE_KEYS = ['file', 'role', 'sub', 'exports', 'api', 'uses', 'reads', 'writes', 'risk', 'touch', 'since']

// 每个源文件都必须有的键：没有 @role 读的人不知道这文件干嘛，没有 @risk/@touch 改的人不知道会踩什么。
export const REQUIRED_KEYS = ['file', 'role', 'risk', 'touch']

const KEY_RE = /^ \* @([a-zA-Z]+)[ \t]+(.*)$/u
const CONT_RE = /^ \*[ \t]{2,}(?!@)(.*)$/u

function splitList(text) {
  return String(text || '')
    .split(/[、,，]/u)
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 从文件正文里找带 @file 的那段注释块并解析。
 * @returns {{file: string, role: string, sub: string[], exports: string[], api: string[], uses: string[], reads: string, writes: string, risk: string, touch: string, since: string, line: number, raw: string} | null}
 */
export function parseAnnotation(text, fallbackFile = '') {
  const lines = String(text || '').split(/\r?\n/u)
  // 只往文件头部找（前 80 行）：头部之外不可能再有标注块，扫全文只是浪费
  const limit = Math.min(lines.length, 80)
  for (let start = 0; start < limit; start += 1) {
    if (lines[start].trim() !== '/**') continue
    let end = -1
    for (let i = start + 1; i < Math.min(lines.length, start + 80); i += 1) {
      if (lines[i].trim() === '*/') { end = i; break }
    }
    if (end < 0) continue
    const body = lines.slice(start + 1, end)
    if (!body.some((line) => /@file\b/u.test(line))) continue
    const values = {}
    const raw = body.join('\n')
    let currentKey = ''
    for (const line of body) {
      const hit = line.match(KEY_RE)
      if (hit) {
        currentKey = hit[1].toLowerCase()
        values[currentKey] = hit[2].trim()
        continue
      }
      const cont = line.match(CONT_RE)
      if (cont && currentKey) {
        values[currentKey] = (values[currentKey] ? values[currentKey] + ' ' : '') + cont[1].trim()
      }
    }
    return {
      file: values.file || fallbackFile,
      role: values.role || '',
      sub: splitList(values.sub),
      exports: splitList(values.exports),
      api: splitList(values.api),
      uses: splitList(values.uses),
      reads: values.reads || '',
      writes: values.writes || '',
      risk: values.risk || '',
      touch: values.touch || '',
      since: values.since || '',
      line: start + 1,
      raw,
    }
  }
  return null
}

/** 读一个文件并解析它的标注；读不到就返回 null。 */
export function readAnnotation(fileAbs, fallbackFile = '') {
  try {
    return parseAnnotation(fs.readFileSync(fileAbs, 'utf8'), fallbackFile)
  } catch {
    return null
  }
}

// 要标注的范围：插件真正会加载的代码。界面、服务端、两个附属小插件；docs/test/dev 不算。
const CODE_DIRS = ['lib', 'community', 'annotate', 'plugin-tree']
const CODE_FILES = ['index.js', 'client.js']

function walk(dir, root, out) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      walk(abs, root, out)
    } else if (/\.(?:mjs|cjs|js)$/u.test(entry.name)) {
      out.push(path.relative(root, abs).split(path.sep).join('/'))
    }
  }
  return out
}

/** 列出所有应当带标注的运行文件（相对插件根，正斜杠）。 */
export function runtimeFiles(root) {
  const out = []
  for (const name of CODE_FILES) {
    if (fs.existsSync(path.join(root, name))) out.push(name)
  }
  for (const dir of CODE_DIRS) {
    walk(path.join(root, dir), root, out)
  }
  return out.sort()
}

/** 汇总所有标注：给「代码标注」附属小插件与界面用。 */
export function collectAnnotations(root, options = {}) {
  const files = options.files || runtimeFiles(root)
  const items = []
  const missing = []
  const problems = []
  for (const rel of files) {
    const parsed = readAnnotation(path.join(root, rel), rel)
    if (!parsed) {
      missing.push(rel)
      continue
    }
    let lines = 0
    try {
      lines = fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/u).length
    } catch {}
    if (parsed.file !== rel) problems.push({ file: rel, problem: '标注里的 @file 与文件路径对不上：' + parsed.file })
    const lacking = REQUIRED_KEYS.filter((key) => !parsed[key] || (Array.isArray(parsed[key]) && !parsed[key].length))
    if (lacking.length) problems.push({ file: rel, problem: '缺 ' + lacking.map((key) => '@' + key).join(' ') })
    items.push({ rel, lines, ...parsed })
  }
  const byDir = {}
  for (const item of items) {
    const dir = item.rel.includes('/') ? item.rel.slice(0, item.rel.lastIndexOf('/')) : '.'
    byDir[dir] = (byDir[dir] || 0) + 1
  }
  return {
    root,
    files: items,
    missing,
    problems,
    counts: { annotated: items.length, missing: missing.length, problems: problems.length, dirs: byDir },
  }
}

/** 检查：给测试与界面的「自检」按钮用。 */
export function checkAnnotations(root) {
  const summary = collectAnnotations(root)
  return {
    ok: summary.missing.length === 0 && summary.problems.length === 0,
    checked: summary.files.length + summary.missing.length,
    annotated: summary.files.length,
    missing: summary.missing,
    problems: summary.problems,
  }
}
